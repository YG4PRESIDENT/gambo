import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('latest-draft listing stays owner-scoped/service-only and immutable retries retain server time', async () => {
  const db = new PGlite();
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const draftId = crypto.randomUUID();
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const input = { mode: 'single', text: 'Exact selection', budgetUnits: '1000001', legs: [{ eventId: '1', marketId: '2', outcomeIndex: 0 }] };
  type Row = { id: string; owner_id: string; revision: number; created_at: Date };
  const append = (actor: string, id: string, expected: number, revisionId: string, payload = input) =>
    db.query<Row>('select * from public.gambo_append_draft_revision($1::uuid,$2::uuid,$3::integer,$4::uuid,$5::jsonb)', [actor, id, expected, revisionId, JSON.stringify(payload)]);
  const list = (actor: string) => db.query<Row>('select * from public.gambo_list_owned_drafts($1::uuid)', [actor]);
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261023220000_solo_draft_foundation.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261025090200_owned_draft_listing.sql', import.meta.url), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2),($3,$4)', [owner, 'did:privy:owner', other, 'did:privy:other']);
    await db.exec('set role service_role');
    const first = await append(owner, draftId, 0, firstId);
    await append(owner, draftId, 1, secondId, { ...input, text: 'Exact edited selection' });
    await append(other, crypto.randomUUID(), 0, crypto.randomUUID());
    const retry = await append(owner, draftId, 0, firstId);
    assert.deepEqual(retry.rows, first.rows); // original created_at, even after a later edit
    const owned = await list(owner);
    assert.equal(owned.rows.length, 1);
    assert.equal(owned.rows[0]?.id, secondId);
    assert.equal(owned.rows[0]?.owner_id, owner);
    assert.equal(owned.rows[0]?.revision, 2);
    assert.equal((await list(other)).rows.length, 1);
    await assert.rejects(append(other, draftId, 2, crypto.randomUUID()), /owner mismatch/);
    await assert.rejects(append(owner, draftId, 1, crypto.randomUUID()), /revision conflict/);
    await db.exec('reset role');
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await assert.rejects(list(owner), /permission denied/);
        await assert.rejects(db.query('select * from public.gambo_draft_revisions'), /permission denied/);
        await assert.rejects(append(owner, draftId, 2, crypto.randomUUID()), /permission denied/);
      } finally { await db.exec('reset role'); }
    }
  } finally { await db.close(); }
});
