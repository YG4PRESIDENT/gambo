import type { SupabaseClient } from '@supabase/supabase-js';
import { executionFillSchema, executionStateSchema, terminalExecutionStates, type ExecutionOperation } from '@gambo/core/operations';
import { z } from '@gambo/core/validation';
import { assertRecordIntegrity, executionReferences, TradeError, type ChallengeRecord } from '../trading/bridge';
import type { RecoveryLease, RecoveryStore } from './recovery';

export function journalRecord(row: Record<string, unknown>): ChallengeRecord {
  const payload = row.payload as ChallengeRecord | undefined;
  if (!payload || payload.ownerId !== row.owner_id || payload.walletId !== row.wallet_id
    || payload.challenge?.id !== row.id || payload.challenge.review.quoteId !== row.quote_id) {
    throw new TradeError(409, 'JOURNAL_INTEGRITY_ERROR', 'Operation ownership or immutable terms differ.');
  }
  const record = { ...payload, state: executionStateSchema.parse(row.state), result: row.result as Record<string, unknown> | null };
  assertRecordIntegrity(record);
  return record;
}

/** No credentials, raw signatures, provider request bytes or private account headers leave this projection. */
export function operationView(record: ChallengeRecord, attempts = 0): ExecutionOperation {
  assertRecordIntegrity(record);
  const review = record.challenge.review;
  return {
    id: record.challenge.id, ownerId: record.ownerId, quoteId: review.quoteId, draftRevisionId: review.draftRevisionId,
    walletId: record.walletId, mode: review.mode, state: record.state, labels: [...review.labels],
    maxDebitUnits: review.totalDebitUnits, expiresAt: record.challenge.expiresAt,
    references: executionReferences(record),
    fills: z.array(executionFillSchema).max(1000).parse(record.result?.fills ?? []),
    recovery: record.state === 'awaiting_signature' || terminalExecutionStates.has(record.state) ? 'not_needed'
      : attempts >= 8 ? 'manual_review' : 'pending',
    mayResubmit: false,
  };
}

export async function readOperation(db: SupabaseClient, ownerId: string, id: string): Promise<ExecutionOperation> {
  z.uuid().parse(id);
  const { data, error } = await db.from('gambo_signing_challenges').select('*').eq('id', id).eq('owner_id', ownerId).maybeSingle();
  if (error) throw new TradeError(503, 'OPERATION_STORAGE_UNAVAILABLE', 'Operation status is unavailable. Do not submit a replacement.');
  if (!data) throw new TradeError(404, 'OPERATION_NOT_FOUND', 'Operation not found.');
  return operationView(journalRecord(data), Number(data.recovery_attempts ?? 0));
}

/** Revoke only an unused local signing authorization, NOT a submitted venue order.
 * PostgreSQL arbitrates revocation versus the first claim; an unknown outcome is never reset.
 */
export async function revokeUnusedAuthorization(db: SupabaseClient, ownerId: string, id: string): Promise<ExecutionOperation> {
  await readOperation(db, ownerId, id); // owned/not-found semantics; no opening-position eligibility
  const { data, error } = await db.rpc('gambo_revoke_unused_authorization', { p_id: id, p_owner: ownerId });
  if (error) throw new TradeError(503, 'REVOCATION_UNCONFIRMED', 'Revocation is not confirmed. Keep the original operation identity.');
  if (data !== true) throw new TradeError(409, 'AUTHORIZATION_ALREADY_CLAIMED', 'Submission may already exist. This is not a venue-order cancellation; reconcile the original operation.');
  return readOperation(db, ownerId, id);
}

/** Stable ID pagination, not a claim of chronological UUID ordering. No venue call on GET. */
export async function listOperations(db: SupabaseClient, ownerId: string, limit: number, cursor?: string) {
  z.number().int().min(1).max(50).parse(limit);
  if (cursor) z.uuid().parse(cursor);
  let query = db.from('gambo_signing_challenges').select('*').eq('owner_id', ownerId).order('id', { ascending: false }).limit(limit + 1);
  if (cursor) query = query.lt('id', cursor);
  const { data, error } = await query;
  if (error) throw new TradeError(503, 'OPERATION_STORAGE_UNAVAILABLE', 'Operation history is unavailable.');
  const rows = data ?? [];
  const page = rows.slice(0, limit);
  return { operations: page.map((row) => operationView(journalRecord(row), Number(row.recovery_attempts ?? 0))),
    nextCursor: rows.length > limit ? String(page[page.length - 1]!.id) : null };
}

/** Service-only scheduler store. Leases, bounded attempts and immutable claims live in PostgreSQL. */
export function recoveryStore(db: SupabaseClient): RecoveryStore {
  return {
    async claimBatch(limit) {
      const { data, error } = await db.rpc('gambo_lease_execution_recovery', { p_limit: limit });
      if (error) throw new TradeError(503, 'RECOVERY_STORAGE_UNAVAILABLE', 'Recovery journal is unavailable.');
      return (data ?? []).map((row: Record<string, unknown>): RecoveryLease => ({
        record: journalRecord(row), token: z.uuid().parse(row.recovery_lease),
        attempt: z.number().int().min(1).max(8).parse(row.recovery_attempts),
      }));
    },
    async finish(lease, state, result) {
      const { data, error } = await db.rpc('gambo_reconcile_execution', {
        p_id: lease.record.challenge.id, p_owner: lease.record.ownerId, p_lease: lease.token, p_state: state, p_result: result,
      });
      if (error || data !== true) throw new TradeError(503, 'RECOVERY_WRITE_UNCONFIRMED', 'Recovery write is unconfirmed. No replacement purchase is permitted.');
    },
  };
}
