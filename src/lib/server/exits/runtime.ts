import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hashTypedData } from 'viem';
import { z } from '@gambo/core/validation';
import { exitQuoteSchema,exitQuoteRequestSchema } from '@gambo/core/exits';
import { sellChallengeSchema,sellTypedDataSchema,sellFillSchema,validateSellChallenge } from '@gambo/core/sell-signing';
import { signatureSchema } from '@gambo/core/signing';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import { createSDKSession,submitOriginalComboEnvelope } from '../trading/sdk-signing';
import { nodeBuilderCredentials,readBuilderBps,readExplicitFees } from '../trading/node-quotes';
import { loadReadyVenueWallet } from '../accounts/venue-wallet';
import { createFinancialPolicy } from '../security/financial-policy';
import { featureEnabled } from '../security/session-policy';
import { readNodeOwnedPosition } from '../portfolio/node-position';
import { createSDKSellQuote,submitClobSell,sellComboEnvelope,verifySellSignature } from './sdk';

export const preparedSellSchema=z.object({typedData:sellTypedDataSchema,route:z.enum(['clob','combo']),orderType:z.enum(['FOK','RFQ']),
  builderBps:z.string().regex(/^[0-9]{1,3}$/),feePolicyRef:z.string().min(1).max(300),sponsorshipApprovalId:z.string().min(1).max(300),
  venueRate:z.string().optional(),venueExponent:z.number().int().optional(),rfqId:z.string().min(1).max(200).optional(),rfqQuoteId:z.string().min(1).max(200).optional(),
}).strict().superRefine((value,ctx)=>{
  if((value.route==='clob' && value.orderType!=='FOK')||(value.route==='combo' && (value.orderType!=='RFQ'||!value.rfqId||!value.rfqQuoteId)))ctx.addIssue({code:'custom',message:'Original SELL envelope mismatch'});
});
const quotePayloadSchema=z.object({quote:exitQuoteSchema,prepared:preparedSellSchema,ownerEoa:z.string()}).strict();
const sellRecordSchema=z.object({id:z.uuid(),quote_id:z.uuid(),owner_id:z.uuid(),wallet_id:z.uuid(),payload:z.object({challenge:sellChallengeSchema,prepared:preparedSellSchema}).strict(),
  signing_digest:z.string(),recovery_attempts:z.number().int().min(0).max(8).default(0),state:z.enum(['awaiting_signature','submitting','submitted','unknown','partially_filled','filled','revoked']),result:z.record(z.string(),z.unknown())});
