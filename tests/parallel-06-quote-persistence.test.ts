import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createDraft, legKey } from '@gambo/core/bets';

test('quote review and existing signing details persist atomically with owner/revision/debit checks', async () => {
  const db = new PGlite();
  const owner = crypto.randomUUID(), wallet = crypto.randomUUID();
  const draft = createDraft({ mode: 'single', text: 'Exact fixture selection', budgetUnits: '10000000',
    legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }] }, owner);
  const quoteId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const cost = { principalUnits: '9900000', platformFeeUnits: '0', builderFeeUnits: '99000', totalDebitUnits: '9999000' };
  const quote = { id: quoteId, ownerId: owner, walletId: wallet, draftRevisionId: draft.id, mode: 'single',
    issuedAt: new Date().toISOString(), expiresAt, builderCode: `0x${'1'.repeat(64)}`, cost, legKeys: draft.input.legs.map(legKey) };
  const execution = { id: quoteId, ownerId: owner, walletId: wallet, draftRevisionId: draft.id, mode: 'single', expiresAt,
    budgetUnits: draft.input.budgetUnits, ...cost, labels: ['Exact fixture selection'], plan: { route: 'clob', kind: 'market', request: {} } };
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const name of ['20261023220000_solo_draft_foundation.sql', '20261024080000_signing_bridge.sql', '20261025090600_quote_review_storage.sql']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
    }
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2)', [owner, 'did:privy:quote-fixture']);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values ($1,$2,137,$3,$4,'ready')",
      [wallet, owner, `0x${'3'.repeat(40)}`, `0x${'2'.repeat(40)}`]);
    await db.query('select public.gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)', [owner, draft.draftId, draft.id, JSON.stringify(draft.input)]);
    const save = (review: unknown, privateTerms: unknown) => db.query('select public.gambo_persist_buy_quote($1::jsonb,$2::jsonb,$3)', [JSON.stringify(review), JSON.stringify(privateTerms), draft.draftId]);
    await assert.rejects(save(quote, [{ ...execution, ownerId: crypto.randomUUID() }]), /ownership/);
    assert.equal((await db.query('select id from public.gambo_buy_quotes')).rows.length, 0);
    await assert.rejects(save(quote, [{ ...execution, totalDebitUnits: '10000001' }]), /debit/);
    assert.equal((await db.query('select id from public.gambo_execution_quotes')).rows.length, 0);
    await save(quote, [execution]);
    const stored = await db.query<{ payload: { plan: unknown }; review_quote_id: string }>('select payload,review_quote_id from public.gambo_execution_quotes where id=$1 and owner_id=$2', [quoteId, owner]);
    assert.equal(stored.rows[0]!.review_quote_id, quoteId);
    assert.deepEqual(stored.rows[0]!.payload.plan, execution.plan);
    await assert.rejects(save(quote, [execution]), /duplicate/); // never overwrite immutable terms
    await db.exec('set role authenticated;');
    await assert.rejects(db.query('select payload from public.gambo_buy_quotes'), /permission denied/);
  } finally { await db.close(); }
});
