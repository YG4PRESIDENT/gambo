import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, SignerType, WalletType, type SecureClient } from '@polymarket/client';
import { createDraft } from '@gambo/core/bets';
import { catalogEventSchema } from '@gambo/core/markets';
import { createBasketSingleChild, createSingleQuote, type SingleQuoteDependencies, type SingleQuoteSnapshot } from '../src/lib/server/trading/quotes';
import { prepareSDKOrder } from '../src/lib/server/trading/sdk-signing';
import type { QuoteCreationContext } from '../src/lib/server/trading/quote-contract';
import { quoteCreationRequestSchema } from '../packages/core/src/quotes-review';

const now = Date.parse('2099-01-01T00:00:00Z');
const ownerId = '00000000-0000-4000-8000-000000000001';
const walletId = '00000000-0000-4000-8000-000000000002';
const builderCode = `0x${'1'.repeat(64)}`;
const conditionId = `0x${'a'.repeat(64)}`;
const walletAddress = `0x${'2'.repeat(40)}`;
function fixture() {
  const draft = createDraft({ mode: 'single', text: 'Fixture total, exact contract', budgetUnits: '10000000',
    legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }] }, ownerId);
  const context: QuoteCreationContext = { actor: { id: ownerId, did: 'did:privy:fixture' }, draft, builderCode, now,
    wallet: { id: walletId, ownerId, ownerEoa: `0x${'3'.repeat(40)}`, depositWallet: walletAddress, credentials: { key: 'fixture', secret: 'fixture', passphrase: 'fixture' } } };
  const event = catalogEventSchema.parse({ id: '101', title: 'Fixture A vs B', slug: 'fixture', competition: 'nfl', sport: 'american-football',
    startsAt: null, live: true, volume: 0, markets: [{ id: '1001', eventId: '101', question: 'Fixture opponent total over 20.5?', slug: 'total', marketType: 'total',
      rules: 'Exact fixture opponent total including overtime.', protocolVersion: 'v1', conditionId, groupTitle: null, line: '20.5', clobStatus: 'open', comboStatus: 'unknown',
      outcomes: [{ index: 0, label: 'Yes', clobTokenId: '1099511751232', comboPositionId: null, referencePrice: '0.01' },
        { index: 1, label: 'No', clobTokenId: '1099512282097', comboPositionId: null, referencePrice: '0.99' }] }] });
  const snapshot: SingleQuoteSnapshot = { assetId: '1099511751232', negRisk: false, conditionId, hash: 'fixture-book', observedAt: new Date(now - 100).toISOString(),
    expiresAt: new Date(now + 20_000).toISOString(), tickSize: '0.01', minOrderSize: '5', asks: [{ price: '0.5', size: '20' }, { price: '0.4', size: '10' }],
    fees: { sourceRef: 'fixture-only-verified-terms', validUntil: new Date(now + 10_000).toISOString(), platformRate: '0.02', platformExponent: 1,
      builderTakerBps: '100', rounding: 'aggregate-ceil-collateral' } };
  let preparations = 0;
  // Actual pinned SDK preparation, explicit in-memory metadata, no provider call.
  const client = { environment: (createPublicClient() as unknown as { environment: unknown }).environment,
    account: { signer: context.wallet.ownerEoa, wallet: walletAddress, signerType: SignerType.OWNER, walletType: WalletType.DEPOSIT_WALLET },
    clob: { async get(path: string) {
      if (path.startsWith('/markets-by-token/')) return conditionId;
      if (path.startsWith('/clob-markets/')) return { tokens: [{ assetId: '1099511751232' }, { assetId: '1099512282097' }], tickSize: 0.01, negRisk: false, feeInfo: { rate: 0.02, exponent: 1 } };
      if (path.startsWith('/fees/builder-fees/')) return { maker: 0, taker: 0.01 }; // SDK-normalized 100 bps
      throw new Error(`Unexpected fixture path: ${path}`);
    } },
  } as unknown as SecureClient;
  const deps: SingleQuoteDependencies = { loadEvent: async () => event, snapshot: async () => snapshot, now: () => now,
    prepare: async (plan) => { preparations++; return prepareSDKOrder({ client, captured: () => null }, plan); } };
  return { context, event, snapshot, deps, preparations: () => preparations };
}

