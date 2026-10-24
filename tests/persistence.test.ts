import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { draftInputSchema } from '../src/lib/domain/bets';

/** A real embedded PostgreSQL engine; no remote Supabase credentials or funds. */
test('personal-account and immutable-draft migration runs against PostgreSQL', async (t) => {
  const db = new PGlite();
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const revision = crypto.randomUUID();
  const payload = draftInputSchema.parse({ mode: 'combo', text: 'Same-game take', budgetUnits: '20000000',
    legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, { eventId: '101', marketId: '1002', outcomeIndex: 0 }] });
  const append = (ownerId: string, draftId: string, expected: number, revisionId: string, data: unknown = payload) =>
    db.query('select * from public.gambo_append_draft_revision($1::uuid, $2::uuid, $3::integer, $4::uuid, $5::jsonb)', [ownerId, draftId, expected, revisionId, JSON.stringify(data)]);
  try {
    // Supabase predefines these roles. Only this isolated test engine bootstraps them.
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261023220000_solo_draft_foundation.sql', import.meta.url), 'utf8'));
    await db.query('insert into public.gambo_users(id, privy_did) values ($1, $2), ($3, $4)', [owner, 'did:privy:test-owner', other, 'did:privy:test-other']);

    await t.test('service-only append persists an immutable revision and is idempotent on retry', async () => {
      await db.exec('set role service_role');
      const first = await append(owner, draft, 0, revision);
      assert.equal(first.rows[0] && (first.rows[0] as { revision: number }).revision, 1);
      assert.deepEqual((first.rows[0] as { payload: unknown }).payload, payload);
      await append(owner, draft, 0, revision);
      const count = await db.query<{ count: number }>('select count(*)::integer as count from public.gambo_draft_revisions');
      assert.equal(count.rows[0]?.count, 1);
      await db.exec('reset role');
    });
    await t.test('edits append; stale optimistic revisions and reused IDs with changed terms fail', async () => {
      await append(owner, draft, 1, crypto.randomUUID(), { ...payload, text: 'Clarified take' });
      await assert.rejects(append(owner, draft, 1, crypto.randomUUID()), /revision conflict/);
      await assert.rejects(append(owner, draft, 0, revision, { ...payload, budgetUnits: '30000000' }), /different terms/);
      const rows = await db.query<{ current_revision: number }>('select current_revision from public.gambo_drafts where id = $1', [draft]);
      assert.equal(rows.rows[0]?.current_revision, 2);
      await assert.rejects(db.query('update public.gambo_draft_revisions set payload = $1 where id = $2', [JSON.stringify(payload), revision]), /immutable/);
    });
    await t.test('one user cannot append to another user’s draft', async () => {
      await assert.rejects(append(other, draft, 2, crypto.randomUUID()), /owner mismatch/);
    });
    await t.test('invalid financial modes/weights/budgets fail in PostgreSQL and roll back draft creation', async () => {
      for (const invalid of [
        { ...payload, budgetUnits: '-1' }, { ...payload, budgetUnits: '1e6' }, { ...payload, mode: 'single' },
        { ...payload, mode: 'basket', weightsBps: [5000, 4000] },
        { ...payload, legs: [payload.legs[0], payload.legs[0]] }, { ...payload, walletPrivateKey: 'forbidden-field' },
      ]) {
        const id = crypto.randomUUID();
        await assert.rejects(append(owner, id, 0, crypto.randomUUID(), invalid));
        const rows = await db.query<{ count: number }>('select count(*)::integer as count from public.gambo_drafts where id = $1', [id]);
        assert.equal(rows.rows[0]?.count, 0);
      }
    });
    await t.test('a valid explicitly weighted Basket persists without becoming a Combo', async () => {
      const rows = await append(owner, crypto.randomUUID(), 0, crypto.randomUUID(), { ...payload, mode: 'basket', weightsBps: [6000, 4000] });
      assert.equal((rows.rows[0] as { payload: { mode: string } }).payload.mode, 'basket');
    });
    await t.test('anonymous and ordinary authenticated database roles cannot read or mutate private data', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec(`set role ${role}`);
        try {
          await assert.rejects(db.query('select * from public.gambo_drafts'), /permission denied/);
          await assert.rejects(append(owner, crypto.randomUUID(), 0, crypto.randomUUID()), /permission denied/);
        } finally { await db.exec('reset role'); }
      }
    });
    await t.test('Deposit Wallet registry rejects shared ownership, wrong chain and wrong signature type', async () => {
      const eoa = `0x${'1'.repeat(40)}`;
      const address = `0x${'2'.repeat(40)}`;
      await db.query('insert into public.gambo_wallets(owner_id, chain_id, owner_eoa, deposit_address) values ($1,137,$2,$3)', [owner, eoa, address]);
      await assert.rejects(db.query('insert into public.gambo_wallets(owner_id, chain_id, owner_eoa, deposit_address) values ($1,137,$2,$3)', [other, eoa, address]));
      await assert.rejects(db.query('insert into public.gambo_wallets(owner_id, chain_id, owner_eoa, deposit_address) values ($1,1,$2,$3)', [owner, eoa, `0x${'3'.repeat(40)}`]));
      await assert.rejects(db.query('insert into public.gambo_wallets(owner_id, chain_id, owner_eoa, deposit_address,signature_type) values ($1,137,$2,$3,0)', [owner, eoa, `0x${'4'.repeat(40)}`]));
    });
  } finally { await db.close(); }
});
