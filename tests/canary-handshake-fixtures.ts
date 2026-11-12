// Recorded, isolated transport contracts. No real account, provider, JWT or wallet credentials.
import { generateKeyPair, exportJWK, exportSPKI, SignJWT } from 'jose';
import { migrationManifest } from '../tools/lib/migrations.mjs';
import type { CanaryHandshakeResult } from '../src/lib/server/canary/handshake';
import { recordedGammaSports, recordedGammaEvents, modelEnvelope } from './canary-handshake-inventory';

export const fixtureTicker = 'KXNBAGAME-26OCT28MIAATL-MIA';
export const fixtureMarket = { ticker: fixtureTicker, title: 'Recorded NBA fixture', status: 'active', rules_primary: 'Recorded informational rules differ.' };
export const fixtureBook = { orderbook_fp: { yes_dollars: [['0.410001', '2.000001']], no_dollars: [['0.560001', '3.000001']] } };
export type RecordedCall = { url: URL; init: RequestInit };
export type RecordedOverride = (call: RecordedCall) => Response | Promise<Response> | undefined;

export async function handshakeFixture(override?: RecordedOverride) {
  const now = Date.now();
  const pair = await generateKeyPair('ES256', { extractable: true });
  const jwk = { ...await exportJWK(pair.publicKey), kid: 'recorded-key', alg: 'ES256', use: 'sig' };
  const spki = await exportSPKI(pair.publicKey);
  const migrations = (await migrationManifest()).map(({ name, sha256 }) => ({ name, sha256 }));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test', EXECUTION_ENV: 'live', SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'recorded-service-role-key-not-real', PRIVY_APP_ID: 'recorded-app', PRIVY_VERIFICATION_KEY: spki,
    POLY_BUILDER_API_KEY: 'recorded-builder-key-not-real', POLY_BUILDER_SECRET: Buffer.alloc(32, 7).toString('base64'),
    POLY_BUILDER_PASSPHRASE: 'recorded-passphrase-not-real', POLY_BUILDER_CODE: `0x${'ab'.repeat(32)}`,
    POLY_BUILDER_ADDRESS: `0x${'12'.repeat(20)}`, LLM_PRIMARY_BASE_URL: 'https://api.deepseek.com',
    LLM_PRIMARY_API_KEY: 'recorded-model-key-not-real', LLM_PRIMARY_MODEL: 'deepseek-v4.1-flash',
  };
  const calls: RecordedCall[] = [];
  // Recorded RPC contract state, not a production quota port. Network fallback never exists.
  const reservations = new Set<string>();
  const transport: typeof fetch = async (input, init) => {
    if (typeof input !== 'string') throw new Error('Recorded transport expects a bounded URL string.');
    const call = { url: new URL(input), init: init ?? {} }; calls.push(call);
    const replaced = override?.(call);
    if (replaced !== undefined) return await replaced;
    if (call.url.hostname === 'abcdefghijklmnopqrst.supabase.co' && call.url.pathname === '/rest/v1/rpc/gambo_schema_status') return Response.json({ scope: 'deployed', migrations });
    if (call.url.hostname === 'abcdefghijklmnopqrst.supabase.co' && call.url.pathname === '/rest/v1/rpc/gambo_reserve_ai') {
      const args = JSON.parse(String(call.init.body)) as { p_id: string; p_daily: number; p_minute: number };
      if (reservations.has(args.p_id) || reservations.size >= Math.min(args.p_daily, args.p_minute)) return Response.json(false);
      reservations.add(args.p_id); return Response.json(true);
    }
    if (call.url.hostname === 'gamma-api.polymarket.com') {
      if (call.url.pathname === '/sports') return Response.json(recordedGammaSports);
      if (call.url.pathname === '/events') return Response.json(recordedGammaEvents[call.url.searchParams.get('series_id') as keyof typeof recordedGammaEvents] ?? []);
    }
    if (call.url.hostname === 'clob.polymarket.com' && call.url.pathname === '/builder/trades') {
      return new Headers(call.init.headers).has('POLY_BUILDER_SIGNATURE') ? Response.json({ limit: 100, count: 0, next_cursor: 'LTE=', data: [] }) : new Response(null, { status: 401 });
    }
    if (['api.deepseek.com', 'api.z.ai'].includes(call.url.hostname) && call.url.pathname.endsWith('/chat/completions')) return Response.json(modelEnvelope());
    if (call.url.hostname === 'auth.privy.io' && call.url.pathname === '/api/v1/apps/recorded-app/jwks.json') return Response.json({ keys: [jwk] });
    if (call.url.hostname === 'api.elections.kalshi.com') {
      if (call.url.pathname.endsWith('/orderbook')) return Response.json(fixtureBook);
      if (call.url.pathname === `/trade-api/v2/markets/${fixtureTicker}`) return Response.json({ market: fixtureMarket });
      if (call.url.pathname === '/trade-api/v2/markets' && call.url.searchParams.get('series_ticker') === 'KXNBAGAME') return Response.json({ markets: [fixtureMarket], cursor: 'recorded-next-page-not-fetched' });
      if (call.url.pathname === '/trade-api/v2/markets') return Response.json({ markets: [] });
    }
    if (call.url.hostname === 'relayer-v2.polymarket.com' && call.url.pathname === '/v1/account/transactions/params') {
      const authenticated = new Headers(call.init.headers).has('POLY_BUILDER_API_KEY');
      return authenticated ? Response.json({ address: env.POLY_BUILDER_ADDRESS, nonce: '900719925474099300000000000000000001' }) : Response.json({ error: 'Recorded unauthorized' }, { status: 401 });
    }
    if (call.url.hostname === 'api.deepseek.com' && ['/models', '/v1/models'].includes(call.url.pathname)) return Response.json({ data: [{ id: 'deepseek-v4.1-flash' }] });
    throw new Error('Unrecorded request denied. No network fallback exists.');
  };
  const sessionToken = async (claims: Record<string, unknown> = {}, algorithm = 'ES256', kid = 'recorded-key') => new SignJWT({ sub: 'did:privy:recorded-owner', sid: 'recorded-session',
    iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 600, iss: 'privy.io', aud: env.PRIVY_APP_ID, ...claims })
    .setProtectedHeader({ alg: algorithm, typ: 'JWT', kid }).sign(pair.privateKey);
  return { env, now, calls, transport, migrations, jwk, spki, sessionToken, reservations };
}
export function check(result: CanaryHandshakeResult, id: string) {
  const found = result.checks.find((item) => item.id === id);
  if (!found) throw new Error('Expected bounded handshake check missing.');
  return found;
}
