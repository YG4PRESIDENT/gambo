import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateUnits, formatUnits, MAX_UINT256, parseUnits, unitsSchema } from '../src/lib/domain/money';
import { assertQuoteMatchesDraft, buyQuoteSchema, createDraft, draftInputSchema, legKey, reviseDraft, type DraftRevision } from '../src/lib/domain/bets';

const ownerId = '00000000-0000-4000-8000-000000000001';
const walletId = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const now = Date.parse('2099-12-30T20:00:00Z');
const legs = [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 1 }];
const combo = { mode: 'combo', text: 'Denver wins and Bo throws 2+ TD passes.', budgetUnits: '20000000', legs };
const context = { ownerId, walletId, now };
function quote(draft: DraftRevision, overrides: Record<string, unknown> = {}) {
  return { id: crypto.randomUUID(), ownerId, walletId, draftRevisionId: draft.id, mode: 'combo', rfqId: 'provider-rfq-id',
    legKeys: draft.input.legs.map(legKey), builderCode: `0x${'1'.repeat(64)}`,
    issuedAt: new Date(now - 1_000).toISOString(), expiresAt: new Date(now + 9_000).toISOString(),
    cost: { principalUnits: '19700000', platformFeeUnits: '100000', builderFeeUnits: '200000', totalDebitUnits: '20000000' }, ...overrides };
}

test('money is lossless at six decimals and beyond JS safe integers', () => {
  assert.equal(parseUnits('20.000001'), 20_000_001n);
  assert.equal(formatUnits(parseUnits('9007199254740993.000001')), '9007199254740993.000001');
  assert.equal(formatUnits(0n), '0');
  assert.equal(formatUnits(123n, 0), '123');
  assert.equal(unitsSchema.parse(MAX_UINT256.toString()), MAX_UINT256.toString());
});

test('financial parsing rejects rounding, exponent notation, negative and overflow inputs', () => {
  for (const input of ['1.0000001', '-1', 'NaN', 'Infinity', '1e3', ' 20', '20.', '.5', '01']) assert.throws(() => parseUnits(input));
  assert.throws(() => unitsSchema.parse(20));
  assert.throws(() => parseUnits((MAX_UINT256 + 1n).toString(), 0));
  assert.throws(() => formatUnits(-1n));
});

test('weighted allocation is deterministic and never loses budget to rounding', () => {
  assert.deepEqual(allocateUnits(10n, [3333, 3333, 3334]), [3n, 3n, 4n]);
  assert.deepEqual(allocateUnits(11n, [5000, 5000]), [6n, 5n]);
  assert.throws(() => allocateUnits(1n, [5000, 5000]), /too small/);
  for (const weights of [[0, 10000], [5000, 4999], [0.5, 9999.5]]) assert.throws(() => allocateUnits(100n, weights));
});

test('drafts allow same-game props and true 2–10-leg Combos, not inherited three-game caps', () => {
  assert.equal(draftInputSchema.parse(combo).legs.length, 2);
  const many = Array.from({ length: 10 }, (_, i) => ({ eventId: '101', marketId: String(1000 + i), outcomeIndex: 0 }));
  assert.equal(draftInputSchema.parse({ ...combo, legs: many }).legs.length, 10);
  assert.throws(() => draftInputSchema.parse({ ...combo, legs: [...many, { eventId: '101', marketId: '9999', outcomeIndex: 0 }] }));
  assert.throws(() => draftInputSchema.parse({ ...combo, legs: [legs[0]] }));
});

test('mode schemas reject contradictory duplicates, invented financial fields and invalid weights', () => {
  assert.throws(() => draftInputSchema.parse({ ...combo, legs: [legs[0], { ...legs[0], outcomeIndex: 1 }] }));
  assert.throws(() => draftInputSchema.parse({ ...combo, price: 0.01 }));
  assert.throws(() => draftInputSchema.parse({ ...combo, mode: 'single' }));
  assert.throws(() => draftInputSchema.parse({ ...combo, mode: 'basket', weightsBps: [5000, 4000] }));
  assert.equal(draftInputSchema.parse({ ...combo, mode: 'basket', weightsBps: [5000, 5000] }).mode, 'basket');
});

