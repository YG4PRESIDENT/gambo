import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from '@gambo/core/validation';
import type { MarketCatalog } from '@gambo/core/markets';
import { normalizeGammaEvent } from '../markets/gamma';
import { boundedCandidates } from '../interpretation/catalog';
import { liveAiConfiguration, requestStructuredCopilot } from '../interpretation/open-weights';
import type { CanaryHandshakeCheck, CanaryPublicEvidence } from './handshake';

/** Internal transport port only. No HTTP input, global env, DB singleton or quota bypass. */
export type HandshakeJson = (url: string, init?: RequestInit, bounds?: { maxBytes?: number; timeoutMs?: number }) => Promise<{ data: unknown; httpStatus: number }>;
const boundedRef = (value: string | undefined) => !!value && /^[\x21-\x7e]{1,300}$/.test(value);
const MODEL_DEADLINE_MS = 12000, MAX_CATALOG_AGE_MS = 30000;
class ParseGate extends Error {
  constructor(readonly reason: string, readonly state: 'BLOCKED' | 'FAILED' = 'BLOCKED') { super(reason); }
}
const gate = (reason: string): never => { throw new ParseGate(reason); };

/** Exactly one paid slot/attempt, after a real, successful hosted gambo_reserve_ai RPC.
 * No retry, refund, Fuel/deepScan, paid failover, credential provisioning or financial action.
 */
