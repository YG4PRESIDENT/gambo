import { z } from '@gambo/core/validation';
import { catalogEventSchema, clobTokenIdSchema, comboPositionIdSchema, isPhaseOneCompetition,
  PHASE_ONE_COMPETITIONS, providerIdSchema, referencePriceSchema, marketProtocolVersionSchema, tradingIdMatchesProtocol, type CatalogEvent, type PhaseOneCompetition } from '../../domain/markets';

import { normalizeMarketSemantics } from './semantics';

export type CompetitionContext = { competition: PhaseOneCompetition; seriesId: string };
const rawMarketSchema = z.object({
  id: providerIdSchema, eventId: providerIdSchema.optional(), question: z.string().min(1), slug: z.string().optional(),
  active: z.boolean(), closed: z.boolean(), acceptingOrders: z.boolean().optional(), enableOrderBook: z.boolean().optional(),
  description: z.string().nullish(), sportsMarketType: z.string().nullish(), groupItemTitle: z.string().nullish(),
  conditionId: z.string().nullish(), line: z.union([z.number().finite(), z.string()]).nullish(),
  outcomes: z.unknown(), outcomePrices: z.unknown().optional(), clobTokenIds: z.unknown().optional(),
  positionIds: z.unknown().optional(), comboStatus: z.string().nullish(), version: marketProtocolVersionSchema,
});
const rawEventSchema = z.object({
  id: providerIdSchema, title: z.string().min(1), slug: z.string().min(1), active: z.boolean(), closed: z.boolean(),
  startTime: z.string().nullish(), live: z.boolean().nullish(), volume: z.number().finite().nullish(),
  series: z.array(z.object({ id: providerIdSchema })),
  sport: z.object({ sport: z.string() }).nullish(), markets: z.array(z.unknown()),
  teams: z.array(z.object({ name: z.string(), ordering: z.string().nullish() })).optional(),
});

function stringArray(raw: unknown): string[] {
  try { return z.array(z.string()).parse(typeof raw === 'string' ? JSON.parse(raw) : raw); }
  catch { return []; }
}

/** Only the trusted /sports series mapping can supply this context, never the request body. */
export function normalizeGammaEvent(raw: unknown, context: CompetitionContext): CatalogEvent | null {
  if (!isPhaseOneCompetition(context.competition) || !providerIdSchema.safeParse(context.seriesId).success) return null;
  const result = rawEventSchema.safeParse(raw);
  if (!result.success) return null;
  const event = result.data;
  if (!event.active || event.closed || event.series.length !== 1 || event.series[0]!.id !== context.seriesId
    || (event.sport && event.sport.sport !== context.competition)) return null;
  const competition = PHASE_ONE_COMPETITIONS.find((item) => item.id === context.competition)!;
  const starts = Date.parse(event.startTime ?? '');
  const markets: CatalogEvent['markets'] = [];
  for (const rawMarket of event.markets) {
    const parsed = rawMarketSchema.safeParse(rawMarket);
    if (!parsed.success) continue;
    const market = parsed.data;
    if (!market.active || market.closed || (market.eventId !== undefined && market.eventId !== event.id)) continue;
    const outcomes = stringArray(market.outcomes);
    if (outcomes.length < 2 || outcomes.some((label) => !label.trim()) || new Set(outcomes).size !== outcomes.length) continue;
    const prices = stringArray(market.outcomePrices);
    // Select by explicit version EVEN when both fields exist. Never fall back.
    const tokens = market.version === 'v1' && typeof market.clobTokenIds === 'string' ? stringArray(market.clobTokenIds)
      : market.version === 'v2' && Array.isArray(market.positionIds) ? stringArray(market.positionIds) : [];
    const positions = stringArray(market.positionIds);
    const validTokens = tokens.length === outcomes.length && new Set(tokens).size === tokens.length
      && tokens.every((id) => tradingIdMatchesProtocol(id, market.version));
    if (!validTokens) continue;
    // Combo legs must be actual V2 positions; a stale secondary field on V1
    // does not authorize changing the selected outcome's asset ledger.
    const validPositions = market.version === 'v2' && positions.length === outcomes.length && new Set(positions).size === positions.length
      && positions.every((id) => comboPositionIdSchema.safeParse(id).success && tradingIdMatchesProtocol(id, 'v2'));
    const status = market.comboStatus;
    const comboStatus = status === 'disabled' || status === 'pending' ? status : status === 'enabled' && validPositions ? 'enabled' : 'unknown';
    const normalized: CatalogEvent['markets'][number] = {
      id: market.id, eventId: event.id, question: market.question, slug: market.slug || event.slug,
      marketType: market.sportsMarketType || 'unknown', rules: market.description || null,
      protocolVersion: market.version,
      conditionId: /^0x(?:[\da-fA-F]{62}|[\da-fA-F]{64})$/.test(market.conditionId ?? '') ? market.conditionId! : null,
      groupTitle: market.groupItemTitle || null, line: market.line == null ? null : String(market.line),
      clobStatus: market.acceptingOrders && market.enableOrderBook && validTokens ? 'open' : 'paused', comboStatus,
      outcomes: outcomes.map((label, index) => ({
        index, label,
        clobTokenId: validTokens ? clobTokenIdSchema.parse(tokens[index]) : null,
        comboPositionId: validPositions ? comboPositionIdSchema.parse(positions[index]) : null,
        referencePrice: prices.length === outcomes.length && referencePriceSchema.safeParse(prices[index]).success ? prices[index]! : null,
      })),
    };
    normalized.semantics = normalizeMarketSemantics(normalized);
    markets.push(normalized);
  }
  if (!markets.length) return null;
  return catalogEventSchema.parse({ id: event.id, title: event.title, slug: event.slug,
    competition: competition.id, sport: competition.sport, startsAt: Number.isFinite(starts) ? new Date(starts).toISOString() : null,
    live: event.live ?? null, ...(event.teams?.length === 2 && event.teams.filter((t) => t.ordering === 'away').length === 1 && event.teams.filter((t) => t.ordering === 'home').length === 1
      ? { fixture: { away: event.teams.find((t) => t.ordering === 'away')!.name, home: event.teams.find((t) => t.ordering === 'home')!.name, source: 'gamma-ordering' } } : {}),
    volume: Math.max(event.volume ?? 0, 0), markets });
}
