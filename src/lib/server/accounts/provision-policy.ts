import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { addressSchema } from '@gambo/core/signing';
import { setupAllowanceSchema, setupPhaseSchema, setupApprovalVersionSchema, setupApprovalOperators, type SetupApprovalVersion } from '@gambo/core/wallet-provisioning';
import { ApiError } from '../api-v1';
import { jurisdictionConfiguration } from '../security/financial-policy';
import { autoSessionPolicyEnabled, autoWalletSetupAssessment } from '../security/session-policy';
import type { Actor } from '../trading/bridge';
const ref=z.string().min(1).max(300);
export const walletSetupAssessmentSchema=z.object({id:z.uuid(),ownerId:z.uuid(),ownerDid:z.string().startsWith('did:privy:'),walletId:z.uuid(),ownerEoa:addressSchema,depositWallet:addressSchema,chainId:z.literal(137),route:z.literal('polymarket-global'),country:z.string().regex(/^[A-Z]{2}$/),
 decision:z.enum(['allow','deny']),phases:z.array(setupPhaseSchema).min(1).max(3),maxAllowanceUnits:setupAllowanceSchema,positionOperatorsPermitted:z.boolean(),
 approvalVersion:setupApprovalVersionSchema.optional(),positionOperators:z.array(z.object({token:addressSchema,operator:addressSchema}).strict()).max(16).optional(),
 gasSponsored:z.literal(true),userGasDebitUnits:z.literal('0'),sponsorshipApprovalId:ref,providerEvidenceRef:ref,operatorEvidenceRef:ref,deploymentEvidenceRef:ref,sanctionsEvidenceRef:ref,
 checkedAt:z.number().int().nonnegative(),expiresAt:z.number().int().nonnegative()}).strict();
export async function assessWalletSetup(db:SupabaseClient,actor:Actor,account:{id:string;ownerEoa:string;depositWallet:string},phase:z.infer<typeof setupPhaseSchema>,allowanceUnits:string,approvalVersion?:SetupApprovalVersion){
 if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Use the isolated Sandbox wallet.');
 if(autoSessionPolicyEnabled(process.env))return walletSetupAssessmentSchema.parse(autoWalletSetupAssessment(actor,account,[phase],allowanceUnits,approvalVersion));
 const r=await db.from('gambo_wallet_setup_assessments').select('id,payload,checked_at,expires_at').eq('owner_id',actor.id).eq('wallet_id',account.id).order('checked_at',{ascending:false}).limit(1).maybeSingle();
 if(r.error||!r.data)throw new ApiError(503,'WALLET_SETUP_ASSESSMENT_REQUIRED','An independent owner/wallet/provider/deployment/sponsorship assessment is required. No deployment or approval was submitted.');
 const fact=walletSetupAssessmentSchema.parse(r.data.payload),now=Date.now(),config=jurisdictionConfiguration();
 if(fact.id!==r.data.id||fact.ownerId!==actor.id||fact.ownerDid!==actor.did||fact.walletId!==account.id||fact.ownerEoa.toLowerCase()!==account.ownerEoa.toLowerCase()||fact.depositWallet.toLowerCase()!==account.depositWallet.toLowerCase()||Date.parse(r.data.checked_at)!==fact.checkedAt||Date.parse(r.data.expires_at)!==fact.expiresAt||fact.checkedAt>now||now-fact.checkedAt>60000||fact.expiresAt<=now||fact.expiresAt-fact.checkedAt>300000||fact.decision!=='allow'||!fact.phases.includes(phase)||BigInt(allowanceUnits)>BigInt(fact.maxAllowanceUnits)||!fact.positionOperatorsPermitted)throw new ApiError(403,'WALLET_SETUP_NOT_PERMITTED','Current exact wallet-setup scope, cap and authority could not be verified.');
 // A boolean legacy permission cannot authorize the expanded operator set. Only
 // independent issuer facts bind the exact versioned token/operator pairs.
 if(approvalVersion==='dual-v2'){
  const normalize=(pairs:{token:string;operator:string}[])=>pairs.map(p=>`${p.token.toLowerCase()}:${p.operator.toLowerCase()}`).sort();
  if(fact.approvalVersion!==approvalVersion||JSON.stringify(normalize(fact.positionOperators??[]))!==JSON.stringify(normalize(setupApprovalOperators(approvalVersion))))throw new ApiError(403,'WALLET_SETUP_OPERATOR_SCOPE_REQUIRED','Independent assessment must bind the exact versioned token/operator authority.');
 }
 if(!config.allowedCountries.has(fact.country)||config.blockedCountries.has(fact.country)||fact.country==='US')throw new ApiError(403,'PROVIDER_JURISDICTION_BLOCKED','The installed global route cannot be enabled for this customer by configuring a server region or app country flag.');
 return fact;
}
