import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient, http, parseAbi } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { fetchOrderBook } from '@polymarket/client/actions';
import { z } from '@gambo/core/validation';
import { assertBasketSigningIntegrity } from '../../../../packages/core/src/basket-signing';
import { decryptL2Credentials } from '../accounts/credentials';
import { createFinancialPolicy } from '../security/financial-policy';
import { journalRecord, recoveryStore } from '../operations/journal';
import { runExecutionRecovery } from '../operations/recovery';
import { createNodeExecutionObserver } from '../operations/node-provider';
import { ApiError } from '../api-v1';
import { createSDKSession, submitSDKClob } from './sdk-signing';
import { nodeBuilderCredentials, readExplicitFees } from './node-quotes';
import { basketParentStatus, createBasketBridge, type BasketStore, type BasketParent } from './basket-bridge';
import type { Actor } from './bridge';

function storageError():never{throw new ApiError(503,'BASKET_STORAGE_UNAVAILABLE','Original Basket journal is unavailable. Do not place another copy.');}
export function nodeBasketStore(db:SupabaseClient):BasketStore {
  return {
    async load(id,owner){
      const {data:p,error}=await db.from('gambo_basket_operations').select('*').eq('id',id).eq('owner_id',owner).maybeSingle();
      if(error)storageError();if(!p)return null;
      const review=assertBasketSigningIntegrity(p.payload);
      if(review.id!==p.id||review.ownerId!==p.owner_id||review.walletId!==p.wallet_id||review.draftRevisionId!==p.draft_revision_id)storageError();
      const links=await db.from('gambo_basket_children').select('operation_id,ordinal').eq('parent_id',id).order('ordinal');
      if(links.error||links.data?.length!==review.children.length)storageError();
      const rows=await db.from('gambo_signing_challenges').select('*').eq('owner_id',owner).in('id',links.data.map(c=>c.operation_id));
      if(rows.error||rows.data?.length!==review.children.length)storageError();
      return {review,claimed:p.claimed_at!==null,records:links.data.map(link=>{
        const row=rows.data.find(r=>r.id===link.operation_id);if(!row)storageError();return journalRecord(row);
      })};
    },
    async evidence(id,owner){
      const {data,error}=await db.from('gambo_basket_quote_evidence').select('payload').eq('quote_id',id).eq('owner_id',owner).maybeSingle();
      if(error)storageError();return data?.payload??null;
    },
    async wallet(id,owner){
      const {data:w,error}=await db.from('gambo_wallets').select('*').eq('id',id).eq('owner_id',owner).eq('provisioning_status','ready').maybeSingle();
      if(error)storageError();if(!w?.venue_credentials_ciphertext)return null;
      return {id:w.id,ownerId:w.owner_id,ownerEoa:w.owner_eoa,depositWallet:w.deposit_address,
        credentials:decryptL2Credentials(w.venue_credentials_ciphertext,{ownerId:owner,walletId:id})};
    },
    async put(value){
      const {error}=await db.rpc('gambo_store_basket',{p_owner:value.review.ownerId,p_payload:value.review,p_records:value.records});
      if(error)storageError();const saved=await this.load(value.review.id,value.review.ownerId);if(!saved)storageError();return saved;
    },
    async claim(id,owner,signatures){
      const {data,error}=await db.rpc('gambo_claim_basket',{p_id:id,p_owner:owner,p_signatures:signatures});if(error)storageError();return data===true;
    },
    async beginDelivery(record){
      const {data,error}=await db.rpc('gambo_begin_basket_delivery',{p_operation:record.challenge.id,p_owner:record.ownerId});if(error)storageError();return data===true;
    },
    async finish(record,state,result){
      const {error}=await db.rpc('gambo_finish_signature',{p_id:record.challenge.id,p_owner:record.ownerId,p_state:state,p_result:result});if(error)storageError();
    },
  };
}
const cash='0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB' as const;
const erc20=parseAbi(['function balanceOf(address) view returns (uint256)','function allowance(address,address) view returns (uint256)']);
/** Fresh canonical Polygon pUSD only. Historical ledgers, native USDC and USDC.e
 * are never substituted as buying power. Recheck block identity after reads. */
