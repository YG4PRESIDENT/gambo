import { z } from 'zod';
import { allocateUnits, positiveUnitsSchema, unitsSchema } from './money';
import { providerIdSchema } from './markets';

export const financialModeSchema = z.enum(['single', 'combo', 'basket']);
export const legSchema = z.object({
  eventId: providerIdSchema,
  marketId: providerIdSchema,
  outcomeIndex: z.number().int().nonnegative(),
}).strict().readonly();
export type Leg = z.infer<typeof legSchema>;
export function legKey(leg: Leg): string { return `${leg.eventId}:${leg.marketId}:${leg.outcomeIndex}`; }

const common = {
  text: z.string().trim().min(1).max(4_000),
  budgetUnits: positiveUnitsSchema,
};
export const draftInputSchema = z.discriminatedUnion('mode', [
  z.object({ ...common, mode: z.literal('single'), legs: z.array(legSchema).length(1).readonly() }).strict(),
  z.object({ ...common, mode: z.literal('combo'), legs: z.array(legSchema).min(2).max(10).readonly() }).strict(),
  z.object({ ...common, mode: z.literal('basket'), legs: z.array(legSchema).min(2).max(10).readonly(),
    weightsBps: z.array(z.number().int().min(1).max(10_000)).min(2).max(10).readonly(),
  }).strict(),
]).superRefine((draft, ctx) => {
  const markets = new Set(draft.legs.map((leg) => leg.marketId));
  if (markets.size !== draft.legs.length) ctx.addIssue({ code: 'custom', message: 'Choose one outcome per market; no duplicate legs' });
  if (draft.mode === 'basket' && (draft.weightsBps.length !== draft.legs.length || draft.weightsBps.reduce((sum, n) => sum + n, 0) !== 10_000)) {
    ctx.addIssue({ code: 'custom', message: 'Basket weights must match every leg and total 10000 basis points' });
  }
}).readonly();
export type DraftInput = z.infer<typeof draftInputSchema>;

export const draftRevisionSchema = z.object({
  id: z.uuid(),
  draftId: z.uuid(),
  ownerId: z.uuid().nullable(), // guest exploration is allowed; durable financial writes require a verified owner
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  input: draftInputSchema,
}).strict().readonly();
export type DraftRevision = z.infer<typeof draftRevisionSchema>;

export type DraftRuntime = { randomUUID(): string; now(): Date };
const defaultRuntime: DraftRuntime = { randomUUID: () => globalThis.crypto.randomUUID(), now: () => new Date() };
export function createDraft(input: unknown, ownerId: string | null = null, runtime: DraftRuntime = defaultRuntime): DraftRevision {
  return draftRevisionSchema.parse({ id: runtime.randomUUID(), draftId: runtime.randomUUID(), ownerId,
    revision: 1, createdAt: runtime.now().toISOString(), input });
}
export function reviseDraft(previous: DraftRevision, input: unknown, expectedRevision: number, runtime: DraftRuntime = defaultRuntime): DraftRevision {
  const current = draftRevisionSchema.parse(previous);
  if (expectedRevision !== current.revision) throw new Error('Draft revision conflict');
  return draftRevisionSchema.parse({ ...current, id: runtime.randomUUID(), revision: current.revision + 1,
    createdAt: runtime.now().toISOString(), input });
}

