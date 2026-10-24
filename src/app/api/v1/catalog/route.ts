import { ApiError, apiFailure, apiSuccess } from '@/lib/server/api-v1';
import { getCatalogEvent, getMarketCatalog } from '@/lib/server/markets/catalog';
import { providerIdSchema } from '@gambo/core/markets';
import { candidateQuerySchema } from '@/lib/server/markets/inventory';
import { createCatalogCandidateRetriever } from '@/lib/server/markets/retrieval';

export const dynamic = 'force-dynamic';
// Zero-account baseline is explicit bounded public Gamma coverage, never an implied durable index.
// Coordinator may inject createSupabaseCatalogInventory(serverServiceClient) after provisioning.
const candidates = createCatalogCandidateRetriever({ fallback: getMarketCatalog });

/** Public indicative inventory only. No order, signing or financial authorization. */
export async function GET(request: Request) {
  let response: Response;
  try {
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) throw new ApiError(400, 'INVALID_CATALOG_QUERY', 'Use a bounded NFL, CFB or NBA catalog query.');
    // Exact-ID lookup supports re-resolving a public snapshot without substituting
    // similar markets or assuming discovery covered every original fixture.
    if (params.has('eventId')) {
      const id = providerIdSchema.safeParse(params.get('eventId'));
      if (!id.success || [...params.keys()].length !== 1) throw new ApiError(400, 'INVALID_CATALOG_QUERY', 'Provide one exact event ID.');
      let event;
      try { event = await getCatalogEvent(id.data); }
      catch { throw new ApiError(503, 'CATALOG_UNAVAILABLE', 'The exact event cannot currently be verified.'); }
      if (!event) throw new ApiError(404, 'CATALOG_EVENT_NOT_FOUND', 'The exact supported event is unavailable.');
      response = apiSuccess({ event });
    } else {
    const input: Record<string, unknown> = Object.fromEntries(params);
    for (const key of ['limit', 'offset', 'maxAgeMs']) if (key in input) {
      if (!/^\d+$/.test(String(input[key]))) throw new ApiError(400, 'INVALID_CATALOG_QUERY', 'Catalog bounds must be integers.');
      input[key] = Number(input[key]);
    }
    const parsed = candidateQuerySchema.safeParse(input);
    if (!parsed.success) throw new ApiError(400, 'INVALID_CATALOG_QUERY', 'Use a bounded NFL, CFB or NBA catalog query.');
    try { response = apiSuccess(await candidates.retrieveCandidates(parsed.data)); }
    catch { throw new ApiError(503, 'CATALOG_UNAVAILABLE', 'Fresh market inventory is unavailable. No financial quote is available.'); }
    }
  } catch (error) { response = apiFailure(error); }
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Access-Control-Allow-Origin', '*');
  return response;
}
