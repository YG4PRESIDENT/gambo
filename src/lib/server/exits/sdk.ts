import 'server-only';
import { AssetType,OrderSide,OrderType,type ComboQuote,type SignedOrder } from '@polymarket/client';
import { fetchOrderBook,fetchTokenReferences,updateBalanceAllowance,prepareMarketOrder,postOrder } from '@polymarket/client/actions';
import { concatHex,hashStruct,stringToHex,toHex,verifyTypedData,type TypedData } from 'viem';
import { assertExitTerms,exitQuoteSchema,type ExitQuote } from '@gambo/core/exits';
import type { OwnedPosition } from '@gambo/core/portfolio';
import { formatUnits,parseUnits,positiveUnitsSchema } from '@gambo/core/money';
import { ORDER_TYPE,signatureSchema } from '@gambo/core/signing';
import { sellTypedDataSchema,type SellTypedData } from '@gambo/core/sell-signing';
import { ApiError } from '../api-v1';
import type { FinancialAssessment } from '../security/financial-policy';
import { readBuilderBps,readExplicitFees,attributedBuilderFee } from '../trading/node-quotes';
import { assertOrderProtocol, type SDKSession } from '../trading/sdk-signing';
import { protocolConditionMatches,protocolExchange,tradingIdMatchesProtocol } from '@gambo/core/markets';
import { canonicalComboPositions } from '../trading/combos/positions';

