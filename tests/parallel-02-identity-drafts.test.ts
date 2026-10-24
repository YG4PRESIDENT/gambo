import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { exportSPKI, generateKeyPair, SignJWT } from 'jose';
import { ApiError, apiFailure, apiSuccess, authenticatedContext } from '../src/lib/server/api-v1';
import { actorForVerifiedDid, identityContext } from '../src/lib/server/auth/identity';
import { appendOwnedDraftRevision, loadOwnedDraftRevision } from '../src/lib/server/drafts/store';

// Server-only imports require Node's react-server condition. All fetches in the
// adapter tests are explicit local stubs; no configured project is contacted.
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const draftId = '33333333-3333-4333-8333-333333333333';
const revisionId = '44444444-4444-4444-8444-444444444444';
const actor = { id: owner, did: 'did:privy:owner' };
const input = { mode: 'single', text: 'Exact selection', budgetUnits: '1000001', legs: [{ eventId: '1', marketId: '2', outcomeIndex: 0 }] };
const revision = { id: revisionId, draftId, ownerId: other, revision: 1, createdAt: '2000-01-01T00:00:00.000Z', input };
const row = { id: revisionId, draft_id: draftId, owner_id: owner, revision: 1, created_at: '2026-10-25T12:00:00+00:00', payload: input };

function database(fetcher: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  return createClient('https://storage.invalid', 'fixture-service-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => fetcher(new URL(String(url)), init ?? {}) },
  });
}

test('v1 envelopes are no-store and do not leak unexpected error details', async () => {
  const response = apiSuccess({ value: 'exact' }, 201);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, data: { value: 'exact' } });
  const unavailable = apiFailure(new ApiError(503, 'SERVER_SETUP_REQUIRED', 'Not configured.'));
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { ok: false, error: { code: 'SERVER_SETUP_REQUIRED', message: 'Not configured.' } });
  assert.doesNotMatch(await apiFailure(new Error('secret database detail')).text(), /secret database detail/);
});

test('bootstrap only inserts the verified DID, ignores duplicate registration, and maps its server UUID', async () => {
  let inserts = 0;
  const db = database((url, init) => {
    assert.equal(url.pathname, '/rest/v1/gambo_users');
    if (init.method === 'POST') {
      inserts++;
      assert.deepEqual(JSON.parse(String(init.body)), { privy_did: actor.did });
      assert.equal(url.searchParams.get('on_conflict'), 'privy_did');
      assert.match(new Headers(init.headers).get('prefer') ?? '', /resolution=ignore-duplicates/);
      return new Response(null, { status: 201 });
    }
    assert.equal(url.searchParams.get('privy_did'), `eq.${actor.did}`);
    return Response.json([{ id: owner, privy_did: actor.did }]);
  });
  assert.deepEqual(await actorForVerifiedDid(db, actor.did, true), actor);
  assert.deepEqual(await actorForVerifiedDid(db, actor.did, true), actor);
  assert.equal(inserts, 2);
  const absent = database(() => Response.json([]));
  await assert.rejects(actorForVerifiedDid(absent, actor.did), (error: unknown) => error instanceof ApiError && error.status === 409);
  const mismatched = database(() => Response.json([{ id: other, privy_did: 'did:privy:somebody-else' }]));
  await assert.rejects(actorForVerifiedDid(mismatched, actor.did), (error: unknown) => error instanceof ApiError && error.status === 503);
});

test('authenticated context rejects wrong issuer/audience/expiry/signature and missing project configuration', async () => {
  const names = ['PRIVY_APP_ID', 'PRIVY_VERIFICATION_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  try {
    process.env.PRIVY_APP_ID = 'fixture-app';
    process.env.PRIVY_VERIFICATION_KEY = await exportSPKI(publicKey);
    process.env.SUPABASE_URL = 'https://storage.invalid';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service-key';
    const claims = { sub: actor.did, sid: 'fixture-session', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, aud: 'fixture-app', iss: 'privy.io' };
    const request = (token: string) => new Request('https://api.invalid', { headers: { Authorization: `Bearer ${token}` } });
    for (const overrides of [{ aud: 'other-app' }, { iss: 'other-issuer' }, { exp: 1 }]) {
      const token = await new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: 'ES256', typ: 'JWT' }).sign(privateKey);
      await assert.rejects(identityContext(request(token), true), (error: unknown) => error instanceof ApiError && error.status === 401);
    }
    const forgedKey = await generateKeyPair('ES256');
    const forged = await new SignJWT(claims).setProtectedHeader({ alg: 'ES256', typ: 'JWT' }).sign(forgedKey.privateKey);
    await assert.rejects(authenticatedContext(request(forged)), (error: unknown) => error instanceof ApiError && error.status === 401);
    delete process.env.SUPABASE_URL;
    await assert.rejects(authenticatedContext(request('not.a.token')), (error: unknown) => error instanceof ApiError && error.status === 503);
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

test('draft adapter binds owner and database time without changing identical retry payloads', async () => {
  const bodies: unknown[] = [];
  const db = database((url, init) => {
    assert.equal(url.pathname, '/rest/v1/rpc/gambo_append_draft_revision');
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    assert.deepEqual(body, { p_owner_id: owner, p_draft_id: draftId, p_expected_revision: 0, p_revision_id: revisionId, p_payload: input });
    return Response.json(row);
  });
  const first = await appendOwnedDraftRevision(db, actor, revision, 0);
  const retry = await appendOwnedDraftRevision(db, actor, { ...revision, ownerId: null, createdAt: '2030-01-01T00:00:00.000Z' }, 0);
  assert.equal(first.ownerId, owner);
  assert.equal(first.createdAt, '2026-10-25T12:00:00.000Z');
  assert.deepEqual(retry, first);
  assert.deepEqual(bodies[0], bodies[1]);
});

test('draft reads are owner-filtered and another owner’s append is a non-disclosing 404', async () => {
  const absent = database((url) => {
    assert.equal(url.searchParams.get('owner_id'), `eq.${owner}`);
    assert.equal(url.searchParams.get('draft_id'), `eq.${draftId}`);
    return Response.json([]);
  });
  await assert.rejects(loadOwnedDraftRevision(absent, actor, draftId), (error: unknown) => error instanceof ApiError && error.status === 404);
  for (const [code, message, status] of [
    ['42501', 'Draft owner mismatch', 404], ['42501', 'permission denied for function', 503],
    ['P0002', 'Draft not found', 404], ['40001', 'Internal revision detail', 409], ['23505', 'Internal constraint detail', 409],
  ] as const) {
    const failing = database(() => Response.json({ code, message }, { status: 400 }));
    await assert.rejects(appendOwnedDraftRevision(failing, actor, revision, 0), (error: unknown) => error instanceof ApiError && error.status === status && !error.message.includes('Internal'));
  }
});
