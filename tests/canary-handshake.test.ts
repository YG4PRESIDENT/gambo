import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportSPKI } from 'jose';
import { builderApiKey } from '@polymarket/client/node';
import { runCanaryHandshake } from '../src/lib/server/canary/handshake';
import { handshakeFixture, check, fixtureTicker, fixtureBook, fixtureMarket } from './canary-handshake-fixtures';
import { recordedCatalogNow, recordedGammaEvents, recordedGammaSports, meteredEnv, recordedOutput, modelEnvelope } from './canary-handshake-inventory';

test('recorded Stage1 verifies only read-only evidence; zero-dollar default never claims full parse or financial acceptance', async () => {
  const fixture = await handshakeFixture();
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport, now: () => fixture.now });
  for (const id of ['execution-realm', 'database-schema', 'privy-jwks', 'kalshi-public', 'builder-code-format', 'builder-local-hmac', 'builder-relayer-auth', 'builder-clob-auth', 'model-primary-auth']) assert.equal(check(result, id).state, 'PASSED', id);
  assert.equal(result.readOnlyChecksState, 'PASSED'); assert.equal(result.state, 'BLOCKED');
  assert.equal(check(result, 'model-live-take-parse').state, 'NOT_RUN');
  assert.equal(check(result, 'privy-owner-session').state, 'NOT_RUN');
  assert.equal(check(result, 'builder-clob-auth').state, 'PASSED');
  assert.equal(check(result, 'builder-clob-auth').evidence?.l2CredentialsVerified, false);
  assert.equal(check(result, 'builder-clob-auth').evidence?.registrationVerified, false);
  assert.equal(result.fullParseAccepted, false); assert.equal(result.actualMoneyMoved, false);
  assert.equal(result.meteredModelRequests, 0); assert.equal(result.financialReadiness, false); assert.equal(result.customerEligibilityVerified, false);
  assert.equal(check(result, 'database-schema').evidence?.expectedMigrations, fixture.migrations.length);
  assert.equal(check(result, 'database-schema').evidence?.observedMigrations, fixture.migrations.length);
  assert.equal(check(result, 'database-schema').evidence?.targetNameSource, 'DERIVED_PUBLIC_PROJECT_HOSTNAME');
  assert.equal(check(result, 'builder-relayer-auth').evidence?.unauthenticatedHttpStatus, 401);
  assert.equal(check(result, 'builder-local-hmac').evidence?.serverAccepted, false);
  for (const call of fixture.calls) {
    assert.equal(call.init.redirect, 'error'); assert.equal(call.init.cache, 'no-store'); assert.equal(call.init.credentials, 'omit');
    assert.ok(call.init.signal instanceof AbortSignal);
    assert.ok(call.url.href.length <= 1024);
    if (call.init.method === 'POST') { assert.equal(call.url.pathname, '/rest/v1/rpc/gambo_schema_status'); assert.equal(call.init.body, '{}'); }
    else assert.equal(call.init.method, 'GET');
    assert.equal(call.url.protocol, 'https:');
    assert.ok(!/submit|completions|derive-api-key|balance-allowance/.test(call.url.pathname));
  }
  const output = JSON.stringify(result);
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'POLY_BUILDER_API_KEY', 'POLY_BUILDER_SECRET', 'POLY_BUILDER_PASSPHRASE', 'LLM_PRIMARY_API_KEY', 'PRIVY_VERIFICATION_KEY']) assert.ok(!output.includes(fixture.env[name]!));
  assert.ok(result.checks.every((item) => item.latencyMs >= 0 && Number.isFinite(item.latencyMs)));
});

test('sandbox and conflicting realms never consume provider credentials or make any request', async () => {
  for (const realm of [{ EXECUTION_ENV: 'sandbox' }, { EXECUTION_ENV: 'live', SANDBOX_EXECUTION_MODE: 'true' }, { EXECUTION_ENV: 'invalid' }]) {
    const fixture = await handshakeFixture();
    const result = await runCanaryHandshake({ ...fixture.env, ...realm }, { fetch: fixture.transport, includeMeteredParse: true });
    assert.equal(check(result, 'execution-realm').state, 'BLOCKED'); assert.equal(result.state, 'BLOCKED'); assert.equal(fixture.calls.length, 0);
  }
});

