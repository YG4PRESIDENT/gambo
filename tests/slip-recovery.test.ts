import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import { createDraft, reviseDraft, legKey } from '@gambo/core/bets';
import { acknowledgeOperation, type ExecutionOperation } from '@gambo/core/operations';
import { blankSlip, restoredOwnedSlip, type SavedSlip } from '../apps/client/src/state/slip-model';
import { loadOwnedDraftHistory } from '../src/lib/server/drafts/store';

const owner = '11111111-1111-4111-8111-111111111111';
const wallet = '22222222-2222-4222-8222-222222222222';
const input = { mode: 'single' as const, text: 'Exact original selection', budgetUnits: '20000000', legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }] };
function receipt(): ExecutionOperation {
  return { id: crypto.randomUUID(), ownerId: owner, quoteId: crypto.randomUUID(), draftRevisionId: crypto.randomUUID(), walletId: wallet,
    mode: 'single', state: 'unknown', labels: ['Original exact contract'], maxDebitUnits: '20000000', expiresAt: new Date().toISOString(),
    references: { route: 'clob', salt: '1', orderDigest: `0x${'a'.repeat(64)}` }, fills: [], recovery: 'pending', mayResubmit: false };
}

test('restoration/blank/terminal acknowledgement cannot silently erase uncertainty or renew Basket consent', () => {
  const first = createDraft({ ...input, mode: 'basket', legs: [...input.legs, { eventId: '101', marketId: '1002', outcomeIndex: 1 }], weightsBps: [3500, 6500] }, owner);
  const latest = reviseDraft(first, { ...first.input, text: 'Edited exact original selection' }, 1);
  const operation = { ...receipt(), draftRevisionId: latest.id };
  const selections = latest.input.legs.map((leg, index) => ({ leg, label: `Exact saved selection ${index}`, weight: String([3500, 6500][index]) }));
  const history = { revisions: [first, latest], blockingOperation: null };
  const saved = restoredOwnedSlip(history, selections);
  assert.equal(saved.synced?.canonical.id, latest.id);
  assert.equal(saved.editor.basketConsent, false);
  assert.equal(saved.editor.stake, '20');
  assert.throws(() => restoredOwnedSlip({ ...history, blockingOperation: operation }, selections), /unresolved purchase/);
  assert.throws(() => restoredOwnedSlip(history, [...selections].reverse()), /exact saved revision/);
  const pending = { quoteId: operation.quoteId, challengeId: operation.id, draftRevisionId: latest.id, startedAt: new Date().toISOString() };
  assert.throws(() => blankSlip({ ...saved, pending } as SavedSlip), /cannot erase/);
  assert.throws(() => acknowledgeOperation(operation, pending, owner), /not terminal/);
  assert.throws(() => acknowledgeOperation({ ...operation, state: 'canceled' }, pending, crypto.randomUUID()), /owned slip/);
  const acknowledgement = acknowledgeOperation({ ...operation, state: 'canceled' }, pending, owner);
  assert.equal(acknowledgement.operationId, operation.id);
  assert.equal(blankSlip({ ...saved, pending: null, terminal: acknowledgement }).revisions.length, 0);
});

test('owned history binds every revision and checks pending operations across the whole chain', async () => {
  const draft = createDraft(input, owner);
  const actor = { id: owner, did: 'did:privy:fixture' };
  let pendingReads = 0;
  const db = createClient('https://storage.invalid', 'fixture-service-key', { auth: { persistSession: false }, global: {
    fetch: async (request) => {
      const url = new URL(String(request));
      assert.equal(url.searchParams.get('owner_id'), `eq.${owner}`);
      if (url.pathname.endsWith('/gambo_draft_revisions')) {
        assert.equal(url.searchParams.get('draft_id'), `eq.${draft.draftId}`);
        assert.equal(url.searchParams.get('limit'), '129');
        return Response.json([{ id: draft.id, draft_id: draft.draftId, owner_id: owner, revision: 1,
          created_at: draft.createdAt, payload: draft.input }]);
      }
      assert.equal(url.pathname, '/rest/v1/gambo_signing_challenges');
      assert.equal(url.searchParams.get('payload->challenge->review->>draftRevisionId'), `in.(${draft.id})`);
      assert.match(url.searchParams.get('state') ?? '', /unknown/);
      pendingReads++;
      return Response.json([]);
    },
  } });
  const history = await loadOwnedDraftHistory(db, actor, draft.draftId);
  assert.equal(history.revisions[0]!.ownerId, owner);
  assert.equal(history.blockingOperation, null);
  assert.equal(pendingReads, 1);
});

