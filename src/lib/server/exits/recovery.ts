import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient,TradeFilterType } from '@polymarket/client';
import { decodeEventLog } from 'viem';
import { z } from '@gambo/core/validation';
import { sellFillSchema,type SellFill } from '@gambo/core/sell-signing';
import { createFinancialPolicy } from '../security/financial-policy';
import { assertReceiptPositionTransfers,orderFilledAbi,readCanonicalOrderReceipt,type OrderReceiptLog } from '../operations/order-receipts';
import { sellRecord,type SellRecord } from './runtime';

export function decodeConfirmedSellFills(record:SellRecord,transactionHash:string,logs:readonly OrderReceiptLog[]):SellFill[]{
  const {challenge,prepared}=record.payload,order=prepared.typedData.message.contents,quote=challenge.quote;
  const bps=BigInt(prepared.builderBps);if(bps>100n)throw new Error('Unsupported SELL builder fee');
  if(new Set(logs.map((log)=>log.logIndex)).size!==logs.length)throw new Error('Duplicate SELL receipt log');
  const result:SellFill[]=[];
  for(const log of logs){
    if(log.removed||log.logIndex===null)throw new Error('Noncanonical SELL receipt');
    if(log.address.toLowerCase()!==prepared.typedData.domain.verifyingContract.toLowerCase())continue;
    let event;try{event=decodeEventLog({abi:orderFilledAbi,data:log.data,topics:log.topics as [`0x${string}`,...`0x${string}`[]]});}catch{continue;}
    const value=event.args;if(value.orderHash.toLowerCase()!==record.signing_digest.toLowerCase())continue;
    if(value.side!==1||value.maker.toLowerCase()!==quote.depositWallet.toLowerCase()||value.tokenId.toString()!==order.tokenId
      ||value.builder.toLowerCase()!==order.builder.toLowerCase()||value.metadata.toLowerCase()!==order.metadata.toLowerCase()
      ||value.makerAmountFilled<=0n||value.takerAmountFilled<=0n||value.takerAmountFilled<value.makerAmountFilled*BigInt(order.takerAmount)/BigInt(order.makerAmount))throw new Error('Receipt changed exact SELL semantics');
    const builder=value.takerAmountFilled*bps/10000n;
    if(value.fee<builder||value.fee>=value.takerAmountFilled)throw new Error('Actual SELL fees do not reconcile');
    result.push({id:`137:${transactionHash.toLowerCase()}:${log.logIndex}`,positionId:order.tokenId,quantityUnits:value.makerAmountFilled.toString(),
      grossReceiveUnits:value.takerAmountFilled.toString(),platformFeeUnits:(value.fee-builder).toString(),builderFeeUnits:builder.toString(),
      netReceiveUnits:(value.takerAmountFilled-value.fee).toString(),transactionHash});
  }
  if(result.length)assertReceiptPositionTransfers({exchange:prepared.typedData.domain.verifyingContract,wallet:quote.depositWallet,
    tokenId:order.tokenId,side:'SELL',quantity:result.reduce((sum,fill)=>sum+BigInt(fill.quantityUnits),0n),logs});
  return result;
}
export function reconcileSellFills(record:SellRecord,raw:unknown){
  const fills=z.array(sellFillSchema).max(1000).parse(raw),quote=record.payload.challenge.quote;
  const old=z.array(sellFillSchema).parse(record.result.fills??[]);
  if(new Set(fills.map((fill)=>fill.id)).size!==fills.length)throw new Error('Duplicate SELL fill');
  for(const previous of old)if(!fills.some((fill)=>fill.id===previous.id&&JSON.stringify(fill)===JSON.stringify(previous)))throw new Error('Confirmed SELL fills cannot disappear');
  let size=0n,net=0n,platform=0n,builder=0n;
  for(const fill of fills){
    if(fill.positionId!==record.payload.prepared.typedData.message.contents.tokenId||BigInt(fill.quantityUnits)<=0n
      ||BigInt(fill.grossReceiveUnits)!==BigInt(fill.netReceiveUnits)+BigInt(fill.platformFeeUnits)+BigInt(fill.builderFeeUnits))throw new Error('SELL fill economics differ');
    size+=BigInt(fill.quantityUnits);net+=BigInt(fill.netReceiveUnits);platform+=BigInt(fill.platformFeeUnits);builder+=BigInt(fill.builderFeeUnits);
  }
  if(size>BigInt(quote.sizeUnits)||platform>BigInt(quote.venueFeeUnits)||builder>BigInt(quote.builderFeeUnits)
    ||net<BigInt(quote.netReceiveUnits)*size/BigInt(quote.sizeUnits))throw new Error('SELL receipt exceeds reviewed size/fees or falls below minimum proceeds');
  const state=size===BigInt(quote.sizeUnits)?'filled':size>0n?'partially_filled':record.state==='submitted'?'submitted':'unknown';
  return {state,result:{...record.result,fills,balanceCredited:false,mayResubmit:false}} as const;
}
/** Read-only Data API candidate scan + exact original SELL receipt recovery.
 * Missing feed rows/expired RFQs never authorize another sale or release a hold.
 */
