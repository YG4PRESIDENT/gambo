import 'server-only';
import { importSPKI } from 'jose';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { nodeFinancialDatabase } from '../trading/runtime';
import { liveAiConfiguration } from '../interpretation/live-copilot';
import { kalshiFeedStatus, reviewedReferencePairs } from '../reference/kalshi';
import { fuelCheckoutConfiguration } from '../fuel/runtime';
import { canonicalDictionarySummary } from '../reference/canonical-sports';
import { migrationManifest, migrationHistoryMatches } from '../../../../tools/lib/migrations.mjs';
export async function databaseReadiness(){
  const expected=await migrationManifest();
  try{
    const result=await nodeFinancialDatabase().rpc('gambo_schema_status');
    if(result.error)throw new Error('Schema evidence unavailable');
    const actual=z.object({scope:z.enum(['deployed','local','unverified']),migrations:z.array(z.object({name:z.string(),sha256:z.string()}))}).parse(result.data);
    const verified=migrationHistoryMatches(expected,actual.migrations);
    return {configured:true,connected:true,migrations:{expected:expected.length,observed:actual.migrations.length,verified},scope:actual.scope,
      ready:verified&&actual.scope==='deployed',reason:verified?actual.scope==='local'?'LOCAL_DATABASE_NOT_HOSTED':'IMMUTABLE_HISTORY_MATCHES':'MIGRATION_HISTORY_MISMATCH'};
  }catch{return {configured:!!process.env.SUPABASE_URL&&!!process.env.SUPABASE_SERVICE_ROLE_KEY,connected:false,migrations:{expected:expected.length,observed:null,verified:false},scope:'unverified',ready:false,reason:'DATABASE_OR_SCHEMA_UNVERIFIED'};}
}
async function authReadiness(){
  const env=process.env,app=env.PRIVY_APP_ID,publicApp=env.EXPO_PUBLIC_PRIVY_APP_ID;
  let verificationKeyValid=false;try{if(env.PRIVY_VERIFICATION_KEY){await importSPKI(env.PRIVY_VERIFICATION_KEY.replace(/\\n/g,'\n'),'ES256');verificationKeyValid=true;}}catch{/* No key is returned/logged. */}
  const configured=!!app&&verificationKeyValid&&!!env.EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID&&app===publicApp;
  // JWT/provider/device verification is not an unauthenticated configuration GET.
  return {configured,verificationKeyValid,webClientIdMatches:!!app&&app===publicApp,nativeClientConfigured:!!env.EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID,
    nativeWebProviderVerified:false,ownedWalletSetupVerified:false,ready:false,reason:'CURRENT_AUTHENTICATED_PROVIDER_AND_DEVICE_ACCEPTANCE_REQUIRED'};
}
async function venueReadiness(){
  const env=process.env,has=(...keys:string[])=>keys.every((key)=>!!env[key]?.trim());
  const builderConfigured=has('POLY_BUILDER_API_KEY','POLY_BUILDER_SECRET','POLY_BUILDER_PASSPHRASE')&&/^0x[0-9a-fA-F]{64}$/.test(env.POLY_BUILDER_CODE??'');
  const attributionAddressConfigured=/^0x[0-9a-fA-F]{40}$/.test(env.POLY_BUILDER_ADDRESS??'');
  let relayerReachable=false;try{const response=await fetch('https://relayer-v2.polymarket.com/',{redirect:'error',signal:AbortSignal.timeout(3500),cache:'no-store'});relayerReachable=response.status<500;await response.body?.cancel();}catch{/* Unknown, not accepted. */}
  const region=env.GAMBO_DEPLOYMENT_REGION??env.VERCEL_REGION??env.RAILWAY_REPLICA_REGION??'unverified';
  return {builderConfigured,attributionAddressConfigured,attributionFormat:'registered-bytes32-code',relayerReachable,
    credentialAcceptanceVerified:false,customerOperatorDeploymentVerified:false,moneyOutVerified:false,ready:false,
    requestedRegion:region,londonIsOpenPermission:false,reason:'KEYS_REACHABILITY_AND_AN_EOA_ARE_NOT_VENUE_PERMISSION_OR_A_RECEIPT'};
}
export async function liveReadiness(){
  const mode=executionEnvironment(process.env),[database,auth_wallet,venue_execution,feed,pairs]=await Promise.all([databaseReadiness(),authReadiness(),venueReadiness(),kalshiFeedStatus(),reviewedReferencePairs()]);
  const ai=liveAiConfiguration(),fuel=fuelCheckoutConfiguration();
  return {executionEnv:mode,scope:'runtime-evidence-not-financial-clearance',ready:false,
    database,auth_wallet,venue_execution,
    ai_copilot:{mode:ai.enabled?'live-adapter-configured':'catalog-fallback',provider:ai.provider,model:ai.provider?ai.model:null,liveResponseVerified:false,
      reserveBeforeRequest:true,protocol:'fetch-only-open-weights',automaticFailover:true,interactivePrimaryDeadlineMs:ai.interactivePrimaryTimeoutMs,interactiveFallbackDeadlineMs:ai.interactiveFallbackTimeoutMs,latencyBenchmarked:false,maxOutputTokens:ai.maxOutputTokens,dailyRequestLimit:ai.daily,minuteRequestLimit:ai.minute,providerPolicyAndBillingAcceptanceVerified:false},
    kalshi_feed:{mode:feed.available?'live-public-v2':'unavailable',available:feed.available,observedMarkets:feed.count,checkedAt:feed.checkedAt,cacheMs:15000,reviewedSameSettlementPairs:pairs.length,
      canonicalNormalizer:true,dictionary:canonicalDictionarySummary(),liveModelFallback:false,arbitrageGuaranteed:false},
    fuel:{checkoutConfigured:fuel.enabled,nativeWebBatchAdapterImplemented:true,approvalScope:'independently-issued-per-owner-wallet-asset-platform',nativeApproved:false,applePayApproved:false,credits:20,priceUnits:'4990000',assets:['native-Polygon-USDC','pUSD'],verifiedFinalizedReceiptRequired:true},
    squads:{livePersistenceImplemented:true,atomicBuyRevisionBinding:true,nodeSse:true,supabaseBroadcastConfigured:!!process.env.GAMBO_REALTIME_JWT_SECRET,liveExitAttributionAndMarksComplete:false},
    accounting:{immutableDoubleEntry:true,originalJournalWorker:true,completeExternalWalletHistory:false,ledgerIsSpendableBalance:false},
    policyIssuer:{signedIntakeImplemented:true,configured:!!process.env.GAMBO_POLICY_ISSUER_ID&&!!process.env.GAMBO_POLICY_ISSUER_PUBLIC_KEY,applicationCanIssueAssessments:false},
    blockers:['WALLET_DEPLOYMENT_APPROVAL_L2_EXECUTORS_UNFINISHED','TRUSTED_ISSUER_AND_PROVIDER_ACCEPTANCE_UNVERIFIED','ACCEPTED_FUNDING_AND_COMPLETE_EXTERNAL_ACCOUNTING_REQUIRED',
      'SUPPORTED_MONEY_OUT_AND_LIVE_RECEIPT_ACCEPTANCE_REQUIRED','PHYSICAL_NATIVE_AND_STORE_BILLING_ACCEPTANCE_REQUIRED','LIVE_SQUAD_EXIT_ATTRIBUTION_AND_MARKS_UNFINISHED'],
    checkedAt:new Date().toISOString()};
}
