import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../api-v1';

/** A quote is a review, not a replacement purchase intent. SQL repeats this check
 * under the owned-draft lock at claim time; this read alone is not a money lock.
 */
export async function assertPurchaseAvailable(db: SupabaseClient, ownerId: string, source: { draftId: string } | { quoteId: string }): Promise<void> {
  const { data, error } = 'draftId' in source
    ? await db.rpc('gambo_draft_purchase_state', { p_owner: ownerId, p_draft: source.draftId })
    : await db.rpc('gambo_quote_purchase_state', { p_owner: ownerId, p_quote: source.quoteId });
  if (error || !['clear', 'pending', 'placed'].includes(data)) throw new ApiError(503, 'PURCHASE_INTENT_UNAVAILABLE', 'This owned purchase intent could not be verified. Keep its original operation identity.');
  if (data === 'pending') throw new ApiError(409, 'DRAFT_REQUIRES_RECONCILIATION', 'This slip already has a submission awaiting reconciliation. A fresh quote cannot authorize another copy.');
  if (data === 'placed') throw new ApiError(409, 'DRAFT_ALREADY_PLACED', 'This slip already produced a position. See My Bets; a separately reviewed new slip is required for another purchase.');
}
