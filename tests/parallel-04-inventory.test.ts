import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import { rawEvent } from './fixtures';

/** Local PostgreSQL only; the coordinator runs this. No hosted migration or upstream request. */
test('catalog refresh leases bind atomic inventory/cursor updates and deny ordinary DB access', async () => {
  const db = new PGlite();
  const event = normalizeGammaEvent(rawEvent(), { competition: 'nfl', seriesId: '12185' })!;
  type Claim = { lease_token: string; next_offset: number };
  const claim = async () => (await db.query<{ value: Claim | null }>("select public.claim_catalog_refresh('nfl','12185') as value")).rows[0]!.value;
  const commit = (token: string, offset: number, events: unknown[], count: number) => db.query(
    "select public.commit_catalog_refresh('nfl',$1::uuid,$2::integer,$3::jsonb,$4::integer)", [token, offset, JSON.stringify(events), count],
  );
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261025090400_catalog_inventory.sql', import.meta.url), 'utf8'));
    await db.exec('set role service_role');
    const first = (await claim())!;
    assert.equal(first.next_offset, 0);
    assert.equal(await claim(), null);
    await assert.rejects(commit(first.lease_token, 0, [{ ...event, competition: 'nba' }], 2), /Invalid catalog event/);
    assert.equal((await db.query<{ count: number }>('select count(*)::integer as count from public.catalog_inventory')).rows[0]?.count, 0);
    await commit(first.lease_token, 0, [event], 2);
    await assert.rejects(commit(first.lease_token, 0, [event], 2), /lease lost/);
    const second = (await claim())!;
    assert.equal(second.next_offset, 2);
    await db.query("select public.fail_catalog_refresh('nfl',$1::uuid)", [second.lease_token]);
    const retry = (await claim())!;
    assert.equal(retry.next_offset, 2); // A failed page never skips inventory.
    await assert.rejects(commit(second.lease_token, 2, [], 0), /lease lost/);
    await commit(retry.lease_token, 2, [], 0);
    const search = await db.query<{ market_payload: typeof event.markets[number] }>(
      "select * from public.search_catalog_candidates('nfl','Broncos',null,21,0,60000)",
    );
    assert.equal(search.rows.length, 1);
    assert.equal(search.rows[0]?.market_payload.outcomes[1]?.clobTokenId, '1099512282097');
    await db.exec('reset role');
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from public.catalog_inventory'), /permission denied/);
      await assert.rejects(claim(), /permission denied/);
      await db.exec('reset role');
    }
  } finally { await db.close(); }
});
