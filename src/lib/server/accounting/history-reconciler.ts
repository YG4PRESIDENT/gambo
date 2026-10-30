import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient,http,keccak256,stringToHex } from 'viem';
import { INVENTORY_CONTRACTS,inventoryTransfers } from '@gambo/core/canonical-inventory';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { canonicalHistoryFills,type CanonicalHistoryEvent } from './history-receipts';
import { observedRedemptionEvents } from './history-redemptions';
import { syncCanonicalWalletInventory } from '../portfolio/chain-inventory';
import { createFinancialPolicy } from '../security/financial-policy';
import { syncWalletHistory } from '../portfolio/history-sync';

/** Bounded canonical READ/append hook. Does not prepare/sign/rebroadcast any
 * original operation. Unrecognized offline activity remains unattributed. */
export async function reconcileWalletHistory(db:SupabaseClient,scope?:{ownerId:string;walletId:string},signal?:AbortSignal) {
  const claimed=await db.rpc('gambo_claim_history_receipt',{p_owner:scope?.ownerId??null,p_wallet:scope?.walletId??null});
  if(claimed.error)throw new Error('History receipt lease unavailable.');
  if(!claimed.data)return 0;
  const job=z.object({owner_id:z.uuid(),wallet_id:z.uuid(),transaction_hash:z.string().regex(/^0x[0-9a-f]{64}$/),lease:z.uuid(),block_hash:z.string().nullable()}).parse(claimed.data);
  let events:CanonicalHistoryEvent[]|null=null,reason='canonical_receipt_unavailable',transferProof:{block:string;hash:string;ids:string[]}|null=null;
  try{
    const account=await db.from('gambo_wallets').select('deposit_address,chain_id').eq('owner_id',job.owner_id).eq('id',job.wallet_id).single();
    if(account.error||account.data?.chain_id!==137)throw new Error('Owned Polygon wallet required.');
    const config=z.object({chainId:z.literal(137),rpc:z.url()}).parse(production);
    if(new URL(config.rpc).protocol!=='https:')throw new Error('Pinned HTTPS chain required.');
    const chain=createPublicClient({chain:polygon,transport:http(config.rpc,{retryCount:0,timeout:5000,fetchOptions:{signal}})});
    if(await chain.getChainId()!==137)throw new Error('History chain mismatch.');
    const receipt=await chain.getTransactionReceipt({hash:job.transaction_hash as `0x${string}`});
    const canonical=await chain.getBlock({blockNumber:receipt.blockNumber});
    const final=await chain.getBlock({blockTag:'finalized'});
    if(receipt.status!=='success'||receipt.transactionHash.toLowerCase()!==job.transaction_hash||canonical.hash!==receipt.blockHash||final.number<receipt.blockNumber)throw new Error('Finalized canonical receipt required.');
    if(job.block_hash&&job.block_hash!==receipt.blockHash.toLowerCase())reason='canonical_block_changed';
    else {
      reason='unsupported_or_ambiguous_original_fill';
      const input={wallet:account.data.deposit_address,transactionHash:job.transaction_hash,blockNumber:receipt.blockNumber.toString(),blockHash:receipt.blockHash,transactionIndex:receipt.transactionIndex,logs:receipt.logs};
      try{events=canonicalHistoryFills(input);}catch{try{events=observedRedemptionEvents(input);}catch{
        const ownTopic=`0x${account.data.deposit_address.slice(2).toLowerCase().padStart(64,'0')}`;
        const economic=[keccak256(stringToHex('OrderFilled(bytes32,address,address,uint8,uint256,uint256,uint256,uint256,bytes32,bytes32)')),keccak256(stringToHex('PositionRedeemed(address,uint256,address,uint256,uint256)'))];
        if(receipt.logs.some(l=>economic.includes(l.topics[0] as `0x${string}`)&&l.topics.some(t=>t.toLowerCase()===ownTopic)))throw new Error('Unsupported own economic receipt cannot become a plain transfer.');
        const ids:string[]=[],transferTopics=['Transfer(address,address,uint256)','TransferSingle(address,address,address,uint256,uint256)','TransferBatch(address,address,address,uint256[],uint256[])'].map(s=>keccak256(stringToHex(s)));
        for(const l of receipt.logs){if(!INVENTORY_CONTRACTS.some(c=>c.address===l.address.toLowerCase())||!transferTopics.includes(l.topics[0] as `0x${string}`))continue;
          try{ids.push(...inventoryTransfers({...l,blockNumber:`0x${receipt.blockNumber.toString(16)}`,transactionIndex:`0x${receipt.transactionIndex.toString(16)}`,logIndex:l.logIndex===null?null:`0x${l.logIndex.toString(16)}`,removed:l.removed??false},account.data.deposit_address).map(t=>t.id));}
          catch(error){if(error instanceof Error&&(error.message==='Foreign inventory transfer.'||error.message==='Not a transfer.'))continue;throw error;}
        }
        if(!ids.length)throw new Error('No canonical owned transfer evidence.');
        transferProof={block:receipt.blockNumber.toString(),hash:receipt.blockHash.toLowerCase(),ids};reason='canonical_transfer_only';
      }}
      if((await chain.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash){events=null;transferProof=null;reason='canonical_block_changed';}
    }
  }catch{/* Never replace missing basis with zero; lease completion records partial evidence. */}
  const saved=transferProof?await db.rpc('gambo_confirm_history_transfer',{p_owner:job.owner_id,p_wallet:job.wallet_id,p_hash:job.transaction_hash,p_lease:job.lease,p_block:transferProof.block,p_block_hash:transferProof.hash,p_ids:transferProof.ids})
    :await db.rpc('gambo_apply_history_receipt_events',{p_owner:job.owner_id,p_wallet:job.wallet_id,p_hash:job.transaction_hash,p_lease:job.lease,p_events:events,p_reason:events?null:reason});
  if(saved.error)throw new Error('Canonical history import not durably acknowledged.');
  return 1;
}

/** Existing worker-export hook: only wallets whose owner has initiated a
 * history sync are enrolled. Reassess independent READ policy each tick. */
export async function tickWalletHistory(db:SupabaseClient) {
  const due=await db.from('gambo_canonical_inventory').select('owner_id,wallet_id').or(`lease_until.is.null,lease_until.lt.${new Date().toISOString()}`).order('updated_at').limit(1).maybeSingle();
  if(due.error||!due.data)return 0;
  const scope=due.data;
  const [user,wallet]=await Promise.all([
    db.from('gambo_users').select('privy_did').eq('id',scope.owner_id).single(),
    db.from('gambo_wallets').select('deposit_address').eq('owner_id',scope.owner_id).eq('id',scope.wallet_id).single()]);
  if(user.error||wallet.error||!user.data||!wallet.data)return 0;
  const fact=await createFinancialPolicy(db).assess({id:scope.owner_id},'read');
  if(!fact.purposes.includes('read_money')||fact.walletBinding?.walletId!==scope.wallet_id)return 0;
  await syncCanonicalWalletInventory(db,scope.owner_id,{id:scope.wallet_id,depositWallet:wallet.data.deposit_address},undefined,AbortSignal.timeout(120000));
  const enrolled=await db.rpc('gambo_enroll_canonical_history',{p_owner:scope.owner_id,p_wallet:scope.wallet_id});
  if(enrolled.error)throw new Error('Canonical history enrollment unavailable.');
  // Feed caps/conflicts cannot starve the independent chain scanner/receipts.
  try{await syncWalletHistory(db,scope.owner_id,{id:scope.wallet_id,depositWallet:wallet.data.deposit_address},undefined,AbortSignal.timeout(15000));}catch{/* durable feed lease/reason retained */}
  return reconcileWalletHistory(db,{ownerId:scope.owner_id,walletId:scope.wallet_id},AbortSignal.timeout(15000));
}