test('hosted DB only: deny arbitrary origins, localhost, target mismatch and mutable/incomplete history', async () => {
  const fixture = await handshakeFixture();
  for (const url of ['http://abcdefghijklmnopqrst.supabase.co', 'https://localhost', 'https://127.0.0.1', 'https://evil.example', 'https://abcdefghijklmnopqrst.supabase.co.evil.example',
    'https://user:password@abcdefghijklmnopqrst.supabase.co', 'https://abcdefghijklmnopqrst.supabase.co/extra', 'https://abcdefghijklmnopqrst.supabase.co?rpc=financial', 'https://abcdefghijklmnopqrst.supabase.co/#fragment']) {
    fixture.calls.length = 0;
    const result = await runCanaryHandshake({ ...fixture.env, SUPABASE_URL: url }, { fetch: fixture.transport });
    assert.equal(check(result, 'database-schema').state, 'BLOCKED');
    assert.equal(fixture.calls.filter((call) => call.url.hostname.includes('supabase')).length, 0);
  }
  const mismatch = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_DATABASE_TARGET: 'other-project' }, { fetch: fixture.transport });
  assert.equal(check(mismatch, 'database-schema').reason, 'DATABASE_NAMED_TARGET_MISMATCH');
  for (const migrations of [fixture.migrations.slice(1), [...fixture.migrations, fixture.migrations[0]!], fixture.migrations.map((row, i) => i ? row : { ...row, sha256: '0'.repeat(64) })]) {
    const modified = await handshakeFixture((call) => call.url.hostname.endsWith('.supabase.co') ? Response.json({ scope: 'deployed', migrations }) : undefined);
    const result = await runCanaryHandshake(modified.env, { fetch: modified.transport });
    assert.equal(check(result, 'database-schema').reason, 'IMMUTABLE_MIGRATION_HISTORY_MISMATCH'); assert.equal(result.state, 'FAILED');
  }
  for (const scope of ['local', 'unverified']) {
    const modified = await handshakeFixture((call) => call.url.hostname.endsWith('.supabase.co') ? Response.json({ scope, migrations: fixture.migrations }) : undefined);
    const result = await runCanaryHandshake(modified.env, { fetch: modified.transport });
    assert.equal(check(result, 'database-schema').reason, 'LOCAL_OR_UNVERIFIED_DATABASE_IS_NOT_HOSTED');
  }
  const named = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_DATABASE_TARGET: 'abcdefghijklmnopqrst.supabase.co' }, { fetch: fixture.transport });
  assert.equal(check(named, 'database-schema').evidence?.targetNameSource, 'EXACT_CONFIGURED_HOSTNAME');
});

test('Privy pinned JWKS requires on-curve public EC/P256/ES256 signing keys, not raw 200 reachability', async () => {
  const fixture = await handshakeFixture();
  for (const key of [{ ...fixture.jwk, kty: 'RSA' }, { ...fixture.jwk, crv: 'P-384' }, { ...fixture.jwk, alg: 'ES384' }, { ...fixture.jwk, use: 'enc' },
    { ...fixture.jwk, key_ops: ['sign'] }, { ...fixture.jwk, d: 'not-a-public-key' }, { ...fixture.jwk, x: 'A'.repeat(43), y: 'A'.repeat(43) }]) {
    const modified = await handshakeFixture((call) => call.url.hostname === 'auth.privy.io' ? Response.json({ keys: [key] }) : undefined);
    const result = await runCanaryHandshake(modified.env, { fetch: modified.transport });
    assert.equal(check(result, 'privy-jwks').reason, 'NO_USABLE_ES256_P256_SIGNING_KEY'); assert.equal(check(result, 'privy-jwks').state, 'FAILED');
  }
  const remote = await runCanaryHandshake({ ...fixture.env, PRIVY_VERIFICATION_KEY: undefined }, { fetch: fixture.transport });
  assert.equal(check(remote, 'privy-jwks').state, 'PASSED'); assert.equal(check(remote, 'privy-jwks').evidence?.staticKeyCompared, false);
  const pair = await generateKeyPair('ES256', { extractable: true });
  const mismatch = await runCanaryHandshake({ ...fixture.env, PRIVY_VERIFICATION_KEY: await exportSPKI(pair.publicKey) }, { fetch: fixture.transport });
  assert.equal(check(mismatch, 'privy-jwks').reason, 'STATIC_PRIVY_KEY_DOES_NOT_MATCH_APP_JWKS');
  const escaped = await runCanaryHandshake({ ...fixture.env, PRIVY_VERIFICATION_KEY: fixture.spki.replace(/\n/g, '\\n') }, { fetch: fixture.transport });
  assert.equal(check(escaped, 'privy-jwks').state, 'PASSED');
  fixture.calls.length = 0;
  const invalidApp = await runCanaryHandshake({ ...fixture.env, PRIVY_APP_ID: '../untrusted?app' }, { fetch: fixture.transport });
  assert.equal(check(invalidApp, 'privy-jwks').state, 'BLOCKED'); assert.equal(fixture.calls.filter((call) => call.url.hostname === 'auth.privy.io').length, 0);
});

