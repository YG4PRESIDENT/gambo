import 'server-only';
import { createHmac } from 'node:crypto';
import { PaginatedBuilderTradesSchema } from '@polymarket/bindings/clob';
import { runMeteredModelHandshake } from './model-handshake';
import { exportJWK, exportSPKI, importJWK, importSPKI, decodeProtectedHeader } from 'jose';
import { executionEnvironment } from '@gambo/core/execution-env';
import { bestAskFromBids } from '@gambo/core/supertake';
import { z } from '@gambo/core/validation';
import { liveAiConfiguration } from '../interpretation/open-weights';
import { verifyPrivySession } from '../trading/session';
import { migrationManifest, migrationHistoryMatches } from '../../../../tools/lib/migrations.mjs';

export type CanaryCheckState = 'PASSED' | 'BLOCKED' | 'FAILED' | 'NOT_RUN';
/** Deliberately flat: no response, prompt, JWT, header, signature or credential payloads. */
export type CanaryPublicEvidence = Record<string, string | number | boolean | null>;
export type CanaryHandshakeCheck = { id: string; state: CanaryCheckState; reason: string; latencyMs: number; evidence?: CanaryPublicEvidence };
export type CanaryHandshakeOptions = { fetch?: typeof fetch; now?: () => number; includeMeteredParse?: boolean };
export type CanaryHandshakeResult = {
  checks: CanaryHandshakeCheck[]; state: 'PASSED' | 'BLOCKED' | 'FAILED';
  readOnlyChecksState: 'PASSED' | 'BLOCKED' | 'FAILED';
  scope: 'READ_ONLY_STAGE_1' | 'METERED_PARSE_STAGE_1'; checkedAt: string; actualMoneyMoved: false;
  meteredModelRequests: 0 | 1; fullParseAccepted: boolean; financialReadiness: false; customerEligibilityVerified: false;
};

const TIMEOUT_MS = 6500, MAX_BODY_BYTES = 131072, MAX_URL_LENGTH = 1024;
class ProbeError extends Error {
  constructor(readonly reason: string, readonly state: 'BLOCKED' | 'FAILED' = 'FAILED', readonly httpStatus?: number) {
    super(reason); // Never retain a provider/SDK error, response body, URL or headers.
  }
}
const failure = (reason: string): never => { throw new ProbeError(reason); };
const blocked = (reason: string): never => { throw new ProbeError(reason, 'BLOCKED'); };
const credential = (value: string | undefined, max = 512): value is string => !!value && value.length <= max && /^[\x21-\x7e]+$/.test(value);
const evidenceResult = (reason: string, evidence?: CanaryPublicEvidence) => ({ reason, evidence });
const kalshiOrigin = 'https://api.elections.kalshi.com/trade-api/v2';
const relayerPath = '/v1/account/transactions/params';
const sportsSeries = ['KXNBAGAME', 'KXNFLGAME', 'KXNCAAFGAME'] as const;
const tickerPattern = /^KX(?:NBA|NFL|NCAAF)(?:GAME|SPREAD|TOTAL)-[A-Z0-9-]{1,100}$/;
const kalshiMarket = z.object({ ticker: z.string().max(120).regex(tickerPattern), title: z.string().min(1).max(1000),
  rules_primary: z.string().min(1).max(16000), status: z.enum(['active', 'open']) });

/** No dotenv, implicit process.env, wallet signing, retry or SDK provisioning.
 * Default: GET probes + semantically read-only gambo_schema_status RPC, strict $0.
 * Explicit optional metered path adds ONE durable quota reservation and ONE completion.
 * Calling this utility with live credentials still requires the caller's separate authorization.
 */
