import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { hashMessage } from 'viem';
import { basketWeights, equalBasketWeights, bestAskFromBids, fixedPointPrice } from '@gambo/core/supertake';
import { oppositeLegs } from '@gambo/core/squads';
import { sandboxPrice, newSandboxAccount, sandboxQuoteSchema, applySandboxQuote, SANDBOX_DOMAIN, SANDBOX_TYPES, type SandboxQuote, type SandboxAccount } from '@gambo/core/sandbox';
import { compareKalshiLeg, rulesHash } from '../src/lib/server/reference/kalshi';
import { copilotTake } from '../src/lib/server/sandbox/copilot';
import { decodeInterpretation, resolvedInterpretationEditor } from '../apps/client/src/features/create/interpretation';
import { decodeSlip, editedSlipEditor, editorInput } from '../apps/client/src/state/slip-model';
const now = Date.now(), owner = `0x${'1'.repeat(40)}`;
function quote(kind: SandboxQuote['kind'], amount: string, result: string, preview: SandboxQuote['preview'], squad?: SandboxQuote['squad'], positionId: string | null = null, credits: 10 | 20 = 20) {
  const id = crypto.randomUUID();
  const base = { realm: 'sandbox', id, owner, kind, draftRevisionId: kind === 'buy' ? crypto.randomUUID() : null, amountUnits: amount, resultUnits: result,
    positionId, outcome: null, recipient: null, preview, issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), ...(squad ? { squad } : {}), ...(kind === 'fuel_topup' ? { fuelCredits: credits } : {}) };
  return sandboxQuoteSchema.parse({ ...base, typedData: { domain: SANDBOX_DOMAIN, types: SANDBOX_TYPES, primaryType: 'SandboxAction', message: {
    operationId: hashMessage(id), quoteHash: hashMessage(JSON.stringify(base)), owner, amount, resultUnits: result, nonce: hashMessage(id), deadline: String(Math.ceil((now + 60000) / 1000)), purpose: kind } } });
}
function preview(mode: 'single' | 'basket' = 'single') {
  const legs = [{ eventId: '991', marketId: '992', outcomeIndex: 0 }, ...(mode === 'basket' ? [{ eventId: '993', marketId: '994', outcomeIndex: 1 }] : [])];
  const input = mode === 'basket' ? { text: 'Fixture', mode, budgetUnits: '25000001', legs, weightsBps: [7000, 3000] } : { text: 'Fixture', mode, budgetUnits: '25000000', legs };
  const priced = sandboxPrice(input, legs.map((leg, i) => ({ ...leg, label: `Fixture ${i}`, pricePpm: i ? '350000' : '650000', source: 'practice-fixture' })));
  return { ...priced, fingerprint: hashMessage('fixture'), expiresAt: new Date(now + 60000).toISOString() };
}

test('Kalshi fixed-point orderbook computes complementary asks without floating/cents coercion', () => {
  const book = { orderbook_fp: { yes_dollars: [['0.4200', '11.50']], no_dollars: [['0.5300', '2.00'], ['0.5600', '8.25']] } };
  assert.deepEqual(bestAskFromBids(book, 'yes'), { askPpm: '440000', quantity: '8.25' });
  assert.equal(bestAskFromBids(book, 'no')!.askPpm, '580000');
  assert.equal(fixedPointPrice('0.0001'), 100n);
  for (const bad of [44, '44', '1.0001', '0.4e1']) assert.throws(() => fixedPointPrice(bad));
});

test('informational benchmarks need exact bound context and a fresh book, not identical legal rules; offline model cannot claim Kalshi', async () => {
  const leg = { eventId: '991', marketId: '992', outcomeIndex: 0, label: 'Fixture', pricePpm: '400000', source: 'practice-fixture' as const };
  const rules = 'Same exact fixture/stat/period/tie/void fixture rules', pairs = [{ legKey: '991:992:0', ticker: 'FIXTURE-YES', side: 'yes' as const, polymarketRulesHash: rulesHash(rules), kalshiRulesHash: rulesHash(rules + '\n'), reviewRef: 'fixture-review-not-live' }];
  const transport: typeof fetch = async (input) => new URL(String(input)).pathname.endsWith('/orderbook')
    ? Response.json({ orderbook_fp: { no_dollars: [['0.5500', '10.00']], yes_dollars: [] } })
    : Response.json({ market: { ticker: 'FIXTURE-YES', title: 'Fixture', rules_primary: rules, status: 'active' } });
  const matched = await compareKalshiLeg(leg, { rules, pairs, transport, model: false, executionAskPpm: '400000' });
  assert.equal(matched.source, 'kalshi'); assert.equal(matched.referenceAskPpm, '450000'); assert.equal(matched.termsVerified, false); assert.equal(matched.comparison_mode, 'INFORMATIONAL_BENCHMARK'); assert.equal(matched.improvementBps, null);
  const mismatch = await compareKalshiLeg(leg, { rules: 'Different period', pairs, transport, model: false, executionAskPpm: '400000' });
  assert.equal(mismatch.source, 'unavailable'); assert.equal(mismatch.improvementBps, null);
  const offline = await compareKalshiLeg(leg, { rules, pairs, transport: async () => { throw new Error('offline'); }, model: true });
  assert.equal(offline.source, 'model'); assert.equal(offline.termsVerified, false); assert.equal(offline.ticker, null);
});

