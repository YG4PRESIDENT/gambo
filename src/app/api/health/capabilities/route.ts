import { apiOptions, apiRoute, apiSuccess } from '@/lib/server/api-v1';
import { liveReadiness } from '@/lib/server/readiness/live';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
let cached: { at: number; data: Awaited<ReturnType<typeof liveReadiness>> } | undefined;
let pending: ReturnType<typeof liveReadiness> | undefined;
export function OPTIONS(request: Request) { return apiOptions(request, ['GET']); }
export function GET(request: Request) { return apiRoute(request, async () => {
  if (!cached || Date.now() - cached.at > 15000) { pending ??= liveReadiness(); try { cached = { at: Date.now(), data: await pending }; } finally { pending = undefined; } }
  // A readable capabilities report is 200, not customer or financial permission.
  return apiSuccess({ ...cached.data, financialReady: cached.data.ready, infrastructureReadinessUrl: '/api/health/readiness' });
}); }
