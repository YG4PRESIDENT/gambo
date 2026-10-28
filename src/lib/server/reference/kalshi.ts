import 'server-only';
import { createHash } from 'node:crypto';
import { z } from '@gambo/core/validation';
import { bestAskFromBids, edgeBps, type SharpEdge } from '@gambo/core/supertake';
import { legKey } from '@gambo/core/bets';
import type { SandboxPricedLeg } from '@gambo/core/sandbox';

const origin = 'https://api.elections.kalshi.com/trade-api/v2';
const marketSchema = z.object({ ticker: z.string().regex(/^[A-Z0-9-]{1,120}$/), title: z.string(),
  rules_primary: z.string(), rules_secondary: z.string().optional(), status: z.string(), updated_time: z.string().optional() });
export type ReferencePair = { legKey: string; ticker: string; side: 'yes' | 'no'; polymarketRulesHash: string; kalshiRulesHash: string; reviewRef: string };
// No fuzzy title/team match is accepted as identical settlement. Populate only after
// reviewing fixture/stat/threshold/period/overtime/tie/cancellation across both venues.
export const VERIFIED_REFERENCE_PAIRS: readonly ReferencePair[] = [];
export const rulesHash = (rules: string) => createHash('sha256').update(rules).digest('hex');
async function publicJson(path: string, transport: typeof fetch = fetch): Promise<unknown> {
  const response = await transport(`${origin}${path}`, { redirect: 'error', signal: AbortSignal.timeout(6500), headers: { Accept: 'application/json' }, cache: 'no-store' });
  if (!response.ok) throw new Error('Kalshi public feed unavailable.');
  const reader = response.body?.getReader(); if (!reader) throw new Error('Empty public feed.');
  const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length;
    if (size > 2000000) { await reader.cancel(); throw new Error('Public reference bound exceeded.'); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
let inventory: { at: number; result: { count: number; checkedAt: string; available: boolean } } | null = null;
let pending: Promise<{ count: number; checkedAt: string; available: boolean }> | null = null;
export async function kalshiFeedStatus() {
  if (inventory && Date.now() - inventory.at < 60000) return inventory.result;
  if (pending) return pending;
  pending = (async () => {
    let count = 0, available = false;
    try {
      const raw = await publicJson('/markets?limit=100&series_ticker=KXNFLGAME&status=open');
      const parsed = z.object({ markets: z.array(marketSchema).max(100), cursor: z.string().optional() }).parse(raw);
      count = parsed.markets.length; available = true;
    } catch { /* Outage is not a live quote or a zero spread. */ }
    const result = { count, checkedAt: new Date().toISOString(), available };
    inventory = { at: Date.now(), result }; return result;
  })().finally(() => { pending = null; });
  return pending;
}
export async function compareKalshiLeg(leg: SandboxPricedLeg, options: { model: boolean; rules: string;
  pairs?: readonly ReferencePair[]; transport?: typeof fetch; now?: number; executionAskPpm?: string }): Promise<SharpEdge> {
  const now = options.now ?? Date.now(), key = legKey(leg);
  const execution = options.executionAskPpm ? BigInt(options.executionAskPpm) : BigInt(leg.pricePpm) + 2000n < 1000000n ? BigInt(leg.pricePpm) + 2000n : 999999n;
  if (execution <= 0n || execution >= 1000000n || (!options.model && !options.executionAskPpm)) throw new Error('Fresh execution price required for a real reference comparison.');
  const base = { legKey: key, observedAt: new Date(now).toISOString(), executionAskPpm: execution.toString(), referenceFeeIncluded: false as const };
  const pair = (options.pairs ?? VERIFIED_REFERENCE_PAIRS).find((item) => item.legKey === key && item.reviewRef && item.polymarketRulesHash === rulesHash(options.rules));
  if (pair) try {
    if (!/^[A-Z0-9-]{1,120}$/.test(pair.ticker)) throw new Error('Invalid reviewed ticker.');
    const meta = z.object({ market: marketSchema }).parse(await publicJson(`/markets/${pair.ticker}`, options.transport)).market;
    if (meta.ticker !== pair.ticker || !['active', 'open'].includes(meta.status)
      || rulesHash(`${meta.rules_primary}\n${meta.rules_secondary ?? ''}`) !== pair.kalshiRulesHash) throw new Error('Reference settlement changed.');
    const book = bestAskFromBids(await publicJson(`/markets/${pair.ticker}/orderbook?depth=20`, options.transport), pair.side);
    if (!book) throw new Error('No executable-side reference level.');
    return { ...base, source: 'kalshi', ticker: pair.ticker, referenceAskPpm: book.askPpm, improvementBps: edgeBps(execution.toString(), book.askPpm),
      reason: 'Same-terms reviewed pair; top-of-book comparison, before reference fees/depth.', termsVerified: true };
  } catch { /* Never reuse a stale book as a current Kalshi edge. */ }
  if (options.model) {
    const seed = Number.parseInt(rulesHash(key).slice(0, 6), 16), reference = execution + BigInt(18000 + seed % 24000);
    const bounded = reference < 1000000n ? reference : 999999n;
    return { ...base, source: 'model', ticker: null, referenceAskPpm: bounded.toString(), improvementBps: edgeBps(execution.toString(), bounded.toString()),
      reason: 'Deterministic sandbox reference spread. Not a Kalshi observation.', termsVerified: false };
  }
  return { ...base, source: 'unavailable', ticker: null, referenceAskPpm: null, improvementBps: null, termsVerified: false,
    reason: pair ? 'Fresh verified reference unavailable.' : 'No reviewed same-settlement Kalshi pair. Similar team names are not enough.' };
}