test('Basket presets conserve all units/fees; child positions settle independently and Fade is legwise, not a whole inverse', () => {
  const prices = ['800000', '500000', '200000'];
  assert.deepEqual(equalBasketWeights(3), [3334, 3333, 3333]);
  assert.throws(() => equalBasketWeights(1), /2–10/);
  for (const style of ['floor', 'equal', 'heater'] as const) assert.equal(basketWeights(prices, style).reduce((a, b) => a + b, 0), 10000);
  assert.ok(basketWeights(prices, 'floor')[0]! > basketWeights(prices, 'floor')[2]!);
  assert.ok(basketWeights(prices, 'heater')[0]! < basketWeights(prices, 'heater')[2]!);
  const p = preview('basket'), q = quote('buy', p.stakeUnits, p.payoutUnits, p);
  const account = newSandboxAccount(owner), opened = applySandboxQuote({ ...account, quotes: [q] }, q, now + 1).account;
  assert.equal(opened.positions.length, 2);
  assert.equal(opened.positions.reduce((sum, pos) => sum + BigInt(pos.stakeUnits), 0n), 25000001n);
  assert.equal(p.allocations!.reduce((sum, a) => sum + BigInt(a.builderFeeUnits), 0n), BigInt(p.builderFeeUnits));
  const first = opened.positions[0]!, exit = quote('sell', '0', first.cashOutUnits, null, undefined, first.id);
  const closed = applySandboxQuote({ ...opened, quotes: [...opened.quotes, exit] }, exit, now + 2).account;
  assert.equal(closed.positions[0]!.state, 'cashed_out'); assert.equal(closed.positions[1]!.state, 'open');
  assert.deepEqual(oppositeLegs(p.input.legs).map((leg) => leg.outcomeIndex), [1, 0]);
});

test('Co-Pilot preserves statistic, opponent total and explicit budget; alternatives need explicit different-bet acceptance', async () => {
  const exact = await copilotTake('Broncos roll, Bo Nix 2+ TD passes, defense holds them under 20 — put $30 on it', 'practice');
  assert.equal(exact.selections.length, 3); assert.equal(exact.mentionedAmount, '30'); assert.equal(exact.questions.length, 0);
  const ambiguous = await copilotTake('Broncos roll, Bo Nix 2+ TDs, defense holds them under 20 — put $30 on it', 'practice');
  assert.ok(ambiguous.questions.some((q) => q.includes('passing touchdowns')));
  const replacement = await copilotTake('Broncos roll, defense holds them under 19 — $30', 'practice');
  assert.ok(replacement.questions.length); assert.ok(replacement.alternatives.length);
  assert.equal(replacement.selections.some((s) => s.leg.marketId === replacement.alternatives[0]!.id), false);
  const additional = await copilotTake('Broncos roll, Bo Nix 2+ TD passes, defense holds them under 20, Steelers win — $30', 'practice');
  assert.equal(additional.selections.length, 4, 'an additional requested leg cannot disappear behind the special prop matcher');
});

test('resolved non-Sandbox interpretation preserves exact fractional stake, basis-point weights and complete terms without consent', () => {
  const input = preview('basket').input;
  const result = decodeInterpretation({ status: 'resolved', proposal: { ...input, budgetUnits: '30000001' }, clauses: input.legs.map((leg, i) => ({
    id: `clause-${i + 1}`, text: `Exact fixture ${i}`, candidates: [{ id: `${leg.eventId}:${leg.marketId}:${leg.outcomeIndex}`, leg, selectable: true, exactText: `Exact fixture/stat/period/settlement ${i}` }],
  })) });
  const patch = resolvedInterpretationEditor(result);
  assert.equal(patch.stake, '30.000001'); assert.equal(patch.mode, 'basket');
  assert.deepEqual(patch.selections.map((selection) => selection.weight), ['7000', '3000']);
  assert.equal('basketConsent' in patch, false);
  const editor = { ...patch, text: input.text, basketConsent: true };
  assert.deepEqual(editorInput(editor), { ...input, budgetUnits: '30000001' });
  const restored = decodeSlip(JSON.stringify({ schema: 1, editor, revisions: [], synced: null, pending: null,
    squad: { roomId: crypto.randomUUID(), revision: 1, stance: 'ride', sourceReceiptId: null } }));
  assert.equal(restored.editor.basketConsent, false);
  assert.equal(editedSlipEditor(restored, { basketConsent: true }).basketConsent, true);
  assert.deepEqual(editedSlipEditor(restored, { stake: '31', basketConsent: true }).selections, restored.editor.selections);
  assert.equal(editedSlipEditor({ ...restored, editor }, { basketConsent: false }).basketConsent, false);
  assert.throws(() => editedSlipEditor(restored, { selections: [] }), /Detach/);
  assert.throws(() => resolvedInterpretationEditor({ ...result, clauses: [] }), /terms are missing/);
});

