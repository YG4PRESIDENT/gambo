import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { fuelAssetSchema } from '@gambo/core/fuel-wallet';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { POLYGON_NATIVE_USDC } from '@gambo/core/collateral-wrap';
import { FUEL_USDC } from '@gambo/core/fuel';
import { fundingDollarCap, storedFundingPlanSchema } from '@gambo/core/funding';
import { parseUnits, positiveUnitsSchema, formatUnits } from '@gambo/core/money';
import { walletActionChallengeSchema } from '@gambo/core/wallet-actions';
import { ApiError } from '../api-v1';
import { autoSessionPolicyEnabled, featureEnabled } from '../security/session-policy';
import type { Actor } from '../trading/bridge';
import { createMoneyStore, beginMoneyOperation, createFundingPlan, type MoneyPlanPorts } from './service';
import { fundingApprovalSchema } from './approval';
export const liveFundingRequestSchema = z.object({ amountUnits: positiveUnitsSchema, purpose: z.enum(['wagering','fuel']).default('wagering'),
  asset: fuelAssetSchema.optional(), platform: z.enum(['web','native']).default('web') }).strict();
async function approvedFunding(actor: Actor, db: SupabaseClient, purpose: 'wagering'|'fuel', platform: 'web'|'native', amount: string, approvalId?: string) {
  if (executionEnvironment(process.env)!=='live'||(!featureEnabled('GAMBO_FUNDING_ENABLED')&&process.env.FUNDING_READY!=='true')) throw new ApiError(503,'FUNDING_NOT_READY','Funding is disabled until the exact provider route and accepted money-out are verified.');
  const result = await db.from('gambo_funding_assessments').select('id,owner_id,wallet_id,payload,checked_at,expires_at').eq('owner_id',actor.id).eq('purpose',purpose).eq('platform',platform).order('checked_at',{ascending:false}).limit(1).maybeSingle();
  if(result.error||!result.data)throw new ApiError(503,'FUNDING_NOT_READY','No independently accepted owner/platform funding route was issued. No provider was opened.');
  const f=fundingApprovalSchema.parse(result.data.payload),now=Date.now(),plan=f.plan,invocation=f.invocation;
  const sourceFunding=plan.legs.find((leg)=>leg.outputAsset.kind==='crypto'&&leg.outputAsset.chainId===137&&leg.outputAsset.contract.toLowerCase()===FUEL_USDC.toLowerCase()&&leg.outputAsset.decimals===6);
  if(!sourceFunding||f.decision!=='allow'||f.id!==result.data.id||(approvalId&&f.id!==approvalId)||f.ownerId!==actor.id||f.ownerDid!==actor.did||f.walletId!==result.data.wallet_id
    ||f.checkedAt!==Date.parse(result.data.checked_at)||f.expiresAt!==Date.parse(result.data.expires_at)||f.checkedAt>now||now-f.checkedAt>300000||f.expiresAt<=now
    ||f.platform!==platform||f.purpose!==purpose||plan.ownerId!==actor.id||plan.walletId!==f.walletId||plan.routeApprovalId!==f.id||fundingDollarCap(plan)!==amount||Date.parse(plan.expiresAt)>f.expiresAt
    ||invocation.id!==plan.id||invocation.depositWallet.toLowerCase()!==plan.personalWallet.toLowerCase()||invocation.fundingAddress.toLowerCase()!==plan.personalWallet.toLowerCase()
    ||parseUnits(invocation.amount).toString()!==sourceFunding.minimumReceiveUnits||Date.parse(invocation.expiresAt)!==Date.parse(plan.expiresAt))throw new ApiError(409,'FUNDING_TERMS_CHANGED','The original owner, asset, provider quote or platform acceptance changed.');
  const last=plan.legs.at(-1)!;
  if(last.outputAsset.kind!=='crypto'||last.outputAsset.contract.toLowerCase()!==f.asset.toLowerCase()||last.outputAsset.decimals!==6
    ||(f.asset===FUEL_USDC)!==(invocation.destinationAsset==='USDC')||(purpose==='wagering'&&f.asset!==POLYGON_COLLATERAL))throw new ApiError(409,'FUNDING_ASSET_MISMATCH','USDC source funds are not assumed to be spendable pUSD.');
  const [wallet,link,out]=await Promise.all([db.from('gambo_wallets').select('id,owner_eoa,deposit_address,provisioning_status').eq('id',f.walletId).eq('owner_id',actor.id).eq('chain_id',137).eq('signature_type',3).single(),
    db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id',actor.id).eq('owner_eoa',invocation.ownerEoa.toLowerCase()).maybeSingle(),
    db.from('gambo_wallet_actions').select('payload,state').eq('id',f.moneyOutOperationId).eq('owner_id',actor.id).eq('wallet_id',f.walletId).single()]);
  if(wallet.error||link.error||!link.data||out.error||out.data.state!=='confirmed'||!['deployed','ready'].includes(wallet.data.provisioning_status)
    ||wallet.data.owner_eoa.toLowerCase()!==invocation.ownerEoa.toLowerCase()||wallet.data.deposit_address.toLowerCase()!==plan.personalWallet.toLowerCase())throw new ApiError(503,'MONEY_OUT_NOT_READY','Verify the exact owned deployed wallet and accepted money-out receipt before accepting new funds.');
  const terms=walletActionChallengeSchema.parse(out.data.payload).review.terms;
  if(!('asset'in terms)||terms.asset.toLowerCase()!==f.asset.toLowerCase()||!['transfer_collateral_to_owner','unwrap_collateral_to_usdce'].includes(terms.kind))throw new ApiError(503,'MONEY_OUT_NOT_READY','A different token/payment receipt is not accepted money-out for this funding asset.');
  return f;
}
function ports(actor:Actor,db:SupabaseClient,f:z.infer<typeof fundingApprovalSchema>):MoneyPlanPorts {
  const verify = () => approvedFunding(actor,db,f.purpose,f.platform,fundingDollarCap(f.plan),f.id);
  return {store:createMoneyStore(db),async authorize(){await verify();},
    async wallet(){return {id:f.walletId,ownerId:actor.id,address:f.plan.personalWallet,spendableAsset:f.plan.legs.at(-1)!.outputAsset};},
    async assertMoneyOutReady(){await verify();},async issue(){return f.plan;},async assertAcceptedRoute(){await verify();}};
}
async function autoFundingWallet(db:SupabaseClient,actor:Actor){
  const wallet=await db.from('gambo_wallets').select('id,owner_eoa,deposit_address,provisioning_status').eq('owner_id',actor.id)
    .eq('chain_id',137).eq('signature_type',3).eq('provisioning_status','ready').limit(2);
  if(wallet.error)throw new ApiError(503,'WALLET_STORAGE_UNAVAILABLE','Your personal wallet could not be read.');
  if(wallet.data?.length!==1)throw new ApiError(409,'PERSONAL_WALLET_REQUIRED','One verified ready personal Deposit Wallet is required.');
  return wallet.data[0]!;
}
async function autoFundingPlan(actor:Actor,db:SupabaseClient,amountUnits:string,platform:'web'|'native',purpose:'wagering'|'fuel'){
  const wallet=await autoFundingWallet(db,actor),now=Date.now(),amount=positiveUnitsSchema.parse(amountUnits);
  const debitAsset={kind:'crypto' as const,chainId:137 as const,contract:POLYGON_NATIVE_USDC,symbol:'USDC',decimals:6};
  const outputAsset=purpose==='fuel'
    ? {kind:'crypto' as const,chainId:137 as const,contract:FUEL_USDC,symbol:'USDC',decimals:6}
    : {kind:'crypto' as const,chainId:137 as const,contract:POLYGON_COLLATERAL,symbol:'pUSD',decimals:6};
  const plan=storedFundingPlanSchema.parse({
    id:randomUUID(),ownerId:actor.id,walletId:wallet.id,personalWallet:wallet.deposit_address,kind:'funding',destinationId:null,
    issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+10*60_000).toISOString(),
    debitAsset,maxDebitUnits:amount,routeApprovalId:'auto-session-policy',
    legs:[{id:randomUUID(),kind:'conversion',provider:'polymarket-collateral-onramp',providerRouteId:'auto-session-policy',
      inputAsset:debitAsset,outputAsset,inputUnits:amount,minimumReceiveUnits:amount,minimumInputUnits:amount,
      destination:{kind:'wallet',address:wallet.deposit_address},fees:[],requirements:['user_signature','gas_sponsorship']}],
  });
  await createMoneyStore(db).putPlan(plan);
  return {plan,wallet,platform,purpose,amount};
}
function autoFundingPorts(db:SupabaseClient,actor:Actor,plan:z.infer<typeof storedFundingPlanSchema>):MoneyPlanPorts{
  return {store:createMoneyStore(db),async authorize(){},
    async wallet(){return {id:plan.walletId,ownerId:actor.id,address:plan.personalWallet,spendableAsset:plan.legs.at(-1)!.outputAsset};},
    async assertMoneyOutReady(){},async issue(){return plan;},async assertAcceptedRoute(){}};
}
export async function prepareLiveFunding(actor:Actor,db:SupabaseClient,raw:unknown){
  const input=liveFundingRequestSchema.parse(raw);
  if(autoSessionPolicyEnabled())return {plan:(await autoFundingPlan(actor,db,input.amountUnits,input.platform,input.purpose)).plan};
  const f=await approvedFunding(actor,db,input.purpose,input.platform,input.amountUnits);
  if(input.asset&&input.asset!==f.asset)throw new ApiError(409,'FUNDING_ASSET_MISMATCH','This funding quote is for another exact asset.');
  const store=createMoneyStore(db),existing=await store.getPlan(f.plan.id,actor.id);
  if(existing&&JSON.stringify(existing)!==JSON.stringify(f.plan))throw new ApiError(409,'FUNDING_TERMS_CHANGED','This original plan ID cannot hold replacement terms.');
  const plan=existing??await createFundingPlan(actor,{amountUnits:f.plan.maxDebitUnits},ports(actor,db,f));return {plan};
}
/** Explicit one-time provider invocation, not GET and never repeated after lost acknowledgement. */
export async function claimLiveFunding(actor:Actor,db:SupabaseClient,planId:string,platform:'web'|'native'){
  const store=createMoneyStore(db),plan=await store.getPlan(z.uuid().parse(planId),actor.id);
  if(!plan||plan.kind!=='funding')throw new ApiError(404,'PLAN_NOT_FOUND','Original owned funding plan unavailable.');
  if(autoSessionPolicyEnabled()){
    const parsed=storedFundingPlanSchema.parse(plan),wallet=await autoFundingWallet(db,actor);
    if(parsed.walletId!==wallet.id||parsed.personalWallet.toLowerCase()!==wallet.deposit_address.toLowerCase())throw new ApiError(409,'FUNDING_WALLET_CHANGED','Recover the original personal Deposit Wallet.');
    await beginMoneyOperation(actor,parsed.id,autoFundingPorts(db,actor,parsed));
    const claim=await db.rpc('gambo_claim_funding_invocation',{p_owner:actor.id,p_plan:parsed.id,p_platform:platform});
    if(claim.error||claim.data!==true)throw new ApiError(409,'FUNDING_INVOCATION_ALREADY_CLAIMED','The original provider window may have opened. Recover the original provider status; do not launch another payment.');
    return {invocation:{id:parsed.id,ownerEoa:wallet.owner_eoa,depositWallet:wallet.deposit_address,fundingAddress:parsed.personalWallet,
      chainId:137 as const,sourceAsset:'USDC' as const,destinationAsset:'USDC' as const,
      amount:formatUnits(BigInt(parsed.maxDebitUnits),6),expiresAt:parsed.expiresAt}};
  }
  const facts=await db.from('gambo_funding_assessments').select('payload').eq('id',plan.routeApprovalId).eq('owner_id',actor.id).single();
  if(facts.error)throw new ApiError(503,'FUNDING_NOT_READY','Original funding acceptance unavailable.');
  const original=fundingApprovalSchema.parse(facts.data.payload),fresh=await approvedFunding(actor,db,original.purpose,platform,fundingDollarCap(plan),original.id);
  await beginMoneyOperation(actor,plan.id,ports(actor,db,fresh));
  const claim=await db.rpc('gambo_claim_funding_invocation',{p_owner:actor.id,p_plan:plan.id,p_platform:platform});
  if(claim.error||claim.data!==true)throw new ApiError(409,'FUNDING_INVOCATION_ALREADY_CLAIMED','The original provider window may have opened. Recover the original provider status; do not launch another payment.');
  return {invocation:fresh.invocation};
}
