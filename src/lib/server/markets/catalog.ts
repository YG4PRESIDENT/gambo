import { z } from '@gambo/core/validation';
import { PHASE_ONE_COMPETITIONS, providerIdSchema, type CatalogEvent, type MarketCatalog, type PhaseOneCompetition } from '../../domain/markets';
import { normalizeGammaEvent, type CompetitionContext } from './gamma';

const GAMMA = 'https://gamma-api.polymarket.com';
const sportsSchema = z.array(z.object({ sport: z.string(), series: z.string() }));
const MAX_UPSTREAM_BYTES = 8 * 1024 * 1024;

export function createCatalogProvider(options: { fetcher?: typeof fetch; now?: () => number; pageSize?: number; maxPages?: number; ttlMs?: number } = {}) {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  // Event payloads include hundreds of prop markets; keep each request bounded.
  const pageSize = options.pageSize ?? 2;
  const maxPages = options.maxPages ?? 5;
  const ttl = options.ttlMs ?? 30_000;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10 || !Number.isFinite(ttl) || ttl < 0) throw new Error('Invalid catalog configuration');

  async function upstream(path: string): Promise<unknown> {
    const response = await fetcher(`${GAMMA}${path}`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!response.ok) throw new Error(`Catalog upstream returned ${response.status}`);
    if (!response.body) throw new Error('Catalog upstream returned an empty body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_UPSTREAM_BYTES) { await reader.cancel(); throw new Error('Catalog upstream response too large'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }

  let contexts: CompetitionContext[] | null = null;
  let contextsAt = 0;
  let pendingContexts: Promise<CompetitionContext[]> | null = null;
  async function getContexts(): Promise<CompetitionContext[]> {
    if (contexts && now() - contextsAt >= 0 && now() - contextsAt < ttl) return contexts;
    if (!pendingContexts) pendingContexts = (async () => {
      const sports = sportsSchema.parse(await upstream('/sports'));
      const result = PHASE_ONE_COMPETITIONS.flatMap((competition) => {
        const ids = [...new Set(sports.filter((sport) => sport.sport === competition.id && providerIdSchema.safeParse(sport.series).success).map((sport) => sport.series))];
        return ids.length === 1 ? [{ competition: competition.id, seriesId: ids[0]! }] : [];
      });
      contexts = result.filter((context) => result.filter((other) => other.seriesId === context.seriesId).length === 1);
      contextsAt = now();
      return contexts;
    })().finally(() => { pendingContexts = null; });
    return pendingContexts;
  }

  let cached: MarketCatalog | null = null;
  let pending: Promise<MarketCatalog> | null = null;
  async function load(): Promise<MarketCatalog> {
    const mappings = await getContexts();
    // Discovery index, not an eligibility cutoff: retain recent/live games and upcoming
    // fixtures. Direct event lookup below is deliberately not date-filtered.
    const eventEndDateMin = new Date(now() - 24 * 60 * 60 * 1000).toISOString();
    const results = await Promise.allSettled(PHASE_ONE_COMPETITIONS.map(async (competition) => {
      const context = mappings.find((item) => item.competition === competition.id);
      if (!context) throw new Error('Competition series unavailable');
      const events = new Map<string, CatalogEvent>();
      let truncated = false;
      for (let page = 0; page < maxPages; page++) {
        const query = new URLSearchParams({ active: 'true', closed: 'false', limit: String(pageSize), offset: String(page * pageSize), series_id: context.seriesId, order: 'endDate', ascending: 'true', end_date_min: eventEndDateMin });
        const raw = z.array(z.unknown()).parse(await upstream(`/events?${query}`));
        for (const item of raw) {
          const event = normalizeGammaEvent(item, context);
          if (event) events.set(event.id, event);
        }
        if (raw.length < pageSize) break;
        if (page === maxPages - 1) truncated = true;
      }
      return { events: [...events.values()], truncated };
    }));
    const events: CatalogEvent[] = [];
    const unavailableCompetitions: PhaseOneCompetition[] = [];
    const truncatedCompetitions: PhaseOneCompetition[] = [];
    results.forEach((result, index) => {
      const competition = PHASE_ONE_COMPETITIONS[index]!.id;
      if (result.status === 'rejected') unavailableCompetitions.push(competition);
      else {
        events.push(...result.value.events);
        if (result.value.truncated) truncatedCompetitions.push(competition);
      }
    });
    if (unavailableCompetitions.length === PHASE_ONE_COMPETITIONS.length) {
      throw new AggregateError(results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []), 'Catalog temporarily unavailable');
    }
    return { source: 'polymarket-gamma', priceKind: 'indicative', fetchedAt: new Date(now()).toISOString(), coverage: { eventEndDateMin }, events, unavailableCompetitions, truncatedCompetitions };
  }

  async function getCatalog(): Promise<MarketCatalog> {
    const age = cached ? now() - Date.parse(cached.fetchedAt) : Infinity;
    if (cached && age >= 0 && age < ttl) return cached;
    if (!pending) pending = load().then((result) => { cached = result; return result; }).finally(() => { pending = null; });
    return pending;
  }

  async function getEvent(id: string): Promise<CatalogEvent | null> {
    if (!providerIdSchema.safeParse(id).success) return null;
    const mappings = await getContexts();
    const raw = await upstream(`/events/${id}`);
    const matches = mappings.map((context) => normalizeGammaEvent(raw, context))
      .filter((event): event is CatalogEvent => event !== null && event.id === id);
    return matches.length === 1 ? matches[0]! : null;
  }
  /** Read-only ingestion port. A caller cannot supply an arbitrary series/host/path. */
  async function readPage(input: { competition: PhaseOneCompetition; offset: number; pageSize: number; eventEndDateMin: string }) {
    if (!Number.isInteger(input.offset) || input.offset < 0 || input.offset > 100_000
      || !Number.isInteger(input.pageSize) || input.pageSize < 1 || input.pageSize > 10
      || !Number.isFinite(Date.parse(input.eventEndDateMin))) throw new Error('Invalid bounded ingestion query');
    const context = (await getContexts()).find((item) => item.competition === input.competition);
    if (!context) throw new Error('Competition series unavailable');
    const query = new URLSearchParams({ active: 'true', closed: 'false', limit: String(input.pageSize), offset: String(input.offset),
      series_id: context.seriesId, order: 'id', ascending: 'true', end_date_min: input.eventEndDateMin });
    const raw = z.array(z.unknown()).max(input.pageSize).parse(await upstream(`/events?${query}`));
    return { context, rawCount: raw.length, events: raw.map((item) => normalizeGammaEvent(item, context)).filter((event): event is CatalogEvent => event !== null) };
  }
  return { getCatalog, getEvent, getContexts, readPage };
}

const provider = createCatalogProvider();
export const getMarketCatalog = provider.getCatalog;
export const getCatalogEvent = provider.getEvent;
