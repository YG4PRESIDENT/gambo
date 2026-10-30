import { z } from './validation';
import { moneyAddressSchema } from './funding';
import { signatureSchema } from './signing';

/** References only. Never persist a signature, token, credential, balance or price. */
export const financialMarkerSchema = z.object({
  kind: z.enum(['sell', 'wallet']), operationId: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(),
  ownerDid: z.string().regex(/^did:privy:[a-zA-Z0-9]+$/).max(200), ownerEoa: moneyAddressSchema,
  phase: z.enum(['reviewed', 'signing', 'submitting']),
}).strict();
export type FinancialMarker = z.infer<typeof financialMarkerSchema>;
export function sameFinancialOperation(a: FinancialMarker, b: FinancialMarker): boolean {
  return a.kind === b.kind && a.operationId === b.operationId && a.ownerId === b.ownerId
    && a.walletId === b.walletId && a.ownerDid === b.ownerDid && a.ownerEoa.toLowerCase() === b.ownerEoa.toLowerCase();
}
export function advanceFinancialMarker(previous: FinancialMarker | null, raw: unknown): FinancialMarker {
  const next = financialMarkerSchema.parse(raw);
  if (previous) {
    if (!sameFinancialOperation(previous, next)) throw new Error('Reconcile the original wallet operation before another action.');
    const phases = ['reviewed', 'signing', 'submitting'];
    if (phases.indexOf(next.phase) < phases.indexOf(previous.phase)) throw new Error('A signing attempt cannot be reset or automatically repeated.');
  }
  return next;
}
export function financialMarkerBelongsTo(marker: FinancialMarker, ownerDid: string | null, ownerEoa: string | null): boolean {
  return ownerDid === marker.ownerDid && ownerEoa?.toLowerCase() === marker.ownerEoa.toLowerCase();
}
/** Called ONLY by an explicit, exact-review UI action. A rejected prompt, crash,
 * persistence error, account change or lost acknowledgement cannot reset phase.
 * The original journal is persisted before either external side effect. */
export async function signAndSubmitOriginalFinancialAction<T>(original: FinancialMarker, ports: {
  current(): FinancialMarker | null;
  persist(marker: FinancialMarker): Promise<void>;
  guard(): void;
  assertReview(): void;
  sign(): Promise<string>;
  submit(signature: string): Promise<T>;
}): Promise<T> {
  const current = ports.current();
  if (!current || !sameFinancialOperation(current, original) || current.phase !== 'reviewed' || original.phase !== 'reviewed') {
    throw new Error('The original signing attempt cannot be repeated or replaced.');
  }
  ports.guard(); ports.assertReview();
  await ports.persist({ ...original, phase: 'signing' }); ports.guard();
  const signature = signatureSchema.parse(await ports.sign());
  ports.guard(); ports.assertReview();
  await ports.persist({ ...original, phase: 'submitting' }); ports.guard();
  return ports.submit(signature); // Exactly one call; no retries or fallback.
}