export async function runCanaryHandshake(env: NodeJS.ProcessEnv, options: CanaryHandshakeOptions = {}): Promise<CanaryHandshakeResult> {
  // Snapshot explicit inputs; a caller changing process.env during an await cannot change this run.
  env = { ...env };
  const transport = options.fetch ?? fetch, clock = options.now ?? Date.now;
  const time = () => { const value = clock(); return Number.isFinite(value) ? Math.min(8640000000000000, Math.max(0, Math.trunc(value))) : 0; };
  const checkedAt = new Date(time()).toISOString(), checks: CanaryHandshakeCheck[] = [];
  const run = async (id: string, work: () => Promise<{ reason: string; evidence?: CanaryPublicEvidence }>) => {
    const start = time();
    try { checks.push({ id, state: 'PASSED', ...await work(), latencyMs: Math.max(0, time() - start) }); }
    catch (error) {
      const known = error instanceof ProbeError ? error : new ProbeError('INVALID_OR_UNAVAILABLE_EVIDENCE');
      checks.push({ id, state: known.state, reason: known.reason, latencyMs: Math.max(0, time() - start),
        ...(known.httpStatus === undefined ? {} : { evidence: { httpStatus: known.httpStatus } }) });
    }
  };
  const notRun = (id: string, reason: string, evidence?: CanaryPublicEvidence) => checks.push({ id, state: 'NOT_RUN', reason, latencyMs: 0, ...(evidence ? { evidence } : {}) });
  /** Deadline covers both fetch AND streaming JSON; abort alone is insufficient for injected transports. */
  const json = async (url: string, init: RequestInit = {}, bounds: { maxBytes?: number; timeoutMs?: number } = {}): Promise<{ data: unknown; httpStatus: number }> => {
    const maxBytes = bounds.maxBytes ?? MAX_BODY_BYTES, timeoutMs = bounds.timeoutMs ?? TIMEOUT_MS;
    if (url.length > MAX_URL_LENGTH) failure('URL_BOUND_EXCEEDED');
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { if (reader) void reader.cancel().catch(() => {}); };
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); cancel(); reject(new ProbeError('TRANSPORT_DEADLINE_EXCEEDED')); }, timeoutMs); });
    const work = async () => {
      const response = await transport(url, { ...init, method: init.method ?? 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit',
        signal: controller.signal, headers: { Accept: 'application/json', ...init.headers } });
      if (controller.signal.aborted) { void response.body?.cancel().catch(() => {}); failure('TRANSPORT_DEADLINE_EXCEEDED'); }
      if (response.redirected || response.status >= 300 && response.status < 400 || response.url && response.url !== url) {
        void response.body?.cancel().catch(() => {}); failure('REDIRECT_OR_ENDPOINT_CHANGE_DENIED');
      }
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {});
        throw new ProbeError('ENDPOINT_HTTP_REJECTED', [401, 403, 404, 429].includes(response.status) ? 'BLOCKED' : 'FAILED', response.status);
      }
      if (Number(response.headers.get('content-length')) > maxBytes) { void response.body?.cancel().catch(() => {}); failure('RESPONSE_BODY_BOUND_EXCEEDED'); }
      reader = response.body?.getReader();
      if (!reader) failure('EMPTY_RESPONSE');
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader!.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) { cancel(); failure('RESPONSE_BODY_BOUND_EXCEEDED'); }
          chunks.push(value);
        }
        if (controller.signal.aborted) failure('TRANSPORT_DEADLINE_EXCEEDED');
        return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown, httpStatus: response.status };
      } finally { reader!.releaseLock(); }
    };
    try { return await Promise.race([work(), deadline]); }
    catch (error) { controller.abort(); cancel(); if (error instanceof ProbeError) throw error; throw new ProbeError('TRANSPORT_OR_JSON_UNAVAILABLE'); }
    finally { clearTimeout(timer); }
  };

  await run('execution-realm', async () => {
    let live = false;
    try { live = executionEnvironment(env) === 'live'; } catch { blocked('EXECUTION_REALM_INVALID_OR_CONFLICTING'); }
    if (!live) blocked('SANDBOX_CANNOT_VERIFY_LIVE_HANDSHAKE');
    return evidenceResult('LIVE_REALM_IS_NOT_FINANCIAL_PERMISSION');
  });
  const live = checks[0]?.state === 'PASSED';
  if (live) {
    await run('database-schema', async () => {
      if (!env.SUPABASE_URL || !credential(env.SUPABASE_SERVICE_ROLE_KEY, 4096)) blocked('HOSTED_DATABASE_CONFIGURATION_REQUIRED');
      // Pin hosted Supabase project origins, not arbitrary HTTPS hosts, IPs, proxies or local PostgREST.
      let url: URL;
      try { url = new URL(env.SUPABASE_URL!); } catch { return blocked('HOSTED_SUPABASE_ORIGIN_REQUIRED'); }
      if (env.SUPABASE_URL!.length > 256 || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/'
        || url.port || !/^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname)) blocked('HOSTED_SUPABASE_ORIGIN_REQUIRED');
      // If supplied this is an exact public hostname, NOT a free-form approval/display label.
      if (env.GAMBO_CANARY_DATABASE_TARGET !== undefined && env.GAMBO_CANARY_DATABASE_TARGET !== url.hostname) blocked('DATABASE_NAMED_TARGET_MISMATCH');
      const expected = await migrationManifest();
      if (!expected.length) failure('LOCAL_MIGRATION_MANIFEST_UNAVAILABLE');
      const response = await json(`${url.origin}/rest/v1/rpc/gambo_schema_status`, { method: 'POST', body: '{}',
        headers: { 'Content-Type': 'application/json', apikey: env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } });
      const actual = z.object({ scope: z.enum(['deployed', 'local', 'unverified']),
        migrations: z.array(z.object({ name: z.string().max(200), sha256: z.string().regex(/^[a-f0-9]{64}$/) })).max(1000) }).parse(response.data);
      if (!migrationHistoryMatches(expected, actual.migrations)) failure('IMMUTABLE_MIGRATION_HISTORY_MISMATCH');
      if (actual.scope !== 'deployed') blocked('LOCAL_OR_UNVERIFIED_DATABASE_IS_NOT_HOSTED');
      return evidenceResult('ALL_CURRENT_IMMUTABLE_MIGRATION_HASHES_MATCH', { endpoint: '/rest/v1/rpc/gambo_schema_status', method: 'POST', semanticallyReadOnly: true,
        targetHostname: url.hostname, targetNameSource: env.GAMBO_CANARY_DATABASE_TARGET === undefined ? 'DERIVED_PUBLIC_PROJECT_HOSTNAME' : 'EXACT_CONFIGURED_HOSTNAME',
        expectedMigrations: expected.length, observedMigrations: actual.migrations.length, scope: actual.scope, httpStatus: response.httpStatus });
    });

    const publicKeys: { kid?: string; spki: string; x: string; y: string }[] = [];
    await run('privy-jwks', async () => {
      if (!env.PRIVY_APP_ID || !/^[a-zA-Z0-9_-]{1,128}$/.test(env.PRIVY_APP_ID)) blocked('PRIVY_APP_ID_REQUIRED');
      const endpoint = `https://auth.privy.io/api/v1/apps/${env.PRIVY_APP_ID}/jwks.json`;
      const response = await json(endpoint);
      const jwks = z.object({ keys: z.array(z.record(z.string(), z.unknown())).min(1).max(16) }).parse(response.data);
      for (const key of jwks.keys) {
        if (key.kty !== 'EC' || key.crv !== 'P-256' || key.alg !== undefined && key.alg !== 'ES256' || key.use !== undefined && key.use !== 'sig'
          || key.d !== undefined || typeof key.x !== 'string' || typeof key.y !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key.x) || !/^[A-Za-z0-9_-]{43}$/.test(key.y)
          || key.key_ops !== undefined && (!Array.isArray(key.key_ops) || key.key_ops.length !== 1 || key.key_ops[0] !== 'verify')
          || key.kid !== undefined && (typeof key.kid !== 'string' || key.kid.length > 128)) continue;
        try {
          const imported = await importJWK({ kty: 'EC', crv: 'P-256', x: key.x, y: key.y, alg: 'ES256' }, 'ES256', { extractable: true });
          const spki = await exportSPKI(imported as CryptoKey);
          publicKeys.push({ kid: key.kid as string | undefined, spki, x: key.x, y: key.y });
        } catch { /* Unusable/off-curve public keys are never promoted to verification keys. */ }
      }
      if (!publicKeys.length) failure('NO_USABLE_ES256_P256_SIGNING_KEY');
      const kids = publicKeys.flatMap((key) => key.kid === undefined ? [] : [key.kid]);
      if (new Set(kids).size !== kids.length) failure('AMBIGUOUS_PRIVY_KEY_IDENTIFIERS');
      if (env.PRIVY_VERIFICATION_KEY?.trim()) {
        if (env.PRIVY_VERIFICATION_KEY.length > 4096) blocked('STATIC_PRIVY_VERIFICATION_KEY_INVALID');
        let configured;
        try { configured = await exportJWK(await importSPKI(env.PRIVY_VERIFICATION_KEY.replace(/\\n/g, '\n'), 'ES256', { extractable: true })); }
        catch { return blocked('STATIC_PRIVY_VERIFICATION_KEY_INVALID'); }
        if (configured.kty !== 'EC' || configured.crv !== 'P-256' || !publicKeys.some((key) => key.x === configured.x && key.y === configured.y)) failure('STATIC_PRIVY_KEY_DOES_NOT_MATCH_APP_JWKS');
      }
      return evidenceResult('APP_JWKS_USABLE_NOT_A_GENUINE_SESSION', { endpoint: 'https://auth.privy.io/api/v1/apps/<app-id>/jwks.json',
        httpStatus: response.httpStatus, usableSigningKeys: publicKeys.length, staticKeyCompared: !!env.PRIVY_VERIFICATION_KEY?.trim(), genuineSessionVerified: false });
    });
    if (env.GAMBO_CANARY_OWNER_ACCESS_TOKEN?.trim()) {
      await run('privy-owner-session', async () => {
        if (checks.find((check) => check.id === 'privy-jwks')?.state !== 'PASSED') blocked('APP_JWKS_VERIFICATION_REQUIRED');
        const token = env.GAMBO_CANARY_OWNER_ACCESS_TOKEN;
        if (!token || token.length > 16384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) blocked('OWNER_ACCESS_TOKEN_INVALID');
        let kid: unknown;
        try { kid = decodeProtectedHeader(token!).kid; } catch { return blocked('OWNER_ACCESS_TOKEN_INVALID'); }
        const candidates = publicKeys.filter((key) => kid === undefined || key.kid === kid);
        let verified = false;
        for (const key of candidates) {
          try { await verifyPrivySession(token!, env.PRIVY_APP_ID!, key.spki); verified = true; break; } catch { /* No token/claim/error is returned. */ }
        }
        if (!verified) blocked('OWNER_ACCESS_TOKEN_NOT_VERIFIED');
        return evidenceResult('EXISTING_SESSION_VERIFIED_NO_ACCOUNT_CREATED', { genuineSessionVerified: true, eligibilityVerified: false, walletOwnershipVerified: false });
      });
    } else notRun('privy-owner-session', 'NO_OWNER_ACCESS_TOKEN_GENUINE_SESSION_NOT_PROVEN');

    await run('kalshi-public', async () => {
      const base = { comparisonMode: 'INFORMATIONAL_BENCHMARK', rulesDiffer: true, settlementEquivalent: false, executableQuote: false, freshnessMs: 15000 };
      const ticker = env.GAMBO_CANARY_KALSHI_TICKER?.trim() || undefined;
      if (ticker !== undefined) {
        if (!tickerPattern.test(ticker)) blocked('VALIDATED_SPORTS_MARKET_TICKER_REQUIRED');
        const meta = await json(`${kalshiOrigin}/markets/${ticker}`);
        const market = z.object({ market: kalshiMarket }).parse(meta.data).market;
        if (market.ticker !== ticker) failure('KALSHI_MARKET_IDENTITY_MISMATCH');
        const book = await json(`${kalshiOrigin}/markets/${ticker}/orderbook?depth=20`);
        const yes = bestAskFromBids(book.data, 'yes'), no = bestAskFromBids(book.data, 'no');
        if (!yes || !no) blocked('FRESH_TWO_SIDED_KALSHI_BOOK_UNAVAILABLE');
        return evidenceResult('FRESH_PUBLIC_MARKET_AND_BOOK_RULES_DIFFER', { ...base, endpoint: '/markets/<ticker>/orderbook?depth=20',
          httpStatus: book.httpStatus, ticker, observedAt: new Date(time()).toISOString(), yesAskPpm: yes!.askPpm, noAskPpm: no!.askPpm, yesQuantity: yes!.quantity, noQuantity: no!.quantity });
      }
      let count = 0, requests = 0, hasMore = false;
      for (const series of sportsSeries) {
        const response = await json(`${kalshiOrigin}/markets?limit=5&series_ticker=${series}&status=open`); requests++;
        const inventory = z.object({ markets: z.array(kalshiMarket).max(5), cursor: z.string().max(4096).optional() }).parse(response.data);
        if (inventory.markets.some((market) => !market.ticker.startsWith(`${series}-`))) failure('KALSHI_SPORTS_INVENTORY_IDENTITY_MISMATCH');
        count += inventory.markets.length; hasMore ||= !!inventory.cursor;
        if (count) break;
      }
      return evidenceResult('BOUNDED_PUBLIC_SPORTS_DISCOVERY_NOT_PRICE_OR_PAIR_ACCEPTANCE', { ...base, endpoint: '/markets?limit=5&series_ticker=<sports-series>&status=open',
        httpStatus: 200, inventoryRequests: requests, observedMarkets: count, hasMore, discoveryComplete: false, bookVerified: false, observedAt: new Date(time()).toISOString() });
    });

    let builderHeaders: Record<string, string> | undefined;
    await run('builder-code-format', async () => {
      if (!/^0x[0-9a-fA-F]{64}$/.test(env.POLY_BUILDER_CODE ?? '') || /^0x0{64}$/.test(env.POLY_BUILDER_CODE!)) blocked('REGISTERED_NONZERO_BYTES32_BUILDER_CODE_REQUIRED_NOT_EOA');
      return evidenceResult('BYTES32_FORMAT_ONLY_REGISTRATION_NOT_VERIFIED', { attributionFormat: 'bytes32', registrationVerified: false, addressIsNotCode: true });
    });
    await run('builder-local-hmac', async () => {
      if (!credential(env.POLY_BUILDER_API_KEY, 256) || !credential(env.POLY_BUILDER_PASSPHRASE, 256) || !env.POLY_BUILDER_SECRET
        || !/^[A-Za-z0-9+/_-]{16,512}={0,2}$/.test(env.POLY_BUILDER_SECRET)) blocked('EXACT_BUILDER_HMAC_CREDENTIALS_REQUIRED');
      const secret = Buffer.from(env.POLY_BUILDER_SECRET!, 'base64url');
      if (secret.length < 16 || secret.length > 128 || secret.toString('base64url') !== env.POLY_BUILDER_SECRET!.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) blocked('BUILDER_SECRET_ENCODING_INVALID');
      // First-party wallets-auth.md + @polymarket/client@0.14.0/node builderApiKey:
      // timestamp + method + PATH (not query), HMAC-SHA256, URL-safe base64 WITH padding.
      const timestamp = String(Math.floor(time() / 1000));
      const signature = createHmac('sha256', secret).update(`${timestamp}GET${relayerPath}`).digest('base64').replace(/\+/g, '-').replace(/\//g, '_');
      builderHeaders = { POLY_BUILDER_API_KEY: env.POLY_BUILDER_API_KEY!, POLY_BUILDER_PASSPHRASE: env.POLY_BUILDER_PASSPHRASE!, POLY_BUILDER_TIMESTAMP: timestamp, POLY_BUILDER_SIGNATURE: signature };
      return evidenceResult('LOCAL_DOCUMENTED_HEADER_CONSTRUCTION_NOT_SERVER_ACCEPTANCE', { endpoint: relayerPath, method: 'GET', localHeadersConstructed: true, serverAccepted: false });
    });
    await run('builder-relayer-auth', async () => {
      if (!builderHeaders) blocked('BUILDER_HMAC_HEADER_CONSTRUCTION_REQUIRED');
      // This is an optional public EOA used ONLY for a read-only nonce query. It is NOT the builder code,
      // a customer authorization, an owned/deployed wallet claim or a request to prepare/submit a Batch.
      const address = env.POLY_BUILDER_ADDRESS;
      if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{40}$/.test(address)) blocked('PUBLIC_BUILDER_SIGNER_EOA_REQUIRED_FOR_DOCUMENTED_RELAYER_READ');
      const endpoint = `https://relayer-v2.polymarket.com${relayerPath}?address=${address}&type=WALLET`;
      // A documented auth header is not enough if this deployment also serves the read publicly.
      // This single anonymous negative control is NOT a retry of a failing authenticated request.
      let unauthenticatedHttpStatus: number | undefined;
      try { await json(endpoint); }
      catch (error) {
        if (error instanceof ProbeError && [401, 403].includes(error.httpStatus ?? 0)) unauthenticatedHttpStatus = error.httpStatus;
        else throw error;
      }
      if (unauthenticatedHttpStatus === undefined) blocked('RELAYER_READ_PUBLIC_NOT_HMAC_ACCEPTANCE');
      const response = await json(endpoint, { headers: builderHeaders });
      const params = z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), nonce: z.string().regex(/^\d{1,78}$/) }).parse(response.data);
      // The SDK consumes nonce here; response.address is relayer-defined (e.g.
      // execution/factory address), not a proof that the query EOA is a wallet.
      if (/^0x0{40}$/i.test(params.address)) failure('RELAYER_EXECUTION_ADDRESS_INVALID');
      return evidenceResult('DOCUMENTED_AUTHENTICATED_RELAYER_READ_ACCEPTED_ONLY', { endpoint: `https://relayer-v2.polymarket.com${relayerPath}`, method: 'GET',
        httpStatus: response.httpStatus, unauthenticatedHttpStatus: unauthenticatedHttpStatus!, localHeadersConstructed: true, serverAccepted: true, walletDeployedVerified: false, sponsorshipVerified: false, l2CredentialsVerified: false });
    });
    await run('builder-clob-auth', async () => {
      // Actual pinned SDK 0.14 sources: actions/builders.ts GET /builder/trades;
      // BasePublicClient.resolveClobHeaders authorizes with builder key ONLY (no L2).
      // This supports a read probe, not an assumption that this deployment enforces auth.
      if (!builderHeaders) blocked('BUILDER_HMAC_HEADER_CONSTRUCTION_REQUIRED');
      if (checks.find((check) => check.id === 'builder-code-format')?.state !== 'PASSED') blocked('NONZERO_BYTES32_BUILDER_CODE_REQUIRED');
      const path = '/builder/trades', endpoint = `https://clob.polymarket.com${path}?builder_code=${env.POLY_BUILDER_CODE}`;
      let unauthenticatedHttpStatus: number | undefined;
      try { await json(endpoint); }
      catch (error) {
        if (error instanceof ProbeError && [401, 403].includes(error.httpStatus ?? 0)) unauthenticatedHttpStatus = error.httpStatus;
        else throw error;
      }
      if (unauthenticatedHttpStatus === undefined) blocked('CLOB_BUILDER_READ_PUBLIC_NOT_HMAC_ACCEPTANCE');
      const timestamp = String(Math.floor(time() / 1000));
      const signature = createHmac('sha256', Buffer.from(env.POLY_BUILDER_SECRET!, 'base64url')).update(`${timestamp}GET${path}`).digest('base64').replace(/\+/g, '-').replace(/\//g, '_');
      const response = await json(endpoint, { headers: { ...builderHeaders!, POLY_BUILDER_TIMESTAMP: timestamp, POLY_BUILDER_SIGNATURE: signature } });
      const trades = PaginatedBuilderTradesSchema.parse(response.data);
      if (trades.count < 0 || trades.limit < 0 || trades.data.length > 1000 || trades.count !== trades.data.length || trades.nextCursor.length > 4096) failure('CLOB_BUILDER_TRADES_RESPONSE_INVALID');
      return evidenceResult('DOCUMENTED_BUILDER_ONLY_CLOB_READ_ACCEPTED_NOT_PERSONAL_L2_AUTH', { endpoint: 'https://clob.polymarket.com/builder/trades', method: 'GET',
        httpStatus: response.httpStatus, unauthenticatedHttpStatus: unauthenticatedHttpStatus!, serverAccepted: true, observedTrades: trades.data.length,
        registrationVerified: false, l2CredentialsVerified: false, l2CredentialsCreatedOrDerived: false });
    });

    let configuration: ReturnType<typeof liveAiConfiguration> | undefined;
    try { configuration = liveAiConfiguration(env); } catch { /* Report bounded configuration failure per slot below. */ }
    for (const slot of ['primary', 'fallback'] as const) {
      const configured = configuration?.slots.find((item) => item.slot === slot);
      if (!env[`LLM_${slot.toUpperCase()}_BASE_URL`] && !env[`LLM_${slot.toUpperCase()}_API_KEY`] && !env[`LLM_${slot.toUpperCase()}_MODEL`]) {
        notRun(`model-${slot}-auth`, 'MODEL_SLOT_NOT_CONFIGURED'); continue;
      }
      await run(`model-${slot}-auth`, async () => {
        if (!configured) blocked('EXISTING_APPROVED_MODEL_SLOT_CONFIGURATION_REQUIRED');
        const key = env[`LLM_${slot.toUpperCase()}_API_KEY`];
        if (!credential(key, 2048)) blocked('BOUNDED_PROVIDER_API_KEY_REQUIRED');
        // liveAiConfiguration selects approved model IDs. Independently pin first-party HTTPS
        // endpoints here so an operator typo cannot send a key to an arbitrary compatible host.
        const endpoints = slot === 'primary'
          ? ['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions']
          : ['https://api.z.ai/api/paas/v4/chat/completions'];
        if (!endpoints.includes(configured!.url)) blocked('FIRST_PARTY_MODEL_HTTPS_ENDPOINT_REQUIRED');
        // Z.AI documents completions, not a free authenticated model-list endpoint in its current
        // API reference. Do not guess /models, invoke a paid completion or substitute Coding Plan.
        if (slot === 'fallback') blocked('DOCUMENTED_FREE_GLM_MODEL_AUTH_ENDPOINT_REQUIRED');
        const endpoint = configured!.url.replace(/\/chat\/completions$/, '/models');
        const response = await json(endpoint, { headers: { Authorization: `Bearer ${key}` } });
        const models = z.object({ data: z.array(z.object({ id: z.string().min(1).max(200) })).max(500) }).parse(response.data);
        if (!models.data.some((model) => model.id === configured!.model)) blocked('EXACT_APPROVED_MODEL_ID_NOT_AVAILABLE_NO_ALIAS_SUBSTITUTION');
        return evidenceResult('AUTHENTICATED_MODEL_LIST_ONLY_NOT_PARSE_QUALITY_OR_SPEND_ACCEPTANCE', { endpoint, httpStatus: response.httpStatus,
          model: configured!.model, exactModelAvailable: true, parseQualityVerified: false, accountApprovalVerified: false, spendApprovalVerified: false });
      });
    }
    if (!configuration?.slots.length) {
      await run('model-availability', async () => blocked('AT_LEAST_ONE_APPROVED_MODEL_SLOT_REQUIRED'));
    }
  } else {
    for (const id of ['database-schema', 'privy-jwks', 'privy-owner-session', 'kalshi-public', 'builder-code-format', 'builder-local-hmac', 'builder-relayer-auth', 'builder-clob-auth', 'model-primary-auth', 'model-fallback-auth']) notRun(id, 'LIVE_REALM_REQUIRED_NO_PROVIDER_REQUEST_SENT');
  }

  let meteredModelRequests: 0 | 1 = 0, fullParseAccepted = false;
  if (!options.includeMeteredParse) notRun('model-live-take-parse', 'STRICT_ZERO_DOLLAR_DEFAULT_PAID_PARSE_NOT_INVOKED', { fullParseAccepted: false, meteredRequests: 0, billing: 'STRICT_ZERO_DOLLAR' });
  else {
    const parse = await runMeteredModelHandshake(env, { json, now: time, live, schemaVerified: checks.find((check) => check.id === 'database-schema')?.state === 'PASSED' });
    checks.push(parse.check); meteredModelRequests = parse.meteredModelRequests; fullParseAccepted = parse.fullParseAccepted;
  }
  const aggregate = (items: CanaryHandshakeCheck[]): 'PASSED' | 'BLOCKED' | 'FAILED' => items.some((check) => check.state === 'FAILED') ? 'FAILED'
    : items.some((check) => check.state === 'BLOCKED') ? 'BLOCKED' : 'PASSED';
  const readOnlyChecksState = aggregate(checks.filter((check) => !['model-live-take-parse', 'privy-owner-session'].includes(check.id)));
  // Stage certification is not financial/customer clearance. A default $0 run
  // remains incomplete without the requested live parse. A separately metered
  // successful parse may satisfy model authentication, including GLM where no
  // documented free model-list probe exists. Optional session/L2 facts stay separate.
  const required = checks.filter(check => ['execution-realm','database-schema','privy-jwks','kalshi-public','builder-code-format','builder-local-hmac','builder-relayer-auth','builder-clob-auth'].includes(check.id));
  const state = aggregate(checks) === 'FAILED' ? 'FAILED' : required.every(c=>c.state==='PASSED') && fullParseAccepted ? 'PASSED' : 'BLOCKED';
  return { checks, state, readOnlyChecksState, scope: options.includeMeteredParse ? 'METERED_PARSE_STAGE_1' : 'READ_ONLY_STAGE_1', checkedAt, actualMoneyMoved: false,
    meteredModelRequests, fullParseAccepted, financialReadiness: false, customerEligibilityVerified: false };
}
