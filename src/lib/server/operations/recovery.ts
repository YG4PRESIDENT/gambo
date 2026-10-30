import { z } from '@gambo/core/validation';
import { unitsSchema } from '@gambo/core/money';
import { executionFillSchema, executionReferencesSchema, terminalExecutionStates, type ExecutionState } from '@gambo/core/operations';
import { assertRecordIntegrity, executionReferences, type ChallengeRecord } from '../trading/bridge';

const observationSchema = z.object({
  ownerId: z.uuid(), walletId: z.uuid(), references: executionReferencesSchema,
  status: z.enum(['pending', 'unknown', 'partially_filled', 'filled', 'failed', 'canceled']),
  /** Exhaustive cumulative confirmed fills, never acknowledgements or merely matched trades. */
  fills: z.array(executionFillSchema).max(1000),
}).strict();
export type ExecutionObservation = z.infer<typeof observationSchema>;
export type RecoveryLease = { record: ChallengeRecord; token: string; attempt: number };
export interface RecoveryStore {
  claimBatch(limit: number): Promise<RecoveryLease[]>;
  finish(lease: RecoveryLease, state: ExecutionState, result: Record<string, unknown>): Promise<void>;
}
/** No submit, sign, nonce creation, cancel or transfer capability exists on this port. */
export interface ExecutionRecoveryPort {
  lookup(input: {
    ownerId: string; walletId: string; references: ReturnType<typeof executionReferences>;
    review: ChallengeRecord['challenge']['review']; previousFills: z.infer<typeof executionFillSchema>[];
    reviewedOrder: ChallengeRecord['challenge']['review']['order'];
  }, signal: AbortSignal): Promise<ExecutionObservation>;
}

export function reconcileObservation(record: ChallengeRecord, raw: unknown): { state: ExecutionState; result: Record<string, unknown> } {
  assertRecordIntegrity(record);
  if (record.state === 'awaiting_signature' || terminalExecutionStates.has(record.state)) throw new Error('Operation is not recoverable');
  const observed = observationSchema.parse(raw), expected = executionReferences(record);
  if (observed.ownerId !== record.ownerId || observed.walletId !== record.walletId
    || observed.references.route !== expected.route || observed.references.orderDigest !== expected.orderDigest
    || observed.references.salt !== expected.salt || observed.references.rfqId !== expected.rfqId
    || observed.references.quoteId !== expected.quoteId
    || (expected.providerRef && observed.references.providerRef !== expected.providerRef)) throw new Error('Recovery ownership or order reference mismatch');
  if (observed.status !== 'unknown' && !observed.references.providerRef) throw new Error('Authoritative provider reference is required');
  const fills = observed.fills;
  if (new Set(fills.map((fill) => fill.id)).size !== fills.length) throw new Error('Duplicate fill reference');
  const previous = z.array(executionFillSchema).parse(record.result?.fills ?? []);
  for (const fill of previous) {
    if (!fills.some((next) => next.id === fill.id && JSON.stringify(next) === JSON.stringify(fill))) throw new Error('Confirmed fills cannot be lost or rewritten');
  }
  const review = record.challenge.review;
  let principal = 0n, platform = 0n, builder = 0n, quantity = 0n;
  for (const fill of fills) {
    if (fill.positionId !== review.order.tokenId || BigInt(fill.quantityUnits) === 0n || BigInt(fill.principalUnits) === 0n) throw new Error('Fill does not match the reviewed BUY position');
    quantity += BigInt(fill.quantityUnits); principal += BigInt(fill.principalUnits);
    platform += BigInt(fill.platformFeeUnits); builder += BigInt(fill.builderFeeUnits);
  }
  if (principal > BigInt(review.order.makerAmount) || platform > BigInt(review.platformFeeUnits)
    || builder > BigInt(review.builderFeeUnits) || principal + platform + builder > BigInt(review.totalDebitUnits)) throw new Error('Confirmed debit exceeds reviewed bounds');
  if ((observed.status === 'filled' && (!fills.length || quantity < BigInt(review.order.takerAmount)))
    || (observed.status === 'partially_filled' && !fills.length)
    || (observed.status === 'failed' && fills.length)) throw new Error('Lifecycle conflicts with confirmed fills');
  // A canceled remainder may coexist with filled units; it is not a refund or a rollback.
  const state: ExecutionState = observed.status === 'pending' ? (fills.length ? 'partially_filled' : 'submitted')
    : observed.status === 'unknown' ? (fills.length ? 'partially_filled' : record.state === 'submitted' ? 'submitted' : 'unknown') : observed.status;
  return { state, result: { ...(record.result ?? {}), providerRef: observed.references.providerRef,
    references: observed.references, fills, reconciliationCode: 'PROVIDER_OBSERVED' } };
}