test('Fuel top-up is an explicit separate purpose/debit, never wager consent', () => {
  const account = newSandboxAccount(owner); assert.equal(account.fuel, 5);
  const q = quote('fuel_topup', '4990000', '0', null);
  const result = applySandboxQuote({ ...account, quotes: [q] }, q, now + 1);
  assert.equal(result.account.fuel, 25); assert.equal(result.account.balanceUnits, '995010000'); assert.equal(result.account.positions.length, 0);
  assert.throws(() => applySandboxQuote(result.account, q, now + 2), /original practice receipt/);
  const old = quote('fuel_topup', '4990000', '0', null, undefined, null, 10);
  const preserved = applySandboxQuote({ ...account, quotes: [old] }, old, now + 1);
  assert.equal(preserved.account.fuel, 15); assert.equal(preserved.receipt.fuelCredits, 10, 'historical signed packs cannot become twenty-credit reviews');
});

test('Squad SQL locks revisions, publishes only durable personal receipts, and cannot debit another member or a stale draft', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../tools/sandbox-schema.sql', import.meta.url), 'utf8'));
    const other = `0x${'2'.repeat(40)}`, room = crypto.randomUUID(), member = crypto.randomUUID(), p = preview();
    for (const address of [owner, other]) await db.query('insert into gambo_sandbox_accounts(owner_eoa,payload) values($1,$2::jsonb)', [address, JSON.stringify(newSandboxAccount(address))]);
    const draft = { input: p.input, source: 'practice', picks: p.input.legs.map((leg) => ({ leg, label: 'Fixture', addedBy: member })) };
    const mutate = async (who: string, kind: string, revision: number, body: unknown) => (await db.query<{ value: boolean }>('select gambo_sandbox_room_mutate($1,$2,$3,$4,$5::jsonb) value', [who, room, kind, revision, JSON.stringify(body)])).rows[0]!.value;
    await mutate(owner, 'create', 1, { memberId: member, displayName: 'Yahir', title: 'Fixture room', draft });
    await mutate(other, 'join', 1, { displayName: 'Friend' });
    assert.equal(await mutate(owner, 'edit', 1, { draft }), true);
    assert.equal(await mutate(other, 'edit', 1, { draft }), false);
    await assert.rejects(mutate(other, 'lock', 2, {}), /creator/);
    await mutate(owner, 'lock', 2, {});
    const binding = { roomId: room, revision: 2, stance: 'ride' as const, sourceReceiptId: null }, q = quote('buy', p.stakeUnits, p.payoutUnits, p, binding);
    let account: SandboxAccount = { ...newSandboxAccount(owner), version: 1, quotes: [q] };
    const commit = (version: number, payload: SandboxAccount, operation: string | null = null, receipt: unknown = null, roomBinding = binding, purpose = 'buy') => db.query('select gambo_sandbox_commit($1,$2,$3::jsonb,$4,$5,$6::jsonb,$7::jsonb,$8)', [owner, version, JSON.stringify(payload), operation, operation ? hashMessage(q.id) : null, receipt ? JSON.stringify(receipt) : null, JSON.stringify(roomBinding), purpose]);
    await assert.rejects(commit(0, account, null, null, { ...binding, revision: 1 }), /revision changed/);
    await commit(0, account);
    const result = applySandboxQuote(account, q, now + 1); await commit(1, result.account, q.id, result.receipt); account = result.account;
    await commit(1, result.account, q.id, result.receipt); // same original receipt, not another debit
    const balances = await db.query<{ owner_eoa: string; balance: string }>("select owner_eoa,payload->>'balanceUnits' balance from gambo_sandbox_accounts");
    assert.equal(balances.rows.find((r) => r.owner_eoa === owner)!.balance, '975000000');
    assert.equal(balances.rows.find((r) => r.owner_eoa === other)!.balance, '1000000000');
    assert.equal((await db.query("select * from gambo_sandbox_room_events where kind='buy'")).rows.length, 1);
    const payload = JSON.stringify((await db.query("select body from gambo_sandbox_room_events where kind='buy'")).rows);
    assert.equal(payload.includes(owner), false); assert.equal(payload.includes('typedData'), false);
    await db.exec('set role anon'); await assert.rejects(db.query('select * from gambo_sandbox_accounts'), /permission denied/);
  } finally { await db.close(); }
});
