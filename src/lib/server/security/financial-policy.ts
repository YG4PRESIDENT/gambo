import 'server-only';
import { executionEnvironment } from '@gambo/core/execution-env';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { ApiError } from '../api-v1';
import { collateralWrapTermsSchema, COLLATERAL_ONRAMP } from '@gambo/core/collateral-wrap';
import { COLLATERAL_OFFRAMP, POLYGON_USDCE, POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { moneyAddressSchema } from '@gambo/core/funding';
import { positiveUnitsSchema } from '@gambo/core/money';
import type { Actor } from '../trading/bridge';
import type { AccountAction, PolicyEvidence } from './action-policy';
import { assertActionPolicy } from './boundaries';
import { autoFinancialAssessment, autoSessionPolicyEnabled } from './session-policy';

type JurisdictionEnvironment = Readonly<Record<string,string|undefined>>;
const ref = z.string().min(1).max(300);
export const financialAssessmentSchema = z.object({
  ownerId: z.uuid(), action: z.enum(['read','open','close','withdraw']), decision: z.enum(['allow','deny']),
  purposes: z.array(z.enum(['buy','sell','read_execution','read_money','transfer_collateral_to_owner','redeem_positions','unwrap_collateral_to_usdce','wrap_collateral_to_pusd'])).min(1).max(8),
  route: z.literal('polymarket-global'), country: z.string().regex(/^[A-Z]{2}$/), usState: z.string().regex(/^[A-Z]{2}$/).nullable(),
  providerEvidenceRef: ref, operatorEvidenceRef: ref, deploymentEvidenceRef: ref, sanctionsEvidenceRef: ref,
  checkedAt: z.number().int().nonnegative(), expiresAt: z.number().int().nonnegative(),
  feePolicy: z.object({ sourceRef: ref, rounding: z.literal('aggregate-ceil-collateral'),
    builderRounding: z.literal('floor-bps-of-collateral') }).strict().nullable(),
  sponsorshipApprovalId: ref.nullable(), minimumConfirmations: z.number().int().min(1).max(1024),
  walletBinding: z.object({ ownerDid: z.string().startsWith('did:privy:'), walletId: z.uuid(), ownerEoa: moneyAddressSchema, depositWallet: moneyAddressSchema, chainId: z.literal(137) }).strict().optional(),
  conversionApproval: z.object({chainId:z.literal(137),walletId:z.uuid(),depositWallet:moneyAddressSchema,
    sourceAsset:moneyAddressSchema,outputAsset:z.literal(POLYGON_COLLATERAL),onramp:z.literal(COLLATERAL_ONRAMP),
    recipient:moneyAddressSchema,amountUnits:positiveUnitsSchema,vault:moneyAddressSchema,
    deployment:collateralWrapTermsSchema.shape.deployment,acceptanceEvidenceRef:ref}).strict().optional(),
  withdrawalDestination: z.object({ walletId: z.uuid(), depositWallet: moneyAddressSchema,
    recipient: moneyAddressSchema, amountUnits: positiveUnitsSchema, chainId: z.literal(137),
    offramp: z.literal(COLLATERAL_OFFRAMP), outputAsset: z.literal(POLYGON_USDCE), acceptanceEvidenceRef: ref }).strict().optional(),
}).strict();
export type FinancialAssessment = z.infer<typeof financialAssessmentSchema>;
export function jurisdictionConfiguration(env: JurisdictionEnvironment = process.env) {
  const codes = (value: string | undefined, pattern: RegExp) => {
    const result = (value ?? '').split(',').map((part) => part.trim().toUpperCase()).filter(Boolean);
    if (result.some((part) => !pattern.test(part))) throw new ApiError(503,'JURISDICTION_CONFIGURATION_INVALID','Jurisdiction configuration is invalid.');
    return new Set(result);
  };
  return { allowedCountries: codes(env.ALLOWED_COUNTRIES,/^[A-Z]{2}$/),
    blockedCountries: codes(env.BLOCKED_COUNTRIES,/^[A-Z]{2}$/),
    blockedUSStates: codes(env.BLOCKED_US_STATES ?? 'NY,NV',/^[A-Z]{2}$/) };
}
/** Product configuration can only narrow an independently permitted route. This
 * function NEVER consumes a browser/body/IP header or declares sanctions cleared.
 * NY/NV are product defaults, not a claim that other US states can use this SDK.
 */
export function evaluateFinancialAssessment(raw: unknown, ownerId: string, action: AccountAction,
  env: JurisdictionEnvironment = process.env, now = Date.now()): FinancialAssessment {
  if (executionEnvironment(env) !== 'live') throw new ApiError(503,'SANDBOX_REALM','Real-money policy is unavailable in the Sandbox realm.');
  const fact = financialAssessmentSchema.parse(raw);
  const evidence: PolicyEvidence = { ownerId: fact.ownerId,action: fact.action,decision: fact.decision,
    checkedAt: fact.checkedAt,expiresAt: fact.expiresAt,source:'server-policy-adapter' };
  assertActionPolicy(action,ownerId,evidence,now);
  if (action === 'open') {
    const config = jurisdictionConfiguration(env);
    if (!config.allowedCountries.has(fact.country) || config.blockedCountries.has(fact.country)
      || (fact.country === 'US' && (!fact.usState || config.blockedUSStates.has(fact.usState)))) {
      throw new ApiError(403,'APPLICATION_JURISDICTION_BLOCKED','This jurisdiction is not enabled for opening positions.');
    }
    // Independent provider boundary: the installed client is the GLOBAL venue,
    // not a permitted US sportsbook/Polymarket US integration. An app allowlist
    // or a non-US backend cannot override that route's US restriction.
    if (fact.route === 'polymarket-global' && fact.country === 'US') throw new ApiError(403,'PROVIDER_JURISDICTION_BLOCKED','The current global execution route does not support US customers.');
  }
  return fact;
}
/** Read-only table supplied by a trusted policy issuer. The app service role has
 * SELECT only: no HTTP, signup, env flag or founder checkbox can mint assessments.
 * Empty/missing/expired evidence stays unavailable while engineering can proceed.
 */
export function createFinancialPolicy(db: SupabaseClient, options: { env?: JurisdictionEnvironment; now?: () => number } = {}) {
  return {
    async assess(actor: Pick<Actor,'id'>, action: AccountAction): Promise<FinancialAssessment> {
      if (autoSessionPolicyEnabled(options.env ?? process.env)) {
        return financialAssessmentSchema.parse(await autoFinancialAssessment(db, actor, action, options.now?.() ?? Date.now()));
      }
      const {data,error}=await db.from('gambo_financial_assessments').select('owner_id,action,payload,checked_at,expires_at')
        .eq('owner_id',actor.id).eq('action',action).order('checked_at',{ascending:false}).limit(1).maybeSingle();
      if(error || !data) throw new ApiError(503,'ACTION_POLICY_UNAVAILABLE','A current independently verified provider, customer and deployment assessment is required.');
      const fact=evaluateFinancialAssessment(data.payload,actor.id,action,options.env,options.now?.() ?? Date.now());
      if(data.owner_id!==fact.ownerId || data.action!==fact.action || Date.parse(data.checked_at)!==fact.checkedAt
        || Date.parse(data.expires_at)!==fact.expiresAt) throw new ApiError(503,'POLICY_EVIDENCE_MISMATCH','Policy evidence requires reconciliation.');
      const binding = fact.walletBinding;
      if (!binding) throw new ApiError(503,'POLICY_WALLET_BINDING_REQUIRED','A current issuer assessment must bind this exact owner DID, signer and personal wallet.');
      const [user, wallet, link] = await Promise.all([
        db.from('gambo_users').select('privy_did').eq('id',actor.id).single(),
        db.from('gambo_wallets').select('owner_eoa,deposit_address,provisioning_status').eq('id',binding.walletId).eq('owner_id',actor.id).eq('chain_id',137).eq('signature_type',3).single(),
        db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id',actor.id).eq('owner_eoa',binding.ownerEoa.toLowerCase()).maybeSingle(),
      ]);
      if (user.error || wallet.error || link.error || !link.data || user.data.privy_did !== binding.ownerDid
        || wallet.data.owner_eoa.toLowerCase() !== binding.ownerEoa.toLowerCase() || wallet.data.deposit_address.toLowerCase() !== binding.depositWallet.toLowerCase()
        || (action !== 'read' && wallet.data.provisioning_status !== 'ready')) throw new ApiError(403,'POLICY_WALLET_BINDING_CHANGED','Recover the exact assessed personal wallet; permissions cannot move to a replacement.');
      return fact;
    },
    async assessOpen(_request: Request, actor: Actor): Promise<PolicyEvidence> {
      const fact=await this.assess(actor,'open');
      if(!fact.purposes.includes('buy'))throw new ApiError(403,'PURCHASE_NOT_PERMITTED','This assessment does not permit purchases.');
      const moneyOut=await this.assess(actor,'withdraw');
      if(!moneyOut.purposes.some(p=>p==='transfer_collateral_to_owner'||p==='unwrap_collateral_to_usdce')||!moneyOut.sponsorshipApprovalId)throw new ApiError(503,'MONEY_OUT_NOT_READY','Verify the supported personal money-out route before enabling purchases or deposits.');
      return {ownerId:actor.id,action:'open',decision:fact.decision,checkedAt:fact.checkedAt,expiresAt:fact.expiresAt,source:'server-policy-adapter'};
    },
  };
}