const costSchema = z.object({
  principalUnits: positiveUnitsSchema,
  platformFeeUnits: unitsSchema,
  builderFeeUnits: unitsSchema,
  totalDebitUnits: positiveUnitsSchema,
}).strict().superRefine((cost, ctx) => {
  if (Object.values(cost).some((value) => !unitsSchema.safeParse(value).success)) return;
  if (BigInt(cost.principalUnits) + BigInt(cost.platformFeeUnits) + BigInt(cost.builderFeeUnits) !== BigInt(cost.totalDebitUnits)) {
    ctx.addIssue({ code: 'custom', message: 'Total debit must equal principal plus disclosed fees' });
  }
}).readonly();
const quoteFields = {
  id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), draftRevisionId: z.uuid(),
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  builderCode: z.string().regex(/^0x[\da-fA-F]{64}$/),
  cost: costSchema,
};
/** Buy-side executable terms only. An indicative catalog mark is intentionally not a quote. */
export const buyQuoteSchema = z.discriminatedUnion('mode', [
  z.object({ ...quoteFields, mode: z.literal('single'), legKeys: z.array(z.string().min(1)).length(1).readonly() }).strict(),
  z.object({ ...quoteFields, mode: z.literal('combo'), legKeys: z.array(z.string().min(1)).min(2).max(10).readonly(), rfqId: z.string().min(1).max(200) }).strict(),
  z.object({ ...quoteFields, mode: z.literal('basket'), legKeys: z.array(z.string().min(1)).min(2).max(10).readonly(),
    allocations: z.array(z.object({ legKey: z.string().min(1), cost: costSchema }).strict().readonly()).min(2).max(10).readonly(),
  }).strict(),
]).superRefine((quote, ctx) => {
  if (Date.parse(quote.expiresAt) <= Date.parse(quote.issuedAt)) ctx.addIssue({ code: 'custom', message: 'Quote expiry must follow issuance' });
  if (new Set(quote.legKeys).size !== quote.legKeys.length) ctx.addIssue({ code: 'custom', message: 'Duplicate quote leg' });
  if (quote.mode === 'basket') {
    if (!costSchema.safeParse(quote.cost).success || quote.allocations.some((allocation) => !costSchema.safeParse(allocation.cost).success)) return;
    if (quote.allocations.length !== quote.legKeys.length || quote.allocations.some((allocation, i) => allocation.legKey !== quote.legKeys[i])) {
      ctx.addIssue({ code: 'custom', message: 'Every basket leg requires its own ordered allocation' });
    }
    for (const field of ['principalUnits', 'platformFeeUnits', 'builderFeeUnits', 'totalDebitUnits'] as const) {
      if (quote.allocations.reduce((sum, allocation) => sum + BigInt(allocation.cost[field]), 0n) !== BigInt(quote.cost[field])) {
        ctx.addIssue({ code: 'custom', message: `Basket ${field} does not reconcile` });
      }
    }
  }
}).readonly();
export type BuyQuote = z.infer<typeof buyQuoteSchema>;

/** Validation is not user consent, signature verification or proof the venue will fill. */
export function assertQuoteMatchesDraft(rawQuote: unknown, rawDraft: DraftRevision, context: { ownerId: string; walletId: string; now?: number }): BuyQuote {
  const quote = buyQuoteSchema.parse(rawQuote);
  const draft = draftRevisionSchema.parse(rawDraft);
  const now = context.now ?? Date.now();
  if (!Number.isFinite(now)) throw new Error('Invalid quote clock');
  if (quote.ownerId !== context.ownerId || quote.walletId !== context.walletId || (draft.ownerId !== null && draft.ownerId !== context.ownerId)) throw new Error('Quote ownership mismatch');
  if (quote.draftRevisionId !== draft.id) throw new Error('Quote belongs to another draft revision');
  if (quote.mode !== draft.input.mode) throw new Error('Financial mode changed; a new reviewed revision is required');
  if (Date.parse(quote.issuedAt) > now || Date.parse(quote.expiresAt) <= now) throw new Error('Quote is not currently valid');
  if (BigInt(quote.cost.totalDebitUnits) > BigInt(draft.input.budgetUnits)) throw new Error('Quote exceeds approved all-in budget');
  const keys = draft.input.legs.map(legKey);
  if (quote.legKeys.length !== keys.length || quote.legKeys.some((key, i) => key !== keys[i])) throw new Error('Quoted legs differ from reviewed draft');
  if (quote.mode === 'basket' && draft.input.mode === 'basket') {
    const caps = allocateUnits(BigInt(draft.input.budgetUnits), draft.input.weightsBps);
    if (quote.allocations.some((allocation, i) => BigInt(allocation.cost.totalDebitUnits) > caps[i]!)) throw new Error('Basket allocation exceeds reviewed leg budget');
  }
  return quote;
}
