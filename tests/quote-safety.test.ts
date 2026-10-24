import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertQuoteMatchesDraft, buyQuoteSchema, createDraft, legKey } from '../src/lib/domain/bets';
import { unitsSchema } from '../src/lib/domain/money';
import { clobTokenIdSchema, comboPositionIdSchema } from '../src/lib/domain/markets';

const ownerId = '00000000-0000-4000-8000-000000000001';
const walletId = '00000000-0000-4000-8000-000000000002';
const now = Date.parse('2099-12-30T20:00:00Z');
const legs = [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 0 }];
const cost = (units: string) => ({ principalUnits: units, platformFeeUnits: '0', builderFeeUnits: '0', totalDebitUnits: units });
function basket() {
  const draft = createDraft({ mode: 'basket', text: 'Explicit weighted Basket', budgetUnits: '20000000', legs, weightsBps: [6000, 4000] }, ownerId);
  const quote = { id: crypto.randomUUID(), draftRevisionId: draft.id, ownerId, walletId, mode: 'basket',
    issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 9000).toISOString(),
    builderCode: `0x${'1'.repeat(64)}`, legKeys: legs.map(legKey), cost: cost('20000000'),
    allocations: [{ legKey: legKey(legs[0]!), cost: cost('12000000') }, { legKey: legKey(legs[1]!), cost: cost('8000000') }] };
  return { draft, quote };
}

test('a Basket quote cannot silently change reviewed per-leg budget weights', () => {
  const { draft, quote } = basket();
  assert.equal(assertQuoteMatchesDraft(quote, draft, { ownerId, walletId, now }).mode, 'basket');
  const altered = { ...quote, allocations: quote.allocations.map((allocation) => ({ ...allocation, cost: cost('10000000') })) };
  assert.throws(() => assertQuoteMatchesDraft(altered, draft, { ownerId, walletId, now }), /reviewed leg budget/);
});

test('malformed amounts and token IDs produce validation failures, not uncaught BigInt exceptions', () => {
  for (const value of ['evil', '-1', '1e5', '1.0', '', '0x123']) {
    assert.equal(unitsSchema.safeParse(value).success, false);
    assert.equal(clobTokenIdSchema.safeParse(value).success, false);
    assert.equal(comboPositionIdSchema.safeParse(value).success, false);
  }
  const { quote } = basket();
  assert.equal(buyQuoteSchema.safeParse({ ...quote, cost: cost('not-money') }).success, false);
  assert.equal(buyQuoteSchema.safeParse({ ...quote, allocations: quote.allocations.map((allocation) => ({ ...allocation, cost: cost('not-money') })) }).success, false);
});

test('Basket allocations must reconcile to the exact quote totals', () => {
  const { quote } = basket();
  assert.equal(buyQuoteSchema.safeParse({ ...quote, cost: cost('19000000') }).success, false);
  assert.equal(buyQuoteSchema.safeParse({ ...quote, allocations: [...quote.allocations].reverse() }).success, false);
});
