import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { draftInputSchema } from '@gambo/core/bets';
import { publicSlipSchema, snapshotDraft, type PublicSlip } from '@gambo/core/sharing';
import { ApiError } from '../api-v1';
import { getCatalogEvent } from '../markets/catalog';
import { rateLimit, recordAudit } from '../security/boundaries';

export function publicShareDatabase(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new ApiError(503, 'SHARES_NOT_CONFIGURED', 'Public sharing storage is not configured.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export async function publishShare(db: SupabaseClient, ownerId: string, draftId: string, revisionId: string): Promise<PublicSlip> {
  await rateLimit(db, 'share_publish', ownerId);
  const { data, error } = await db.from('gambo_draft_revisions').select('payload').eq('id', revisionId).eq('draft_id', draftId).eq('owner_id', ownerId).maybeSingle();
  if (error) throw new ApiError(503, 'SHARE_STORAGE_UNAVAILABLE', 'Draft storage is unavailable.');
  if (!data) throw new ApiError(404, 'DRAFT_NOT_FOUND', 'Owned draft revision not found.');
  const draft = draftInputSchema.parse(data.payload);
  // Fetch exact IDs, never search/substitute a similar outcome. No prices are copied.
  let snapshot: PublicSlip;
  try {
    const ids = [...new Set(draft.legs.map((leg) => leg.eventId))];
    const events = await Promise.all(ids.map((id) => getCatalogEvent(id)));
    snapshot = snapshotDraft(draft, events.filter((event) => event !== null), crypto.randomUUID(), new Date().toISOString());
  } catch { throw new ApiError(503, 'SHARE_CONTEXT_UNAVAILABLE', 'Exact public selections and settlement rules are unavailable.'); }
  // Records an allowed publication attempt, not a claim that storage succeeded.
  await recordAudit(db, { action: 'share_publish', outcome: 'allowed', requestId: crypto.randomUUID() });
  const result = await db.from('gambo_public_slips').insert({ id: snapshot.id, owner_id: ownerId, draft_revision_id: revisionId, snapshot });
  if (result.error) throw new ApiError(503, 'SHARE_STORAGE_UNAVAILABLE', 'The public snapshot could not be saved.');
  return snapshot;
}
export async function readShare(db: SupabaseClient, id: string): Promise<PublicSlip> {
  await rateLimit(db, 'share_read', 'public-global');
  const { data, error } = await db.from('gambo_public_slips').select('snapshot').eq('id', id).maybeSingle();
  if (error) throw new ApiError(503, 'SHARE_STORAGE_UNAVAILABLE', 'Public sharing is unavailable.');
  if (!data) throw new ApiError(404, 'SHARE_NOT_FOUND', 'This shared slip is unavailable.');
  const parsed = publicSlipSchema.safeParse(data.snapshot);
  if (!parsed.success || parsed.data.id !== id) throw new ApiError(503, 'SHARE_CONTEXT_INVALID', 'This shared snapshot cannot be displayed safely.');
  return parsed.data;
}
