import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { ownedPositionSchema, portfolioSnapshotSchema, reconcileOwnedPosition, type ConfirmedPositionFill } from '../packages/core/src/portfolio';
import { assertExitTerms, exitQuoteSchema } from '../packages/core/src/exits';
import { groupOwnedRedemptions, uniqueRedemptionReceipts, type RedemptionReceipt } from '../packages/core/src/redemption';

const ownerId = '00000000-0000-4000-8000-000000000001';
const walletId = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const address = `0x${'1'.repeat(40)}`;
const conditionId = `0x${'2'.repeat(64)}`;
const observedAt = '2099-01-01T00:00:00.000Z';
const now = Date.parse(observedAt);
const position = ownedPositionSchema.parse({ key: 'clob:101', ownerId, walletId, depositWallet: address,
  asset: { kind: 'clob', tokenId: '101', conditionId }, label: 'Exact owned test contract', mode: 'single', draftRevisionId: null,
  ownedUnits: '2000000', reservedUnits: '500000', availableUnits: '1500000', costBasisUnits: null, costBasisMethod: 'unknown',
  indicativeValueUnits: null, observedAt, resolution: { state: 'unresolved', sourceRef: null, observedAt } });
const fills: ConfirmedPositionFill[] = [
  { id: 'buy-1', ownerId, walletId, key: position.key, side: 'buy', units: '3000000', collateralUnits: '10000001', sequence: 1 },
  { id: 'sell-1', ownerId, walletId, key: position.key, side: 'sell', units: '1000000', collateralUnits: '0', sequence: 2 },
];

test('owned units come from the wallet, basis from confirmed fills, reservations reduce available units exactly', () => {
  const result = reconcileOwnedPosition({ position, fills, historyComplete: true, reservedUnits: '500000' });
  assert.equal(result.costBasisUnits, '6666668');
  assert.equal(result.availableUnits, '1500000');
  assert.equal(reconcileOwnedPosition({ position: { ...position, ownedUnits: '2000001' }, fills, historyComplete: true, reservedUnits: '0' }).costBasisUnits, null);
  assert.equal(reconcileOwnedPosition({ position, fills, historyComplete: false, reservedUnits: null }).availableUnits, null);
  assert.equal(reconcileOwnedPosition({ position, fills, historyComplete: true, reservedUnits: '2000001' }).availableUnits, null);
  assert.throws(() => reconcileOwnedPosition({ position, fills: [{ ...fills[0]!, ownerId: other }], historyComplete: true, reservedUnits: '0' }), /Foreign/);
  assert.throws(() => reconcileOwnedPosition({ position, fills: [fills[0]!, fills[0]!], historyComplete: true, reservedUnits: '0' }), /Duplicate/);
});

test('snapshot and SELL review reject foreign ownership and selling even one reserved base unit', () => {
  const quote = exitQuoteSchema.parse({ id: crypto.randomUUID(), purpose: 'sell_owned_position', ownerId, walletId,
    depositWallet: address, positionKey: position.key, asset: position.asset, mode: 'single', draftRevisionId: null,
    route: 'clob_sell', sizeUnits: '1500000', grossReceiveUnits: '5000000', venueFeeUnits: '10000', builderFeeUnits: '0',
    netReceiveUnits: '4990000', maxDebitUnits: '0', gasSponsored: true, issuedAt: observedAt,
    expiresAt: new Date(now + 10_000).toISOString(), balanceObservedAt: observedAt, liquidity: 'quoted_not_guaranteed' });
  assert.doesNotThrow(() => assertExitTerms(quote, position, ownerId, now));
  assert.throws(() => assertExitTerms({ ...quote, sizeUnits: '1500001' }, position, ownerId, now), /available owned/);
  assert.throws(() => assertExitTerms(quote, position, other, now), /ownership/);
  assert.throws(() => assertExitTerms(quote, position, ownerId, now + 10_000), /unexpired/);
  assert.throws(() => portfolioSnapshotSchema.parse({ ownerId, walletId, depositWallet: address, observedAt, complete: true,
    positions: [{ ...position, ownerId: other }] }));
});

const receipt: RedemptionReceipt = { ownerId, walletId, depositWallet: address, chainId: 137,
  target: { kind: 'condition', conditionId }, transactionHash: `0x${'3'.repeat(64)}`, logIndex: 4,
  collateralAsset: `0x${'4'.repeat(40)}`, receivedUnits: '9007199254740993000001',
  blockHash: `0x${'5'.repeat(64)}`, confirmedAt: observedAt };

test('condition redemption groups wallet balances and never credits a repeated receipt per take', () => {
  const resolved = { ...position, reservedUnits: '0', availableUnits: position.ownedUnits,
    resolution: { state: 'resolved' as const, sourceRef: 'venue-resolution-reference', observedAt } };
  const opposite = { ...resolved, key: 'clob:102', asset: { kind: 'clob' as const, tokenId: '102', conditionId } };
  const groups = groupOwnedRedemptions([resolved, opposite], ownerId, walletId);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0]!.positionKeys, ['clob:101', 'clob:102']);
  assert.equal(groups[0]!.redeemable, true);
  assert.throws(() => groupOwnedRedemptions([resolved], other, walletId), /Foreign/);
  assert.equal(uniqueRedemptionReceipts([receipt, receipt]).length, 1);
  assert.throws(() => uniqueRedemptionReceipts([receipt, { ...receipt, receivedUnits: '1' }]), /Conflicting/);
});

test('service-only receipt RPC rejects foreign wallet claims and retains one event across retries', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261023220000_solo_draft_foundation.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261025091000_portfolio_redemption_evidence.sql', import.meta.url), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2),($3,$4)', [ownerId, 'did:privy:receipt-owner', other, 'did:privy:receipt-other']);
    await db.query('insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address) values ($1,$2,137,$3,$4)', [walletId, ownerId, address, address]);
    const record = (owner: string, data: RedemptionReceipt) => db.query('select public.gambo_record_redemption_receipt($1,$2,$3::jsonb)', [owner, walletId, JSON.stringify(data)]);
    await db.exec('set role service_role');
    await record(ownerId, receipt);
    await record(ownerId, { ...receipt, confirmedAt: '2099-01-01T00:00:01.000Z' });
    await assert.rejects(record(other, { ...receipt, ownerId: other }), /Personal wallet not found/);
    await assert.rejects(record(ownerId, { ...receipt, receivedUnits: '1' }), /Conflicting/);
    const rows = await db.query<{ count: number }>('select count(*)::integer as count from public.gambo_redemption_receipts');
    assert.equal(rows.rows[0]?.count, 1);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(record(ownerId, receipt), /permission denied/);
  } finally { await db.close(); }
});