export async function runNodeSellRecovery(db:SupabaseClient,limit:number){
  const {data,error}=await db.rpc('gambo_lease_sell_recovery',{p_limit:limit});if(error)throw new Error('SELL recovery leases unavailable');
  const rows=z.array(z.unknown()).max(limit).parse(data??[]),policy=createFinancialPolicy(db),client=createPublicClient();
  for(const raw of rows){
    const row=z.object({recovery_lease:z.uuid(),recovery_attempts:z.number().int().min(1).max(8)}).parse(raw),record=sellRecord(raw);
    let outcome=reconcileSellFills(record,record.result.fills??[]);
    try{
      const fact=await policy.assess({id:record.owner_id},'read');
      if(!fact.purposes.includes('read_execution')||!fact.feePolicy||fact.feePolicy.sourceRef!==record.payload.prepared.feePolicyRef)throw new Error('Verified read/fee assessment required');
      const signal=AbortSignal.timeout(8000),quote=record.payload.challenge.quote,ids=new Set<string>();
      if(record.payload.prepared.route==='clob'){
        let pages=0;
        for await(const page of client.listTrades({user:quote.depositWallet,takerOnly:false,filterType:TradeFilterType.Tokens,filterAmount:0,pageSize:100},{retries:0,timeout:5000,signal})){
          for(const item of page.items){if(item.wallet.toLowerCase()!==quote.depositWallet.toLowerCase())throw new Error('Foreign SELL activity');
            if(item.assetId===record.payload.prepared.typedData.message.contents.tokenId&&item.side==='SELL')ids.add(item.transactionHash);}
          if(++pages>=2||ids.size>=8)break;
        }
      }else{
        let pages=0;
        for await(const page of client.listComboActivity({user:quote.depositWallet,pageSize:100},{retries:0,timeout:5000,signal})){
          for(const item of page.items){if(item.wallet.toLowerCase()!==quote.depositWallet.toLowerCase())throw new Error('Foreign Combo SELL activity');
            if(item.positionId===record.payload.prepared.typedData.message.contents.tokenId)ids.add(item.transactionHash);}
          if(++pages>=2||ids.size>=8)break;
        }
      }
      const cumulative=new Map(z.array(sellFillSchema).parse(record.result.fills??[]).map((fill)=>[fill.id,fill]));
      for(const transactionHash of [...ids].slice(0,8)){
        const receipt=await readCanonicalOrderReceipt({transactionHash,minimumConfirmations:fact.minimumConfirmations,signal});
        if(receipt)for(const fill of decodeConfirmedSellFills(record,transactionHash,receipt.logs)){
          const previous=cumulative.get(fill.id);if(previous&&JSON.stringify(previous)!==JSON.stringify(fill))throw new Error('SELL fill changed');cumulative.set(fill.id,fill);
        }
      }
      outcome=reconcileSellFills(record,[...cumulative.values()]);
    }catch{/* Keep original operation/confirmed receipts; no new signing or POST. */}
    const saved=await db.rpc('gambo_reconcile_sell',{p_id:record.id,p_owner:record.owner_id,p_lease:row.recovery_lease,p_state:outcome.state,p_result:outcome.result});
    if(saved.error||saved.data!==true)throw new Error('SELL recovery write unconfirmed');
  }
  return rows.length;
}
