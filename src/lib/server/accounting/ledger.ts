import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient, http } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { ledgerEntrySchema, type LedgerEntry } from '@gambo/core/ledger';
import { executionFillSchema } from '@gambo/core/operations';
import { sellFillSchema } from '@gambo/core/sell-signing';
import { walletActionChallengeSchema } from '@gambo/core/wallet-actions';
import { POLYGON_COLLATERAL, POLYGON_USDCE } from '@gambo/core/collateral-offramp';
import { verifyWalletActionLogs, confirmedWalletActionEvidence } from '../withdrawals/receipt';
import { reviewedRedemptionEvidence } from './history-redemptions';
import { tickWalletHistory } from './history-reconciler';
const cash = (asset: string) => `erc20:137:${asset.toLowerCase()}`;
const position = (kind: string, id: string) => `polymarket:137:${kind}:${id}`;
const posting = (account: LedgerEntry['postings'][number]['account'], asset: string, delta: bigint) => ({ account, asset, delta: delta.toString() });
const workSchema = z.object({ source_kind: z.enum(['BUY','SELL','WALLET']), operation_id: z.uuid(), owner_id: z.uuid(), wallet_id: z.uuid(), lease: z.uuid(), version: z.number().int() });
type Work = z.infer<typeof workSchema>;
function entry(work: Pick<Work,'source_kind'|'operation_id'|'owner_id'|'wallet_id'>, purpose: LedgerEntry['purpose'], item: string, hash: string, postings: LedgerEntry['postings']): LedgerEntry {
  return ledgerEntrySchema.parse({ eventKey: `${purpose}:${work.operation_id}:${item}`, ownerId: work.owner_id, walletId: work.wallet_id, purpose, sourceOperation: work.operation_id,
    sourceItem: item, chainId: 137, transactionHash: hash.toLowerCase(), verified: true, evidenceScope: 'canonical-confirmed-original-journal', postings });
}
export async function ledgerEntriesForOperation(db: SupabaseClient, work: Pick<Work,'source_kind'|'operation_id'|'owner_id'|'wallet_id'>, onRedemptionEvidence?: (proof: Record<string,unknown>) => void): Promise<LedgerEntry[]> {
  const table = work.source_kind === 'BUY' ? 'gambo_signing_challenges' : work.source_kind === 'SELL' ? 'gambo_sell_operations' : 'gambo_wallet_actions';
  const r = await db.from(table).select('*').eq('id', work.operation_id).eq('owner_id', work.owner_id).eq('wallet_id', work.wallet_id).single();
  if (r.error || !r.data) throw new Error('Original ledger source unavailable.');
  const row = r.data, collateral = cash(POLYGON_COLLATERAL), result: LedgerEntry[] = [];
  if (work.source_kind === 'BUY') {
    if (!['partially_filled','filled'].includes(row.state)) throw new Error('BUY is not canonically filled.');
    const review = row.payload.challenge.review, asset = position(review.mode === 'combo' ? 'combo' : 'clob', review.order.tokenId);
    for (const f of z.array(executionFillSchema).max(1000).parse(row.result.fills)) {
      if (f.positionId !== review.order.tokenId || BigInt(f.quantityUnits) <= 0n) throw new Error('Original BUY asset changed.');
      const principal = BigInt(f.principalUnits), venue = BigInt(f.platformFeeUnits), builder = BigInt(f.builderFeeUnits), units = BigInt(f.quantityUnits);
      result.push(entry(work,'BUY',f.id,f.transactionHash,[posting('wallet',collateral,-principal-venue-builder),posting('venue',collateral,principal),posting('platform_fee',collateral,venue),posting('builder_fee',collateral,builder),posting('wallet',asset,units),posting('venue',asset,-units)]));
    }
  } else if (work.source_kind === 'SELL') {
    if (!['partially_filled','filled'].includes(row.state)) throw new Error('SELL is not canonically filled.');
    const quote = row.payload.challenge.quote, id = quote.asset.kind === 'combo' ? quote.asset.positionId : quote.asset.tokenId, asset = position(quote.asset.kind,id);
    for (const f of z.array(sellFillSchema).max(500).parse(row.result.fills)) {
      if (f.positionId !== id || BigInt(f.quantityUnits) <= 0n) throw new Error('Original SELL asset changed.');
      const units=BigInt(f.quantityUnits),gross=BigInt(f.grossReceiveUnits),net=BigInt(f.netReceiveUnits),fee=BigInt(f.platformFeeUnits),builder=BigInt(f.builderFeeUnits);
      result.push(entry(work,'SELL',f.id,f.transactionHash,[posting('wallet',asset,-units),posting('venue',asset,units),posting('wallet',collateral,net),posting('venue',collateral,-gross),posting('platform_fee',collateral,fee),posting('builder_fee',collateral,builder)]));
    }
  } else {
    if (row.state !== 'confirmed' || !row.transaction_hash || !row.receipt_key) throw new Error('Original wallet receipt unconfirmed.');
    const challenge = walletActionChallengeSchema.parse(row.payload), { terms } = challenge.review;
    const chain = z.object({chainId:z.literal(137),rpc:z.url()}).parse(production);
    if (new URL(chain.rpc).protocol !== 'https:') throw new Error('Pinned HTTPS chain required.');
    const rpc = createPublicClient({chain:polygon,transport:http(chain.rpc,{retryCount:0,timeout:8000})});
    if(await rpc.getChainId()!==137)throw new Error('Ledger chain mismatch.');
    const receipt=await rpc.getTransactionReceipt({hash:row.transaction_hash});
    if(receipt.status!=='success'||receipt.transactionHash.toLowerCase()!==row.transaction_hash.toLowerCase()||(await rpc.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash)throw new Error('Canonical receipt required.');
    const redemption = terms.kind==='redeem_positions' ? reviewedRedemptionEvidence(challenge,receipt.logs) : null;
    if (!redemption) verifyWalletActionLogs(challenge,receipt.logs);
    if (redemption) onRedemptionEvidence?.({...redemption,transactionHash:row.transaction_hash,receiptKey:row.receipt_key,blockNumber:receipt.blockNumber.toString(),blockHash:receipt.blockHash});
    let purpose:LedgerEntry['purpose'],postings:LedgerEntry['postings'];
    if(terms.kind==='wrap_collateral_to_pusd'){
      const proof=await confirmedWalletActionEvidence(challenge,row.transaction_hash,1);
      if(!proof?.conversion)throw new Error('Exact canonical conversion evidence required.');
      const units=BigInt(terms.amountUnits);purpose='COLLATERAL_CONVERSION';postings=[posting('wallet',cash(terms.asset),-units),posting('vault',cash(terms.asset),units),posting('wallet',cash(terms.outputAsset),units),posting('vault',cash(terms.outputAsset),-units)];
    }else if(terms.kind==='fuel_purchase'){
      if((await rpc.getBlock({blockTag:'finalized'})).number<receipt.blockNumber)throw new Error('Fuel finality required.');
      const asset=cash(terms.asset);purpose='FUEL_PURCHASE';postings=[posting('wallet',asset,-4990000n),posting('treasury',asset,4990000n),posting('fuel_balance','gambo:fuel:credits',20n),posting('fuel_issuer','gambo:fuel:credits',-20n)];
    }else if(terms.kind==='unwrap_collateral_to_usdce'){
      const units=BigInt(terms.amountUnits);purpose='UNWRAP_WITHDRAW';postings=[posting('wallet',collateral,-units),posting('burn',collateral,units),posting('external_recipient',cash(POLYGON_USDCE),units),posting('vault',cash(POLYGON_USDCE),-units)];
    }else if(terms.kind==='transfer_collateral_to_owner'){
      const units=BigInt(terms.amountUnits);purpose='OWNER_TRANSFER';postings=[posting('wallet',collateral,-units),posting('external_recipient',collateral,units)];
    }else if(terms.kind==='redeem_positions'){
      if (!redemption) throw new Error('Exact per-position redemption evidence required.');
      const received=BigInt(redemption.receivedUnits);
      purpose='REDEEM';postings=[posting('wallet',collateral,received),posting('venue',collateral,-received)];
      for(const balance of terms.balances){const [kind,id]=balance.positionKey.split(':'),asset=position(kind!,id!),units=BigInt(balance.units);postings.push(posting('wallet',asset,-units),posting('burn',asset,units));}
    }
    else throw new Error('Unsupported wallet accounting purpose.');
    if((await rpc.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash)throw new Error('Ledger block changed.');
    result.push(entry(work,purpose,row.receipt_key,row.transaction_hash,postings));
  }
  return result;
}
/** Finite leased READ/append work only. No prepare/sign/execute/new nonce/order method. */
export async function reconcileFinancialLedger(db:SupabaseClient){
  const r=await db.rpc('gambo_lease_ledger',{p_limit:5});if(r.error)throw new Error('Ledger lease unavailable.');
  const jobs=z.array(workSchema).max(5).parse(r.data??[]);
  for(const job of jobs){let success=false;try{for(const value of await ledgerEntriesForOperation(db,job)){const saved=await db.rpc('gambo_append_ledger',{p_entry:value});if(saved.error||saved.data!==true)throw new Error('Original ledger append unconfirmed.');}success=true;}catch{/* Preserve original financial identities and retry READ only. */}
    const finished=await db.rpc('gambo_finish_ledger',{p_kind:job.source_kind,p_id:job.operation_id,p_lease:job.lease,p_version:job.version,p_success:success});if(finished.error)throw new Error('Ledger lease completion unconfirmed.');}
  await backfillAtomicAccounting(db);
  // Read-only discovery/receipt recovery has its own durable leases. Failure is
  // visible as partial history, never authority to retry an original trade.
  try { await tickWalletHistory(db); } catch { /* Keep original-operation recovery independent. */ }
  const check=await db.rpc('gambo_accounting_invariants');
  if(check.error || check.data?.balanced!==true || Number(check.data?.reservationViolations)!==0 || Number(check.data?.lotViolations)!==0)throw new Error('Accounting invariant check failed; no financial action is retried.');
  return jobs.length;
}
async function backfillAtomicAccounting(db:SupabaseClient){
  const r=await db.rpc('gambo_accounting_backfill_candidates',{p_limit:5});if(r.error)throw new Error('Accounting backfill unavailable.');
  const candidates=z.array(z.object({source_kind:z.enum(['BUY','SELL','WALLET']),operation_id:z.uuid(),owner_id:z.uuid(),wallet_id:z.uuid(),state:z.string()})).max(5).parse(r.data??[]);
  for(const work of candidates){
    let evidence:unknown=null;
    if(['partially_filled','filled','confirmed'].includes(work.state)){
      const entries=await ledgerEntriesForOperation(db,work,(proof)=>{ evidence=proof; });
      const redemption=entries.find((e)=>e.purpose==='REDEEM');
      if(redemption && evidence===null){const received=redemption.postings.filter((p)=>p.account==='wallet'&&p.asset===cash(POLYGON_COLLATERAL)).reduce((s,p)=>s+BigInt(p.delta),0n);
        evidence={receivedUnits:received.toString(),transactionHash:redemption.transactionHash,receiptKey:redemption.sourceItem};}
    }
    const saved=await db.rpc('gambo_backfill_operation',{p_kind:work.source_kind,p_id:work.operation_id,p_evidence:evidence});if(saved.error)throw new Error('Original accounting backfill unconfirmed.');
  }
}
