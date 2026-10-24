import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { groupOwnedRedemptions, redemptionReviewSchema, redemptionTargetKey, redemptionTargetSchema,
  uniqueRedemptionReceipts, type RedemptionGroup, type RedemptionHistory, type RedemptionReceipt, type RedemptionReview } from '@gambo/core/redemption';
import { portfolioSnapshotSchema, type PortfolioSnapshot } from '@gambo/core/portfolio';
import { ApiError } from '@/lib/server/api-v1';
import { loadOwnedSnapshot, type PersonalWallet } from '@/lib/server/portfolio/service';

export async function readRedemptions(db: SupabaseClient, wallet: PersonalWallet): Promise<RedemptionHistory> {
  const [snapshot, receipts] = await Promise.all([
    loadOwnedSnapshot(db, wallet),
    db.from('gambo_redemption_receipts').select('payload').eq('owner_id', wallet.ownerId).eq('wallet_id', wallet.id)
      .order('confirmed_at', { ascending: false }).limit(101),
  ]);
  if (receipts.error) throw new ApiError(503, 'REDEMPTION_READ_UNAVAILABLE', 'Confirmed redemption history is unavailable.');
  const events = uniqueRedemptionReceipts((receipts.data ?? []).slice(0, 100).map((row) => row.payload as RedemptionReceipt));
  if (events.some((event) => event.ownerId !== wallet.ownerId || event.walletId !== wallet.id
    || event.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase())) throw new Error('Foreign redemption receipt');
  return { state: snapshot ? 'read_only' : 'unavailable',
    message: 'Venue resolution is separate from the final score. Redemption needs verified permissions and confirmation; bank payout is a different operation.',
    groups: snapshot ? groupOwnedRedemptions(snapshot.positions, wallet.ownerId, wallet.id) : [],
    observedAt: snapshot?.observedAt ?? null, receipts: events, receiptsTruncated: (receipts.data?.length ?? 0) > 100,
    redemptionAvailable: false as const };
}
export interface RedemptionPort {
  redeemActionPolicy(wallet: PersonalWallet): Promise<void>;
  /** Complete fresh wallet scope; includes ALL balances for each condition, not only one take. */
  freshSnapshot(wallet: PersonalWallet): Promise<PortfolioSnapshot>;
  /** Verify chain/deployment, resolution payout, supported exact calls, approvals and sponsorship.
   * AutoRedeemer availability or a trading session alone is NOT authorization.
   */
  prepareSupportedPlan(wallet: PersonalWallet, group: RedemptionGroup): Promise<RedemptionReview>;
  /** Persist immutable calls/review and reserve wallet/target through Agent08, idempotently.
   * No background execution until appropriate separate owner signature/approval is verified.
   */
  reserveReviewedPlan(review: RedemptionReview): Promise<{ id: string; state: 'awaiting_redemption_authorization' }>;
}
const requestSchema = z.object({ target: redemptionTargetSchema }).strict();
export async function prepareOwnedRedemption(wallet: PersonalWallet, body: unknown, port: RedemptionPort | null, now = Date.now()) {
  const input = requestSchema.parse(body);
  if (!port) throw new ApiError(503, 'REDEMPTION_ROUTE_UNAVAILABLE', 'Supported redemption approvals, purpose-specific signing and receipt reconciliation are not connected. No redemption was submitted.');
  await port.redeemActionPolicy(wallet);
  const snapshot = portfolioSnapshotSchema.parse(await port.freshSnapshot(wallet));
  if (snapshot.ownerId !== wallet.ownerId || snapshot.walletId !== wallet.id
    || snapshot.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase() || !snapshot.complete)
    throw new Error('Complete owned wallet scope is required');
  const age = now - Date.parse(snapshot.observedAt);
  if (!Number.isFinite(age) || age < 0 || age > 15_000) throw new ApiError(409, 'STALE_REDEMPTION_BALANCES', 'Refresh owned balances before reviewing redemption.');
  const group = groupOwnedRedemptions(snapshot.positions, wallet.ownerId, wallet.id)
    .find((value) => redemptionTargetKey(value.target) === redemptionTargetKey(input.target));
  if (!group?.redeemable) throw new ApiError(409, 'NOT_REDEEMABLE', 'The venue must resolve these unreserved owned balances first.');
  const review = redemptionReviewSchema.parse(await port.prepareSupportedPlan(wallet, group));
  const balances = new Map(snapshot.positions.map((position) => [position.key, position.ownedUnits]));
  if (review.ownerId !== wallet.ownerId || review.walletId !== wallet.id
    || review.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase()
    || redemptionTargetKey(review.target) !== redemptionTargetKey(group.target) || review.balanceObservedAt !== group.observedAt
    || Date.parse(review.expiresAt) <= now || new Set(review.positionKeys).size !== review.positionKeys.length
    || [...review.positionKeys].sort().join(',') !== [...group.positionKeys].sort().join(',')
    || review.balances.length !== group.positionKeys.length || new Set(review.balances.map((balance) => balance.positionKey)).size !== review.balances.length
    || review.balances.some((balance) => !group.positionKeys.includes(balance.positionKey) || balances.get(balance.positionKey) !== balance.units))
    throw new Error('Redemption plan changed wallet, target or scope');
  return { review, intent: await port.reserveReviewedPlan(review) };
}

/** Call only after chain finality + event provenance/recipient/asset verification.
 * Records a receipt exactly once; does not credit a take or fabricate a wallet balance.
 */
export async function recordConfirmedRedemption(db: SupabaseClient, wallet: PersonalWallet, evidence: RedemptionReceipt): Promise<void> {
  const receipt = uniqueRedemptionReceipts([evidence])[0]!;
  if (receipt.ownerId !== wallet.ownerId || receipt.walletId !== wallet.id
    || receipt.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase()) throw new Error('Foreign redemption receipt');
  const { error } = await db.rpc('gambo_record_redemption_receipt', { p_owner_id: wallet.ownerId, p_wallet_id: wallet.id, p_payload: receipt });
  if (error) throw new ApiError(503, 'REDEMPTION_RECONCILIATION_REQUIRED', 'Receipt must be reconciled before showing proceeds.');
}
