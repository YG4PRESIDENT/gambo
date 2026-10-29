import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient } from '@polymarket/client';
import { fetchOrderBook } from '@polymarket/client/actions';
import { z } from '@gambo/core/validation';
import { parseUnits, unitsSchema } from '@gambo/core/money';
import { positionMidpointMark } from '@gambo/core/position-marks';
import { broadcastLiveSquad } from './live';
type MarkBook = { bidPpm: string; askPpm: string; observedAt: string; hash: string };
const books = new Map<string, MarkBook>(), pending = new Map<string, Promise<MarkBook>>();
/** Direct book for the actual asset (including Combo only when a direct book exists).
 * Never multiply underlying legs into a fictional Combo mark or cash-out quote. */
export async function readIndicativePositionBook(asset: string, now = Date.now()): Promise<MarkBook> {
  const match = /^polymarket:137:(clob|combo):([1-9]\d*)$/.exec(asset); if (!match) throw new Error('Exact position asset required.');
  const cached = books.get(asset); if (cached && now >= Date.parse(cached.observedAt) && now - Date.parse(cached.observedAt) < 15000) return cached;
  if (pending.has(asset)) return pending.get(asset)!;
  const work = (async () => {
    const book = await fetchOrderBook(createPublicClient(), { assetId: match[2]! }, { retries: 0, timeout: 2500 });
    const timestamp = Number(book.timestamp);
    if (book.assetId !== match[2] || !Number.isSafeInteger(timestamp) || timestamp > now + 5000 || now - timestamp > 15000 || book.bids.length > 20000 || book.asks.length > 20000) throw new Error('Fresh exact indicative book unavailable.');
    const bids = book.bids.filter((v) => parseUnits(v.size) > 0n).map((v) => parseUnits(v.price));
    const asks = book.asks.filter((v) => parseUnits(v.size) > 0n).map((v) => parseUnits(v.price));
    if (!bids.length || !asks.length) throw new Error('Two-sided indicative mark unavailable.');
    const bid = bids.reduce((a,b) => a > b ? a : b), ask = asks.reduce((a,b) => a < b ? a : b);
    positionMidpointMark({ sharesUnits: '1', costBasisUnits: '0', bidPpm: bid.toString(), askPpm: ask.toString() });
    const value = { bidPpm: bid.toString(), askPpm: ask.toString(), observedAt: new Date(timestamp).toISOString(), hash: createHash('sha256').update(JSON.stringify({ asset, bid: bid.toString(), ask: ask.toString(), timestamp, venueHash: book.hash })).digest('hex') };
    if (books.size >= 200) books.delete(books.keys().next().value!); books.set(asset, value); return value;
  })();
  pending.set(asset, work); try { return await work; } finally { pending.delete(asset); }
}
const candidate = z.object({ receipt_id: z.uuid(), room_id: z.uuid(), asset: z.string(), remaining_units: unitsSchema, cost_basis_units: unitsSchema });
/** Bounded parallel READs only; CAS against current lot quantities rejects late marks after exits. */
export async function refreshLiveSquadMarks(db: SupabaseClient, read = readIndicativePositionBook) {
  const result = await db.rpc('gambo_squad_mark_candidates', { p_limit: 24 }); if (result.error) throw new Error('Mark scope unavailable.');
  const queue = z.array(candidate).max(24).parse(result.data ?? []), changed = new Set<string>();
  const consumers = Array.from({ length: Math.min(queue.length, 4) }, async () => {
    for (;;) { const item = queue.shift(); if (!item) return;
      try { const book = await read(item.asset); const saved = await db.rpc('gambo_store_squad_mark', { p_receipt: item.receipt_id, p_units: item.remaining_units, p_basis: item.cost_basis_units,
        p_bid: Number(book.bidPpm), p_ask: Number(book.askPpm), p_observed: book.observedAt, p_hash: book.hash });
        if (saved.error) throw new Error('Mark storage unconfirmed.'); if (saved.data === true) changed.add(item.room_id);
      } catch { /* Missing/stale/thin/crossed direct books are UNAVAILABLE, not zero or estimated leg products. */ }
    }
  });
  await Promise.all(consumers); for (const room of changed) await broadcastLiveSquad(db, room);
  return { refreshedRooms: changed.size };
}