test('optional genuine owner session uses existing verifier, creates no account and never exposes identity or token', async () => {
  const fixture = await handshakeFixture();
  const token = await fixture.sessionToken();
  const result = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_OWNER_ACCESS_TOKEN: token }, { fetch: fixture.transport });
  assert.equal(check(result, 'privy-owner-session').state, 'PASSED');
  assert.equal(check(result, 'privy-owner-session').evidence?.eligibilityVerified, false);
  assert.ok(!JSON.stringify(result).includes(token)); assert.ok(!JSON.stringify(result).includes('did:privy:recorded-owner'));
  for (const claims of [{ aud: 'different-app' }, { iss: 'untrusted' }, { sid: '' }, { sub: 'not-a-privy-did' }, { iat: Math.floor(fixture.now / 1000) + 300 }, { exp: 1 }]) {
    const rejected = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_OWNER_ACCESS_TOKEN: await fixture.sessionToken(claims) }, { fetch: fixture.transport });
    assert.equal(check(rejected, 'privy-owner-session').state, 'BLOCKED');
  }
  assert.ok(fixture.calls.every((call) => !call.url.pathname.includes('users')));
});

test('Kalshi exact fixed-point public book is informational only; invalid tickers do not reach transport', async () => {
  const fixture = await handshakeFixture();
  const result = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_KALSHI_TICKER: fixtureTicker }, { fetch: fixture.transport });
  const observed = check(result, 'kalshi-public');
  assert.equal(observed.state, 'PASSED'); assert.equal(observed.evidence?.comparisonMode, 'INFORMATIONAL_BENCHMARK');
  assert.equal(observed.evidence?.yesAskPpm, '439999'); assert.equal(observed.evidence?.noAskPpm, '589999');
  assert.equal(observed.evidence?.yesQuantity, '3.000001'); assert.equal(observed.evidence?.rulesDiffer, true); assert.equal(observed.evidence?.settlementEquivalent, false);
  for (const ticker of ['../escape', 'https://evil.example', 'KXPRESIDENT-FOO', fixtureTicker.toLowerCase(), 'A'.repeat(5000)]) {
    fixture.calls.length = 0;
    const invalid = await runCanaryHandshake({ ...fixture.env, GAMBO_CANARY_KALSHI_TICKER: ticker }, { fetch: fixture.transport });
    assert.equal(check(invalid, 'kalshi-public').state, 'BLOCKED'); assert.equal(fixture.calls.filter((call) => call.url.hostname === 'api.elections.kalshi.com').length, 0);
  }
  for (const book of [{ orderbook: { yes: [[41, 2]], no: [[56, 3]] } }, { orderbook_fp: { yes_dollars: [['0.1234567', '1']], no_dollars: fixtureBook.orderbook_fp.no_dollars } }, { orderbook_fp: { yes_dollars: [], no_dollars: [] } }]) {
    const modified = await handshakeFixture((call) => call.url.pathname.endsWith('/orderbook') ? Response.json(book) : undefined);
    const rejected = await runCanaryHandshake({ ...modified.env, GAMBO_CANARY_KALSHI_TICKER: fixtureTicker }, { fetch: modified.transport });
    assert.notEqual(check(rejected, 'kalshi-public').state, 'PASSED');
  }
  const mismatch = await handshakeFixture((call) => call.url.pathname === `/trade-api/v2/markets/${fixtureTicker}` ? Response.json({ market: { ...fixtureMarket, ticker: 'KXNBAGAME-OTHER-MIA' } }) : undefined);
  const rejected = await runCanaryHandshake({ ...mismatch.env, GAMBO_CANARY_KALSHI_TICKER: fixtureTicker }, { fetch: mismatch.transport });
  assert.equal(check(rejected, 'kalshi-public').reason, 'KALSHI_MARKET_IDENTITY_MISMATCH');
  assert.equal(mismatch.calls.filter((call) => call.url.pathname.endsWith('/orderbook')).length, 0);
});

test('Kalshi empty sports discovery is bounded, incomplete and not a fabricated quote', async () => {
  const fixture = await handshakeFixture((call) => call.url.hostname === 'api.elections.kalshi.com' ? Response.json({ markets: [] }) : undefined);
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport });
  assert.equal(check(result, 'kalshi-public').state, 'PASSED');
  assert.equal(check(result, 'kalshi-public').evidence?.observedMarkets, 0);
  assert.equal(check(result, 'kalshi-public').evidence?.bookVerified, false);
  assert.equal(check(result, 'kalshi-public').evidence?.discoveryComplete, false);
  assert.equal(fixture.calls.filter((call) => call.url.hostname === 'api.elections.kalshi.com').length, 3);
});

