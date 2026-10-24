import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrderSide, OrderType } from '@polymarket/client';
import { createDraft, legKey, type BuyQuote } from '@gambo/core/bets';
import { formatUnits } from '@gambo/core/money';
import { createComboQuote, type ComboQuoteDependencies } from '../src/lib/server/trading/combos';
import { validateComboResponse, type ComboWireRequest } from '../src/lib/server/trading/combos/rfq';
import { createBasketQuote, planBasketAllocations, basketAuthorizationHash, type BasketQuoteDependencies, type BasketReceipt, type BasketChildQuote } from '../src/lib/server/trading/baskets';
import type { QuoteCreationContext } from '../src/lib/server/trading/quote-contract';

const now = Date.parse('2099-10-25T12:00:00Z');
const ownerId = '00000000-0000-4000-8000-000000000001';
const walletId = '00000000-0000-4000-8000-000000000002';
const builderCode = `0x${'1'.repeat(64)}`;
const legs = [{ eventId: '101', marketId: '201', outcomeIndex: 0 }, { eventId: '101', marketId: '202', outcomeIndex: 1 }];
function context(mode: 'combo' | 'basket'): QuoteCreationContext {
  return { actor: { id: ownerId, did: 'test-owner' },
    wallet: { id: walletId, ownerId, ownerEoa: `0x${'2'.repeat(40)}`, depositWallet: `0x${'3'.repeat(40)}`,
      credentials: { key: 'not-live', secret: 'not-live', passphrase: 'not-live' } },
    builderCode, now, draft: createDraft({ mode, text: 'Exact test legs', budgetUnits: '10000001', legs,
      ...(mode === 'basket' ? { weightsBps: [5000, 5000] } : {}) }, ownerId) };
}
function request(): ComboWireRequest {
  return { signer_address: `0x${'2'.repeat(40)}`, maker_address: `0x${'3'.repeat(40)}`, signature_type: 3,
    leg_position_ids: ['10', '20'], direction: 'BUY', side: 'YES', requested_size: { unit: 'notional', value_e6: '10000001' } };
}
function response() {
  return { rfq_id: 'test-rfq', status: 'AWAITING_REQUESTER_ACCEPTANCE', expires_at: now + 15_000, builder_code: builderCode,
    request: { rfq_id: 'test-rfq', leg_position_ids: ['10', '20'], condition_id: 'test-condition',
      yes_position_id: '999', no_position_id: '998', direction: 'BUY', side: 'YES', requested_size: { unit: 'notional', value_e6: '10000001' } },
    quote: { quote_id: 'original-maker-quote', blended_price_e6: '500000', maker_amount_e6: '9900001',
      taker_amount_e6: '19800002', total_required_e6: '10000001' } };
}
function comboDeps(): ComboQuoteDependencies {
  return { now: () => now, acceptance: { async assertReady() {} }, async assertOpenAllowed() {}, async assertCompatible() {},
    async resolveLegs(ctx) { return ctx.draft.input.legs.map((leg, i) => ({ leg, label: `Exact leg ${i}`, competition: 'NFL' as const,
      positionId: i === 0 ? '20' : '10', comboEnabled: true })); },
    async request(_context, original) { assert.deepEqual(original.leg_position_ids, ['10', '20']); return response(); },
    async fees() { return { rfqId: 'test-rfq', platformFeeUnits: '60000', builderFeeUnits: '40000' }; }, async persist() {} };
}

test('RFQ validates canonical echoes, preserves maker quote ID, and converts raw base units exactly once', () => {
  const validated = validateComboResponse(response(), request(), builderCode, now);
  assert.equal(validated.quote.makerAmount, '9.900001');
  assert.equal(validated.quote.totalRequired, '10.000001');
  assert.equal(validated.quote.quoteId, 'original-maker-quote');
  assert.equal(validated.quote.expiresAt, now + 15_000);
  const reordered = response();
  reordered.request.leg_position_ids.reverse();
  assert.throws(() => validateComboResponse(reordered, request(), builderCode, now), /did not echo/);
  assert.throws(() => validateComboResponse({ ...response(), expires_at: Math.floor(now / 1000) }, request(), builderCode, now), /expired/);
  assert.throws(() => validateComboResponse({ ...response(), builder_code: `0x${'f'.repeat(64)}` }, request(), builderCode, now), /did not echo/);
});

