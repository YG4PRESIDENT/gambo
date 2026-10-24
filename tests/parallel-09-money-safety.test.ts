import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storedFundingPlanSchema, moneyOperationSchema, type MoneyPlan, type MoneyOperation } from '../packages/core/src/funding';
import { createFundingPlan, loadOwnedPlan, reconcileMoneyOperation, type MoneyStore, type MoneyPlanPorts } from '../src/lib/server/funding/service';

const actor = { id: '00000000-0000-4000-8000-000000000001', did: 'did:privy:owner' };
const walletId = '00000000-0000-4000-8000-000000000002';
const planId = '00000000-0000-4000-8000-000000000003';
const legId = '00000000-0000-4000-8000-000000000004';
const operationId = '00000000-0000-4000-8000-000000000005';
const address = `0x${'1'.repeat(40)}`;
// Explicit local contract/address fixtures, not a claim about deployed collateral.
const asset = { kind: 'crypto' as const, chainId: 137 as const, contract: `0x${'2'.repeat(40)}`, symbol: 'pUSD', decimals: 6 };
const now = Date.parse('2099-01-01T00:00:00Z');
function plan(): MoneyPlan {
  return storedFundingPlanSchema.parse({ id: planId, ownerId: actor.id, walletId, personalWallet: address, kind: 'funding', destinationId: null,
    issuedAt: '2098-12-31T23:59:00Z', expiresAt: '2099-01-01T00:05:00Z', debitAsset: asset,
    maxDebitUnits: '9007199254740993000', routeApprovalId: 'local-test-evidence',
    legs: [{ id: legId, kind: 'delivery', provider: 'local-test-port', providerRouteId: 'local-route', inputAsset: asset,
      outputAsset: asset, inputUnits: '9007199254740993000', minimumReceiveUnits: '9007199254740993000', minimumInputUnits: '1',
      destination: { kind: 'wallet', address }, fees: [], requirements: [] }] });
}
function fixture() {
  const p = plan();
  let operation: MoneyOperation = moneyOperationSchema.parse({ id: operationId, planId, ownerId: actor.id, walletId,
    version: 0, updatedAt: new Date(now).toISOString(),
    legs: [{ legId, state: 'awaiting_provider', providerRef: 'original-reference', receiptId: null, receivedUnits: null }] });
  let saves = 0;
  const store: MoneyStore = {
    getPlan: async () => p, putPlan: async (value) => value, getOperation: async () => operation,
    begin: async () => operation, save: async (value) => { saves++; operation = value; return value; },
  };
  return { p, store, operation: () => operation, saves: () => saves };
}

test('funding rejects caller recipients/plans and cannot issue before proven money-out', async () => {
  const f = fixture();
  let issued = false;
  const ports: MoneyPlanPorts = {
    store: f.store, authorize: async () => {},
    wallet: async () => ({ id: walletId, ownerId: actor.id, address, spendableAsset: asset }),
    assertMoneyOutReady: async () => { throw new Error('Money-out not proven'); },
    issue: async () => { issued = true; return f.p; }, assertAcceptedRoute: async () => {}, now: () => now,
  };
  await assert.rejects(createFundingPlan(actor, { amountUnits: '10', recipient: address, plan: f.p }, ports));
  await assert.rejects(createFundingPlan(actor, { amountUnits: '10' }, ports), /Money-out not proven/);
  assert.equal(issued, false);
  await assert.rejects(loadOwnedPlan(f.store, planId, { ...actor, id: walletId }), /not found/);
});

test('modal-like pending status never confirms collateral; wrong recipients/assets cannot confirm', async () => {
  const f = fixture();
  const evidence = { planId, legId, state: 'pending', providerRef: 'original-reference', receiptId: null,
    receivedUnits: null, asset, destination: { kind: 'wallet', address } };
  await reconcileMoneyOperation(f.store, { inspect: async () => evidence }, actor, operationId, legId, now);
  assert.equal(f.operation().legs[0]!.state, 'pending');
  assert.equal(f.operation().legs[0]!.receivedUnits, null);
  assert.equal(moneyOperationSchema.safeParse({ ...f.operation(), legs: [{ ...f.operation().legs[0], receivedUnits: '10' }] }).success, false);
  const confirmed = { ...evidence, state: 'confirmed', receiptId: 'receipt:1', receivedUnits: '9007199254740993000' };
  await assert.rejects(reconcileMoneyOperation(f.store, { inspect: async () => ({ ...confirmed,
    destination: { kind: 'wallet', address: `0x${'3'.repeat(40)}` } }) }, actor, operationId, legId, now), /does not match/);
  await assert.rejects(reconcileMoneyOperation(f.store, { inspect: async () => ({ ...confirmed,
    asset: { ...asset, contract: `0x${'4'.repeat(40)}` } }) }, actor, operationId, legId, now), /does not match/);
  assert.equal(f.saves(), 1);
  const result = await reconcileMoneyOperation(f.store, { inspect: async () => confirmed }, actor, operationId, legId, now);
  assert.equal(result.legs[0]!.receivedUnits, '9007199254740993000');
  assert.equal('balanceUnits' in result, false);
});

test('funding plan exact fee bounds include additional debit and malformed units fail without coercion', () => {
  const p = plan();
  assert.equal(storedFundingPlanSchema.safeParse({ ...p, legs: [{ ...p.legs[0], fees: [
    { label: 'Quoted fee', asset, units: '1', collection: 'additional_debit' },
  ] }] }).success, false);
  assert.equal(storedFundingPlanSchema.safeParse({ ...p, maxDebitUnits: 'not-money' }).success, false);
  assert.equal(storedFundingPlanSchema.safeParse({ ...p, legs: [] }).success, false);
});