test('PostgreSQL serializes distinct quote/revision claims and revokes only before submission', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const directory = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file, directory), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)', [owner, 'did:privy:intent-fixture']);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')", [wallet, owner, `0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`]);
    const first = createDraft(input, owner), second = reviseDraft(first, { ...input, text: 'Newer revision, same purchase intent' }, 1);
    for (const revision of [first, second]) await db.query('select public.gambo_append_draft_revision($1,$2,$3,$4,$5::jsonb)', [owner, revision.draftId, revision.revision - 1, revision.id, JSON.stringify(revision.input)]);
    async function challenge(revision: typeof first) {
      const id = crypto.randomUUID(), quoteId = crypto.randomUUID(), expiry = new Date(Date.now() + 120000).toISOString();
      const cost = { principalUnits: '20000000', platformFeeUnits: '0', builderFeeUnits: '0', totalDebitUnits: '20000000' };
      const quote = { id: quoteId, ownerId: owner, walletId: wallet, draftRevisionId: revision.id, mode: 'single',
        issuedAt: new Date().toISOString(), expiresAt: expiry, builderCode: `0x${'a'.repeat(64)}`, legKeys: revision.input.legs.map(legKey), cost };
      const execution = { id: quoteId, ownerId: owner, walletId: wallet, draftRevisionId: revision.id, mode: 'single',
        labels: ['Exact original contract'], budgetUnits: revision.input.budgetUnits, ...cost, expiresAt: expiry,
        plan: { route: 'clob', kind: 'market', request: {} } }; // DB terms fixture only, never SDK/venue execution.
      await db.query('select public.gambo_persist_buy_quote($1::jsonb,$2::jsonb,$3)', [JSON.stringify(quote), JSON.stringify([execution]), revision.draftId]);
      await db.query('insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5::jsonb,$6)', [id, quoteId, owner, wallet, '{"fixture":true}', expiry]);
      return id;
    }
    const stale = await challenge(first), a = await challenge(second), b = await challenge(second);
    const claim = async (id: string) => (await db.query<{ value: boolean }>('select public.gambo_claim_signature($1,$2) as value', [id, owner])).rows[0]!.value;
    const revoke = async (id: string) => (await db.query<{ value: boolean }>('select public.gambo_revoke_unused_authorization($1,$2) as value', [id, owner])).rows[0]!.value;
    await db.exec('set role service_role;');
    assert.equal(await claim(stale), false, 'A newer saved revision invalidates an older signing review');
    assert.deepEqual(await Promise.all([claim(a), claim(b)]), [true, false], 'Different quote IDs cannot duplicate one draft purchase');
    await db.query('select public.gambo_finish_signature($1,$2,$3,$4::jsonb)', [a, owner, 'unknown', '{}']);
    assert.equal(await claim(b), false);
    const third = reviseDraft(second, { ...input, text: 'Another edit cannot replace the unknown purchase' }, 2);
    await db.query('select public.gambo_append_draft_revision($1,$2,$3,$4,$5::jsonb)', [owner, third.draftId, 2, third.id, JSON.stringify(third.input)]);
    const afterEdit = await challenge(third);
    assert.equal(await claim(afterEdit), false, 'Editing the draft cannot bypass an unknown operation');
    assert.equal(await revoke(a), false, 'Unknown may never be relabeled as not submitted');
    assert.equal(await revoke(b), true);
    assert.equal(await revoke(b), true, 'Unused revocation is idempotent');
    assert.equal(await claim(b), false, 'A delayed old signature loses to durable revocation');
    // Simulated authoritative observer outcome, NOT an HTTP timeout classification.
    await db.query("update public.gambo_signing_challenges set state='failed',result='{\"fills\":[]}' where id=$1", [a]);
    const c = await challenge(third);
    const race = await Promise.all([claim(c), revoke(c)]);
    assert.equal(race.filter(Boolean).length, 1, 'Claim and pre-submission revocation cannot both win');
    await db.exec('reset role; set role authenticated;');
    await assert.rejects(db.query('select public.gambo_revoke_unused_authorization($1,$2)', [a, owner]), /permission denied/);
    await assert.rejects(db.query('select public.gambo_draft_purchase_state($1,$2)', [owner, first.draftId]), /permission denied/);
  } finally { await db.close(); }
});
