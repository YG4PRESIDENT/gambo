import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SecureClient } from '@polymarket/client';
import { canonicalComboPositions } from './combos/positions';
import { fetchBuilderFeeRates } from '@polymarket/client/actions';
import { z } from '@gambo/core/validation';
import { parseUnits } from '@gambo/core/money';
import { isPhaseOneCompetition } from '@gambo/core/markets';
import { ApiError } from '../api-v1';
import { getCatalogEvent } from '../markets/catalog';
import { createFinancialPolicy, type FinancialAssessment } from '../security/financial-policy';
import { createComboQuote, createSDKComboRequestPort, type ComboUnderlyingLeg } from './combos';
import { createSDKSingleQuoteDependencies, singleQuoteFactory, type QuoteRuntimePorts } from './quote-runtime';
import { createSDKSession, type SDKSession, type VenueCredentials } from './sdk-signing';
import type { QuoteCreationContext } from './quote-contract';
import { createBasketQuote } from './baskets';
import { createBasketSingleChild, type SingleQuoteDependencies } from './quotes';
import type { PreparedOrder } from './sdk-signing';

const feeWire = z.object({fd:z.object({r:z.number().min(0).max(1),e:z.number().int().min(0).max(8)}),nr:z.boolean()});
const builderWire=z.object({builder_maker_fee_rate_bps:z.number().int().min(0).max(50),builder_taker_fee_rate_bps:z.number().int().min(0).max(100)});
type ClobReader = SecureClient & { clob:{ get(path:string,options:{retries:number;timeout:number}):Promise<unknown> } };
export function nodeBuilderCredentials(env:NodeJS.ProcessEnv=process.env):VenueCredentials {
  const value=z.object({key:z.string().min(1),secret:z.string().min(1),passphrase:z.string().min(1)}).safeParse({
    key:env.POLY_BUILDER_API_KEY,secret:env.POLY_BUILDER_SECRET,passphrase:env.POLY_BUILDER_PASSPHRASE});
  if(!value.success)throw new ApiError(503,'BUILDER_SETUP_REQUIRED','Server-side builder credentials are required.');
  return value.data;
}
export async function readExplicitFees(client:SecureClient,conditionId:string,builderCode:string){
  const service=(client as ClobReader).clob;
  const [market,builder]=await Promise.all([
    service.get(`/clob-markets/${conditionId}`,{retries:0,timeout:8000}),
    service.get(`/fees/builder-fees/${builderCode}`,{retries:0,timeout:8000}),
  ]);
  return {market:feeWire.parse(market),builder:builderWire.parse(builder)};
}
export async function readBuilderBps(client:SecureClient,builderCode:string):Promise<bigint>{
  const raw=builderWire.parse(await (client as ClobReader).clob.get(`/fees/builder-fees/${builderCode}`,{retries:0,timeout:8000}));
  const normalized=await fetchBuilderFeeRates(client,{builderCode},{retries:0,timeout:8000});
  if(parseUnits(String(normalized.taker))!==BigInt(raw.builder_taker_fee_rate_bps)*100n)throw new ApiError(503,'BUILDER_FEE_CHANGED','Builder fee evidence changed.');
  return BigInt(raw.builder_taker_fee_rate_bps);
}
/** A policy-verified rule, not a guessed split from an aggregate RFQ fee. */
export function attributedBuilderFee(principal:bigint,bps:bigint,assessment:FinancialAssessment):bigint{
  if(!assessment.feePolicy || assessment.feePolicy.builderRounding!=='floor-bps-of-collateral')throw new ApiError(503,'FEE_POLICY_UNAVAILABLE','Verified builder fee calculation is required.');
  return principal*bps/10000n;
}
export function createNodeQuotePorts(db:SupabaseClient,options:{
  policy?:ReturnType<typeof createFinancialPolicy>; now?:()=>number;
  session?:(context:QuoteCreationContext)=>Promise<SDKSession>;
  loadEvent?:typeof getCatalogEvent;
}={}):QuoteRuntimePorts {
  const now=options.now??Date.now,policy=options.policy??createFinancialPolicy(db),loadEvent=options.loadEvent??getCatalogEvent;
  const session=options.session??((context)=>createSDKSession(context.wallet.ownerEoa,context.wallet.depositWallet,
    context.wallet.credentials,nodeBuilderCredentials(),{readOnly:true,allowRfqRequest:context.draft.input.mode==='combo'}));
  const assess=async(context:QuoteCreationContext)=>{
    const fact=await policy.assess(context.actor,'open');
    if(!fact.purposes.includes('buy'))throw new ApiError(403,'PURCHASE_NOT_PERMITTED','This assessment does not permit purchases.');
    if(!fact.feePolicy)throw new ApiError(503,'FEE_POLICY_UNAVAILABLE','Verified venue/builder fee calculation is required.');
    return fact;
  };
  const singleDependencies=async(context:QuoteCreationContext):Promise<SingleQuoteDependencies>=>{
        const fact=await assess(context),sdk=await session(context);
        return createSDKSingleQuoteDependencies(sdk,{loadEvent,now,
          async verifyEvidence({conditionId,builderCode,book,market,builder,now:observed}){
            const explicit=await readExplicitFees(sdk.client,conditionId,builderCode);
            const timestamp=Number(book.timestamp);
            const expiry=Math.min(timestamp+15000,fact.expiresAt);
            if(!Number.isSafeInteger(timestamp)||timestamp<=0||timestamp>observed||observed-timestamp>15000
              || expiry<=now() || explicit.market.nr!==market.negRisk || explicit.market.fd.r!==market.feeInfo.rate
              || explicit.market.fd.e!==market.feeInfo.exponent
              || parseUnits(String(builder.taker))!==BigInt(explicit.builder.builder_taker_fee_rate_bps)*100n){
              throw new ApiError(503,'SINGLE_EVIDENCE_UNAVAILABLE','Explicit fresh fee, rounding and depth evidence is unavailable.');
            }
            return {observedAt:new Date(timestamp).toISOString(),expiresAt:new Date(expiry).toISOString(),fees:{
              sourceRef:`${fact.feePolicy!.sourceRef}:${conditionId}:${book.hash}`,validUntil:new Date(fact.expiresAt).toISOString(),
              platformRate:String(explicit.market.fd.r),platformExponent:explicit.market.fd.e,
              builderTakerBps:String(explicit.builder.builder_taker_fee_rate_bps),rounding:fact.feePolicy!.rounding,
            }};
          },
        });
      };
  return {
    now,
    async authorizeOpen(request,actor){await policy.assessOpen(request,actor);},
    factories:{
      single:singleQuoteFactory(singleDependencies),
      async basket(context){
        return createBasketQuote(context,{
          now,assertOpenAllowed:async()=>{await assess(context);},
          // This is software capability only. Independent policy still gates prepare/claim.
          authorization:{async assertReady(){await assess(context);}},
          async quoteChild(ctx,child){
            const deps=await singleDependencies(ctx);
            let original:PreparedOrder|null=null;
            const result=await createBasketSingleChild(ctx,child,{...deps,async prepare(plan){
              if(original)throw new ApiError(409,'BASKET_ORIGINAL_ALREADY_CAPTURED','No replacement Basket envelope is permitted.');
              original=await deps.prepare(plan);return original;
            }});
            if(!original)throw new ApiError(503,'BASKET_ENVELOPE_MISSING','The original child envelope was not captured.');
            return {...result,prepared:original};
          },
          async persist(receipt){
            const {error}=await db.from('gambo_basket_quote_evidence').insert({quote_id:receipt.terms.quote.id,
              owner_id:context.actor.id,wallet_id:context.wallet.id,payload:receipt});
            if(error)throw new ApiError(503,'BASKET_EVIDENCE_UNAVAILABLE','Original Basket envelopes could not be stored. No order was placed.');
          },
        });
      },
      async combo(context){
        const fact=await assess(context),sdk=await session(context);
        const bps=await readBuilderBps(sdk.client,context.builderCode);
        const requestPort=createSDKComboRequestPort(async()=>sdk);
        return createComboQuote(context,{
          now,assertOpenAllowed:async()=>{await policy.assess(context.actor,'open');},
          acceptance:{async assertReady(){if(!sdk.client.credentials)throw new ApiError(503,'COMBO_ACCEPTANCE_UNAVAILABLE','Owned authenticated acceptance is required.');}},
          async resolveLegs(){
            const events=new Map<string,Awaited<ReturnType<typeof loadEvent>>>();
            const legs:ComboUnderlyingLeg[]=[];
            for(const leg of context.draft.input.legs){
              if(!events.has(leg.eventId))events.set(leg.eventId,await loadEvent(leg.eventId));
              const event=events.get(leg.eventId),market=event?.markets.find((row)=>row.id===leg.marketId),outcome=market?.outcomes.find((row)=>row.index===leg.outcomeIndex);
              if(!event||event.id!==leg.eventId||!isPhaseOneCompetition(event.competition)||!market||market.eventId!==event.id
                ||market.protocolVersion!=='v2'||!market.rules||market.clobStatus!=='open'||market.comboStatus!=='enabled'||!outcome?.comboPositionId){
                throw new ApiError(409,'COMBO_LEGS_UNAVAILABLE','Every exact original outcome must be Combo-enabled; nothing was substituted.');
              }
              legs.push({leg,label:`${event.title} · ${market.question} · ${outcome.label}`,competition:event.competition.toUpperCase() as ComboUnderlyingLeg['competition'],
                positionId:outcome.comboPositionId,comboEnabled:true});
            }
            return legs;
          },
          async assertCompatible(_context,legs){canonicalComboPositions(legs.map((leg)=>leg.positionId));},
          async request(ctx,request){
            const expected=canonicalComboPositions(request.leg_position_ids);
            const raw=await requestPort(ctx,request);
            const response=z.object({request:z.object({condition_id:z.string(),yes_position_id:z.string(),no_position_id:z.string()})}).safeParse(raw);
            if(response.success && (response.data.request.condition_id.toLowerCase()!==expected.conditionId.toLowerCase()
              ||response.data.request.yes_position_id!==expected.positionIds[0]||response.data.request.no_position_id!==expected.positionIds[1])){
              throw new ApiError(503,'COMBO_DERIVATION_MISMATCH','RFQ position differs from the exact canonical leg set.');
            }
            return raw;
          },
          async fees(_ctx,rfq){
            const total=BigInt(rfq.totalDebitUnits)-BigInt(rfq.principalUnits),builder=attributedBuilderFee(BigInt(rfq.principalUnits),bps,fact);
            if(total<builder)throw new ApiError(503,'COMBO_FEE_MISMATCH','Actual RFQ fees do not reconcile with the verified attributed builder fee.');
            return {rfqId:rfq.quote.rfqId,platformFeeUnits:(total-builder).toString(),builderFeeUnits:builder.toString(),
              proof:{builderTakerBps:bps.toString(),feePolicyRef:fact.feePolicy!.sourceRef}};
          },
          async persist(receipt){
            const {error}=await db.from('gambo_combo_quote_evidence').insert({quote_id:receipt.quoteId,owner_id:receipt.ownerId,wallet_id:receipt.walletId,payload:receipt});
            if(error)throw new ApiError(503,'COMBO_EVIDENCE_UNAVAILABLE','Original RFQ evidence could not be saved. No purchase was made.');
          },
        });
      },
    },
  };
}
