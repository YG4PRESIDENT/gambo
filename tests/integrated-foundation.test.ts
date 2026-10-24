import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { encryptL2Credentials, decryptL2Credentials } from '../src/lib/server/accounts/credentials';

test('all coordinated migrations compose and private financial tables deny ordinary clients', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const file of files) {
      try { await db.exec(await readFile(new URL(file, directory), 'utf8')); }
      catch (error) { throw new Error(`Integrated migration failed: ${file}`, { cause: error }); }
    }
    const tables = ['gambo_buy_quotes', 'gambo_execution_events', 'gambo_money_plans', 'gambo_money_operations',
      'gambo_portfolio_snapshots', 'gambo_redemption_receipts', 'gambo_wallet_owner_links'];
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role};`);
      for (const table of tables) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
      await db.exec('reset role;');
    }
    await db.exec('set role service_role;');
    for (const table of tables) assert.equal((await db.query(`select * from public.${table}`)).rows.length, 0);
  } finally { await db.close(); }
});

test('venue credential envelopes bind the exact owner and wallet and reject legacy unbound ciphertext', () => {
  const previous = process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY;
  process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  try {
    const binding = { ownerId: randomUUID(), walletId: randomUUID() };
    const credentials = { key: 'local-fixture-key', secret: 'local-fixture-secret', passphrase: 'local-fixture-passphrase' };
    const cipher = encryptL2Credentials(credentials, binding);
    assert.deepEqual(decryptL2Credentials(cipher, binding), credentials);
    assert.throws(() => decryptL2Credentials(cipher, { ...binding, ownerId: randomUUID() }), /unavailable/);
    assert.throws(() => decryptL2Credentials(cipher, { ...binding, walletId: randomUUID() }), /unavailable/);
    assert.throws(() => decryptL2Credentials(cipher.replace(/^v2/, 'v1'), binding), /unavailable/);
  } finally {
    if (previous === undefined) delete process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY = previous;
  }
});
