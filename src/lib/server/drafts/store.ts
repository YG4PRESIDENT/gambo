import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { draftRevisionSchema, type DraftRevision } from '@gambo/core/bets';
import { z } from '@gambo/core/validation';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import { journalRecord, operationView } from '../operations/journal';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const rowSchema = z.object({
  id: uuid, draft_id: uuid, owner_id: uuid, revision: z.number().int().positive(),
  payload: z.unknown(), created_at: z.string().refine((value) => Number.isFinite(Date.parse(value))),
});
const columns = 'id,draft_id,owner_id,revision,payload,created_at';
const storageUnavailable = () => new ApiError(503, 'DRAFT_STORAGE_UNAVAILABLE', 'Your drafts are temporarily unavailable.');

/** Server rows supply identity and time. Never reconstruct them from a client's submitted revision. */
function ownedRevision(raw: unknown, actor: Actor): DraftRevision {
  const row = rowSchema.safeParse(raw);
  if (!row.success || row.data.owner_id !== actor.id.toLowerCase()) throw storageUnavailable();
  const draft = draftRevisionSchema.safeParse({
    id: row.data.id, draftId: row.data.draft_id, ownerId: row.data.owner_id, revision: row.data.revision,
    input: row.data.payload, createdAt: new Date(row.data.created_at).toISOString(),
  });
  if (!draft.success) throw storageUnavailable();
  return draft.data;
}

export async function appendOwnedDraftRevision(
  db: SupabaseClient, actor: Actor, rawRevision: unknown, expectedRevision: number, draftId?: string,
): Promise<DraftRevision> {
  const revision = draftRevisionSchema.parse(rawRevision);
  const expected = z.number().int().min(0).max(2_147_483_646).parse(expectedRevision);
  const id = uuid.parse(draftId ?? revision.draftId);
  if (revision.draftId.toLowerCase() !== id || revision.revision !== expected + 1) {
    throw new ApiError(409, 'DRAFT_REVISION_CONFLICT', 'The draft ID and revision must match the requested edit.');
  }
  // Intentionally omit client ownerId and createdAt. The RPC binds the verified owner
  // and database clock, and returns the original row on an identical revision-ID retry.
  const { data, error } = await db.rpc('gambo_append_draft_revision', {
    p_owner_id: actor.id, p_draft_id: id, p_expected_revision: expected,
    p_revision_id: revision.id.toLowerCase(), p_payload: revision.input,
  }).single();
  if (error) {
    if (error.code === 'P0002' || (error.code === '42501' && error.message === 'Draft owner mismatch')) {
      throw new ApiError(404, 'DRAFT_NOT_FOUND', 'Draft not found.');
    }
    if (error.code === '40001' || error.code === '23505') throw new ApiError(409, 'DRAFT_REVISION_CONFLICT', 'This revision conflicts with a saved edit. Reload the draft before editing.');
    if (error.code === '22023' || error.code === '23514') throw new ApiError(400, 'INVALID_DRAFT', 'The draft terms are invalid.');
    throw storageUnavailable();
  }
  const saved = ownedRevision(data, actor);
  if (saved.id !== revision.id.toLowerCase() || saved.draftId !== id || saved.revision !== expected + 1) throw storageUnavailable();
  return saved;
}

/** With revisionId, loads that immutable revision (not necessarily current) for quote producers. */
export async function loadOwnedDraftRevision(
  db: SupabaseClient, actor: Actor, draftId: string, revisionId?: string,
): Promise<DraftRevision> {
  const id = uuid.parse(draftId);
  let query = db.from('gambo_draft_revisions').select(columns).eq('owner_id', actor.id).eq('draft_id', id);
  if (revisionId !== undefined) query = query.eq('id', uuid.parse(revisionId));
  const { data, error } = await query.order('revision', { ascending: false }).limit(1).maybeSingle();
  if (error) throw storageUnavailable();
  if (!data) throw new ApiError(404, 'DRAFT_NOT_FOUND', 'Draft not found.');
  const draft = ownedRevision(data, actor);
  if (draft.draftId !== id || (revisionId !== undefined && draft.id !== revisionId.toLowerCase())) throw storageUnavailable();
  return draft;
}

/** Bounded full immutable chain for explicit cross-device restore; never quote/sign/submit. */
export async function loadOwnedDraftHistory(db: SupabaseClient, actor: Actor, draftId: string) {
  const id = uuid.parse(draftId);
  const { data, error } = await db.from('gambo_draft_revisions').select(columns)
    .eq('owner_id', actor.id).eq('draft_id', id).order('revision', { ascending: true }).limit(129);
  if (error) throw storageUnavailable();
  if (!data?.length) throw new ApiError(404, 'DRAFT_NOT_FOUND', 'Draft not found.');
  if (data.length > 128) throw new ApiError(409, 'DRAFT_HISTORY_LIMIT', 'This long revision history requires archival support before device restoration. The current slip was retained.');
  const revisions = data.map((row: unknown) => ownedRevision(row, actor));
  if (revisions.some((revision, index) => revision.draftId !== id || revision.revision !== index + 1)
    || Buffer.byteLength(JSON.stringify(revisions), 'utf8') > 170000) throw new ApiError(409, 'DRAFT_HISTORY_UNAVAILABLE', 'The complete exact history cannot safely be restored on this device. Nothing was replaced.');
  const active = await db.from('gambo_signing_challenges').select('*').eq('owner_id', actor.id)
    .in('payload->challenge->review->>draftRevisionId', revisions.map((revision) => revision.id))
    .in('state', ['submitting', 'submitted', 'unknown', 'partially_filled']).order('created_at', { ascending: false }).limit(1);
  if (active.error) throw storageUnavailable();
  const blockingOperation = active.data?.[0] ? operationView(journalRecord(active.data[0])) : null;
  if (blockingOperation && (blockingOperation.ownerId !== actor.id || !revisions.some((revision) => revision.id === blockingOperation.draftRevisionId))) throw storageUnavailable();
  return { revisions, blockingOperation };
}

/** Latest revisions of the 100 most recently edited owned drafts; no private history fan-out. */
export async function listOwnedDrafts(db: SupabaseClient, actor: Actor): Promise<DraftRevision[]> {
  const { data, error } = await db.rpc('gambo_list_owned_drafts', { p_owner_id: actor.id });
  if (error || !Array.isArray(data)) throw storageUnavailable();
  return data.map((row: unknown) => ownedRevision(row, actor));
}