test('local builder HMAC matches actual installed SDK0.14.0 timestamp/method/path and padded URL-safe headers', async (context) => {
  const fixture = await handshakeFixture();
  context.mock.method(Date, 'now', () => fixture.now);
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport, now: () => fixture.now });
  assert.equal(check(result, 'builder-relayer-auth').state, 'PASSED');
  const call = fixture.calls.find((item) => item.url.hostname === 'relayer-v2.polymarket.com' && new Headers(item.init.headers).has('POLY_BUILDER_SIGNATURE'));
  assert.ok(call);
  const sdk = builderApiKey({ key: fixture.env.POLY_BUILDER_API_KEY!, secret: fixture.env.POLY_BUILDER_SECRET!, passphrase: fixture.env.POLY_BUILDER_PASSPHRASE! });
  // SDK's published type is opaque; this runtime entrypoint was inspected, not guessed.
  assert.ok('authorize' in sdk && typeof sdk.authorize === 'function');
  const headers = await sdk.authorize({ method: 'GET', path: '/v1/account/transactions/params' }) as Record<string, string>;
  for (const [name, value] of Object.entries(headers)) assert.equal(new Headers(call.init.headers).get(name), value);
  assert.ok(new Headers(call.init.headers).get('POLY_BUILDER_SIGNATURE')?.endsWith('='));
  const returned = JSON.stringify(result);
  for (const name of ['POLY_BUILDER_API_KEY', 'POLY_BUILDER_PASSPHRASE', 'POLY_BUILDER_SIGNATURE']) assert.ok(!returned.includes(headers[name]!));
});

test('public relayer 200 never proves HMAC acceptance; rejected credentials are not retried', async () => {
  const publicEndpoint = await handshakeFixture((call) => call.url.hostname === 'relayer-v2.polymarket.com' ? Response.json({ address: `0x${'12'.repeat(20)}`, nonce: '0' }) : undefined);
  const result = await runCanaryHandshake(publicEndpoint.env, { fetch: publicEndpoint.transport });
  assert.equal(check(result, 'builder-relayer-auth').reason, 'RELAYER_READ_PUBLIC_NOT_HMAC_ACCEPTANCE');
  assert.equal(publicEndpoint.calls.filter((call) => call.url.hostname === 'relayer-v2.polymarket.com').length, 1);
  const rejected = await handshakeFixture((call) => call.url.hostname === 'relayer-v2.polymarket.com' ? new Response('recorded-error-secret-never-returned', { status: 401 }) : undefined);
  const failure = await runCanaryHandshake(rejected.env, { fetch: rejected.transport });
  assert.equal(check(failure, 'builder-relayer-auth').state, 'BLOCKED');
  assert.equal(rejected.calls.filter((call) => call.url.hostname === 'relayer-v2.polymarket.com').length, 2);
  assert.ok(!JSON.stringify(failure).includes('recorded-error-secret-never-returned'));
});

test('builder EOA is never attribution code; missing signer cannot fabricate server acceptance', async () => {
  const fixture = await handshakeFixture();
  const badCode = await runCanaryHandshake({ ...fixture.env, POLY_BUILDER_CODE: fixture.env.POLY_BUILDER_ADDRESS }, { fetch: fixture.transport });
  assert.equal(check(badCode, 'builder-code-format').state, 'BLOCKED');
  const noAddress = await runCanaryHandshake({ ...fixture.env, POLY_BUILDER_ADDRESS: undefined }, { fetch: fixture.transport });
  assert.equal(check(noAddress, 'builder-local-hmac').state, 'PASSED'); assert.equal(check(noAddress, 'builder-relayer-auth').state, 'BLOCKED');
  for (const secret of ['bad base64!?!', 'AAAA', 'a'.repeat(600), `${fixture.env.POLY_BUILDER_SECRET}extra`]) {
    const result = await runCanaryHandshake({ ...fixture.env, POLY_BUILDER_SECRET: secret }, { fetch: fixture.transport });
    assert.equal(check(result, 'builder-local-hmac').state, 'BLOCKED'); assert.equal(check(result, 'builder-relayer-auth').state, 'BLOCKED');
  }
});

