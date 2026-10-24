import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { ORDER_TYPES, ZERO_BYTES32, signingChallengeSchema } from '@gambo/core/signing';
import { createTradeBridge, assertRecordIntegrity, executionReferences, type BridgeDependencies, type ChallengeRecord } from '../src/lib/server/trading/bridge';
import { comboSubmissionResult, DefiniteSubmissionFailure } from '../src/lib/server/trading/sdk-signing';
import { operationView, journalRecord } from '../src/lib/server/operations/journal';
import { basketProgress, reconcileObservation, runExecutionRecovery, type ExecutionObservation } from '../src/lib/server/operations/recovery';

function fixture(): ChallengeRecord {
  const ownerEoa = `0x${'1'.repeat(40)}`, depositWallet = `0x${'2'.repeat(40)}`;
  const exchange = '0xe111180000d2663c0091e4f400237545b87b996b';
  const order = { salt: '7', maker: depositWallet, signer: depositWallet, tokenId: '123', makerAmount: '100', takerAmount: '200',
    side: 0, signatureType: 3, timestamp: '1', metadata: ZERO_BYTES32, builder: `0x${'3'.repeat(64)}` };
  const expiresAt = '2020-01-01T00:00:00.000Z';
  const challenge = signingChallengeSchema.parse({ id: crypto.randomUUID(), expiresAt,
    review: { quoteId: crypto.randomUUID(), draftRevisionId: crypto.randomUUID(), mode: 'single', ownerEoa, depositWallet,
      labels: ['Exact fixture contract'], budgetUnits: '110', platformFeeUnits: '2', builderFeeUnits: '3', totalDebitUnits: '105', expiresAt, exchange, order },
    typedData: { domain: { name: 'Polymarket CTF Exchange', version: '2', chainId: 137, verifyingContract: exchange },
      types: ORDER_TYPES, primaryType: 'TypedDataSign', message: { contents: order, name: 'DepositWallet', version: '1', chainId: 137, verifyingContract: depositWallet, salt: ZERO_BYTES32 } } });
  return { challenge, ownerId: crypto.randomUUID(), walletId: crypto.randomUUID(), state: 'unknown', result: null,
    prepared: { typedData: challenge.typedData, orderType: 'FOK', expiration: 0, postOnly: false, route: 'clob' } };
}
function observation(record: ChallengeRecord): ExecutionObservation {
  return { ownerId: record.ownerId, walletId: record.walletId,
    references: { ...executionReferences(record), providerRef: 'owned-order-reference' }, status: 'filled',
    fills: [{ id: 'confirmed-trade-1', positionId: '123', quantityUnits: '200', principalUnits: '100', platformFeeUnits: '2', builderFeeUnits: '3', transactionHash: `0x${'4'.repeat(64)}` }] };
}

test('unknown execute replay requires neither fresh eligibility nor provider credentials and never rebroadcasts', async () => {
  const record = fixture();
  let eligibility = 0, setup = 0, submits = 0, claims = 0;
  const deps: BridgeDependencies = { authenticate: async () => ({ id: record.ownerId, did: 'did:privy:fixture' }),
    eligibility: async () => { eligibility++; throw new Error('new positions disabled'); }, builderCode: '',
    store: { get: async (_id, owner) => owner === record.ownerId ? record : null,
      loadQuote: async () => { throw new Error('must not refresh quote'); }, loadWallet: async () => { throw new Error('must not decrypt credentials'); },
      put: async () => { throw new Error('must not create nonce'); }, claim: async () => { claims++; return true; }, finish: async () => { throw new Error('must not mutate replay'); } },
    session: async () => { setup++; throw new Error('no credentials'); }, submit: async () => { submits++; throw new Error('must not rebuy'); } };
  const bridge = createTradeBridge(deps);
  const request = new Request('https://example.invalid/api/execute-supertake');
  const result = await bridge.execute(request, { challengeId: record.challenge.id, signature: `0x${'0'.repeat(130)}` });
  assert.equal(result.state, 'unknown');
  assert.deepEqual([eligibility, setup, submits, claims], [0, 0, 0, 0]);
  const other = createTradeBridge({ ...deps, authenticate: async () => ({ id: crypto.randomUUID(), did: 'did:privy:other' }) });
  await assert.rejects(other.execute(request, { challengeId: record.challenge.id, signature: `0x${'0'.repeat(130)}` }), /not found/);
});

