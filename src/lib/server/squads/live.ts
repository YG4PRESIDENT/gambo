import 'server-only';
import { randomUUID } from 'node:crypto';
import { decodeJwt, SignJWT } from 'jose';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { draftInputSchema, legKey, legSchema, type DraftInput } from '@gambo/core/bets';
import { squadBindingSchema, squadDraftSchema, squadEventSchema, squadRoomSchema, oppositeLegs, type SquadRoom } from '@gambo/core/squads';
import { equalBasketWeights } from '@gambo/core/supertake';
import { ApiError } from '../api-v1';
import { getCatalogEvent } from '../markets/catalog';
import type { Actor } from '../trading/bridge';
import { nodeFinancialDatabase } from '../trading/runtime';
const name = z.string().trim().min(1).max(24).regex(/^[\p{L}\p{N} _.-]+$/u);
const roomSchema = z.object({ id: z.uuid(), creator_id: z.uuid(), title: z.string(), revision: z.number().int(), locked: z.boolean(), version: z.number().int() });
export function assertLiveSquads() { if (executionEnvironment(process.env) !== 'live') throw new ApiError(404, 'NOT_FOUND', 'Use the separate Sandbox room service.'); }
async function exactPicks(input: DraftInput, memberId: string) {
  const picks = [];
  for (const leg of input.legs) {
    const event = await getCatalogEvent(leg.eventId), market = event?.markets.find((m) => m.id === leg.marketId), outcome = market?.outcomes.find((o) => o.index === leg.outcomeIndex);
    if (!event || !market || !outcome || market.outcomes.length !== 2 || ![0, 1].includes(leg.outcomeIndex) || market.clobStatus !== 'open' || !market.rules) throw new ApiError(409, 'SQUAD_MARKET_UNAVAILABLE', 'The exact binary market and settlement terms must be available. Nothing was substituted.');
    picks.push({ leg, label: `${market.question} — ${outcome.label}`, addedBy: memberId });
  }
  return picks;
}
export async function readLiveSquadRoom(request: Request, id: string, actor?: Actor, db: SupabaseClient = nodeFinancialDatabase()): Promise<SquadRoom> {
  assertLiveSquads(); z.uuid().parse(id);
  const [r, m] = await Promise.all([db.from('squad_rooms').select('*').eq('id', id).maybeSingle(), db.from('squad_members').select('owner_id,public_id,display_name,position_status').eq('room_id', id).limit(24)]);
  if (r.error || !r.data || m.error) throw new ApiError(404, 'SQUAD_NOT_FOUND', 'This room is unavailable.');
  const room = roomSchema.parse(r.data), members = z.array(z.object({ owner_id: z.uuid(), public_id: z.uuid(), display_name: z.string(), position_status: z.enum(['DRAFT','ACTIVE','PARTIALLY_EXITED','EXITED','SETTLED']) })).parse(m.data), me = members.find((member) => member.owner_id === actor?.id);
  const [d, e, receipts, exposure] = await Promise.all([db.from('squad_draft_revisions').select('draft').eq('room_id', id).eq('revision', room.revision).single(),
    db.from('squad_events').select('id,sequence,kind,revision,body,created_at').eq('room_id', id).order('sequence', { ascending: false }).limit(100),
    me ? db.from('squad_receipts').select('owner_id,stance,body,id').eq('room_id', id).eq('revision', room.revision).limit(24) : Promise.resolve({ data: [], error: null }),
    me ? db.rpc('gambo_squad_exposure', { p_room: id }) : Promise.resolve({ data: [], error: null })]);
  if (d.error || e.error || receipts.error || exposure.error) throw new ApiError(503, 'SQUAD_READ_UNAVAILABLE', 'Refresh the original room.');
  const events = (e.data ?? []).filter((v) => !!me || !['buy', 'sell', 'redeem'].includes(v.kind)).reverse().map((v) => squadEventSchema.parse({ receiptId: null, stance: null, stakeUnits: '0', payoutUnits: '0', mode: null,
    legs: [], positionIds: [], parentReceiptId: null, ...v.body, id: v.id, sequence: v.sequence, kind: v.kind, revision: v.revision, createdAt: new Date(v.created_at).toISOString() }));
  const scopes = z.array(z.object({ receipt_id: z.uuid(), owner_id: z.uuid(), position_status: z.string(), remaining_units: z.string().regex(/^\d+$/), cost_basis_units: z.string().regex(/^\d+$/),
    mark_units: z.string().nullable(), returned_units: z.string().nullable(), unrealized_pnl_units: z.string().nullable(), realized_pnl_units: z.string().nullable(), mark_observed_at: z.string().nullable(), tracked_scope: z.boolean() })).max(24).parse(exposure.data ?? []);
  // Tracked receipt scope only. No simulated mark, external-wallet basis guess or pooled position.
  return squadRoomSchema.parse({ realm: 'live', id, title: room.title, revision: room.revision, locked: room.locked, version: room.version,
    draft: squadDraftSchema.parse(d.data.draft), creatorId: members.find((v) => v.owner_id === room.creator_id)!.public_id, me: me?.public_id ?? null,
    members: (me ? members : []).map((v) => { const owned = (receipts.data ?? []).filter((p) => p.owner_id === v.owner_id), stake = owned.reduce((s, p) => s + BigInt(p.body.stakeUnits), 0n);
      const personal = scopes.filter((p) => p.owner_id === v.owner_id && owned.some((r) => r.id === p.receipt_id)), tracked = personal.length === owned.length && personal.every((p) => p.tracked_scope);
      const sum = (key: 'mark_units'|'returned_units'|'unrealized_pnl_units'|'realized_pnl_units') => tracked && personal.every((p) => p[key] !== null) ? personal.reduce((s,p) => s + BigInt(p[key]!), 0n).toString() : null;
      const unrealized = sum('unrealized_pnl_units'), realized = sum('realized_pnl_units'), dates = personal.flatMap((p) => p.mark_observed_at ? [Date.parse(p.mark_observed_at)] : []);
      return { id: v.public_id, displayName: v.display_name, isCreator: v.owner_id === room.creator_id, stance: owned[0]?.stance ?? null, openPositions: tracked ? personal.filter((p) => BigInt(p.remaining_units)>0n).length : null,
        positionStatus: v.position_status, stakeUnits: stake.toString(), markUnits: sum('mark_units'), returnedUnits: sum('returned_units'), unrealizedPnlUnits: unrealized, realizedPnlUnits: realized,
        pnlUnits: unrealized !== null && realized !== null ? (BigInt(unrealized)+BigInt(realized)).toString() : null,
        markObservedAt: dates.length ? new Date(Math.min(...dates)).toISOString() : null, updatedAt: new Date().toISOString() }; }),
    events, multiplierPpm: null, markSource: scopes.some((p) => p.mark_observed_at !== null) ? 'venue-indicative' : 'unavailable', memberCount: members.length, streamCursor: events.at(-1)?.sequence ?? 0, shareUrl: `${new URL(request.url).origin}/squad/${id}` });
}
export async function broadcastLiveSquad(db: SupabaseClient, id: string) {
  // Invalidation ONLY. Subscribers always reread authorized durable SQL state. No order tools.
  if (!/\.supabase\.co$/.test(new URL(process.env.SUPABASE_URL ?? 'https://unconfigured.invalid').hostname)) return false;
  const channel = db.channel(`squad:${z.uuid().parse(id)}`, { config: { private: true } });
  try { return (await channel.httpSend('changed', { roomId: id }, { timeout: 2500 })).success; } catch { return false; /* Durable outbox + SQL/SSE retain the original update. */ }
  finally { await db.removeChannel(channel); }
}
async function mutate(db: SupabaseClient, actor: Actor, id: string, kind: string, revision: number, body: unknown) {
  const r = await db.rpc('gambo_squad_mutate', { p_owner: actor.id, p_room: id, p_kind: kind, p_revision: revision, p_body: body });
  if (r.error || r.data !== true) throw new ApiError(409, 'SQUAD_UPDATE_UNCONFIRMED', 'Refresh this original room. The revision changed, is locked, or belongs to another pick author.');
  await broadcastLiveSquad(db, id);
}
export async function liveSquadWrite(request: Request, actor: Actor, db: SupabaseClient, id: string | null, raw: unknown) {
  assertLiveSquads();
  if (!id) {
    const body = z.object({ id: z.uuid(), displayName: name, title: z.string().min(1).max(80), input: draftInputSchema }).strict().parse(raw);
    const memberId = randomUUID(), picks = await exactPicks(body.input, memberId), draft = squadDraftSchema.parse({ input: { ...body.input, text: 'Squad draft', budgetUnits: '25000000' }, source: 'live', picks });
    await mutate(db, actor, body.id, 'create', 1, { title: body.title, displayName: body.displayName, memberId, draft });
    return { room: await readLiveSquadRoom(request, body.id, actor, db) };
  }
  z.uuid().parse(id);
  const body = z.discriminatedUnion('action', [z.object({ action: z.literal('join'), displayName: name }).strict(), z.object({ action: z.literal('lock'), revision: z.number().int().positive() }).strict(),
    z.object({ action: z.literal('toggle'), revision: z.number().int().positive(), leg: legSchema }).strict(),
    z.object({ action: z.literal('copy'), revision: z.number().int().positive(), receiptId: z.uuid().nullable(), fade: z.boolean() }).strict(),
    z.object({ action: z.literal('bind'), revision: z.number().int().positive(), ownedRevisionId: z.uuid(), binding: squadBindingSchema }).strict()]).parse(raw);
  if (body.action === 'join') { await mutate(db, actor, id, 'join', 1, { displayName: body.displayName }); return { room: await readLiveSquadRoom(request, id, actor, db) }; }
  const room = await readLiveSquadRoom(request, id, actor, db);
  if (!room.me) throw new ApiError(403, 'SQUAD_JOIN_REQUIRED', 'Explicitly join before editing or loading your own review.');
  if (room.revision !== body.revision) throw new ApiError(409, 'SQUAD_REVISION_CHANGED', 'Refresh this exact room revision.');
  if (body.action === 'bind') {
    if (body.binding.roomId !== id || body.binding.revision !== room.revision) throw new ApiError(409, 'SQUAD_BINDING_CHANGED', 'Original room context changed.');
    const r = await db.rpc('gambo_bind_squad', { p_owner: actor.id, p_revision: body.ownedRevisionId, p_room: id, p_room_revision: room.revision, p_stance: body.binding.stance, p_source: body.binding.sourceReceiptId });
    if (r.error || r.data !== true) throw new ApiError(409, 'SQUAD_BINDING_CHANGED', 'Recheck the exact locked picks, mode, weights and original source receipt.');
    return { bound: true };
  }
  if (body.action === 'copy') {
    if (!room.locked) throw new ApiError(409, 'SQUAD_NOT_LOCKED', 'The creator must lock this revision first.');
    const source = body.receiptId ? room.events.find((v) => v.receiptId === body.receiptId && v.kind === 'buy' && v.revision === room.revision) : null;
    if (body.receiptId && !source) throw new ApiError(409, 'SQUAD_RECEIPT_CHANGED', 'Original receipt is not from this locked revision.');
    const stance = (source?.stance === 'fade') !== body.fade ? 'fade' : 'ride', legs = stance === 'fade' ? oppositeLegs(room.draft.input.legs) : room.draft.input.legs;
    const input = draftInputSchema.parse({ ...room.draft.input, text: stance === 'fade' ? 'Legwise Fade from Squad (not whole-Combo inverse)' : 'Tail from Squad', legs, budgetUnits: source?.stakeUnits ?? '25000000' });
    const picks = await exactPicks(input, room.me);
    return { input, selections: picks.map((p, i) => ({ leg: p.leg, label: p.label, weight: input.mode === 'basket' ? String(input.weightsBps[i]) : '0' })),
      squad: { roomId: id, revision: room.revision, stance, sourceReceiptId: source?.receiptId ?? null }, source: 'live' };
  }
  if (body.action === 'lock') await mutate(db, actor, id, 'lock', room.revision, {});
  else {
    if (room.locked) throw new ApiError(409, 'SQUAD_LOCKED', 'Locked picks cannot change. Your personal exit is independent.');
    const existing = room.draft.picks.find((p) => p.leg.marketId === body.leg.marketId);
    if (existing && existing.addedBy !== room.me) throw new ApiError(403, 'SQUAD_PICK_OWNER', 'Only the pick author can edit it.');
    let picks = room.draft.picks.filter((p) => p.leg.marketId !== body.leg.marketId);
    if (!existing || legKey(existing.leg) !== legKey(body.leg)) {
      const one = draftInputSchema.parse({ mode: 'single', legs: [body.leg], text: 'Squad draft', budgetUnits: '25000000' });
      picks = [...picks, ...(await exactPicks(one, room.me))];
    }
    if (!picks.length || picks.length > 10) throw new ApiError(400, 'SQUAD_PICK_LIMIT', 'Keep 1–10 exact picks.');
    const mode = picks.length === 1 ? 'single' : room.draft.input.mode === 'basket' ? 'basket' : 'combo';
    const input = draftInputSchema.parse({ text: 'Squad draft', budgetUnits: '25000000', mode, legs: picks.map((p) => p.leg), ...(mode === 'basket' ? { weightsBps: equalBasketWeights(picks.length) } : {}) });
    await mutate(db, actor, id, 'edit', room.revision, { draft: squadDraftSchema.parse({ input, picks, source: 'live' }) });
  }
  return { room: await readLiveSquadRoom(request, id, actor, db) };
}
export async function liveSquadRealtime(actor: Actor, db: SupabaseClient, id: string) {
  assertLiveSquads(); z.uuid().parse(id);
  const m = await db.from('squad_members').select('public_id').eq('room_id', id).eq('owner_id', actor.id).maybeSingle();
  if (m.error || !m.data) throw new ApiError(403, 'SQUAD_JOIN_REQUIRED', 'Join the room first.');
  const key = process.env.GAMBO_REALTIME_JWT_SECRET, publicKey = process.env.SUPABASE_ANON_KEY, url = process.env.SUPABASE_URL;
  let publishable = publicKey?.startsWith('sb_publishable_') ?? false;
  try { if (publicKey && decodeJwt(publicKey).role === 'anon') publishable = true; } catch { /* Never publish a service-role/secret key. */ }
  if (!key || key.length < 32 || !publishable || !publicKey || !url || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)) throw new ApiError(503, 'SQUAD_BROADCAST_NOT_CONFIGURED', 'The authorized Node SSE stream remains available.');
  const expiresAt = Date.now() + 60000, token = await new SignJWT({ role: 'authenticated', purpose: 'squad-realtime', roomId: id })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setSubject(actor.id).setAudience('authenticated').setIssuedAt().setExpirationTime(Math.floor(expiresAt / 1000)).sign(new TextEncoder().encode(key));
  return { token, url, publicKey, topic: `squad:${id}`, expiresAt: new Date(expiresAt).toISOString() };
}
/** Reconciliation only: publishes committed canonical fills, not submission acknowledgements. */
export async function publishLiveSquadReceipts(db: SupabaseClient) {
  const claims = await db.from('squad_claims').select('operation_id,room_id').order('last_checked_at').limit(5);
  if (claims.error) throw new Error('Squad receipt reconciliation unavailable.');
  for (const claim of claims.data ?? []) { const r = await db.rpc('gambo_publish_squad_receipt', { p_operation: claim.operation_id }); if (r.error) throw new Error('Original Squad receipt unconfirmed.'); if (r.data) await broadcastLiveSquad(db, claim.room_id); }
  const outbox = await db.rpc('gambo_pending_squad_broadcasts');
  if (outbox.error) throw new Error('Squad invalidation outbox unavailable.');
  for (const item of outbox.data ?? []) if (await broadcastLiveSquad(db,item.room_id)) {
    const ack = await db.rpc('gambo_ack_squad_broadcast',{p_room:item.room_id,p_version:item.version}); if(ack.error)throw new Error('Squad invalidation acknowledgement unconfirmed.');
  }
  return claims.data?.length ?? 0;
}