export async function runMeteredModelHandshake(env: NodeJS.ProcessEnv, ports: { json: HandshakeJson; now: () => number; live: boolean; schemaVerified: boolean }) {
  const start = performance.now();
  let meteredModelRequests: 0 | 1 = 0, fullParseAccepted = false;
  const evidence: CanaryPublicEvidence = { billing: 'METERED_NOT_ZERO_DOLLAR', meteredRequests: 0, fullParseAccepted: false,
    quotaReservation: 'NOT_ATTEMPTED', providerOutcome: 'NOT_SENT', outputValid: false, deadlineMs: MODEL_DEADLINE_MS,
    interactiveSlaMeasured: false, financialReadiness: false };
  let state: CanaryHandshakeCheck['state'] = 'BLOCKED', reason = 'PARSE_CONTEXT_OR_TRANSPORT_UNAVAILABLE';
  try {
    if (!ports.live) gate('LIVE_REALM_REQUIRED');
    if (![env.AI_USE_CASE_APPROVAL_REF, env.AI_ACCOUNT_APPROVAL_REF, env.AI_SPEND_APPROVAL_REF].every(boundedRef)) gate('INDEPENDENT_AI_USE_CASE_ACCOUNT_AND_SPEND_APPROVAL_REFS_REQUIRED');
    if (env.GAMBO_CANARY_METERED_PARSE_COST_OPT_IN !== 'true') gate('EXPLICIT_METERED_NOT_ZERO_DOLLAR_COST_OPT_IN_REQUIRED');
    if (!boundedRef(env.GAMBO_CANARY_PARSE_CONTEXT_REF)) gate('APPROVED_NFL_NBA_CATALOG_PARSE_CONTEXT_REF_REQUIRED');
    if (!ports.schemaVerified) gate('VERIFIED_HOSTED_SCHEMA_REQUIRED_FOR_DURABLE_QUOTA');
    const origin = new URL(env.SUPABASE_URL!);
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.port || origin.pathname !== '/' || origin.search || origin.hash
      || !/^[a-z0-9]{20}\.supabase\.co$/.test(origin.hostname) || env.GAMBO_CANARY_DATABASE_TARGET !== origin.hostname
      || !env.SUPABASE_SERVICE_ROLE_KEY) gate('EXACT_APPROVED_HOSTED_DATABASE_TARGET_REQUIRED_FOR_QUOTA');
    const slotName = env.GAMBO_CANARY_MODEL_SLOT;
    if (slotName !== 'primary' && slotName !== 'fallback') gate('EXPLICIT_SINGLE_MODEL_SLOT_REQUIRED');
    if (!/^\d{1,4}$/.test(env.AI_DAILY_REQUEST_LIMIT ?? '') || !/^\d{1,2}$/.test(env.AI_MINUTE_REQUEST_LIMIT ?? '')) gate('EXPLICIT_BOUNDED_DURABLE_QUOTA_LIMITS_REQUIRED');
    const config = liveAiConfiguration(env), slot = config.slots.find((item) => item.slot === slotName);
    if (!config.enabled || !slot) gate('APPROVED_SINGLE_MODEL_SLOT_AND_QUOTA_LIMITS_REQUIRED');
    const allowed = slot!.slot === 'primary' ? ['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions']
      : ['https://api.z.ai/api/paas/v4/chat/completions'];
    const key = env[`LLM_${slotName!.toUpperCase()}_API_KEY`];
    if (!allowed.includes(slot!.url) || !key || !/^[\x21-\x7e]{1,2048}$/.test(key)) gate('FIRST_PARTY_APPROVED_MODEL_ENDPOINT_AND_BOUNDED_KEY_REQUIRED');
    evidence.engine = slot!.slot === 'primary' ? 'deepseek' : 'glm'; evidence.model = slot!.model;

    // Fresh public inventory, not an env/HTTP supplied prompt, stale cache, guessed series or fixture.
    const inventoryStarted = ports.now();
    const sports = z.array(z.object({ sport: z.string().max(40), series: z.string().max(100) })).max(500)
      .parse((await ports.json('https://gamma-api.polymarket.com/sports')).data);
    const catalog: MarketCatalog = { source: 'polymarket-gamma', priceKind: 'indicative', fetchedAt: new Date(inventoryStarted).toISOString(),
      coverage: { eventEndDateMin: new Date(inventoryStarted).toISOString() }, events: [], unavailableCompetitions: [], truncatedCompetitions: ['nfl', 'nba'] };
    for (const competition of ['nfl', 'nba'] as const) {
      const series = [...new Set(sports.filter((row) => row.sport === competition).map((row) => row.series))];
      if (series.length !== 1 || !/^[1-9]\d{0,23}$/.test(series[0]!) || sports.some((row) => row.sport !== competition && row.series === series[0])) gate('UNAMBIGUOUS_TRUSTED_NFL_NBA_SERIES_REQUIRED');
      // Bounded discovery only; never claim complete inventory. Recent first avoids old still-active events.
      const query = new URLSearchParams({ series_id: series[0]!, active: 'true', closed: 'false', limit: '2', order: 'endDate', ascending: 'false' });
      const raw = z.array(z.unknown()).max(2).parse((await ports.json(`https://gamma-api.polymarket.com/events?${query}`, {}, { maxBytes: 4 * 1024 * 1024 })).data);
      catalog.events.push(...raw.map((row) => normalizeGammaEvent(row, { competition, seriesId: series[0]! })).filter((event) => event !== null));
    }
    const fresh = () => ports.now() - inventoryStarted >= 0 && ports.now() - inventoryStarted <= MAX_CATALOG_AGE_MS;
    if (!fresh()) gate('FRESH_NFL_NBA_CATALOG_REQUIRED');
    const pool = boundedCandidates(catalog).candidates.filter((candidate) => candidate.selectable && /^(?:moneyline|match_winner)$/i.test(candidate.marketType)
      && catalog.events.find((event) => event.id === candidate.leg.eventId)?.markets.find((market) => market.id === candidate.leg.marketId)?.outcomes.length === 2
      && Date.parse(candidate.startsAt ?? '') > ports.now());
    const expected = (['nfl', 'nba'] as const).map((competition) => pool.find((candidate) => candidate.competition === competition));
    evidence.inventorySource = 'FRESH_FIRST_PARTY_GAMMA_TRUSTED_SPORTS_SERIES'; evidence.discoveryComplete = false;
    evidence.catalogCheckedAt = catalog.fetchedAt; evidence.observedEvents = catalog.events.length;
    if (expected.some((candidate) => !candidate)) gate('NFL_NBA_SUPPORTED_UPCOMING_MONEYLINE_INVENTORY_UNAVAILABLE_CLARIFY');
    const clauses = expected.map((candidate, index) => {
      const candidates = pool.filter((item) => item.leg.marketId === candidate!.leg.marketId && item.leg.eventId === candidate!.leg.eventId);
      const sideFor = (outcome: string, index: number) => /^no(?:\b|$)/i.test(outcome) ? 'NO' : /^yes(?:\b|$)/i.test(outcome) ? 'YES' : index === 0 ? 'YES' : 'NO';
      return { id: `clause-${index + 1}`, text: candidate!.exactText, expectedId: candidate!.id,
        candidates: candidates.map((item) => ({ id: item.id, side: sideFor(item.outcome, item.leg.outcomeIndex), fixture: item.fixture,
          startsAt: item.startsAt, question: item.question, outcome: item.outcome, marketType: item.marketType, line: item.line, rules: item.rules })) };
    });
    evidence.catalogCandidateIds = clauses.flatMap((clause) => clause.candidates.map((candidate) => candidate.id)).join('|');
    evidence.expectedCandidateIds = clauses.map((clause) => clause.expectedId).join('|');
    const data = { text: clauses.map((clause) => clause.text).join('\nand\n'), now: new Date(ports.now()).toISOString(), catalogCheckedAt: catalog.fetchedAt,
      clauses: clauses.map((clause) => ({ id: clause.id, text: clause.text, candidates: clause.candidates })) };
    // Enforce context bound BEFORE reserving a durable attempt.
    if (Buffer.byteLength(JSON.stringify(data)) > 48000) gate('MODEL_CONTEXT_BOUND_EXCEEDED');
    let reserveCalled = false;
    const transport: typeof fetch = async (input, init) => {
      if (meteredModelRequests || input !== slot!.url || init?.method !== 'POST' || evidence.quotaReservation !== 'CONFIRMED_RETAINED') gate('SINGLE_RESERVED_MODEL_ATTEMPT_REQUIRED');
      if (!fresh()) gate('FRESH_NFL_NBA_CATALOG_REQUIRED');
      meteredModelRequests = 1; evidence.meteredRequests = 1; evidence.providerOutcome = 'UNKNOWN';
      const sentAt = performance.now();
      try {
        const response = await ports.json(slot!.url, init, { timeoutMs: MODEL_DEADLINE_MS });
        evidence.providerLatencyMs = Math.max(0, Math.round(performance.now() - sentAt));
        return Response.json(response.data);
      } finally { evidence.providerLatencyMs = Math.max(0, Math.round(performance.now() - sentAt)); }
    };
    const output = await requestStructuredCopilot({ ...config, slots: [slot!], interactivePrimaryTimeoutMs: MODEL_DEADLINE_MS, interactiveFallbackTimeoutMs: MODEL_DEADLINE_MS }, data, env, transport, {
      reserve: async (requestedSlot) => {
        if (reserveCalled || requestedSlot !== slotName || !fresh()) gate('SINGLE_FRESH_DURABLE_QUOTA_ATTEMPT_REQUIRED');
        reserveCalled = true; evidence.quotaReservation = 'UNKNOWN_RETAIN_IF_COMMITTED';
        let reservation;
        try { reservation = await ports.json(`${origin.origin}/rest/v1/rpc/gambo_reserve_ai`, { method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
          body: JSON.stringify({ p_id: randomUUID(), p_daily: config.daily, p_minute: config.minute }) }); }
        catch { gate('DURABLE_QUOTA_RESERVATION_UNKNOWN_NO_PROVIDER_SENT'); }
        if (reservation!.data === false) { evidence.quotaReservation = 'DENIED'; gate('DURABLE_AI_ATTEMPT_QUOTA_EXHAUSTED'); }
        if (reservation!.data !== true) gate('DURABLE_QUOTA_RESERVATION_UNKNOWN_NO_PROVIDER_SENT');
        evidence.quotaReservation = 'CONFIRMED_RETAINED';
        return true; // Actual hosted RPC scalar true, never a synthetic reserve() => true.
      },
    });
    evidence.providerOutcome = 'STRUCTURED_RESPONSE';
    if (!fresh()) gate('PARSE_CATALOG_STALE_RESULT_NOT_ACCEPTED');
    if (output.clauses.length !== clauses.length || new Set(output.clauses.map((clause) => clause.clauseId)).size !== clauses.length
      || output.clauses.some((clause) => !clauses.some((source) => source.id === clause.clauseId))) throw new ParseGate('MODEL_CLAUSE_IDENTITY_INVALID', 'FAILED');
    for (const clause of output.clauses) {
      const source = clauses.find((item) => item.id === clause.clauseId)!;
      const candidate = source.candidates.find((item) => item.id === clause.candidateId);
      if ((clause.candidateId !== null && (!candidate || candidate.side !== clause.side || clause.candidateId !== source.expectedId))
        || (clause.candidateId === null && (clause.side !== null || !clause.question))) throw new ParseGate('MODEL_CATALOG_ID_OR_SIDE_INVALID', 'FAILED');
    }
    evidence.outputValid = true; evidence.returnedCandidateIds = output.clauses.map((clause) => clause.candidateId ?? 'CLARIFY').join('|');
    if (output.clauses.some((clause) => clause.question || clause.candidateId === null)) gate('MODEL_REQUESTS_CLARIFICATION_NO_FULL_PARSE_ACCEPTANCE');
    fullParseAccepted = true; evidence.fullParseAccepted = true; reason = 'ONE_METERED_NFL_NBA_CATALOG_PARSE_VALIDATED_NOT_FINANCIAL_PERMISSION'; state = 'PASSED';
  } catch (error) {
    if (error instanceof ParseGate) { reason = error.reason; state = error.state; }
    else reason = meteredModelRequests ? 'METERED_MODEL_RESULT_UNKNOWN_OR_INVALID_QUOTA_RETAINED' : 'PARSE_CONTEXT_OR_TRANSPORT_UNAVAILABLE';
  }
  return { check: { id: 'model-live-take-parse', state, reason, latencyMs: Math.max(0, Math.round(performance.now() - start)), evidence } satisfies CanaryHandshakeCheck,
    meteredModelRequests, fullParseAccepted };
}