export type SellRecord=z.infer<typeof sellRecordSchema>;
export function sellOrderDigest(prepared:z.infer<typeof preparedSellSchema>):string{
  const {domain,types,message}=prepared.typedData;
  return hashTypedData({domain:{...domain,verifyingContract:domain.verifyingContract as `0x${string}`},types:{Order:types.Order},primaryType:'Order',message:message.contents});
}
export function sellRecord(raw:unknown):SellRecord{
  const value=sellRecordSchema.parse(raw),{challenge,prepared}=value.payload;
  validateSellChallenge(challenge,challenge.quote,challenge.ownerEoa,Date.parse(challenge.quote.issuedAt));
  if(value.id!==challenge.id||value.quote_id!==challenge.quote.id||value.owner_id!==challenge.ownerId||value.wallet_id!==challenge.walletId
    ||JSON.stringify(challenge.typedData)!==JSON.stringify(prepared.typedData)||value.signing_digest!==sellOrderDigest(prepared)
    ||(challenge.quote.route==='clob_sell')!==(prepared.route==='clob'))throw new ApiError(503,'SELL_JOURNAL_INTEGRITY','Original SELL ownership or terms require reconciliation.');
  return value;
}
export function sellOperationView(record:SellRecord){
  return {id:record.id,ownerId:record.owner_id,walletId:record.wallet_id,quoteId:record.quote_id,purpose:'sell_owned_position' as const,
    state:record.state,challenge:record.payload.challenge,providerRef:typeof record.result.providerRef==='string'?record.result.providerRef:null,
    fills:z.array(sellFillSchema).parse(record.result.fills??[]),
    recovery:['awaiting_signature','filled','revoked'].includes(record.state)?'not_needed':record.recovery_attempts>=8?'manual_review':'pending',
    mayResubmit:false as const,balanceCredited:false as const};
}
export const sellActionSchema=z.union([
  exitQuoteRequestSchema,
  z.object({action:z.literal('quote'),positionKey:z.string().min(1).max(100),sizeUnits:exitQuoteRequestSchema.shape.sizeUnits}).strict(),
  z.object({action:z.enum(['review','prepare']),quoteId:z.uuid()}).strict(),
  z.object({action:z.literal('execute'),operationId:z.uuid(),signature:signatureSchema}).strict(),
  z.object({action:z.literal('revoke'),operationId:z.uuid(),confirmRevokeUnused:z.literal(true)}).strict(),
]);
export function createNodeExitRuntime(_request:Request,auth:{actor:Actor;db:SupabaseClient}){
  const {actor,db}=auth,policy=createFinancialPolicy(db);
  async function get(id:string){
    const {data,error}=await db.from('gambo_sell_operations').select('*').eq('id',z.uuid().parse(id)).eq('owner_id',actor.id).maybeSingle();
    if(error)throw new ApiError(503,'SELL_STATUS_UNAVAILABLE','Keep the original SELL operation; status is unavailable.');
    if(!data)throw new ApiError(404,'SELL_NOT_FOUND','Original personal SELL not found.');return sellRecord(data);
  }
  async function closePolicy(){
    if(!featureEnabled('GAMBO_EXITS_ENABLED')&&process.env.EXITS_ENABLED!=='true')throw new ApiError(503,'EXITS_NOT_ENABLED','Cash-out execution is not enabled.');
    const fact=await policy.assess(actor,'close');
    if(!fact.purposes.includes('sell')||!fact.feePolicy||!fact.sponsorshipApprovalId)throw new ApiError(503,'SELL_POLICY_UNAVAILABLE','Verified purpose-specific CLOSE, fees and sponsorship are required.');
    return fact;
  }
  const session=async(wallet:Awaited<ReturnType<typeof loadReadyVenueWallet>>,prepare:boolean)=>createSDKSession(wallet.ownerEoa,wallet.depositWallet,wallet.credentials,nodeBuilderCredentials(),
    {readOnly:prepare,allowRfqRequest:prepare,allowSellPreparation:prepare});
  async function idle(walletId:string){
    const {data,error}=await db.rpc('gambo_wallet_has_pending',{p_owner:actor.id,p_wallet:walletId});
    if(error||data!==false)throw new ApiError(409,'WALLET_REQUIRES_RECONCILIATION','Reconcile the original pending wallet operation before another debit.');
  }
  return {
    async read(id:string){return sellOperationView(await get(id));},
    async act(raw:unknown):Promise<unknown>{
      const input=sellActionSchema.parse(raw);
      if('action' in input && input.action==='revoke'){
        await get(input.operationId);
        const result=await db.rpc('gambo_revoke_sell',{p_id:input.operationId,p_owner:actor.id});
        if(result.error||result.data!==true)throw new ApiError(409,'SELL_REVOCATION_UNCONFIRMED','This cannot cancel or reset a claimed/unknown SELL. Keep the original operation.');
        return sellOperationView(await get(input.operationId));
      }
      if('action' in input && input.action==='execute'){
        const original=await get(input.operationId);
        if(original.state!=='awaiting_signature')return sellOperationView(original);
        const fact=await closePolicy(),wallet=await loadReadyVenueWallet(db,actor.id,original.wallet_id),{challenge,prepared}=original.payload;
        validateSellChallenge(challenge,challenge.quote,wallet.ownerEoa);
        if(challenge.quote.depositWallet.toLowerCase()!==wallet.depositWallet.toLowerCase())throw new ApiError(409,'SELL_WALLET_CHANGED','Recover the original personal wallet; do not move this sale to a replacement.');
        if(!await verifySellSignature(challenge.typedData,input.signature,wallet.ownerEoa))throw new ApiError(403,'SELL_SIGNATURE_INVALID','The exact personal SELL signature is required.');
        if(prepared.feePolicyRef!==fact.feePolicy!.sourceRef||prepared.sponsorshipApprovalId!==fact.sponsorshipApprovalId)throw new ApiError(409,'SELL_FEES_CHANGED','Review the current SELL fee policy again.');
        const sdk=await session(wallet,false);
        if((await readBuilderBps(sdk.client,prepared.typedData.message.contents.builder)).toString()!==prepared.builderBps)throw new ApiError(409,'SELL_FEES_CHANGED','Builder fees changed. Request a fresh cash-out quote.');
        const position=await readNodeOwnedPosition(wallet,challenge.quote.positionKey,sdk.client);
        if(position.availableUnits===null||BigInt(position.availableUnits)<BigInt(challenge.quote.sizeUnits)||position.resolution.state==='resolved')throw new ApiError(409,'SELL_OWNED_UNITS_CHANGED','Fresh available units changed or require redemption.');
        if(position.asset.kind==='clob'){
          const fresh=await readExplicitFees(sdk.client,position.asset.conditionId,prepared.typedData.message.contents.builder);
          if(prepared.venueRate!==String(fresh.market.fd.r)||prepared.venueExponent!==fresh.market.fd.e)throw new ApiError(409,'SELL_FEES_CHANGED','Venue fees changed. Request a fresh quote.');
        }
        const claim=await db.rpc('gambo_claim_sell',{p_id:original.id,p_owner:actor.id});
        if(claim.error)throw new ApiError(503,'SELL_CLAIM_UNAVAILABLE','Submission was not confirmed. Keep the original operation.');
        if(claim.data!==true){const current=await get(original.id);if(current.state!=='awaiting_signature')return sellOperationView(current);
          throw new ApiError(409,'SELL_SUBMISSION_CONFLICT','Wallet operation or expiry conflicts. No replacement sale is permitted.');}
        let result:Record<string,unknown>,state:'submitted'|'unknown'='unknown';
        try{
          if(prepared.route==='clob'){
            const response=await submitClobSell(sdk,prepared,input.signature);
            if(!response.ok)throw new Error('Unconfirmed SELL response');
            result={providerRef:response.orderId,providerStatus:response.status};
          }else{
            const envelope=sellComboEnvelope(prepared,input.signature),response=await submitOriginalComboEnvelope(sdk,envelope.path,envelope.body);
            const ack=z.object({rfq_id:z.string(),status:z.string()}).parse(response);
            if(ack.rfq_id!==prepared.rfqId||!['ACCEPTED','AWAITING_MAKER_CONFIRMATION','REQUESTER_ACCEPTED','EXECUTING','MATCHED','FILLED','CONFIRMED','MINED','PENDING','RETRYING'].includes(ack.status))throw new Error('Unconfirmed original SELL RFQ');
            result={providerRef:prepared.rfqId,providerStatus:ack.status};
          }
          state='submitted';
        }catch{result={code:'SELL_REQUIRES_RECONCILIATION'};}
        const saved=await db.rpc('gambo_finish_sell',{p_id:original.id,p_owner:actor.id,p_state:state,p_result:result});
        if(saved.error)throw new ApiError(503,'SELL_REQUIRES_RECONCILIATION','The result is not confirmed. Never submit another copy.');
        return sellOperationView(await get(original.id));
      }
      if('action' in input && (input.action==='review'||input.action==='prepare')){
        const existing=await db.from('gambo_sell_operations').select('*').eq('quote_id',input.quoteId).eq('owner_id',actor.id).maybeSingle();
        if(existing.error)throw new ApiError(503,'SELL_STATUS_UNAVAILABLE','Original SELL status is unavailable.');
        if(existing.data){const previous=sellRecord(existing.data);if(previous.state!=='awaiting_signature')return sellOperationView(previous);
          return {intent:{id:previous.id,state:'awaiting_exit_signature',review:{purpose:'sell_owned_position',quote:previous.payload.challenge.quote}},...sellOperationView(previous)};}
        await closePolicy();
        const {data,error}=await db.from('gambo_sell_quotes').select('*').eq('id',input.quoteId).eq('owner_id',actor.id).maybeSingle();
        if(error||!data)throw new ApiError(404,'SELL_QUOTE_NOT_FOUND','Request an owned cash-out quote first.');
        const payload=quotePayloadSchema.parse(data.payload),wallet=await loadReadyVenueWallet(db,actor.id,data.wallet_id);
        if(payload.ownerEoa.toLowerCase()!==wallet.ownerEoa.toLowerCase()||payload.quote.depositWallet.toLowerCase()!==wallet.depositWallet.toLowerCase())throw new ApiError(409,'SELL_WALLET_CHANGED','The original quote belongs to another wallet or signer.');
        const challenge=validateSellChallenge({id:crypto.randomUUID(),ownerId:actor.id,walletId:wallet.id,purpose:'sell_owned_position',ownerEoa:wallet.ownerEoa,
          quote:payload.quote,typedData:payload.prepared.typedData},payload.quote,wallet.ownerEoa);
        const inserted=await db.from('gambo_sell_operations').insert({id:challenge.id,quote_id:payload.quote.id,owner_id:actor.id,wallet_id:wallet.id,
          payload:{challenge,prepared:payload.prepared},signing_digest:sellOrderDigest(payload.prepared),expires_at:payload.quote.expiresAt}).select('*').single();
        let record:SellRecord;
        if(inserted.error?.code==='23505'){
          const original=await db.from('gambo_sell_operations').select('*').eq('quote_id',input.quoteId).eq('owner_id',actor.id).single();
          if(original.error)throw new ApiError(503,'SELL_STATUS_UNAVAILABLE','Keep the original SELL identity.');record=sellRecord(original.data);
        }else{if(inserted.error)throw new ApiError(503,'SELL_STORAGE_UNAVAILABLE','Signing terms could not be saved. No sale was submitted.');record=sellRecord(inserted.data);}
        if(record.state!=='awaiting_signature')return sellOperationView(record);
        return {intent:{id:record.id,state:'awaiting_exit_signature',review:{purpose:'sell_owned_position',quote:record.payload.challenge.quote}},...sellOperationView(record)};
      }
      if(!('positionKey' in input))throw new ApiError(400,'INVALID_SELL_ACTION','Choose a purpose-specific cash-out action.');
      const fact=await closePolicy(),wallet=await loadReadyVenueWallet(db,actor.id);await idle(wallet.id);
      const sdk=await session(wallet,true),position=await readNodeOwnedPosition(wallet,input.positionKey,sdk.client);
      let comboLegs:string[]|undefined;
      if(position.asset.kind==='combo'){
        const original=await db.from('gambo_combo_quote_evidence').select('payload').eq('owner_id',actor.id).eq('wallet_id',wallet.id)
          .eq('payload->execution->plan->quote->>positionId',position.asset.positionId).order('created_at',{ascending:false}).limit(1).maybeSingle();
        if(original.error||!original.data)throw new ApiError(409,'ORIGINAL_COMBO_LEGS_REQUIRED','Original independently verified Combo leg evidence is required; no synthetic inverse or basket sale.');
        comboLegs=z.object({underlyingLegs:z.array(z.object({positionId:z.string()})).min(2).max(10)}).parse(original.data.payload).underlyingLegs.map((leg)=>leg.positionId);
      }
      const builderCode=process.env.POLY_BUILDER_CODE??'';
      if(!/^0x[0-9a-fA-F]{64}$/.test(builderCode)||/^0x0{64}$/.test(builderCode))throw new ApiError(503,'BUILDER_SETUP_REQUIRED','Registered attributed builder code required.');
      const produced=await createSDKSellQuote({session:sdk,position,sizeUnits:input.sizeUnits,ownerEoa:wallet.ownerEoa,builderCode,assessment:fact,comboLegs});
      const stored=await db.from('gambo_sell_quotes').insert({id:produced.quote.id,owner_id:actor.id,wallet_id:wallet.id,payload:{...produced,ownerEoa:wallet.ownerEoa},expires_at:produced.quote.expiresAt});
      if(stored.error)throw new ApiError(503,'SELL_STORAGE_UNAVAILABLE','Cash-out terms could not be saved. No sale was submitted.');
      return {quote:produced.quote};
    },
  };
}