test('status binds stored ownership and prepared bytes while remaining readable after expiry', () => {
  const record = fixture();
  const view = operationView(record, 8);
  assert.equal(view.state, 'unknown'); assert.equal(view.recovery, 'manual_review'); assert.equal(view.mayResubmit, false);
  assert.equal('typedData' in view, false); assert.equal('result' in view, false);
  assert.throws(() => assertRecordIntegrity({ ...record, prepared: { ...record.prepared, typedData: {
    ...record.prepared.typedData, message: { ...record.prepared.typedData.message,
      contents: { ...record.prepared.typedData.message.contents, makerAmount: '101' } },
  } } }), /signing terms/);
  assert.throws(() => journalRecord({ id: record.challenge.id, owner_id: crypto.randomUUID(), wallet_id: record.walletId,
    quote_id: record.challenge.review.quoteId, payload: record, state: 'unknown', result: null }), /ownership/);
});

test('HTTP200 terminal RFQ failure is definite; ambiguous business response stays unknown', () => {
  assert.throws(() => comboSubmissionResult({ status: 'FAILED', error: { code: 'MAKER_DECLINED' } }, 'original-rfq'), DefiniteSubmissionFailure);
  assert.throws(() => comboSubmissionResult({ status: 'EXECUTING', error: { code: 'UNRECOGNIZED' } }, 'original-rfq'), (error: unknown) => !(error instanceof DefiniteSubmissionFailure));
  assert.equal(comboSubmissionResult({ status: 'FILLED' }, 'original-rfq').providerRef, 'original-rfq');
  // Acknowledgement carries no fill receipt, even if its status text says FILLED.
  assert.equal('fills' in comboSubmissionResult({ status: 'FILLED' }, 'original-rfq'), false);
});

test('recovery requires exact owned references, actual confirmed fills and reviewed debit bounds', () => {
  const record = fixture(), valid = observation(record);
  assert.equal(reconcileObservation(record, valid).state, 'filled');
  assert.throws(() => reconcileObservation(record, { ...valid, ownerId: crypto.randomUUID() }), /ownership/);
  assert.throws(() => reconcileObservation(record, { ...valid, references: { ...valid.references, salt: '8' } }), /reference mismatch/);
  assert.throws(() => reconcileObservation(record, { ...valid, fills: [] }), /Lifecycle/);
  assert.throws(() => reconcileObservation(record, { ...valid, fills: [valid.fills[0], valid.fills[0]] }), /Duplicate/);
  assert.throws(() => reconcileObservation(record, { ...valid, fills: [{ ...valid.fills[0], principalUnits: '101' }] }), /bounds/);
  const partial = { ...record, state: 'partially_filled' as const, result: { fills: [{ ...valid.fills[0]!, quantityUnits: '100', principalUnits: '50', platformFeeUnits: '1', builderFeeUnits: '1' }] } };
  assert.equal(reconcileObservation(partial, { ...valid, status: 'canceled', fills: partial.result.fills }).state, 'canceled');
  assert.throws(() => reconcileObservation(partial, { ...valid, status: 'unknown', fills: [] }), /lost or rewritten/);
});