test('edits produce immutable new revisions without mutating the original input', () => {
  const input = structuredClone(combo);
  const first = createDraft(input, ownerId);
  input.legs[0]!.marketId = '9999';
  assert.equal(first.input.legs[0]!.marketId, '1001');
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.input) && Object.isFrozen(first.input.legs[0]));
  const second = reviseDraft(first, { ...combo, text: 'A clarified take.' }, 1);
  assert.equal(second.draftId, first.draftId);
  assert.notEqual(second.id, first.id);
  assert.equal(second.revision, 2);
  assert.equal(first.input.text, combo.text);
  assert.throws(() => reviseDraft(second, combo, 1), /revision conflict/);
});

test('guest drafts exist without funding or an account', () => {
  assert.equal(createDraft(combo).ownerId, null);
});

test('a quote must bind owner, wallet, exact revision, legs and all-in budget', () => {
  const draft = createDraft(combo, ownerId);
  assert.equal(assertQuoteMatchesDraft(quote(draft), draft, context).cost.totalDebitUnits, '20000000');
  for (const changes of [{ ownerId: other }, { walletId: other }, { draftRevisionId: other }, { legKeys: ['101:1001:0', '101:9999:0'] }]) {
    assert.throws(() => assertQuoteMatchesDraft(quote(draft, changes), draft, context));
  }
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), draft, { ...context, ownerId: other }));
  const revised = reviseDraft(draft, combo, 1);
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), revised, context), /another draft revision/);
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), createDraft({ ...combo, budgetUnits: '19000000' }, ownerId), context));
});

test('quote validity uses actual issuance/expiry rather than assuming an RFQ time window', () => {
  const draft = createDraft(combo, ownerId);
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), draft, { ...context, now: now + 9_000 }), /not currently valid/);
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), draft, { ...context, now: now - 2_000 }), /not currently valid/);
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), draft, { ...context, now: NaN }), /Invalid quote clock/);
});

test('a Combo failure cannot silently turn existing consent into a Basket', () => {
  const draft = createDraft(combo, ownerId);
  const basket = quote(draft, { mode: 'basket', allocations: [
    { legKey: legKey(legs[0]!), cost: { principalUnits: '9850000', platformFeeUnits: '50000', builderFeeUnits: '100000', totalDebitUnits: '10000000' } },
    { legKey: legKey(legs[1]!), cost: { principalUnits: '9850000', platformFeeUnits: '50000', builderFeeUnits: '100000', totalDebitUnits: '10000000' } },
  ] });
  delete (basket as Record<string, unknown>).rfqId;
  assert.throws(() => assertQuoteMatchesDraft(basket, draft, context), /Financial mode changed/);
  const revision = reviseDraft(draft, { ...combo, mode: 'basket', weightsBps: [5000, 5000] }, 1);
  assert.equal(assertQuoteMatchesDraft({ ...basket, draftRevisionId: revision.id }, revision, context).mode, 'basket');
});

test('fee totals and per-leg Basket allocations must reconcile exactly', () => {
  const draft = createDraft(combo, ownerId);
  assert.throws(() => buyQuoteSchema.parse(quote(draft, { cost: { principalUnits: '20000000', platformFeeUnits: '100000', builderFeeUnits: '200000', totalDebitUnits: '20000000' } })));
  assert.throws(() => buyQuoteSchema.parse({ ...quote(draft), mode: 'basket', rfqId: undefined, allocations: [] }));
  const limited = { ...draft, input: draftInputSchema.parse({ ...combo, budgetUnits: '19000000' }) };
  assert.throws(() => assertQuoteMatchesDraft(quote(draft), limited, context), /all-in budget/);
});
