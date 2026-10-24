import { z } from '@gambo/core/validation';
import { ApiError, apiFailure, apiSuccess, authenticatedContext, apiRoute, apiOptions } from '@/lib/server/api-v1';
import { listOperations } from '@/lib/server/operations/journal';
import { TradeError } from '@/lib/server/trading/bridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Owned local journal only. Read access is independent of new-position eligibility. */
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    try {
      const { actor, db } = await authenticatedContext(request);
      const query = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.uuid().optional() }).strict()
        .parse(Object.fromEntries(new URL(request.url).searchParams));
      const response = apiSuccess(await listOperations(db, actor.id, query.limit, query.cursor));
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } catch (error) {
      return apiFailure(error instanceof TradeError ? new ApiError(error.status, error.code, error.message) : error);
    }
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET']); }
