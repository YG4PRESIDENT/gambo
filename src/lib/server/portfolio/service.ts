import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Paginated } from '@polymarket/client';
import type { listPositions } from '@polymarket/client/actions';
type DataApiPosition = ReturnType<typeof listPositions> extends Paginated<(infer Row)[]> ? Row : never;
import { parseUnits } from '@gambo/core/money';
import { portfolioSnapshotSchema, type PortfolioSnapshot, type PortfolioView, type OwnedPosition } from '@gambo/core/portfolio';
import { ApiError } from '@/lib/server/api-v1';

export type PersonalWallet = { id: string; ownerId: string; depositWallet: string };
export async function loadPersonalWallet(db: SupabaseClient, ownerId: string): Promise<PersonalWallet | null> {
  // Never accept a wallet address or owner from a query/body. Read doesn't require BUY eligibility or credentials.
  const { data, error } = await db.from('gambo_wallets').select('id,owner_id,deposit_address,provisioning_status')
    .eq('owner_id', ownerId).eq('chain_id', 137).eq('signature_type', 3).in('provisioning_status', ['deployed', 'ready']).limit(2);
  if (error) throw new ApiError(503, 'WALLET_READ_UNAVAILABLE', 'Your personal wallet could not be read.');
  if (!data?.length) return null;
  if (data.length !== 1) throw new ApiError(409, 'WALLET_SELECTION_REQUIRED', 'An unambiguous verified personal wallet is required.');
  return { id: data[0]!.id, ownerId, depositWallet: data[0]!.deposit_address };
}
export async function loadOwnedSnapshot(db: SupabaseClient, wallet: PersonalWallet): Promise<PortfolioSnapshot | null> {
  const { data, error } = await db.from('gambo_portfolio_snapshots').select('payload')
    .eq('owner_id', wallet.ownerId).eq('wallet_id', wallet.id).maybeSingle();
  if (error) throw new ApiError(503, 'PORTFOLIO_READ_UNAVAILABLE', 'Portfolio reconciliation storage is unavailable.');
  if (!data) return null;
  const snapshot = portfolioSnapshotSchema.parse(data.payload);
  if (snapshot.ownerId !== wallet.ownerId || snapshot.walletId !== wallet.id
    || snapshot.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase())
    throw new ApiError(503, 'PORTFOLIO_OWNERSHIP_MISMATCH', 'Portfolio evidence must be reconciled.');
  return snapshot;
}
export async function readPortfolio(db: SupabaseClient, ownerId: string, now = Date.now()): Promise<PortfolioView> {
  const wallet = await loadPersonalWallet(db, ownerId);
  const base = { snapshot: null, pending: [], pendingTruncated: false, exitsAvailable: false, redemptionsAvailable: false } as const;
  if (!wallet) return { ...base, pending: [], state: 'setup_required', message: 'Finish setup of your own Polygon Deposit Wallet. No positions or balance have been inferred.' };
  const [snapshot, pending] = await Promise.all([
    loadOwnedSnapshot(db, wallet),
    db.from('gambo_signing_challenges').select('id,state').eq('owner_id', ownerId).eq('wallet_id', wallet.id)
      .in('state', ['submitting', 'submitted', 'unknown']).order('created_at', { ascending: false }).limit(51),
  ]);
  if (pending.error) throw new ApiError(503, 'PENDING_READ_UNAVAILABLE', 'Order reconciliation status is unavailable.');
  const result = { ...base, snapshot, pending: (pending.data ?? []).slice(0, 50).map((row) => ({ id: row.id as string,
    state: row.state as 'submitting' | 'submitted' | 'unknown' })), pendingTruncated: (pending.data?.length ?? 0) > 50 };
  if (!snapshot) return { ...result, state: 'unavailable', message: 'Owned-unit, order and fill reconciliation is not connected. This is not a zero balance.' };
  const age = now - Date.parse(snapshot.observedAt);
  const stale = age < 0 || age > 30_000 || !snapshot.complete;
  return { ...result, state: stale ? 'stale' : 'ready', message: stale
    ? 'Last reconciled holdings; incomplete or stale. Values are indicative, not executable cash-out prices.'
    : 'Reconciled wallet holdings. Values are indicative; selling, venue redemption and bank payout are separate.' };
}

/** Optional server-only reconciliation port. The adapter must resolve the verified
 * account, page actual orders/fills and check chain balances at a consistent block.
 * No public Data API size/price is promoted to sell authority.
 */
export interface PortfolioReconciliationPort {
  readActionPolicy(ownerId: string, wallet: PersonalWallet): Promise<void>;
  reconcile(wallet: PersonalWallet): Promise<PortfolioSnapshot>;
  persist(snapshot: PortfolioSnapshot): Promise<void>;
}
export async function refreshOwnedPortfolio(wallet: PersonalWallet, port: PortfolioReconciliationPort): Promise<PortfolioSnapshot> {
  await port.readActionPolicy(wallet.ownerId, wallet);
  const snapshot = portfolioSnapshotSchema.parse(await port.reconcile(wallet));
  if (snapshot.ownerId !== wallet.ownerId || snapshot.walletId !== wallet.id
    || snapshot.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase()) throw new Error('Foreign portfolio evidence');
  await port.persist(snapshot);
  return snapshot;
}

/** SDK Data API declarations expose DecimalString; SDK may already have normalized
 * wire numbers, so marks remain indicative and are never available-unit evidence.
 * SDK entryCostUsdc is fee-exclusive and totalCostUsdc includes fees; do not add twice.
 */
export function readIndicativeClobMark(row: DataApiPosition, owned: OwnedPosition): string | null {
  if (owned.asset.kind !== 'clob' || row.wallet.toLowerCase() !== owned.depositWallet.toLowerCase()
    || row.assetId !== owned.asset.tokenId || row.conditionId.toLowerCase() !== owned.asset.conditionId.toLowerCase())
    throw new Error('Foreign Data API position');
  try {
    if (parseUnits(row.currentSize).toString() !== owned.ownedUnits) return null;
    return parseUnits(row.currentValue).toString();
  } catch { return null; } // excessive precision, negatives and unsupported number input are not rounded
}