export type PreparedSell={typedData:SellTypedData;route:'clob'|'combo';orderType:'FOK'|'RFQ';builderBps:string;feePolicyRef:string;sponsorshipApprovalId:string;venueRate?:string;venueExponent?:number;rfqId?:string;rfqQuoteId?:string};
const SCALE=1000000n,ceil=(a:bigint,b:bigint)=>(a+b-1n)/b;
const invalid=(message:string):never=>{throw new ApiError(503,'SELL_QUOTE_UNAVAILABLE',message);};
/** Pure conservative caps, at every permitted execution price >= the limit. */
export function sellFeeCaps(size:bigint,minimum:bigint,tick:bigint,rate:bigint,exponent:number,builderBps:bigint){
  if(size<=0n||tick<=0n||minimum<tick||minimum>=SCALE||rate<0n||rate>SCALE||!Number.isInteger(exponent)||exponent<0||exponent>8||builderBps<0n||builderBps>100n)throw new Error('Unsupported SELL fee inputs');
  let platform=0n,builder=0n;
  for(let p=minimum;p<=SCALE-tick;p+=tick){
    const platformAt=ceil(size*rate*(p*(SCALE-p))**BigInt(exponent),SCALE**BigInt(2*exponent+1));
    const builderAt=(size*p/SCALE)*builderBps/10000n;
    if(platformAt>platform)platform=platformAt;if(builderAt>builder)builder=builderAt;
  }
  return {platform,builder};
}
export async function createSDKSellQuote(input:{session:SDKSession;position:OwnedPosition;sizeUnits:string;ownerEoa:string;builderCode:string;
  assessment:FinancialAssessment;comboLegs?:string[];now?:()=>number}):Promise<{quote:ExitQuote;prepared:PreparedSell}>{
  const {session,position,assessment}=input,clock=input.now??Date.now;
  const size=BigInt(positiveUnitsSchema.parse(input.sizeUnits));
  if(!assessment.feePolicy||!assessment.sponsorshipApprovalId||!assessment.purposes.includes('sell'))return invalid('A verified CLOSE fee/sponsorship policy is required.');
  if(position.availableUnits===null||size>BigInt(position.availableUnits)||position.resolution.state==='resolved')return invalid('Fresh unreserved owned units are required.');
  const assetId=position.asset.kind==='combo'?position.asset.positionId:position.asset.tokenId;
  const refs=await fetchTokenReferences(session.client,{assetIds:[assetId]},{retries:0,timeout:8000});
  const ref=refs[0],version=ref?.module==='v1_ctf'?'v1':'v2';
  if(refs.length!==1||!ref||ref.assetId!==assetId||(ref.module==='combo')!==(position.asset.kind==='combo')
    ||(position.asset.kind==='clob'&&!protocolConditionMatches(ref.conditionId,position.asset.conditionId,version)
      &&!(version==='v2'&&ref.structuralConditionId&&protocolConditionMatches(ref.structuralConditionId,position.asset.conditionId,version))))return invalid('Exact owned asset protocol metadata is unavailable.');
  if(!tradingIdMatchesProtocol(assetId,version))return invalid('Owned asset namespace conflicts with provider protocol metadata.');
  const bps=await readBuilderBps(session.client,input.builderCode);
  let venueRate:string|undefined,venueExponent:number|undefined;
  let negRisk=false;
  let typedData:SellTypedData,route:PreparedSell['route'],expiry:number,gross:bigint,platform:bigint,builder:bigint,rfq:ComboQuote|undefined;
  if(position.asset.kind==='combo'){
    const canonical=canonicalComboPositions(input.comboLegs??[]);
    if(canonical.positionIds[0]!==position.asset.positionId)return invalid('Original Combo YES legs do not match the owned asset.');
    const response=await session.client.requestComboQuote({direction:OrderSide.SELL,legPositionIds:canonical.legPositionIds,size:formatUnits(size)});
    if(!response.quote)return invalid('No executable SELL RFQ was returned; nothing was substituted.');
    rfq=response.quote;
    if(rfq.direction!==OrderSide.SELL||rfq.positionId!==position.asset.positionId||rfq.builderCode.toLowerCase()!==input.builderCode.toLowerCase()
      ||parseUnits(rfq.makerAmount)!==size||parseUnits(rfq.totalRequired)!==size)return invalid('SELL RFQ changed exact shares, asset or builder attribution.');
    gross=parseUnits(rfq.takerAmount);builder=attributedBuilderFee(gross,bps,assessment);
    const total=gross-parseUnits(rfq.netReceive);
    if(total<builder)return invalid('Actual SELL RFQ fees do not reconcile.');platform=total-builder;expiry=Math.min(rfq.expiresAt,assessment.expiresAt);route='combo';
    if(!session.sellCaptured)return invalid('Purpose-specific SELL preparation is unavailable.');
    session.sellCaptured();
    try{await session.client.acceptComboQuote(rfq);}catch{
      const captured=session.sellCaptured();if(!captured)return invalid('SELL RFQ stopped before an exact signing handoff.');typedData=captured;
    }
    if(!typedData!)return invalid('SDK unexpectedly accepted a SELL without the client signature.');
  }else{
    const book=await fetchOrderBook(session.client,{assetId:position.asset.tokenId},{retries:0,timeout:8000});
    const explicit=await readExplicitFees(session.client,book.conditionId,input.builderCode);
    if(book.assetId!==assetId||book.negRisk!==explicit.market.nr)return invalid('SELL asset and risk metadata do not reconcile.');
    negRisk=book.negRisk;
    venueRate=String(explicit.market.fd.r);venueExponent=explicit.market.fd.e;
    const tick=parseUnits(String(book.tickSize)),minimum=parseUnits(book.minOrderSize),timestamp=Number(book.timestamp);
    if(book.conditionId.toLowerCase()!==ref.conditionId.toLowerCase()||!Number.isSafeInteger(timestamp)||timestamp>clock()||clock()-timestamp>15000
      ||!['0.1','0.01','0.005','0.0025','0.001','0.0001'].includes(String(book.tickSize))||size<minimum||book.bids.length>20000)return invalid('Fresh exact full-size SELL depth is unavailable.');
    const levels=book.bids.map((row)=>({price:parseUnits(row.price),size:parseUnits(row.size)})).sort((a,b)=>a.price>b.price?-1:a.price<b.price?1:0);
    let remaining=size,limit=0n;
    for(let index=0;index<levels.length;index++){
      const level=levels[index]!;
      if(level.price<tick||level.price>SCALE-tick||level.price%tick!==0n||level.size<=0n||(index&&levels[index-1]!.price===level.price))return invalid('Invalid SELL bid depth.');
      if(remaining>0n){const taken=remaining<level.size?remaining:level.size;remaining-=taken;limit=level.price;}
    }
    if(remaining||!limit)return invalid('Insufficient liquidity for the requested full sale; size was not reduced.');
    const workflow=await prepareMarketOrder(session.client,{assetId:position.asset.tokenId,side:OrderSide.SELL,shares:formatUnits(size),minPrice:formatUnits(limit),builderCode:input.builderCode,orderType:OrderType.FOK});
    try{const step=await workflow.next();if(step.done||step.value.kind!=='signOrder')return invalid('Unexpected SELL signing workflow.');
      typedData=sellTypedDataSchema.parse(JSON.parse(JSON.stringify(step.value.payload,(_key,value)=>typeof value==='bigint'?value.toString():value)));
    }finally{await workflow.return(undefined as never);}
    gross=BigInt(typedData.message.contents.takerAmount);
    if(gross!==size*limit/SCALE)return invalid('SDK SELL gross proceeds changed.');
    const caps=sellFeeCaps(size,limit,tick,parseUnits(String(explicit.market.fd.r)),explicit.market.fd.e,bps);platform=caps.platform;builder=caps.builder;
    expiry=Math.min(timestamp+15000,assessment.expiresAt);route='clob';
  }
  assertOrderProtocol(typedData!,assetId,{version,negRisk});
  // Explicit ledger-specific L2 cache refresh/read; never use CTF cache for a V2 Single.
  const allowance=await updateBalanceAllowance(session.client,{assetId,assetType:version==='v2'?AssetType.CONDITIONAL_V2:AssetType.CONDITIONAL});
  const exchange=protocolExchange(version,negRisk).exchange;
  const approved=Object.entries(allowance.allowances).find(([address])=>address.toLowerCase()===exchange)?.[1];
  if(approved===undefined||BigInt(approved)<size||BigInt(allowance.balance)<size)return invalid('Fresh matching-ledger balance and exchange allowance are required.');
  const order=typedData!.message.contents;
  if(order.makerAmount!==size.toString()||order.takerAmount!==gross!.toString()||order.builder.toLowerCase()!==input.builderCode.toLowerCase()
    ||order.maker.toLowerCase()!==position.depositWallet.toLowerCase()||order.tokenId!==(position.asset.kind==='combo'?position.asset.positionId:position.asset.tokenId))return invalid('SDK SELL differs from the exact reviewed position, units or proceeds.');
  if(gross!<=platform!+builder!||expiry!<=clock())return invalid('Positive net proceeds and a live quote are required.');
  const quote=exitQuoteSchema.parse({id:crypto.randomUUID(),purpose:'sell_owned_position',ownerId:position.ownerId,walletId:position.walletId,depositWallet:position.depositWallet,
    positionKey:position.key,asset:position.asset,mode:position.mode,draftRevisionId:position.draftRevisionId,route:route! ==='combo'?'combo_sell_rfq':'clob_sell',sizeUnits:size.toString(),
    grossReceiveUnits:gross!.toString(),venueFeeUnits:platform!.toString(),builderFeeUnits:builder!.toString(),netReceiveUnits:(gross!-platform!-builder!).toString(),
    maxDebitUnits:'0',gasSponsored:true,issuedAt:new Date(clock()).toISOString(),expiresAt:new Date(expiry!).toISOString(),balanceObservedAt:position.observedAt,
    liquidity:'quoted_not_guaranteed',feeTerms:route! ==='combo'?'exact':'caps'});
  assertExitTerms(quote,position,position.ownerId,clock());
  return {quote,prepared:{typedData:typedData!,route:route!,orderType:route! ==='combo'?'RFQ':'FOK',builderBps:bps.toString(),feePolicyRef:assessment.feePolicy.sourceRef,sponsorshipApprovalId:assessment.sponsorshipApprovalId,
    ...(venueRate!==undefined?{venueRate,venueExponent}:{}),
    ...(rfq?{rfqId:rfq.rfqId,rfqQuoteId:rfq.quoteId}:{})}};
}
export async function verifySellSignature(data:SellTypedData,signature:string,owner:string){
  try{return await verifyTypedData<TypedData,string>({...data,domain:{...data.domain,verifyingContract:data.domain.verifyingContract as `0x${string}`},address:owner as `0x${string}`,signature:signatureSchema.parse(signature) as `0x${string}`});}catch{return false;}
}
export function materializeSell(prepared:PreparedSell,signature:string):SignedOrder{
  const data=sellTypedDataSchema.parse(prepared.typedData),raw=signatureSchema.parse(signature) as `0x${string}`;
  const domain=hashStruct({data:data.domain,primaryType:'EIP712Domain',types:{EIP712Domain:data.types.EIP712Domain}});
  const contents=hashStruct({data:data.message.contents,primaryType:'Order',types:{Order:data.types.Order}});
  const wrapped=concatHex([raw,domain,contents,stringToHex(ORDER_TYPE),toHex(ORDER_TYPE.length,{size:2})]);
  return {...data.message.contents,side:OrderSide.SELL,orderType:OrderType.FOK,expiration:0,signature:wrapped} as SignedOrder;
}
export async function submitClobSell(session:SDKSession,prepared:PreparedSell,signature:string){
  if(prepared.route!=='clob')throw new Error('CLOB SELL route required');
  return postOrder(session.client)(materializeSell(prepared,signature));
}
export function sellComboEnvelope(prepared:PreparedSell,signature:string){
  if(prepared.route!=='combo'||!prepared.rfqId||!prepared.rfqQuoteId)throw new Error('Original SELL RFQ required');
  const {salt,maker,signer,tokenId,makerAmount,takerAmount,signatureType,timestamp,metadata,builder,signature:wrapped}=materializeSell(prepared,signature);
  return {path:`/v1/builder/rfq/requests/${encodeURIComponent(prepared.rfqId)}/accept`,body:JSON.stringify({quote_id:prepared.rfqQuoteId,signed_order:{salt,maker,signer,tokenId,makerAmount,takerAmount,side:1,signatureType,timestamp,metadata,builder,signature:wrapped}})};
}
