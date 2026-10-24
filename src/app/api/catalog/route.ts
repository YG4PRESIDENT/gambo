import { getMarketCatalog } from '@/lib/server/markets/catalog';
import { catalogResponse } from '@/lib/server/markets/catalog-http';

export const dynamic = 'force-dynamic';

/** Read-only catalog marks, not executable quotes or permission to trade. */
export async function GET(request: Request) {
  const response = await catalogResponse(request, getMarketCatalog);
  response.headers.set('Access-Control-Allow-Origin', '*'); // public, read-only catalog; no cookies/secrets
  return response;
}
