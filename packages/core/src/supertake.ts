import { z } from './validation';
import { legSchema } from './bets';
import { parseUnits, positiveUnitsSchema, unitsSchema } from './money';

export const basketStyleSchema = z.enum(['floor', 'equal', 'heater']);
export type BasketStyle = z.infer<typeof basketStyleSchema>;
/** Probability-weighted allocation, not a guarantee of safety or profit. */
export function basketWeights(prices: readonly string[], style: BasketStyle): number[] {
  if (prices.length < 2 || prices.length > 10) throw new Error('A Basket needs 2–10 picks.');
  const scores = prices.map((raw) => {
    const p = BigInt(positiveUnitsSchema.parse(raw));
    if (p >= 1000000n) throw new Error('Invalid implied probability.');
    return style === 'equal' ? 1n : style === 'floor' ? p : 1000000000000n / p;
  });
  return weightsFromScores(scores);
}
/** Equal allocation needs a count, not guessed market probabilities. */
export function equalBasketWeights(count: number): number[] {
  if (!Number.isInteger(count) || count < 2 || count > 10) throw new Error('A Basket needs 2–10 picks.');
  return weightsFromScores(Array.from({ length: count }, () => 1n));
}
function weightsFromScores(scores: readonly bigint[]): number[] {
  const sum = scores.reduce((a, b) => a + b, 0n), available = 10000 - scores.length;
  const result = scores.map((score) => 1 + Number(score * BigInt(available) / sum));
  const ranked = scores.map((score, i) => ({ i, remainder: score * BigInt(available) % sum }))
    .sort((a, b) => a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1);
  const remainder = 10000 - result.reduce((a, b) => a + b, 0);
  for (let i = 0; i < remainder; i++) result[ranked[i]!.i]!++;
  return result;
}
export const sharpEdgeSchema = z.object({ legKey: z.string(), source: z.enum(['kalshi', 'model', 'unavailable']),
  ticker: z.string().nullable(), referenceAskPpm: unitsSchema.nullable(), executionAskPpm: positiveUnitsSchema,
  improvementBps: z.number().int().nullable(), observedAt: z.iso.datetime(), reason: z.string().max(500),
  termsVerified: z.boolean(), referenceFeeIncluded: z.literal(false), executionIsModel: z.boolean().optional(),
  comparison_mode: z.enum(['INFORMATIONAL_BENCHMARK', 'SANDBOX_MODEL', 'UNAVAILABLE']).optional(),
  rulesDiffer: z.boolean().optional(), referenceSizeSufficient: z.boolean().optional() }).strict();
export type SharpEdge = z.infer<typeof sharpEdgeSchema>;
/** Exact cents for a read-only benchmark, never an executable price or hedge. */
export function informationalReferenceLabel(raw: string) {
  const p = BigInt(unitsSchema.parse(raw)); if (p > 1000000n) throw new Error('Invalid reference price.');
  const tail = (p % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `Ref: Kalshi ${p / 10000n}${tail ? `.${tail}` : ''}¢ (Informational — rules differ)`;
}
const copilotSelection = z.object({ leg: legSchema, label: z.string().max(500), weight: z.string() }).strict();
export const copilotResultSchema = z.object({ engine: z.enum(['catalog-copilot', 'deepseek', 'glm']), headline: z.string(), explanation: z.string(),
  selections: z.array(copilotSelection).max(10), questions: z.array(z.string()).max(20), mentionedAmount: z.string().nullable(),
  recommendedMode: z.enum(['single', 'combo', 'basket']), alternatives: z.array(z.object({ id: z.string(), original: z.string(), explanation: z.string(), selection: copilotSelection }).strict()).max(10) }).strict();
export type CopilotResult = z.infer<typeof copilotResultSchema>;
/** Fixed-point dollar prices only. Reject legacy integer cents and rounded numbers. */
export function fixedPointPrice(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(?:0|1)\.\d{1,6}$/.test(value)) throw new Error('Fixed-point dollar string required.');
  const price = parseUnits(value);
  if (price < 0n || price > 1000000n) throw new Error('Reference price outside dollar bounds.');
  return price;
}
export function bestAskFromBids(raw: unknown, side: 'yes' | 'no'): { askPpm: string; quantity: string } | null {
  const book = z.object({ orderbook_fp: z.object({ yes_dollars: z.array(z.tuple([z.string(), z.string()])).nullable().optional(),
    no_dollars: z.array(z.tuple([z.string(), z.string()])).nullable().optional() }) }).parse(raw);
  const levels = side === 'yes' ? book.orderbook_fp.no_dollars : book.orderbook_fp.yes_dollars;
  if (!levels?.length) return null;
  let best: { price: bigint; quantity: string } | null = null;
  for (const [price, quantity] of levels) {
    const p = fixedPointPrice(price);
    if (!/^\d+(?:\.\d{1,6})?$/.test(quantity) || parseUnits(quantity) === 0n) continue;
    if (!best || p > best.price) best = { price: p, quantity };
  }
  return best && best.price > 0n && best.price < 1000000n ? { askPpm: (1000000n - best.price).toString(), quantity: best.quantity } : null;
}
export function edgeBps(execution: string, reference: string): number {
  const p = BigInt(execution), r = BigInt(reference);
  if (p <= 0n || r <= 0n || p >= 1000000n || r >= 1000000n) throw new Error('Invalid comparison prices.');
  return Number((r - p) * 10000n / r);
}