test('no quote/decline are explicit failures and never authorize another mode', async () => {
  for (const code of ['NO_QUOTES', 'MAKER_DECLINED', 'EXPIRED_RFQ']) {
    assert.throws(() => validateComboResponse({ rfq_id: 'test-rfq', status: 'FAILED', error: { code, message: 'test' } }, request(), builderCode, now));
  }
  const deps = comboDeps();
  deps.request = async () => ({ rfq_id: 'test-rfq', status: 'FAILED', error: { code: 'NO_QUOTES', message: 'test' } });
  let persisted = false;
  deps.persist = async () => { persisted = true; };
  await assert.rejects(createComboQuote(context('combo'), deps), /No maker/);
  assert.equal(persisted, false);
  await assert.rejects(createBasketQuote(context('combo'), basketDeps()), /reviewed basket/);
});

test('RFQ requires verified fees and connected acceptance before exposing executable terms', async () => {
  const deps = comboDeps();
  const produced = await createComboQuote(context('combo'), deps);
  assert.equal(produced.mode, 'combo');
  assert.equal(produced.quote.cost.totalDebitUnits, '10000001');
  deps.fees = async () => null;
  await assert.rejects(createComboQuote(context('combo'), deps), /fee breakdown/);
  deps.acceptance = null;
  deps.request = async () => { assert.fail('disabled acceptance must not acquire'); };
  await assert.rejects(createComboQuote(context('combo'), deps), /not connected/);
});

function basketDeps(): BasketQuoteDependencies {
  return { now: () => now, authorization: { async assertReady() {} }, async assertOpenAllowed() {}, async persist() {},
    async quoteChild(ctx, child): Promise<BasketChildQuote> {
      const cost = { principalUnits: child.allInCapUnits, platformFeeUnits: '0', builderFeeUnits: '0', totalDebitUnits: child.allInCapUnits };
      const quote: BuyQuote = { id: crypto.randomUUID(), mode: 'single', ownerId, walletId, draftRevisionId: ctx.draft.id,
        issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 10_000).toISOString(), builderCode,
        legKeys: [child.legKey], cost };
      const assetId = child.leg.marketId;
      return { assetId, quote, execution: { id: quote.id, mode: 'single', ownerId, walletId, draftRevisionId: ctx.draft.id,
        labels: [child.legKey], budgetUnits: child.allInCapUnits, ...cost, expiresAt: quote.expiresAt,
        plan: { route: 'clob', kind: 'market', request: { assetId, side: OrderSide.BUY, orderType: OrderType.FOK,
          amount: formatUnits(BigInt(cost.principalUnits)), maxSpend: formatUnits(BigInt(cost.totalDebitUnits)), maxPrice: '0.5', builderCode } } } };
    } };
}

test('Basket preserves exact weighted all-in caps and commits every independent child term', async () => {
  const ctx = context('basket');
  assert.deepEqual(planBasketAllocations(ctx).map((leg) => leg.allInCapUnits), ['5000001', '5000000']);
  const deps = basketDeps();
  const receipts: BasketReceipt[] = [];
  deps.persist = async (receipt) => { receipts.push(receipt); };
  const produced = await createBasketQuote(ctx, deps);
  assert.equal(produced.mode, 'basket');
  assert.equal(produced.quote.cost.totalDebitUnits, '10000001');
  const receipt = receipts[0]!;
  assert.equal(receipt.terms.partialExecution, true);
  assert.equal(receipt.terms.automaticUnwind, false);
  assert.deepEqual(receipt.terms.children.map((child) => child.legKey), legs.map(legKey));
  const altered = structuredClone(receipt.terms);
  altered.children[0]!.execution.id = crypto.randomUUID();
  assert.notEqual(basketAuthorizationHash(altered), receipt.authorizationHash);
});

test('Basket refuses a child exceeding its own cap or lacking aggregate authorization', async () => {
  const deps = basketDeps();
  const original = deps.quoteChild;
  deps.quoteChild = async (ctx, child) => {
    const result = await original(ctx, child);
    const exceeded = (BigInt(child.allInCapUnits) + 1n).toString();
    return { ...result, quote: { ...result.quote, cost: { principalUnits: exceeded, platformFeeUnits: '0', builderFeeUnits: '0', totalDebitUnits: exceeded } } };
  };
  await assert.rejects(createBasketQuote(context('basket'), deps), /all-in allocation/);
  deps.authorization = null;
  deps.quoteChild = async () => { assert.fail('disabled authorization must not acquire'); };
  await assert.rejects(createBasketQuote(context('basket'), deps), /not connected/);
});