test('model handshake uses existing exact approved IDs and first-party allowlist, not arbitrary URL, aliases or paid completion', async () => {
  const fixture = await handshakeFixture();
  for (const url of ['http://api.deepseek.com', 'https://evil.example/v1', 'https://api.deepseek.com.evil.example', 'https://api.deepseek.com:8443', 'https://api.deepseek.com/custom', 'https://api.deepseek.com/?key=secret']) {
    fixture.calls.length = 0;
    const result = await runCanaryHandshake({ ...fixture.env, LLM_PRIMARY_BASE_URL: url }, { fetch: fixture.transport });
    assert.equal(check(result, 'model-primary-auth').state, 'BLOCKED');
    assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/models')).length, 0);
  }
  const versioned = await runCanaryHandshake({ ...fixture.env, LLM_PRIMARY_BASE_URL: 'https://api.deepseek.com/v1' }, { fetch: fixture.transport });
  assert.equal(check(versioned, 'model-primary-auth').state, 'PASSED');
  const unsupported = await runCanaryHandshake({ ...fixture.env, LLM_PRIMARY_MODEL: 'unknown-model' }, { fetch: fixture.transport });
  assert.equal(check(unsupported, 'model-primary-auth').state, 'BLOCKED');
  const aliasOnly = await handshakeFixture((call) => call.url.hostname === 'api.deepseek.com' ? Response.json({ data: [{ id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }] }) : undefined);
  const alias = await runCanaryHandshake(aliasOnly.env, { fetch: aliasOnly.transport });
  assert.equal(check(alias, 'model-primary-auth').reason, 'EXACT_APPROVED_MODEL_ID_NOT_AVAILABLE_NO_ALIAS_SUBSTITUTION');
  const fallback = await runCanaryHandshake({ ...fixture.env, LLM_FALLBACK_BASE_URL: 'https://api.z.ai/api/paas/v4', LLM_FALLBACK_API_KEY: 'recorded-glm-key', LLM_FALLBACK_MODEL: 'glm-5.3-flash' }, { fetch: fixture.transport });
  assert.equal(check(fallback, 'model-fallback-auth').reason, 'DOCUMENTED_FREE_GLM_MODEL_AUTH_ENDPOINT_REQUIRED');
  assert.equal(fixture.calls.filter((call) => call.url.hostname === 'api.z.ai').length, 0);
});

test('metered opt-in blocks without independent approvals AND explicit cost/context/quota approval; never reserves or spends', async () => {
  const fixture = await handshakeFixture();
  const approvals = { AI_USE_CASE_APPROVAL_REF: 'recorded-use-case-ref', AI_ACCOUNT_APPROVAL_REF: 'recorded-account-ref', AI_SPEND_APPROVAL_REF: 'recorded-spend-ref' };
  const missing = await runCanaryHandshake(fixture.env, { fetch: fixture.transport, includeMeteredParse: true });
  assert.equal(check(missing, 'model-live-take-parse').reason, 'INDEPENDENT_AI_USE_CASE_ACCOUNT_AND_SPEND_APPROVAL_REFS_REQUIRED');
  for (const name of Object.keys(approvals)) {
    const result = await runCanaryHandshake({ ...fixture.env, ...approvals, [name]: undefined }, { fetch: fixture.transport, includeMeteredParse: true });
    assert.equal(check(result, 'model-live-take-parse').state, 'BLOCKED');
  }
  const result = await runCanaryHandshake({ ...fixture.env, ...approvals }, { fetch: fixture.transport, includeMeteredParse: true });
  assert.equal(check(result, 'model-live-take-parse').reason, 'EXPLICIT_METERED_NOT_ZERO_DOLLAR_COST_OPT_IN_REQUIRED');
  assert.equal(result.meteredModelRequests, 0);
  assert.ok(fixture.calls.every((call) => call.init.method !== 'POST' || call.url.pathname === '/rest/v1/rpc/gambo_schema_status'));
});

test('redirect, oversized, malformed and credential-bearing errors fail bounded and sanitized without automatic retry', async () => {
  const marker = 'recorded-provider-key-and-prompt-must-not-escape';
  for (const response of [() => new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }),
    () => new Response(marker, { status: 500 }), () => new Response(`not-json-${marker}`),
    () => new Response('x'.repeat(131073)), () => new Response('{}', { headers: { 'content-length': '131073' } })]) {
    const fixture = await handshakeFixture((call) => call.url.hostname === 'api.deepseek.com' ? response() : undefined);
    const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport });
    assert.equal(check(result, 'model-primary-auth').state, 'FAILED');
    assert.equal(fixture.calls.filter((call) => call.url.hostname === 'api.deepseek.com').length, 1);
    assert.ok(!JSON.stringify(result).includes(marker));
  }
  const fixture = await handshakeFixture((call) => { if (call.url.hostname === 'api.deepseek.com') throw new Error(marker); return undefined; });
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport });
  assert.equal(check(result, 'model-primary-auth').reason, 'TRANSPORT_OR_JSON_UNAVAILABLE'); assert.ok(!JSON.stringify(result).includes(marker));
});

