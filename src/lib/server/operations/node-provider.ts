import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient, TradeFilterType } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import type { ExecutionFill } from '@gambo/core/operations';
import { ApiError } from '../api-v1';
import { createFinancialPolicy } from '../security/financial-policy';
import type { ExecutionObservation, ExecutionRecoveryPort } from './recovery';
import { readConfirmedBuyReceipt } from './order-receipts';

/** Data API v2 is a bounded CANDIDATE source, never proof of owned fills. Every
 * candidate is independently checked against the original signed order hash,
 * wallet, exchange, side, position, builder, fees and canonical chain receipt.
 * This adapter has NO signer, POST, nonce, cancellation or purchase capability.
 */
export function createNodeExecutionObserver(db:SupabaseClient,options:{
  policy?:ReturnType<typeof createFinancialPolicy>;fetch?:typeof fetch;receipt?:typeof readConfirmedBuyReceipt;
}={}):ExecutionRecoveryPort {
  const policy=options.policy??createFinancialPolicy(db);
  const readOnlyFetch:typeof fetch=async(input,init)=>{
    const request=new Request(input,init);
    if(!['GET','HEAD'].includes(request.method))throw new Error('Execution observer cannot write to a provider');
    return (options.fetch??fetch)(new Request(request,{redirect:'error'}));
  };
  const client=createPublicClient({fetch:readOnlyFetch});
  return {async lookup(input,signal):Promise<ExecutionObservation>{
    const fact=await policy.assess({id:input.ownerId},'read');
    if(!fact.purposes.includes('read_execution'))throw new ApiError(403,'STATUS_NOT_PERMITTED','A read-only status assessment is required.');
    if(!fact.feePolicy)throw new ApiError(503,'FEE_ATTRIBUTION_UNAVAILABLE','Verified receipt fee attribution is required.');
    const {data,error}=await db.from('gambo_execution_quotes').select('owner_id,wallet_id,payload')
      .eq('id',input.review.quoteId).eq('owner_id',input.ownerId).maybeSingle();
    const quote=z.object({id:z.uuid(),ownerId:z.uuid(),walletId:z.uuid(),draftRevisionId:z.uuid(),
      singleEvidence:z.object({builderTakerBps:z.string().regex(/^\d{1,3}$/),feeSourceRef:z.string().min(1)}).optional(),
      comboEvidence:z.object({builderTakerBps:z.string().regex(/^\d{1,3}$/),feePolicyRef:z.string()}).optional()}).parse(data?.payload);
    if(error||!data||data.owner_id!==input.ownerId||data.wallet_id!==input.walletId||quote.id!==input.review.quoteId
      ||quote.ownerId!==input.ownerId||quote.walletId!==input.walletId||quote.draftRevisionId!==input.review.draftRevisionId)throw new Error('Original owned recovery quote is unavailable');
    const policyMatches=input.references.route==='clob'?quote.singleEvidence?.feeSourceRef.startsWith(`${fact.feePolicy.sourceRef}:`)
      :quote.comboEvidence?.feePolicyRef===fact.feePolicy.sourceRef;
    if(!policyMatches)throw new Error('Original verified fee policy is unavailable for receipt attribution');
    const bps=input.references.route==='clob'?quote.singleEvidence?.builderTakerBps:quote.comboEvidence?.builderTakerBps;
    if(bps===undefined || BigInt(bps)>100n)throw new Error('Original verified builder fee evidence is required');
    const candidates=new Set<string>();
    const requestOptions={retries:0,timeout:5000,signal};
    if(input.references.route==='clob'){
      let pages=0;
      for await(const page of client.listTrades({user:input.review.depositWallet,takerOnly:false,filterType:TradeFilterType.Tokens,filterAmount:0,pageSize:100},requestOptions)){
        for(const row of page.items){
          if(row.wallet.toLowerCase()!==input.review.depositWallet.toLowerCase())throw new Error('Foreign Data API wallet');
          if(row.assetId===input.reviewedOrder.tokenId && row.side==='BUY')candidates.add(row.transactionHash);
        }
        if(++pages>=2||candidates.size>=8)break;
      }
    }else{
      let pages=0;
      for await(const page of client.listComboActivity({user:input.review.depositWallet,pageSize:100},requestOptions)){
        for(const row of page.items){
          if(row.wallet.toLowerCase()!==input.review.depositWallet.toLowerCase())throw new Error('Foreign Combo activity wallet');
          if(row.positionId===input.reviewedOrder.tokenId)candidates.add(row.transactionHash);
        }
        if(++pages>=2||candidates.size>=8)break;
      }
    }
    const fills=new Map<string,ExecutionFill>(input.previousFills.map((fill)=>[fill.id,fill]));
    for(const transactionHash of [...candidates].slice(0,8)){
      signal.throwIfAborted();
      const confirmed=await (options.receipt??readConfirmedBuyReceipt)({review:input.review,orderDigest:input.references.orderDigest,
        transactionHash,builderBps:BigInt(bps),minimumConfirmations:fact.minimumConfirmations,signal});
      for(const fill of confirmed){
        const old=fills.get(fill.id);
        if(old && JSON.stringify(old)!==JSON.stringify(fill))throw new Error('Confirmed original fill changed');
        fills.set(fill.id,fill);
      }
    }
    const confirmed=[...fills.values()];
    const principal=confirmed.reduce((sum,fill)=>sum+BigInt(fill.principalUnits),0n);
    const quantity=confirmed.reduce((sum,fill)=>sum+BigInt(fill.quantityUnits),0n);
    const complete=principal===BigInt(input.reviewedOrder.makerAmount)&&quantity>=BigInt(input.reviewedOrder.takerAmount);
    // Feed omission, truncation, no match, 404, expiry and receipt delay do not
    // establish non-submission. Never convert those into permission to buy again.
    return {ownerId:input.ownerId,walletId:input.walletId,
      references:{...input.references,...(confirmed.length?{providerRef:input.references.providerRef??input.references.rfqId??input.references.orderDigest}:{})},
      status:complete?'filled':confirmed.length?'partially_filled':'unknown',fills:confirmed};
  }};
}