export async function assertCanonicalBasketFunds(parent:BasketParent,transportOptions:{fetch?:typeof fetch}={}){
  const client=createPublicClient({chain:polygon,transport:http((production as unknown as {rpc:string}).rpc,{retryCount:0,timeout:3000,...(transportOptions.fetch?{fetchFn:transportOptions.fetch}:{})})});
  if(await client.getChainId()!==137)throw new Error('Polygon chain required');
  const block=await client.getBlock({blockTag:'latest'});
  if(!block.hash||block.number===null||BigInt(Math.floor(Date.now()/1000))-block.timestamp>30n||block.timestamp>BigInt(Math.floor(Date.now()/1000)))throw new Error('Fresh canonical balance evidence unavailable');
  const wallet=parent.review.depositWallet as `0x${string}`;
  const balance=await client.readContract({address:cash,abi:erc20,functionName:'balanceOf',args:[wallet],blockNumber:block.number});
  if(balance<BigInt(parent.review.quote.cost.totalDebitUnits))throw new ApiError(409,'SPENDABLE_PUSD_REQUIRED','Current canonical pUSD cannot cover every child maximum debit.');
  const caps=new Map<string,bigint>();
  for(const r of parent.records){const exchange=r.challenge.review.exchange;caps.set(exchange,(caps.get(exchange)??0n)+BigInt(r.challenge.review.totalDebitUnits));}
  for(const [spender,cap]of caps){
    const allowance=await client.readContract({address:cash,abi:erc20,functionName:'allowance',args:[wallet,spender as `0x${string}`],blockNumber:block.number});
    if(allowance<cap)throw new ApiError(409,'BASKET_ALLOWANCE_REQUIRED','Current reviewed allowances do not cover all Basket children. No approval was sent.');
  }
  if((await client.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Canonical balance block changed');
}
export function nodeBasketBridge(db:SupabaseClient){
  const policy=createFinancialPolicy(db),store=nodeBasketStore(db);
  const authorizeOpen=async(request:Request,actor:Actor)=>{
    if(process.env.GAMBO_TRADING_ENABLED!=='true')throw new ApiError(503,'TRADING_NOT_ENABLED','Real-money execution is disabled.');
    await policy.assessOpen(request,actor);
    const fact=await policy.assess(actor,'open');if(!fact.purposes.includes('buy'))throw new ApiError(403,'PURCHASE_NOT_PERMITTED','Independent purchase permission is required.');
  };
  return createBasketBridge({store,authorizeOpen,
    async beforeClaim(parent,wallet){
      const fact=await policy.assess({id:parent.review.ownerId},'open'),binding=fact.walletBinding;
      if(!binding||binding.walletId!==parent.review.walletId||binding.ownerEoa.toLowerCase()!==wallet.ownerEoa.toLowerCase()
        ||binding.depositWallet.toLowerCase()!==wallet.depositWallet.toLowerCase())throw new ApiError(403,'BASKET_POLICY_WALLET_CHANGED','Fresh independent permission must bind the exact Basket wallet.');
      const sdk=await createSDKSession(wallet.ownerEoa,wallet.depositWallet,wallet.credentials,nodeBuilderCredentials(),{readOnly:true});
      const open=await sdk.client.listOpenOrders({},{retries:0,timeout:5000}).firstPage();
      if(open.items.length||open.hasMore||open.limitReached)throw new ApiError(409,'OPEN_ORDERS_REQUIRE_RECONCILIATION','Reconcile original open orders before a Basket.');
      const evidence=await store.evidence(parent.review.id,parent.review.ownerId);if(!evidence)storageError();
      for(const child of evidence.terms.children){
        const q=child.execution,p=q.singleEvidence;
        const source=(p as {feeSourceRef?:string}|undefined)?.feeSourceRef;
        if(q.plan.route!=='clob'||!q.plan.request.assetId||!p||!fact.feePolicy||!source?.startsWith(`${fact.feePolicy.sourceRef}:`))throw new Error('Original Single evidence missing');
        const book=await fetchOrderBook(sdk.client,{assetId:q.plan.request.assetId},{retries:0,timeout:5000});
        const fees=await readExplicitFees(sdk.client,book.conditionId,parent.review.quote.builderCode);
        const timestamp=Number(book.timestamp);
        if(!Number.isSafeInteger(timestamp)||timestamp>Date.now()||Date.now()-timestamp>15000||p.platformRate!==String(fees.market.fd.r)
          ||p.platformExponent!==fees.market.fd.e||p.builderTakerBps!==String(fees.builder.builder_taker_fee_rate_bps)
          ||p.feeRounding!=='aggregate-ceil-collateral')throw new ApiError(409,'BASKET_FEES_CHANGED','Fresh original child fee evidence is required.');
      }
      await assertCanonicalBasketFunds(parent);
    },
    async submit(record,signature,wallet){
      const fact=await policy.assess({id:record.ownerId},'open');
      if(fact.walletBinding?.walletId!==record.walletId||!fact.purposes.includes('buy'))throw new ApiError(403,'BASKET_POLICY_CHANGED','Fresh original-wallet purchase permission is required.');
      // A separate restricted session per child; each allows one original /order POST.
      const sdk=await createSDKSession(wallet.ownerEoa,wallet.depositWallet,wallet.credentials,nodeBuilderCredentials());
      return submitSDKClob(sdk,record.prepared,signature);
    },
  });
}
/** Release only old queues with a durable proof that no provider attempt began. */
export async function recoverUnsentBasketChildren(db:SupabaseClient,limit=5){
  z.number().int().min(1).max(5).parse(limit);
  const pending=await db.from('gambo_basket_deliveries').select('parent_id,owner_id').is('attempted_at',null).is('canceled_at',null).lt('created_at',new Date(Date.now()-120000).toISOString()).order('created_at').limit(limit);
  if(pending.error)storageError();const seen=new Set<string>();let released=0;
  for(const row of pending.data??[]){if(seen.has(row.parent_id))continue;seen.add(row.parent_id);
    const fact=await createFinancialPolicy(db).assess({id:row.owner_id},'read');if(!fact.purposes.includes('read_execution'))continue;
    const r=await db.rpc('gambo_cancel_basket_unsent',{p_parent:row.parent_id,p_owner:row.owner_id});if(r.error)storageError();released+=Number(r.data??0);
  }return released;
}
export async function readBasketStatus(db:SupabaseClient,owner:string,id:string){
  z.uuid().parse(id);const parent=await nodeBasketStore(db).load(id,owner);
  if(!parent)throw new ApiError(404,'BASKET_NOT_FOUND','Original owned Basket not found.');return basketParentStatus(parent);
}
/** Bounded read-only original-child hook. Ordinary BUY worker already discovers
 * these same journals. This owner-scoped variant never submits/signs/rebroadcasts. */
export async function recoverBasketOriginals(db:SupabaseClient,owner:string,id:string,limit=5){
  await readBasketStatus(db,owner,id);z.number().int().min(1).max(5).parse(limit);
  const abandoned=await db.rpc('gambo_cancel_basket_unsent',{p_parent:id,p_owner:owner});if(abandoned.error)storageError();
  const base=recoveryStore(db),policy=createFinancialPolicy(db);
  const result=await runExecutionRecovery({enabled:true,limit,provider:createNodeExecutionObserver(db,{policy}),
    authorizeRead:async record=>{const fact=await policy.assess({id:record.ownerId},'read');if(fact.walletBinding?.walletId!==record.walletId)throw new Error('Original READ wallet assessment changed.');},
    store:{finish:base.finish,async claimBatch(bound){
      const {data,error}=await db.rpc('gambo_lease_basket_children',{p_id:id,p_owner:owner,p_limit:bound});if(error)storageError();
      return (data??[]).map((row:Record<string,unknown>)=>({record:journalRecord(row),token:z.uuid().parse(row.recovery_lease),attempt:z.number().int().min(1).max(8).parse(row.recovery_attempts)}));
    }}});
  return {recovery:result,operation:await readBasketStatus(db,owner,id)};
}