test('Single uses real depth, exact fee caps, signed builder and earliest evidence expiry, not indicative marks', async () => {
  const { context, deps } = fixture();
  const produced = await createSingleQuote(context, deps);
  assert.equal(produced.mode, 'single');
  if (produced.mode !== 'single') throw new Error('Expected Single');
  assert.deepEqual(produced.quote.cost, { principalUnits: '9710000', platformFeeUnits: '192258', builderFeeUnits: '97100', totalDebitUnits: '9999358' });
  assert.equal(produced.quote.expiresAt, new Date(now + 10_000).toISOString());
  assert.equal(produced.execution.plan.route, 'clob');
  if (produced.execution.plan.route !== 'clob' || produced.execution.plan.kind !== 'market' || produced.execution.plan.request.side !== 'BUY') throw new Error('Expected market BUY plan');
  assert.equal(produced.execution.plan.request.maxPrice, '0.500000');
  assert.equal(produced.execution.plan.request.builderCode, builderCode);
  assert.equal(produced.execution.labels[0]!.includes('opponent total over 20.5'), true);
  assert.equal('plan' in produced.quote, false);
});

test('Single rejects thin, off-tick, stale or fee-unverified evidence before SDK preparation', async () => {
  for (const mutate of [
    (s: SingleQuoteSnapshot) => { s.asks = [{ price: '0.5', size: '1' }]; },
    (s: SingleQuoteSnapshot) => { s.asks = [{ price: '0.505', size: '100' }]; },
    (s: SingleQuoteSnapshot) => { s.expiresAt = new Date(now).toISOString(); },
    (s: SingleQuoteSnapshot) => { s.fees.sourceRef = ''; },
    (s: SingleQuoteSnapshot) => { s.fees.builderTakerBps = '101'; },
  ]) {
    const f = fixture();
    mutate(f.snapshot);
    await assert.rejects(createSingleQuote(f.context, f.deps), /depth|tick|validity|fee|constraints/);
    assert.equal(f.preparations(), 0);
  }
});

test('Single never accepts another owner or silently quotes a different mode', async () => {
  const f = fixture();
  await assert.rejects(createSingleQuote({ ...f.context, actor: { ...f.context.actor, id: walletId } }, f.deps), /own draft/);
  const combo = createDraft({ mode: 'combo', text: 'Actual Combo only', budgetUnits: '10000000', legs: [
    { eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 0 },
  ] }, ownerId);
  await assert.rejects(createSingleQuote({ ...f.context, draft: combo }, f.deps), /cannot change/);
  assert.equal(f.preparations(), 0);
});

test('Basket child port preserves the actual Basket revision and exact allocation, never a fake Single revision', async () => {
  const f = fixture();
  const draft = createDraft({ mode: 'basket', text: 'Independent weighted Basket', budgetUnits: '20000000', weightsBps: [5000, 5000],
    legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 0 }] }, ownerId);
  const context = { ...f.context, draft };
  const input = { leg: draft.input.legs[0]!, legKey: '101:1001:0', allInCapUnits: '10000000' };
  await assert.rejects(createBasketSingleChild(context, { ...input, allInCapUnits: '10000001' }, f.deps), /deterministic allocation/);
  const child = await createBasketSingleChild(context, input, f.deps);
  assert.equal(child.quote.mode, 'single');
  assert.equal(child.quote.draftRevisionId, draft.id);
  assert.equal(child.execution.budgetUnits, '10000000');
  if (child.execution.plan.route !== 'clob' || child.execution.plan.kind !== 'market' || child.execution.plan.request.side !== 'BUY') throw new Error('Expected FOK BUY child');
  assert.equal(child.execution.plan.request.maxSpend, '9.999358');
  assert.equal(child.assetId, '1099511751232');
});

test('quote creation body is immutable references only; caller prices and token IDs fail', () => {
  const f = fixture();
  const input = { draftId: f.context.draft.draftId, draftRevisionId: f.context.draft.id };
  assert.equal(quoteCreationRequestSchema.safeParse(input).success, true);
  for (const extra of [{ tokenId: '123456' }, { price: '0.01' }, { walletId }, { ownerId }, { mode: 'basket' }, { quote: {} }]) {
    assert.equal(quoteCreationRequestSchema.safeParse({ ...input, ...extra }).success, false);
  }
});
