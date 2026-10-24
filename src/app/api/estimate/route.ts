import { z } from '@gambo/core/validation';
import { pickReferenceSchema } from '@/lib/takes';
import { resolvePicks } from '@/lib/server/resolve';
import { readJson } from '@/lib/server/http';
import { estimateFromAsks } from '@/lib/orderbook';
import type { Estimate } from '@/lib/types';

const schema = z.object({
  picks: z.array(pickReferenceSchema).min(1).max(3),
  stakeCents: z.number().int().min(100).max(50_000),
}).strict();
const bookSchema = z.object({
  asks: z.array(z.object({ price: z.string(), size: z.string() })),
  min_order_size: z.string(),
  timestamp: z.string(),
});
const unavailable = (reason: string) => Response.json({ kind: 'unavailable', reason } satisfies Estimate);

export async function POST(request: Request) {
  let input: z.infer<typeof schema>;
  try { input = await readJson(request, schema); }
  catch { return Response.json({ error: 'Choose valid picks and a preview amount from $1 to $500.' }, { status: 400 }); }

  if (input.picks.length > 1) {
    return Response.json({ kind: 'combo-unavailable', reason: 'All picks must win. This needs a separate Combo quote; we never multiply individual prices. Combo trading is not connected yet.' } satisfies Estimate);
  }
  try {
    const { picks, unavailable: missing } = await resolvePicks(input.picks);
    const pick = picks[0];
    if (missing || !pick?.tokenId) return unavailable('This pick is no longer available for a price preview.');
    const response = await fetch(`https://clob.polymarket.com/book?token_id=${pick.tokenId}`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return unavailable('An order-book price is not available from this connection. You can still share your opinion.');
    const book = bookSchema.parse(await response.json());
    const timestamp = Number(book.timestamp);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) return unavailable('The price snapshot is out of date. No return estimate is shown.');
    const estimate = estimateFromAsks(book.asks, input.stakeCents, book.min_order_size);
    if (!estimate) return unavailable('There is not enough visible liquidity, or this amount is below the market minimum.');
    return Response.json({ kind: 'estimate', ...estimate, fetchedAt: new Date().toISOString() } satisfies Estimate, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return unavailable('A fresh price is unavailable right now. No bet has been placed.');
  }
}
