import { z } from 'zod';
import { draftInputSchema, financialModeSchema, legKey, type DraftInput } from './bets';
import { phaseOneCompetitionSchema, providerIdSchema, type CatalogEvent } from './markets';

/** Explicit public allowlist. No free-text take, stake, owner/wallet, price or authorization. */
export const sharedLegSchema = z.object({
  eventId: providerIdSchema, marketId: providerIdSchema,
  outcomeIndex: z.number().int().nonnegative(),
  competition: phaseOneCompetitionSchema,
  eventTitle: z.string().min(1).max(2000), startsAt: z.iso.datetime({ offset: true }).nullable(),
  question: z.string().min(1).max(4000), outcomeLabel: z.string().min(1).max(2000),
  marketType: z.string().min(1).max(200),
  groupTitle: z.string().max(2000).nullable(), line: z.string().max(200).nullable(),
  rules: z.string().min(1).max(24000),
}).strict().readonly();
export const publicSlipSchema = z.object({
  version: z.literal(1), id: z.uuid(), capturedAt: z.iso.datetime(),
  mode: financialModeSchema, legs: z.array(sharedLegSchema).min(1).max(10).readonly(),
  weightsBps: z.array(z.number().int().min(1).max(10000)).min(2).max(10).readonly().optional(),
  priceKind: z.literal('none'),
}).strict().superRefine((slip, ctx) => {
  if ((slip.mode === 'single') !== (slip.legs.length === 1)) ctx.addIssue({ code: 'custom', message: 'Invalid leg count for mode' });
  if (new Set(slip.legs.map(legKey)).size !== slip.legs.length || new Set(slip.legs.map((leg) => leg.marketId)).size !== slip.legs.length) ctx.addIssue({ code: 'custom', message: 'Duplicate market' });
  if (slip.mode === 'basket') {
    if (!slip.weightsBps || slip.weightsBps.length !== slip.legs.length || slip.weightsBps.reduce((sum, n) => sum + n, 0) !== 10000) ctx.addIssue({ code: 'custom', message: 'Invalid basket weights' });
  } else if (slip.weightsBps !== undefined) ctx.addIssue({ code: 'custom', message: 'Weights require Basket mode' });
}).readonly();
export type PublicSlip = z.infer<typeof publicSlipSchema>;

/** Exact catalog descriptions/rules; refuses missing rules or a different fixture/outcome. */
export function snapshotDraft(input: DraftInput, events: readonly CatalogEvent[], id: string, capturedAt: string): PublicSlip {
  const draft = draftInputSchema.parse(input);
  const legs = draft.legs.map((leg) => {
    const matches = events.filter((event) => event.id === leg.eventId);
    if (matches.length !== 1) throw new Error('Exact event unavailable');
    const event = matches[0]!;
    const markets = event.markets.filter((market) => market.eventId === event.id && market.id === leg.marketId);
    if (markets.length !== 1) throw new Error('Exact market unavailable');
    const market = markets[0]!;
    const outcomes = market.outcomes.filter((outcome) => outcome.index === leg.outcomeIndex);
    if (outcomes.length !== 1 || !market.rules?.trim()) throw new Error('Exact outcome/rules unavailable');
    return { eventId: leg.eventId, marketId: leg.marketId, outcomeIndex: leg.outcomeIndex,
      competition: event.competition, eventTitle: event.title, startsAt: event.startsAt,
      question: market.question, outcomeLabel: outcomes[0]!.label, marketType: market.marketType,
      groupTitle: market.groupTitle, line: market.line, rules: market.rules };
  });
  return publicSlipSchema.parse({ version: 1, id, capturedAt, mode: draft.mode, legs,
    ...(draft.mode === 'basket' ? { weightsBps: draft.weightsBps } : {}), priceKind: 'none' });
}