test('documented CLOB builder read matches pinned SDK HMAC and requires anonymous denial, never public fee evidence', async (context) => {
  const fixture = await handshakeFixture();
  context.mock.method(Date, 'now', () => fixture.now);
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport, now: () => fixture.now });
  assert.equal(check(result, 'builder-clob-auth').state, 'PASSED');
  const calls = fixture.calls.filter((call) => call.url.pathname === '/builder/trades');
  assert.equal(calls.length, 2); assert.equal(new Headers(calls[0]!.init.headers).has('POLY_BUILDER_SIGNATURE'), false);
  assert.equal(calls[1]!.url.searchParams.get('builder_code'), fixture.env.POLY_BUILDER_CODE);
  const sdk = builderApiKey({ key: fixture.env.POLY_BUILDER_API_KEY!, secret: fixture.env.POLY_BUILDER_SECRET!, passphrase: fixture.env.POLY_BUILDER_PASSPHRASE! });
  assert.ok('authorize' in sdk && typeof sdk.authorize === 'function');
  const headers = await sdk.authorize({ method: 'GET', path: '/builder/trades' }) as Record<string, string>;
  for (const [name, value] of Object.entries(headers)) assert.equal(new Headers(calls[1]!.init.headers).get(name), value);
  for (const mode of ['public', 'denied', 'invalid'] as const) {
    const modified = await handshakeFixture((call) => call.url.hostname !== 'clob.polymarket.com' ? undefined
      : mode === 'public' ? Response.json({ limit: 100, count: 0, next_cursor: 'LTE=', data: [] })
      : mode === 'denied' || !new Headers(call.init.headers).has('POLY_BUILDER_SIGNATURE') ? new Response(null, { status: 401 }) : Response.json({ guessed: 'not the bindings schema' }));
    const rejected = await runCanaryHandshake(modified.env, { fetch: modified.transport });
    assert.notEqual(check(rejected, 'builder-clob-auth').state, 'PASSED');
    assert.equal(modified.calls.filter((call) => call.url.hostname === 'clob.polymarket.com').length, mode === 'public' ? 1 : 2);
  }
});

test('explicit metered opt-in uses real Gamma IDs and actual durable RPC contract before exactly one selected-slot parse', async () => {
  for (const slot of ['primary', 'fallback']) {
    const fixture = await handshakeFixture();
    const env: NodeJS.ProcessEnv = { ...fixture.env, ...meteredEnv, GAMBO_CANARY_MODEL_SLOT: slot,
      LLM_FALLBACK_BASE_URL: 'https://api.z.ai/api/paas/v4', LLM_FALLBACK_API_KEY: 'recorded-glm-key', LLM_FALLBACK_MODEL: 'glm-5.3-flash' };
    const before = { ...env };
    const result = await runCanaryHandshake(env, { fetch: fixture.transport, now: () => recordedCatalogNow, includeMeteredParse: true });
    const parse = check(result, 'model-live-take-parse');
    assert.equal(parse.state, 'PASSED', JSON.stringify(parse)); assert.equal(parse.evidence?.billing, 'METERED_NOT_ZERO_DOLLAR');
    assert.equal(parse.evidence?.engine, slot === 'primary' ? 'deepseek' : 'glm'); assert.equal(parse.evidence?.outputValid, true);
    assert.equal(parse.evidence?.quotaReservation, 'CONFIRMED_RETAINED'); assert.equal(parse.evidence?.discoveryComplete, false);
    assert.equal(result.fullParseAccepted, true); assert.equal(result.meteredModelRequests, 1); assert.equal(result.scope, 'METERED_PARSE_STAGE_1');
    assert.equal(result.financialReadiness, false); assert.equal(result.state, 'PASSED'); assert.deepEqual(env, before);
    assert.equal(fixture.reservations.size, 1);
    const reserves = fixture.calls.filter((call) => call.url.pathname === '/rest/v1/rpc/gambo_reserve_ai');
    assert.equal(reserves.length, 1);
    const args = JSON.parse(String(reserves[0]!.init.body));
    assert.deepEqual(Object.keys(args).sort(), ['p_daily', 'p_id', 'p_minute']);
    assert.match(args.p_id, /^[0-9a-f-]{36}$/); assert.equal(args.p_daily, 10); assert.equal(args.p_minute, 2);
    const completions = fixture.calls.filter((call) => call.url.pathname.endsWith('/chat/completions'));
    assert.equal(completions.length, 1); const completion = completions[0]!;
    assert.equal(completion.url.hostname, slot === 'primary' ? 'api.deepseek.com' : 'api.z.ai');
    assert.ok(fixture.calls.indexOf(completion) > fixture.calls.indexOf(reserves[0]!));
    const body = JSON.parse(String(completion.init.body));
    assert.equal(body.thinking.type, 'disabled'); assert.equal(body.stream, false); assert.equal(body.max_tokens, 1500);
    const data = JSON.parse(body.messages[1].content);
    assert.equal(data.clauses.length, 2); assert.match(data.text, /Colts vs\. Texans/); assert.match(data.text, /Thunder vs\. Kings/);
    assert.ok(data.clauses[0].candidates.some((candidate: { id: string }) => candidate.id === '1282887:6417673:0'));
    assert.ok(data.clauses[1].candidates.some((candidate: { id: string }) => candidate.id === '1293084:6509640:0'));
    assert.equal(completion.init.redirect, 'error'); assert.equal(completion.init.credentials, 'omit');
    assert.ok(Number(parse.evidence?.providerLatencyMs) >= 0); assert.equal(parse.evidence?.interactiveSlaMeasured, false);
    for (const marker of [env.SUPABASE_SERVICE_ROLE_KEY!, env.LLM_PRIMARY_API_KEY!, env.LLM_FALLBACK_API_KEY!]) assert.ok(!JSON.stringify(result).includes(marker));
  }
});

