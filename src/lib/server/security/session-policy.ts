import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { setupApprovalOperators, type SetupApprovalVersion } from '@gambo/core/wallet-provisioning';
import type { AccountAction } from './action-policy';
import type { Actor } from '../trading/bridge';
import { ApiError } from '../api-v1';

const ALL_PURPOSES = ['buy','sell','read_execution','read_money','transfer_collateral_to_owner','redeem_positions','unwrap_collateral_to_usdce','wrap_collateral_to_pusd'] as const;
const AUTO_REF = 'auto-session-policy';

/** Automatic session policy is the local/staging default. Production remains
 * explicit: set AUTO_APPROVE_SESSION_POLICY=true there, or false to keep the
 * external issuer gate. This replaces the manual assessment service only; it
 * never replaces authentication, owner signatures, wallet readiness, provider
 * access, on-chain checks or receipt reconciliation. */
export function autoSessionPolicyEnabled(env: Readonly<Record<string,string|undefined>> = process.env): boolean {
  const explicit = env.AUTO_APPROVE_SESSION_POLICY;
  if (explicit === 'false') return false;
  if (explicit === 'true') return true;
  return env.GAMBO_LOCAL_PROFILE === 'true' || (!!env.NODE_ENV && env.NODE_ENV !== 'production');
}

/** Kill switches still win. When automatic policy is on, an unset feature is
 * enabled; an explicit "false" always disables it. When automatic policy is
 * off, the historical explicit "true" requirement remains. */
export function featureEnabled(name: string, env: Readonly<Record<string,string|undefined>> = process.env): boolean {
  const explicit = env[name];
  if (explicit === 'false') return false;
  if (explicit === 'true') return true;
  return autoSessionPolicyEnabled(env);
}

function nonce(env: Readonly<Record<string,string|undefined>>): number {
  const parsed = Number(env.AUTO_POLICY_MIN_CONFIRMATIONS ?? 128);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 1024 ? parsed : 128;
}

export async function autoFinancialAssessment(db: SupabaseClient, actor: Pick<Actor,'id'> & {did?: string}, action: AccountAction, now = Date.now()) {
  if (!Number.isFinite(now)) throw new ApiError(503, 'AUTO_POLICY_CLOCK_UNAVAILABLE', 'The session policy clock is unavailable.');
  let did = actor.did;
  if (!did) {
    const user = await db.from('gambo_users').select('privy_did').eq('id', actor.id).maybeSingle();
    if (user.error || !user.data?.privy_did) throw new ApiError(503, 'ACCOUNT_STORAGE_UNAVAILABLE', 'The account identity could not be read.');
    did = user.data.privy_did;
  }
  const wallet = await db.from('gambo_wallets').select('id,owner_eoa,deposit_address,provisioning_status')
    .eq('owner_id', actor.id).eq('chain_id', 137).eq('signature_type', 3).limit(1).maybeSingle();
  if (wallet.error) throw new ApiError(503, 'WALLET_STORAGE_UNAVAILABLE', 'Your personal wallet could not be read.');
  if (!wallet.data) throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'Set up your personal Deposit Wallet first.');
  if (action !== 'read' && wallet.data.provisioning_status !== 'ready')
    throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'Finish personal wallet setup before this money action.');
  return {
    ownerId: actor.id, action, decision: 'allow' as const, purposes: [...ALL_PURPOSES],
    route: 'polymarket-global' as const, country: (process.env.AUTO_POLICY_COUNTRY ?? 'XX').toUpperCase(), usState: null,
    providerEvidenceRef: AUTO_REF, operatorEvidenceRef: AUTO_REF, deploymentEvidenceRef: AUTO_REF, sanctionsEvidenceRef: AUTO_REF,
    checkedAt: now, expiresAt: now + 300_000,
    feePolicy: { sourceRef: AUTO_REF, rounding: 'aggregate-ceil-collateral' as const, builderRounding: 'floor-bps-of-collateral' as const },
    sponsorshipApprovalId: process.env.AUTO_POLICY_SPONSORSHIP_ID ?? AUTO_REF,
    minimumConfirmations: nonce(process.env),
    walletBinding: { ownerDid: did, walletId: wallet.data.id, ownerEoa: wallet.data.owner_eoa,
      depositWallet: wallet.data.deposit_address, chainId: 137 as const },
  };
}

export function autoWalletSetupAssessment(actor: Pick<Actor,'id'|'did'>, account: {id:string;ownerEoa:string;depositWallet:string},
  phases: readonly ('DEPLOY'|'APPROVALS'|'CREDENTIALS')[], allowanceUnits: string, approvalVersion?: SetupApprovalVersion, now = Date.now()) {
  return {
    id: randomUUID(), ownerId: actor.id, ownerDid: actor.did, walletId: account.id,
    ownerEoa: account.ownerEoa, depositWallet: account.depositWallet, chainId: 137 as const,
    route: 'polymarket-global' as const, country: (process.env.AUTO_POLICY_COUNTRY ?? 'XX').toUpperCase(),
    decision: 'allow' as const, phases: [...phases], maxAllowanceUnits: allowanceUnits,
    positionOperatorsPermitted: true, ...(approvalVersion ? { approvalVersion } : {}),
    positionOperators: setupApprovalOperators(approvalVersion),
    gasSponsored: true as const, userGasDebitUnits: '0' as const,
    sponsorshipApprovalId: process.env.AUTO_POLICY_SPONSORSHIP_ID ?? AUTO_REF,
    providerEvidenceRef: AUTO_REF, operatorEvidenceRef: AUTO_REF, deploymentEvidenceRef: AUTO_REF, sanctionsEvidenceRef: AUTO_REF,
    checkedAt: now, expiresAt: now + 300_000,
  };
}
