import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { advanceFinancialMarker, financialMarkerBelongsTo, financialMarkerSchema, signAndSubmitOriginalFinancialAction, type FinancialMarker } from '@gambo/core/financial-recovery';
import { GET as portfolioGet, OPTIONS as portfolioOptions } from '../src/app/api/v1/portfolio/route';
import { GET as fundingGet, OPTIONS as fundingOptions } from '../src/app/api/v1/funding/route';
import { GET as withdrawalsGet, OPTIONS as withdrawalsOptions } from '../src/app/api/v1/withdrawals/route';
import { GET as redemptionsGet, OPTIONS as redemptionsOptions } from '../src/app/api/v1/redemptions/route';

const marker = (): FinancialMarker => ({ kind: 'wallet', operationId: randomUUID(), ownerId: randomUUID(), walletId: randomUUID(),
  ownerDid: 'did:privy:unfundedfixture', ownerEoa: `0x${'1'.repeat(40)}`, phase: 'reviewed' });
const signature = `0x${'a'.repeat(130)}`; // Structural test only; cryptographic acceptance is covered by actual SDK/ephemeral-EOA tests.
function journal(initial = marker()) {
  let current: FinancialMarker | null = initial;
  const events: string[] = [];
  const ports = {
    current: () => current,
    async persist(next: FinancialMarker) { current = advanceFinancialMarker(current, next); events.push(`persist:${next.phase}`); },
    guard() { events.push('guard'); }, assertReview() { events.push('review'); },
    async sign() { events.push('sign'); return signature; },
    async submit(value: string) { assert.equal(value, signature); events.push('submit'); return { state: 'submitted' }; },
  };
  return { ports, events, original: initial };
}

test('original finance references reject cross-owner replacement, phase reset and secret payloads', () => {
  const original = marker();
  assert.equal(financialMarkerBelongsTo(original, original.ownerDid, original.ownerEoa.toUpperCase().replace('0X', '0x')), true);
  assert.equal(financialMarkerBelongsTo(original, 'did:privy:someoneelse', original.ownerEoa), false);
  const pending = advanceFinancialMarker(original, { ...original, phase: 'submitting' });
  assert.throws(() => advanceFinancialMarker(pending, original), /cannot be reset/);
  for (const replacement of [{ ...original, operationId: randomUUID() }, { ...original, ownerId: randomUUID() }, { ...original, walletId: randomUUID() }, { ...original, kind: 'sell' }]) {
    assert.throws(() => advanceFinancialMarker(original, replacement), /original wallet operation/);
  }
  assert.equal(financialMarkerSchema.safeParse({ ...original, signature }).success, false);
  assert.equal(financialMarkerSchema.safeParse({ ...original, accessToken: 'fixture-not-a-token' }).success, false);
});

test('reviewed action persists original identity before signing and before exactly one execute request', async () => {
  const { ports, events, original } = journal();
  assert.deepEqual(await signAndSubmitOriginalFinancialAction(original, ports), { state: 'submitted' });
  assert.ok(events.indexOf('persist:signing') < events.indexOf('sign'));
  assert.ok(events.indexOf('persist:submitting') < events.indexOf('submit'));
  assert.equal(events.filter((event) => event === 'submit').length, 1);
  await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /cannot be repeated/);
  assert.equal(events.filter((event) => event === 'sign').length, 1);
});

test('persistence failure, interrupted signer and lost acknowledgement never reset or replay the original action', async () => {
  {
    const { ports, events, original } = journal();
    ports.persist = async () => { throw new Error('Fixture storage is unavailable'); };
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /storage/);
    assert.equal(events.includes('sign'), false); assert.equal(events.includes('submit'), false);
  }
  {
    const { ports, events, original } = journal();
    ports.sign = async () => { throw new Error('Fixture signing prompt was interrupted'); };
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /interrupted/);
    assert.equal(ports.current()?.phase, 'signing'); assert.equal(events.includes('submit'), false);
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /cannot be repeated/);
  }
  {
    const { ports, events, original } = journal();
    ports.submit = async () => { events.push('submit'); throw new TypeError('Fixture acknowledgement lost after one POST'); };
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /acknowledgement lost/);
    assert.equal(ports.current()?.operationId, original.operationId); assert.equal(ports.current()?.phase, 'submitting');
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /cannot be repeated/);
    assert.equal(events.filter((event) => event === 'submit').length, 1);
  }
});

test('account/context changes and quote expiry after signing prevent execute without erasing the signing attempt', async () => {
  for (const failure of ['context', 'expiry']) {
    const { ports, events, original } = journal();
    let signed = false;
    ports.sign = async () => { signed = true; events.push('sign'); return signature; };
    ports.guard = () => { if (signed && failure === 'context') throw new Error('Fixture account or foreground changed'); };
    ports.assertReview = () => { if (signed && failure === 'expiry') throw new Error('Fixture actual quote expired'); };
    await assert.rejects(signAndSubmitOriginalFinancialAction(original, ports), /Fixture/);
    assert.equal(ports.current()?.phase, 'signing'); assert.equal(events.includes('submit'), false);
  }
});

test('money and portfolio API preflights/read failures use the exact client-origin allowlist, never wildcard credentials', async () => {
  const names = ['GAMBO_CLIENT_ORIGINS', 'PRIVY_APP_ID', 'PRIVY_VERIFICATION_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    for (const name of names) delete process.env[name];
    process.env.GAMBO_CLIENT_ORIGINS = 'http://127.0.0.1:8081';
    for (const [path, get, options] of [['portfolio', portfolioGet, portfolioOptions], ['funding', fundingGet, fundingOptions],
      ['withdrawals', withdrawalsGet, withdrawalsOptions], ['redemptions', redemptionsGet, redemptionsOptions]] as const) {
      const url = `http://127.0.0.1:3010/api/v1/${path}`;
      const headers = { Origin: 'http://127.0.0.1:8081' };
      const preflight = options(new Request(url, { method: 'OPTIONS', headers }));
      assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), headers.Origin);
      const denied = options(new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://untrusted.invalid' } }));
      assert.equal(denied.status, 403); assert.equal(denied.headers.has('Access-Control-Allow-Origin'), false);
      const response = await get(new Request(url, { headers }));
      assert.ok([401, 503].includes(response.status)); assert.equal(response.headers.get('Access-Control-Allow-Origin'), headers.Origin);
      assert.equal(response.headers.get('Cache-Control')?.includes('no-store'), true);
    }
  } finally { for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; } }
});

test('fixed URI decoder keeps the legacy query-string API and UUID upgrade preserves the consumed named APIs', () => {
  const require = createRequire(import.meta.url);
  const query = require('query-string') as { parse(value: string): Record<string, unknown>; stringify(value: Record<string, unknown>): string };
  assert.equal(query.parse('recipient=0x123&memo=hello%20world').memo, 'hello world');
  assert.equal(query.stringify({ recipient: '0x123', memo: 'hello world' }), 'memo=hello%20world&recipient=0x123');
  assert.equal(typeof query.parse(`memo=${'%E0%A4%A'.repeat(1000)}`).memo, 'string');
  const uuid = require('uuid') as { v4(): string; validate(value: string): boolean; parse(value: string): Uint8Array; stringify(value: Uint8Array): string };
  const id = uuid.v4(); assert.equal(uuid.validate(id), true); assert.equal(uuid.stringify(uuid.parse(id)), id);
});