test('cost/context/hosted-target and quota caps must be explicit before public context, reservation or paid request', async () => {
  for (const override of [
    { GAMBO_CANARY_METERED_PARSE_COST_OPT_IN: undefined }, { GAMBO_CANARY_METERED_PARSE_COST_OPT_IN: '1' },
    { GAMBO_CANARY_PARSE_CONTEXT_REF: undefined }, { GAMBO_CANARY_DATABASE_TARGET: undefined }, { GAMBO_CANARY_MODEL_SLOT: undefined },
    { AI_DAILY_REQUEST_LIMIT: undefined }, { AI_MINUTE_REQUEST_LIMIT: undefined }, { AI_DAILY_REQUEST_LIMIT: '2001' },
    { AI_DAILY_REQUEST_LIMIT: 'NaN' }, { AI_MINUTE_REQUEST_LIMIT: '31' }, { AI_MINUTE_REQUEST_LIMIT: '0' },
    { LLM_PRIMARY_BASE_URL: 'https://untrusted.example/v1' }, { SUPABASE_URL: 'https://untrusted.example' },
  ]) {
    const fixture = await handshakeFixture();
    const result = await runCanaryHandshake({ ...fixture.env, ...meteredEnv, ...override }, { fetch: fixture.transport, now: () => recordedCatalogNow, includeMeteredParse: true });
    assert.equal(check(result, 'model-live-take-parse').state, 'BLOCKED', JSON.stringify(override));
    assert.equal(result.meteredModelRequests, 0); assert.equal(fixture.reservations.size, 0);
    assert.ok(!fixture.calls.some((call) => call.url.hostname === 'gamma-api.polymarket.com' || call.url.pathname.endsWith('/chat/completions')));
  }
});

test('durable quota false, malformed or unknown response never sends or retries provider request', async () => {
  const marker = 'provider-private-error-must-never-escape';
  for (const mode of ['false', 'malformed', 'throw', 'http'] as const) {
    const fixture = await handshakeFixture((call) => {
      if (!call.url.pathname.endsWith('/gambo_reserve_ai')) return;
      if (mode === 'throw') throw new Error(marker);
      return mode === 'false' ? Response.json(false) : mode === 'malformed' ? Response.json({ data: true }) : new Response(marker, { status: 500 });
    });
    const result = await runCanaryHandshake({ ...fixture.env, ...meteredEnv }, { fetch: fixture.transport, now: () => recordedCatalogNow, includeMeteredParse: true });
    const parse = check(result, 'model-live-take-parse');
    assert.equal(parse.state, 'BLOCKED'); assert.equal(result.meteredModelRequests, 0);
    assert.equal(parse.reason, mode === 'false' ? 'DURABLE_AI_ATTEMPT_QUOTA_EXHAUSTED' : 'DURABLE_QUOTA_RESERVATION_UNKNOWN_NO_PROVIDER_SENT');
    assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/gambo_reserve_ai')).length, 1);
    assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/chat/completions')).length, 0);
    assert.ok(!JSON.stringify(result).includes(marker));
  }
});

test('missing, ambiguous, paused, protocol-unknown or stale actual inventory clarifies without reserving/spending', async () => {
  for (const mode of ['empty', 'ambiguous', 'paused', 'unknown', 'stale'] as const) {
    let now = recordedCatalogNow;
    const fixture = await handshakeFixture((call) => {
      if (call.url.hostname !== 'gamma-api.polymarket.com') return;
      if (mode === 'ambiguous' && call.url.pathname === '/sports') return Response.json([...recordedGammaSports, { sport: 'nba', series: '999' }]);
      if (call.url.pathname === '/events') {
        if (mode === 'empty') return Response.json([]);
        if (mode === 'stale') now += 31000;
        const events = structuredClone(recordedGammaEvents[call.url.searchParams.get('series_id') as keyof typeof recordedGammaEvents]);
        if (mode === 'paused') events[0]!.markets[0]!.acceptingOrders = false;
        if (mode === 'unknown') (events[0]!.markets[0]! as { version: string }).version = 'unknown';
        return Response.json(events);
      }
    });
    const result = await runCanaryHandshake({ ...fixture.env, ...meteredEnv }, { fetch: fixture.transport, now: () => now, includeMeteredParse: true });
    assert.equal(check(result, 'model-live-take-parse').state, 'BLOCKED', mode); assert.equal(result.meteredModelRequests, 0);
    assert.equal(fixture.reservations.size, 0);
  }
  // A reserve may have committed while its reply arrives after catalog expiry. Retain it, send nothing.
  let now = recordedCatalogNow;
  const fixture = await handshakeFixture((call) => {
    if (call.url.pathname.endsWith('/gambo_reserve_ai')) { now += 31000; return Response.json(true); }
  });
  const stale = await runCanaryHandshake({ ...fixture.env, ...meteredEnv }, { fetch: fixture.transport, now: () => now, includeMeteredParse: true });
  assert.equal(stale.meteredModelRequests, 0); assert.equal(stale.fullParseAccepted, false);
  assert.equal(check(stale, 'model-live-take-parse').evidence?.quotaReservation, 'CONFIRMED_RETAINED');
});

