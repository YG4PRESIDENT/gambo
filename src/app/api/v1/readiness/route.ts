import { apiRoute, apiOptions, apiSuccess } from '@/lib/server/api-v1';
import { configurationReadiness } from '@/lib/server/readiness/configuration';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS(request: Request) { return apiOptions(request, ['GET']); }
export function GET(request: Request) {
  return apiRoute(request, async () => {
    const response = apiSuccess(configurationReadiness(process.env));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  });
}
