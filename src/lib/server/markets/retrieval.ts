import { PHASE_ONE_COMPETITIONS, phaseOneCompetitionSchema, type MarketCatalog, type PhaseOneCompetition } from '../../domain/markets';
import type { CatalogCandidatePort, CatalogCandidateQuery } from '../../../../packages/core/src/catalog-entities';
import { candidateQuerySchema, type createSupabaseCatalogInventory } from './inventory';

type InventoryReader = Pick<ReturnType<typeof createSupabaseCatalogInventory>, 'search' | 'coverage'>;
/** Agent 05: inject a service-only inventory reader OR explicitly opt into the bounded public fallback. */
export function createCatalogCandidateRetriever(options: {
  inventory?: InventoryReader;
  fallback?: () => Promise<MarketCatalog>;
  now?: () => number;
}): CatalogCandidatePort {
  const now = options.now ?? Date.now;
  return {
    async retrieveCandidates(input: CatalogCandidateQuery) {
      const query = candidateQuerySchema.parse(input);
      const competitions = query.competition ? [query.competition] : PHASE_ONE_COMPETITIONS.map((item) => item.id);
      if (options.inventory) {
        // A durable-store failure is not silently converted into a different inventory source.
        const [result, coverage] = await Promise.all([options.inventory.search(query), options.inventory.coverage()]);
        const unavailableCompetitions: PhaseOneCompetition[] = [];
        const truncatedCompetitions: PhaseOneCompetition[] = [];
        for (const competition of competitions) {
          const state = coverage.find((row) => row.competition === competition);
          const age = state ? now() - Date.parse(state.updatedAt) : Infinity;
          if (!state?.available || !Number.isFinite(age) || age < 0 || age > query.maxAgeMs) unavailableCompetitions.push(competition);
          if (!state?.complete) truncatedCompetitions.push(competition);
        }
        // Defense in depth: never return stale/future observations even from a misconfigured store.
        const candidates = result.candidates.filter((candidate) => {
          const age = now() - Date.parse(candidate.observedAt);
          return age >= 0 && age <= query.maxAgeMs && competitions.includes(candidate.event.competition as PhaseOneCompetition);
        });
        return { source: 'durable-index', priceKind: 'indicative', fetchedAt: new Date(now()).toISOString(),
          candidates, hasMore: result.hasMore,
          coverage: { eventEndDateMin: coverage.length ? coverage.map((row) => row.eventEndDateMin).sort()[0]! : null,
            unavailableCompetitions, truncatedCompetitions, maxAgeMs: query.maxAgeMs } };
      }
      if (!options.fallback) throw new Error('Catalog candidate source is not configured');
      const catalog = await options.fallback();
      const age = now() - Date.parse(catalog.fetchedAt);
      if (!Number.isFinite(age) || age < 0 || age > query.maxAgeMs) throw new Error('Catalog fallback is stale');
      const terms = query.text.normalize('NFKD').toLowerCase().split(/\s+/u).filter(Boolean);
      const matches = catalog.events.filter((event) => phaseOneCompetitionSchema.safeParse(event.competition).success
        && competitions.includes(event.competition as PhaseOneCompetition) && (!query.eventId || event.id === query.eventId))
        .flatMap(({ markets, ...event }) => markets.map((market) => ({ event, market, observedAt: catalog.fetchedAt })))
        .filter(({ event, market }) => {
          const text = `${event.title} ${event.competition} ${market.question} ${market.marketType} ${market.groupTitle ?? ''} ${market.outcomes.map((outcome) => outcome.label).join(' ')}`.normalize('NFKD').toLowerCase();
          return terms.every((term) => text.includes(term));
        });
      return { source: 'bounded-gamma-fallback', priceKind: 'indicative', fetchedAt: catalog.fetchedAt,
        candidates: matches.slice(query.offset, query.offset + query.limit), hasMore: query.offset + query.limit < matches.length,
        coverage: { eventEndDateMin: catalog.coverage.eventEndDateMin, maxAgeMs: query.maxAgeMs,
          unavailableCompetitions: catalog.unavailableCompetitions, truncatedCompetitions: catalog.truncatedCompetitions } };
    },
  };
}
