import { z } from '@gambo/core/validation';
import { phaseOneCompetitionSchema, type MarketCatalog } from '../../domain/markets';

const querySchema = z.object({
  competition: phaseOneCompetitionSchema.optional(),
  q: z.string().trim().max(160).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
}).strict();

export async function catalogResponse(request: Request, load: () => Promise<MarketCatalog>): Promise<Response> {
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => params.getAll(key).length > 1)) return invalidQuery();
  const parsed = querySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return invalidQuery();
  try {
    const catalog = await load();
    const { competition, q, limit, offset } = parsed.data;
    const terms = (q ?? '').normalize('NFKD').toLowerCase().split(/\s+/u).filter(Boolean);
    // Recheck scope at the response boundary even if an adapter/cache ever returns bad data.
    const candidates = catalog.events.filter((event) => phaseOneCompetitionSchema.safeParse(event.competition).success && (!competition || event.competition === competition))
      .flatMap((event) => event.markets.map((market) => ({ event, market })))
      .filter(({ event, market }) => {
        const text = `${event.competition} ${event.title} ${market.question} ${market.marketType} ${market.groupTitle ?? ''} ${market.outcomes.map((outcome) => outcome.label).join(' ')}`.normalize('NFKD').toLowerCase();
        return terms.every((term) => text.includes(term));
      });
    const page = candidates.slice(offset, offset + limit);
    const events = [...new Map(page.map(({ event }) => {
      const { id, title, slug, competition, sport, startsAt, live, volume } = event;
      return [id, { id, title, slug, competition, sport, startsAt, live, volume }] as const;
    })).values()];
    return Response.json({ source: catalog.source, priceKind: catalog.priceKind, fetchedAt: catalog.fetchedAt, coverage: catalog.coverage,
      unavailableCompetitions: catalog.unavailableCompetitions, truncatedCompetitions: catalog.truncatedCompetitions,
      total: candidates.length, offset, limit, hasMore: offset + limit < candidates.length,
      events, markets: page.map(({ market }) => market),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ code: 'CATALOG_UNAVAILABLE', error: 'Market data is temporarily unavailable. No financial quote is available.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
function invalidQuery(): Response {
  return Response.json({ code: 'INVALID_CATALOG_QUERY', error: 'Use NFL, CFB or NBA and a bounded catalog query.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