/** One finite scheduler tick: at most five lookups, no HTTP handler polling, never a purchase. */
export async function runExecutionRecovery(input: {
  enabled: boolean; store: RecoveryStore; provider: ExecutionRecoveryPort;
  /** Policy must authorize *read/status*, not opening a new position. */
  authorizeRead(record: ChallengeRecord): Promise<void>;
  limit?: number;
}): Promise<{ enabled: boolean; inspected: number; updated: number }> {
  if (!input.enabled) return { enabled: false, inspected: 0, updated: 0 };
  const limit = z.number().int().min(1).max(5).parse(input.limit ?? 5);
  const leases = await input.store.claimBatch(limit);
  if (leases.length > limit) throw new Error('Recovery lease bound exceeded');
  let updated = 0;
  for (const lease of leases) {
    const { record } = lease;
    // Fail closed before invoking a provider on malformed/non-recoverable leased data.
    assertRecordIntegrity(record);
    if (record.state === 'awaiting_signature' || terminalExecutionStates.has(record.state)
      || !Number.isInteger(lease.attempt) || lease.attempt < 1 || lease.attempt > 8) throw new Error('Invalid recovery lease');
    let outcome: ReturnType<typeof reconcileObservation>;
    try {
      await input.authorizeRead(record);
      const signal = AbortSignal.timeout(8_000);
      // The adapter must honor the signal; race also bounds a broken adapter's returned promise.
      const observation = await boundedLookup(input.provider, record, signal);
      outcome = reconcileObservation(record, observation);
    } catch {
      outcome = { state: record.state === 'submitting' ? 'unknown' : record.state,
        result: { ...(record.result ?? {}), reconciliationCode: 'LOOKUP_UNCONFIRMED', references: executionReferences(record) } };
    }
    await input.store.finish(lease, outcome.state, outcome.result);
    updated++;
  }
  return { enabled: true, inspected: leases.length, updated };
}

async function boundedLookup(port: ExecutionRecoveryPort, record: ChallengeRecord, signal: AbortSignal) {
  return new Promise<ExecutionObservation>((resolve, reject) => {
    const abort = () => reject(new Error('Status lookup timed out; outcome remains unconfirmed'));
    signal.addEventListener('abort', abort, { once: true });
    port.lookup({ ownerId: record.ownerId, walletId: record.walletId, references: executionReferences(record),
      review: record.challenge.review, previousFills: z.array(executionFillSchema).parse(record.result?.fills ?? []),
      reviewedOrder: record.challenge.review.order }, signal).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Read-only Basket coordination. Children still need separate reviewed type-3 BUY signatures.
 * The trusted Basket planner supplies the exact IDs/allocations; never accept this plan from a client.
 * No retries, fallback, batch atomicity or automatic unwind is implied by this projection. */
export function basketProgress(plan: {
  ownerId: string; walletId: string; draftRevisionId: string; maxDebitUnits: string;
  children: { challengeId: string; quoteId: string; maxDebitUnits: string }[];
}, records: ChallengeRecord[]) {
  if (plan.children.length < 2 || plan.children.length > 10 || records.length !== plan.children.length
    || new Set(plan.children.map((child) => child.challengeId)).size !== plan.children.length) throw new Error('Basket requires 2–10 distinct authorized children');
  let total = 0n;
  const children = plan.children.map((child) => {
    const record = records.find((candidate) => candidate.challenge.id === child.challengeId);
    if (!record) throw new Error('Basket child is missing');
    assertRecordIntegrity(record);
    const review = record.challenge.review;
    if (record.ownerId !== plan.ownerId || record.walletId !== plan.walletId || review.mode !== 'single'
      || review.draftRevisionId !== plan.draftRevisionId || review.quoteId !== child.quoteId
      || review.totalDebitUnits !== child.maxDebitUnits) throw new Error('Basket child authorization mismatch');
    total += BigInt(unitsSchema.parse(child.maxDebitUnits));
    return { id: child.challengeId, state: record.state };
  });
  if (total > BigInt(unitsSchema.parse(plan.maxDebitUnits))) throw new Error('Basket allocations exceed reviewed budget');
  return { atomic: false as const, mayResubmit: false as const, children,
    complete: children.every((child) => terminalExecutionStates.has(child.state)),
    allFilled: children.every((child) => child.state === 'filled') };
}