test('one bounded recovery tick never submits and defaults off', async () => {
  const record = fixture();
  let lookups = 0, claims = 0, finishes = 0;
  const input = { enabled: false, store: {
    async claimBatch(limit: number) { assert.equal(limit, 5); claims++; return [{ record, token: crypto.randomUUID(), attempt: 1 }]; },
    async finish(_lease: unknown, state: string) { finishes++; assert.equal(state, 'unknown'); },
  }, provider: { async lookup() { lookups++; throw new Error('Fixture lost read response'); } }, authorizeRead: async () => {} };
  assert.deepEqual(await runExecutionRecovery(input), { enabled: false, inspected: 0, updated: 0 });
  assert.deepEqual([claims, lookups, finishes], [0, 0, 0]);
  assert.deepEqual(await runExecutionRecovery({ ...input, enabled: true }), { enabled: true, inspected: 1, updated: 1 });
  assert.deepEqual([claims, lookups, finishes], [1, 1, 1]);
});

test('Basket progress never implies atomic execution or fresh child authorization', () => {
  const first = fixture(), second = fixture();
  second.ownerId = first.ownerId; second.walletId = first.walletId;
  second.challenge.review = { ...second.challenge.review, draftRevisionId: first.challenge.review.draftRevisionId };
  const plan = { ownerId: first.ownerId, walletId: first.walletId, draftRevisionId: first.challenge.review.draftRevisionId,
    maxDebitUnits: '210', children: [first, second].map((record) => ({ challengeId: record.challenge.id, quoteId: record.challenge.review.quoteId, maxDebitUnits: '105' })) };
  assert.deepEqual(basketProgress(plan, [first, second]).children.map((child) => child.state), ['unknown', 'unknown']);
  assert.equal(basketProgress(plan, [first, second]).atomic, false);
  assert.equal(basketProgress(plan, [first, second]).mayResubmit, false);
  assert.throws(() => basketProgress({ ...plan, maxDebitUnits: '209' }, [first, second]), /budget/);
});

test('durable claim cannot reset after unknown and recovery remains service-only', async () => {
  const db = new PGlite(), record = fixture();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const migration of ['20261023220000_solo_draft_foundation.sql', '20261024080000_signing_bridge.sql', '20261025090800_execution_recovery.sql']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
    }
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2)', [record.ownerId, 'did:privy:fixture']);
    await db.query('insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address) values ($1,$2,137,$3,$4)',
      [record.walletId, record.ownerId, record.challenge.review.ownerEoa.toLowerCase(), record.challenge.review.depositWallet.toLowerCase()]);
    await db.query('insert into public.gambo_execution_quotes(id,owner_id,wallet_id,payload,expires_at) values ($1,$2,$3,$4::jsonb,now()+interval \'1 minute\')',
      [record.challenge.review.quoteId, record.ownerId, record.walletId, '{}']);
    await db.query('insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values ($1,$2,$3,$4,$5::jsonb,now()+interval \'1 minute\')',
      [record.challenge.id, record.challenge.review.quoteId, record.ownerId, record.walletId, JSON.stringify(record)]);
    const claim = async (owner: string) => (await db.query<{ claimed: boolean }>('select public.gambo_claim_signature($1,$2) as claimed', [record.challenge.id, owner])).rows[0]!.claimed;
    assert.equal(await claim(crypto.randomUUID()), false);
    assert.equal(await claim(record.ownerId), true);
    await db.query('select public.gambo_finish_signature($1,$2,$3,$4::jsonb)', [record.challenge.id, record.ownerId, 'unknown', '{}']);
    assert.equal(await claim(record.ownerId), false);
    await assert.rejects(db.query("update public.gambo_signing_challenges set state='awaiting_signature' where id=$1", [record.challenge.id]), /Invalid signing state/);
    await assert.rejects(db.query("update public.gambo_execution_quotes set payload='{}' where id=$1", [record.challenge.review.quoteId]), /immutable/);
    const events = await db.query<{ state: string }>('select state from public.gambo_execution_events order by sequence');
    assert.deepEqual(events.rows.map((row) => row.state), ['awaiting_signature', 'submitting', 'unknown']);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.gambo_lease_execution_recovery(5)'), /permission denied/);
    await assert.rejects(db.query('select * from public.gambo_execution_events'), /permission denied/);
  } finally { await db.close(); }
});
