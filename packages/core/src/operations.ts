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
export type ExecutionOperation = {
  id: string;
  quoteId: string;
  draftRevisionId: string;
  walletId: string;
  mode: 'single' | 'combo';
  state: ExecutionState;
  labels: string[];
  maxDebitUnits: string;
  expiresAt: string;
  references: ExecutionReferences;
  fills: ExecutionFill[];
  recovery: 'not_needed' | 'pending' | 'manual_review';
  /** This flag never constitutes permission to place a fresh purchase. */
  mayResubmit: false;
};
export const terminalExecutionStates: ReadonlySet<ExecutionState> = new Set(['filled', 'failed', 'canceled']);