test('invalid IDs/sides/clauses, clarification and unknown paid outcomes retain one quota, never fallback or expose content', async () => {
  for (const mode of ['invented', 'wrong-side', 'duplicate', 'clarify', 'malformed', 'http', 'throw', 'stale'] as const) {
    let now = recordedCatalogNow;
    const marker = 'provider-private-key-token-prompt-error';
    const fixture = await handshakeFixture((call) => {
      if (!call.url.pathname.endsWith('/chat/completions')) return;
      if (mode === 'throw') throw new Error(marker);
      if (mode === 'http') return new Response(marker, { status: 500 });
      if (mode === 'malformed') return Response.json({ choices: [{ message: { content: marker } }] });
      if (mode === 'stale') now += 31000;
      const output = structuredClone(recordedOutput);
      if (mode === 'invented') output.clauses[0]!.candidateId = 'fictional:market:0';
      if (mode === 'wrong-side') output.clauses[0]!.side = 'NO';
      if (mode === 'duplicate') output.clauses[1]!.clauseId = 'clause-1';
      if (mode === 'clarify') Object.assign(output.clauses[0]!, { candidateId: null, side: null, question: 'Review exact fixture.' });
      return Response.json(modelEnvelope(output));
    });
    const result = await runCanaryHandshake({ ...fixture.env, ...meteredEnv, LLM_FALLBACK_BASE_URL: 'https://api.z.ai/api/paas/v4', LLM_FALLBACK_API_KEY: 'recorded-glm-key' },
      { fetch: fixture.transport, now: () => now, includeMeteredParse: true });
    const parse = check(result, 'model-live-take-parse');
    assert.notEqual(parse.state, 'PASSED', mode); assert.equal(result.fullParseAccepted, false); assert.equal(result.meteredModelRequests, 1);
    assert.equal(fixture.reservations.size, 1); assert.equal(parse.evidence?.quotaReservation, 'CONFIRMED_RETAINED');
    assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/chat/completions')).length, 1);
    assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/gambo_reserve_ai')).length, 1);
    assert.ok(!JSON.stringify(result).includes(marker));
    if (mode === 'clarify') assert.equal(parse.evidence?.outputValid, true);
    if (['invented', 'wrong-side', 'duplicate'].includes(mode)) assert.equal(parse.state, 'FAILED');
  }
});

test('metered stalled response body has a controlled deadline, retains quota and never retries', async () => {
  let cancelled = false;
  const fixture = await handshakeFixture((call) => call.url.pathname.endsWith('/chat/completions') ? new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel() { cancelled = true; },
  })) : undefined);
  const result = await runCanaryHandshake({ ...fixture.env, ...meteredEnv }, { fetch: fixture.transport, now: () => recordedCatalogNow, includeMeteredParse: true });
  assert.equal(result.meteredModelRequests, 1); assert.equal(result.fullParseAccepted, false); assert.equal(cancelled, true);
  assert.equal(fixture.reservations.size, 1); assert.equal(check(result, 'model-live-take-parse').evidence?.quotaReservation, 'CONFIRMED_RETAINED');
  assert.equal(fixture.calls.filter((call) => call.url.pathname.endsWith('/chat/completions')).length, 1);
  assert.ok(Number(check(result, 'model-live-take-parse').evidence?.providerLatencyMs) >= 12000);
});

test('deadline covers a stalled body even when an injected transport ignores abort', async () => {
  let cancelled = false;
  const fixture = await handshakeFixture((call) => call.url.hostname === 'api.deepseek.com' ? new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel() { cancelled = true; },
  })) : undefined);
  const result = await runCanaryHandshake(fixture.env, { fetch: fixture.transport });
  assert.equal(check(result, 'model-primary-auth').reason, 'TRANSPORT_DEADLINE_EXCEEDED'); assert.equal(cancelled, true);
  assert.equal(fixture.calls.filter((call) => call.url.hostname === 'api.deepseek.com').length, 1);
});
