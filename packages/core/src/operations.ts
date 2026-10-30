import { z } from 'zod';
import { unitsSchema } from './money';

/** Personal BUY execution only. Other financial purposes need their own authorization. */
export const executionStateSchema = z.enum([
  'awaiting_signature', 'submitting', 'submitted', 'unknown', 'partially_filled', 'filled', 'failed', 'canceled',
]);
export type ExecutionState = z.infer<typeof executionStateSchema>;
export const executionFillSchema = z.object({
  id: z.string().min(1).max(256),
  positionId: z.string().min(1).max(256),
  quantityUnits: unitsSchema,
  principalUnits: unitsSchema,
  platformFeeUnits: unitsSchema,
  builderFeeUnits: unitsSchema,
  transactionHash: z.string().regex(/^0x[\da-fA-F]{64}$/),
}).strict();
export type ExecutionFill = z.infer<typeof executionFillSchema>;
export const executionReferencesSchema = z.object({
  route: z.enum(['clob', 'combo']),
  orderDigest: z.string().regex(/^0x[\da-fA-F]{64}$/),
  salt: unitsSchema,
  rfqId: z.string().min(1).max(256).optional(),
  quoteId: z.string().min(1).max(256).optional(),
  providerRef: z.string().min(1).max(256).optional(),
}).strict();
export type ExecutionReferences = z.infer<typeof executionReferencesSchema>;
export const executionOperationSchema = z.object({
  id: z.uuid(), ownerId: z.uuid(), quoteId: z.uuid(), draftRevisionId: z.uuid(), walletId: z.uuid(),
  mode: z.enum(['single', 'combo']), state: executionStateSchema,
  labels: z.array(z.string().min(1).max(20000)).min(1).max(10),
  maxDebitUnits: unitsSchema, expiresAt: z.iso.datetime({ offset: true }),
  references: executionReferencesSchema, fills: z.array(executionFillSchema).max(1000),
  recovery: z.enum(['not_needed', 'pending', 'manual_review']),
  // A terminal receipt acknowledges an old operation, never a new spending authorization.
  mayResubmit: z.literal(false),
}).strict();
export type ExecutionOperation = z.infer<typeof executionOperationSchema>;
export const terminalExecutionStates: ReadonlySet<ExecutionState> = new Set(['filled', 'failed', 'canceled']);

export const terminalAcknowledgementSchema = z.object({
  operationId: z.uuid(), ownerId: z.uuid(), quoteId: z.uuid(), draftRevisionId: z.uuid(),
  state: z.enum(['filled', 'partial', 'failed', 'canceled']), mode: z.literal('basket').optional(), acknowledgedAt: z.iso.datetime(),
}).strict().superRefine((value,ctx)=>{if(value.state==='partial'&&value.mode!=='basket')ctx.addIssue({code:'custom',message:'Partial acknowledgement requires a terminal independent Basket.'});});
export type TerminalAcknowledgement = z.infer<typeof terminalAcknowledgementSchema>;
/** Called only after a fresh authenticated status read and an explicit acknowledgement. */
export function acknowledgeOperation(raw: unknown, pending: { challengeId: string; quoteId: string; draftRevisionId: string }, ownerId: string, now = new Date()): TerminalAcknowledgement {
  const operation = executionOperationSchema.parse(raw);
  if (operation.ownerId !== ownerId || operation.id !== pending.challengeId || operation.quoteId !== pending.quoteId
    || operation.draftRevisionId !== pending.draftRevisionId) throw new Error('The operation does not match this owned slip.');
  if (!terminalExecutionStates.has(operation.state)) throw new Error('This operation is not terminal. Keep its identity and reconcile; do not buy another copy.');
  return terminalAcknowledgementSchema.parse({ operationId: operation.id, ownerId, quoteId: operation.quoteId,
    draftRevisionId: operation.draftRevisionId, state: operation.state, acknowledgedAt: now.toISOString() });
}
