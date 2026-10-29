import { apiOptions, apiRoute, apiSuccess } from '@/lib/server/api-v1';
import { infrastructureReadiness } from '@/lib/server/readiness/infrastructure';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS(request: Request) { return apiOptions(request, ['GET']); }
export function GET(request: Request) { return apiRoute(request, async () => {
  const data = await infrastructureReadiness();
  return apiSuccess(data, data.ready ? 200 : 503);
}); }
