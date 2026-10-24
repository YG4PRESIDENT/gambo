import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportSPKI, generateKeyPair, SignJWT } from 'jose';
import { verifyPrivySession } from '../src/lib/server/trading/session';

test('Privy session verification pins issuer, audience, ES256, expiry and required identity claims', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const pem = await exportSPKI(publicKey);
  const claims = { sub: 'did:privy:fixture', sid: 'fixture-session', iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+60, aud: 'fixture-app', iss: 'privy.io' };
  async function sign(overrides: Record<string, unknown> = {}) { return new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: 'ES256', typ: 'JWT' }).sign(privateKey); }
  assert.equal(await verifyPrivySession(await sign(), 'fixture-app', pem), claims.sub);
  for (const invalid of [{ aud: 'another-app' }, { iss: 'another-issuer' }, { exp: 1 }, { sub: 'somebody' }, { sid: '' }, { iat: 'not-a-time' }]) {
    await assert.rejects(verifyPrivySession(await sign(invalid), 'fixture-app', pem));
  }
  const otherKey = await generateKeyPair('ES256');
  const forged = await new SignJWT(claims).setProtectedHeader({ alg: 'ES256', typ: 'JWT' }).sign(otherKey.privateKey);
  await assert.rejects(verifyPrivySession(forged, 'fixture-app', pem));
  await assert.rejects(verifyPrivySession('not.a.token', 'fixture-app', pem));
});
