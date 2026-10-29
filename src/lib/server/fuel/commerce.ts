import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { fuelAssetSchema, fuelWalletTermsSchema } from '@gambo/core/fuel-wallet';
import { moneyAddressSchema } from '@gambo/core/funding';
import { executionEnvironment } from '@gambo/core/execution-env';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import type { MoneyOutWallet } from '../withdrawals/sdk';
import { liveAiConfiguration } from '../interpretation/open-weights';
export const commerceAssessmentSchema = z.object({ id: z.uuid(), ownerId: z.uuid(), ownerDid: z.string().startsWith('did:privy:'), walletId: z.uuid(),
  ownerEoa: moneyAddressSchema, depositWallet: moneyAddressSchema, action: z.literal('fuel_purchase'), decision: z.enum(['allow','deny']), chainId: z.literal(137),
  asset: fuelAssetSchema, recipient: moneyAddressSchema, amountUnits: z.literal('4990000'), credits: z.literal(20), platform: z.enum(['web', 'ios', 'android']),
  route: z.literal('polymarket-relayer-commerce'), providerEvidenceRef: z.string().min(1).max(300), operatorEvidenceRef: z.string().min(1).max(300), deploymentEvidenceRef: z.string().min(1).max(300), sanctionsEvidenceRef: z.string().min(1).max(300), billingSurfaceAcceptanceRef: z.string().min(1).max(300), computeAcceptanceRef: z.string().min(1).max(300),
  sponsorshipApprovalId: z.string().min(1).max(200), minimumConfirmations: z.number().int().min(1).max(1024),
  checkedAt: z.number().int().nonnegative(), expiresAt: z.number().int().nonnegative() }).strict();
export async function commerceAssessment(db: SupabaseClient, actor: Actor, wallet: MoneyOutWallet, input: { asset: string; platform: string; assessmentId?: string }) {
  if (executionEnvironment(process.env) !== 'live' || process.env.GAMBO_FUEL_ENABLED !== 'true' || !liveAiConfiguration().enabled) throw new ApiError(503, 'FUEL_CHECKOUT_NOT_READY', 'Real Fuel checkout is disabled in this realm.');
  const query = db.from('gambo_commerce_assessments').select('id,owner_id,payload,checked_at,expires_at').eq('owner_id', actor.id).eq('wallet_id', wallet.id).eq('platform', input.platform).eq('asset', input.asset);
  const r = await query.order('checked_at', { ascending: false }).limit(1).maybeSingle();
  if (r.error || !r.data) throw new ApiError(503, 'FUEL_COMMERCE_EVIDENCE_REQUIRED', 'An independently accepted merchant, asset, sponsorship and billing surface for this owner/platform are required. No payment was requested.');
  const f = commerceAssessmentSchema.parse(r.data.payload), now = Date.now(), same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (f.decision !== 'allow' || (input.assessmentId && f.id !== input.assessmentId) || f.checkedAt !== Date.parse(r.data.checked_at) || f.expiresAt !== Date.parse(r.data.expires_at)
    || f.id !== r.data.id || f.ownerId !== actor.id || f.ownerId !== r.data.owner_id || f.ownerDid !== actor.did || f.walletId !== wallet.id
    || !same(f.ownerEoa, wallet.ownerEoa) || !same(f.depositWallet, wallet.depositWallet) || f.asset !== input.asset || f.platform !== input.platform
    || !same(f.recipient, process.env.GAMBO_TREASURY_ADDRESS ?? '') || f.checkedAt > now || f.expiresAt <= now || now - f.checkedAt > 300000
    || [wallet.ownerEoa, wallet.depositWallet, f.asset].some((v) => same(v, f.recipient))) throw new ApiError(403, 'FUEL_COMMERCE_BINDING_CHANGED', 'The exact owner, wallet, treasury, asset or accepted billing surface changed. Review again.');
  return f;
}
export async function fuelWalletTerms(db: SupabaseClient, actor: Actor, wallet: MoneyOutWallet, input: { asset: string; platform: string }) {
  const fact = await commerceAssessment(db, actor, wallet, input);
  const [user, legacy] = await Promise.all([db.from('gambo_users').select('fuel_balance').eq('id',actor.id).single(), db.from('gambo_fuel_purchases').select('id').eq('owner_id',actor.id).in('state',['prepared','wallet_pending']).limit(1)]);
  if (user.error || legacy.error || !user.data || user.data.fuel_balance > 999980 || legacy.data?.length) throw new ApiError(409,'FUEL_ACCOUNT_REQUIRES_REVIEW','Check your available Fuel capacity and any original historical payment before preparing another purchase.');
  return fuelWalletTermsSchema.parse({ kind: 'fuel_purchase', asset: fact.asset, recipient: fact.recipient, amountUnits: '4990000', credits: 20, platform: fact.platform, commerceAssessmentId: fact.id });
}
