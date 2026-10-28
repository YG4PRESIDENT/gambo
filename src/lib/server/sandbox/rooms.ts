import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from '@gambo/core/validation';
import { draftInputSchema, legKey, legSchema, type DraftInput } from '@gambo/core/bets';
import { squadBindingSchema, squadDraftSchema, squadEventSchema, squadRoomSchema, oppositeLegs, type SquadBinding, type SquadRoom } from '@gambo/core/squads';
import { sandboxPositionSchema, sandboxPrice } from '@gambo/core/sandbox';
import { sandboxMark } from '@gambo/core/sandbox-marks';
import { equalBasketWeights } from '@gambo/core/supertake';
import { ApiError } from '../api-v1';
import { sandboxActor, sandboxDatabase, assertSandboxRequest } from './access';
import { pricedSandboxLegs, sandboxCatalog } from './catalog';

const name = z.string().trim().min(1).max(24).regex(/^[\p{L}\p{N} _.-]+$/u);
const roomRow = z.object({ id: z.uuid(), creator_eoa: z.string(), title: z.string(), revision: z.number(), locked: z.boolean(), draft: squadDraftSchema,
  version: z.number(), created_at: z.string() });
async function row(id: string) {
  const read = await sandboxDatabase().from('gambo_sandbox_rooms').select('*').eq('id', z.uuid().parse(id)).maybeSingle();
  if (read.error || !read.data) throw new ApiError(404, 'SQUAD_NOT_FOUND', 'This room is unavailable.');
  return roomRow.parse(read.data);
}
export async function assertRoomBinding(owner: string, binding: SquadBinding, input: DraftInput): Promise<void> {
  const r = await row(binding.roomId);
  const member = await sandboxDatabase().from('gambo_sandbox_room_members').select('public_id').eq('room_id', r.id).eq('owner_eoa', owner).maybeSingle();
  if (!member.data || member.error) throw new ApiError(403, 'SQUAD_JOIN_REQUIRED', 'Join this room before Lock In.');
  if (!r.locked || r.revision !== binding.revision) throw new ApiError(409, 'SQUAD_REVISION_CHANGED', 'The room draft changed. Reload the exact current revision.');
  const legs = binding.stance === 'fade' ? oppositeLegs(r.draft.input.legs) : r.draft.input.legs;
  if (JSON.stringify(legs) !== JSON.stringify(input.legs) || input.mode !== r.draft.input.mode
    || JSON.stringify(input.mode === 'basket' ? input.weightsBps : null) !== JSON.stringify(r.draft.input.mode === 'basket' ? r.draft.input.weightsBps : null)) {
    throw new ApiError(409, 'SQUAD_TERMS_CHANGED', 'The exact locked room picks and mode must be reviewed again. Your stake remains personal.');
  }
  if (binding.sourceReceiptId) {
    const source = await sandboxDatabase().from('gambo_sandbox_room_events').select('id').eq('room_id', r.id).eq('revision', r.revision).eq('kind', 'buy').eq('body->>receiptId', binding.sourceReceiptId).limit(1);
    if (source.error || !source.data?.length) throw new ApiError(409, 'SQUAD_RECEIPT_CHANGED', 'The original source receipt is not from this locked room revision.');
  }
  const prior = await sandboxDatabase().from('gambo_sandbox_room_events').select('id').eq('room_id', r.id).eq('owner_eoa', owner).eq('revision', r.revision).eq('kind', 'buy').limit(1);
  if (prior.error) throw new ApiError(503, 'SQUAD_UNAVAILABLE', 'Check your original room receipt.');
  if (prior.data?.length) throw new ApiError(409, 'SQUAD_ALREADY_PLACED', 'This round is already in My Bets.');
}
export async function readSquadRoom(request: Request, id: string, owner?: string): Promise<SquadRoom> {
  assertSandboxRequest(request);
  const r = await row(id), db = sandboxDatabase();
  const [membersRead, eventsRead] = await Promise.all([
    db.from('gambo_sandbox_room_members').select('*').eq('room_id', id).limit(24),
    db.from('gambo_sandbox_room_events').select('id,sequence,kind,revision,body,created_at').eq('room_id', id).order('sequence', { ascending: false }).limit(100),
  ]);
  if (membersRead.error || eventsRead.error) throw new ApiError(503, 'SQUAD_UNAVAILABLE', 'Could not refresh this room.');
  const members = z.array(z.object({ owner_eoa: z.string(), public_id: z.uuid(), display_name: z.string() })).parse(membersRead.data);
  const accounts = members.length ? await db.from('gambo_sandbox_accounts').select('owner_eoa,positions:payload->positions').in('owner_eoa', members.map((member) => member.owner_eoa)) : { data: [], error: null };
  if (accounts.error) throw new ApiError(503, 'SQUAD_UNAVAILABLE', 'The member marks could not be refreshed.');
  const parsed = z.array(z.object({ owner_eoa: z.string(), positions: z.array(sandboxPositionSchema).max(200) })).parse(accounts.data);
  const events = (eventsRead.data ?? []).reverse().map((event) => squadEventSchema.parse({ ...event.body, id: event.id, sequence: event.sequence,
    kind: event.kind, revision: event.revision, createdAt: new Date(event.created_at).toISOString() }));
  const now = Date.now();
  return squadRoomSchema.parse({ realm: 'sandbox', id: r.id, title: r.title, revision: r.revision, locked: r.locked, draft: r.draft,
    me: members.find((member) => member.owner_eoa === owner)?.public_id ?? null, creatorId: members.find((member) => member.owner_eoa === r.creator_eoa)!.public_id,
    members: members.map((member) => {
      const positions = parsed.find((account) => account.owner_eoa === member.owner_eoa)?.positions.filter((p) => p.squad?.roomId === id && p.squad.revision === r.revision) ?? [];
      const stake = positions.reduce((sum, p) => sum + BigInt(p.stakeUnits), 0n);
      const mark = positions.filter((p) => p.state === 'open').reduce((sum, p) => sum + sandboxMark(p, now), 0n);
      const returned = positions.reduce((sum, p) => sum + BigInt(p.returnedUnits), 0n);
      return { id: member.public_id, displayName: member.display_name, isCreator: member.owner_eoa === r.creator_eoa,
        stance: positions[0]?.squad?.stance ?? null, openPositions: positions.filter((p) => p.state === 'open').length,
        stakeUnits: stake.toString(), markUnits: mark.toString(), returnedUnits: returned.toString(), pnlUnits: (mark + returned - stake).toString(), updatedAt: new Date(now).toISOString() };
    }), events, version: r.version, multiplierPpm: r.draft.referenceMultiplierPpm ?? null, markSource: 'sandbox-model',
    shareUrl: `${new URL(request.url).origin}/squad/${id}`, streamCursor: events.at(-1)?.sequence ?? 0 });
}
async function mutate(owner: string, id: string, kind: string, revision: number, body: unknown) {
  const response = await sandboxDatabase().rpc('gambo_sandbox_room_mutate', { p_owner: owner, p_room: id, p_kind: kind, p_revision: revision, p_body: body });
  if (response.error) throw new ApiError(409, 'SQUAD_ACTION_UNCONFIRMED', 'Room update was not confirmed. Refresh this same room; do not create another copy.');
  if (!response.data) throw new ApiError(409, 'SQUAD_REVISION_CHANGED', 'Someone changed or locked the draft. Refresh the current revision.');
}
export async function squadWrite(request: Request, path: string[], raw: unknown) {
  const owner = await sandboxActor(request);
  if (path.length === 1) {
    const input = z.object({ id: z.uuid(), displayName: name, title: z.string().min(1).max(80), input: draftInputSchema, source: z.enum(['live', 'practice']) }).strict().parse(raw);
    const legs = await pricedSandboxLegs(input.input, input.source), memberId = randomUUID();
    const draft = squadDraftSchema.parse({ input: { ...input.input, text: 'Squad draft', budgetUnits: '25000000' }, source: input.source,
      referenceMultiplierPpm: sandboxPrice(input.input, legs).oddsPpm,
      picks: legs.map((leg) => ({ leg: { eventId: leg.eventId, marketId: leg.marketId, outcomeIndex: leg.outcomeIndex }, label: leg.label, addedBy: memberId })) });
    await mutate(owner, input.id, 'create', 1, { title: input.title, draft, memberId, displayName: input.displayName });
    return { room: await readSquadRoom(request, input.id, owner) };
  }
  const id = z.uuid().parse(path[1]);
  const input = z.discriminatedUnion('action', [
    z.object({ action: z.literal('join'), displayName: name }).strict(),
    z.object({ action: z.literal('lock'), revision: z.number().int().positive() }).strict(),
    z.object({ action: z.literal('toggle'), revision: z.number().int().positive(), leg: legSchema }).strict(),
    z.object({ action: z.literal('copy'), revision: z.number().int().positive(), receiptId: z.uuid().nullable(), fade: z.boolean() }).strict(),
  ]).parse(raw);
  if (input.action === 'join') await mutate(owner, id, 'join', 1, { displayName: input.displayName });
  else {
    const room = await readSquadRoom(request, id, owner);
    if (!room.me) throw new ApiError(403, 'SQUAD_JOIN_REQUIRED', 'Join this room first.');
    if (room.revision !== input.revision) throw new ApiError(409, 'SQUAD_REVISION_CHANGED', 'Refresh the current room revision.');
    if (input.action === 'copy') {
      if (!room.locked) throw new ApiError(409, 'SQUAD_NOT_LOCKED', 'The creator must lock this exact draft first.');
      const receipt = input.receiptId ? room.events.find((event) => event.receiptId === input.receiptId && event.kind === 'buy' && event.revision === room.revision) : null;
      if (input.receiptId && !receipt) throw new ApiError(409, 'SQUAD_RECEIPT_CHANGED', 'This receipt is not from the current locked revision.');
      const stance = (receipt?.stance === 'fade') !== input.fade ? 'fade' : 'ride';
      const legs = stance === 'fade' ? oppositeLegs(room.draft.input.legs) : room.draft.input.legs;
      const next = draftInputSchema.parse({ ...room.draft.input, legs, text: stance === 'fade' ? 'Opposite legs from Squad draft (not whole-Combo inverse)' : 'Tail from Squad draft',
        budgetUnits: receipt?.stakeUnits ?? '25000000' });
      const priced = await pricedSandboxLegs(next, room.draft.source);
      const squad = squadBindingSchema.parse({ roomId: id, revision: room.revision, stance, sourceReceiptId: receipt?.receiptId ?? null });
      return { input: next, selections: priced.map((leg, i) => ({ leg: legs[i], label: leg.label, weight: next.mode === 'basket' ? String(next.weightsBps[i]) : '0' })), squad, source: room.draft.source };
    }
    if (input.action === 'lock') await mutate(owner, id, 'lock', room.revision, {});
    else {
      if (room.locked) throw new ApiError(409, 'SQUAD_LOCKED', 'This revision is locked. Your personal exit stays independent.');
      const existing = room.draft.picks.find((pick) => pick.leg.marketId === input.leg.marketId);
      if (existing && existing.addedBy !== room.me) throw new ApiError(403, 'SQUAD_PICK_OWNER', 'Only this pick’s author can change it. You can add your own pick.');
      let picks = room.draft.picks.filter((pick) => pick.leg.marketId !== input.leg.marketId);
      if (!existing || legKey(existing.leg) !== legKey(input.leg)) {
        const catalog = await sandboxCatalog(room.draft.source);
        const market = catalog.catalog.events.find((event) => event.id === input.leg.eventId)?.markets.find((market) => market.id === input.leg.marketId);
        const outcome = market?.outcomes.find((outcome) => outcome.index === input.leg.outcomeIndex);
        if (!market || !outcome || market.clobStatus !== 'open') throw new ApiError(409, 'SQUAD_MARKET_UNAVAILABLE', 'This exact market is unavailable.');
        picks = [...picks, { leg: input.leg, label: `${market.question} — ${outcome.label}`, addedBy: room.me }];
      }
      if (!picks.length || picks.length > 10) throw new ApiError(400, 'SQUAD_PICK_LIMIT', 'Keep 1–10 exact picks in this draft.');
      const mode = picks.length === 1 ? 'single' : room.draft.input.mode === 'basket' ? 'basket' : 'combo';
      const next = { ...room.draft.input, legs: picks.map((pick) => pick.leg), mode, ...(mode === 'basket' ? { weightsBps: equalBasketWeights(picks.length) } : {}) };
      if (mode !== 'basket') delete (next as { weightsBps?: number[] }).weightsBps;
      const parsedInput = draftInputSchema.parse(next);
      const draft = squadDraftSchema.parse({ ...room.draft, input: parsedInput, picks,
        referenceMultiplierPpm: sandboxPrice(parsedInput, await pricedSandboxLegs(parsedInput, room.draft.source)).oddsPpm });
      await mutate(owner, id, 'edit', room.revision, { draft });
    }
  }
  return { room: await readSquadRoom(request, id, owner) };
}
