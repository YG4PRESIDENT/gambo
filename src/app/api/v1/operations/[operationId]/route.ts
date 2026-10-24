import { ApiError, apiFailure, apiSuccess, authenticatedContext, apiRoute, apiOptions } from '@/lib/server/api-v1';
import { readOperation } from '@/lib/server/operations/journal';
import { TradeError } from '@/lib/server/trading/bridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request, context: { params: Promise<{ operationId: string }> }): Promise<Response> {
  return apiRoute(request, async () => {
    try {
      const { actor, db } = await authenticatedContext(request);
      const { operationId } = await context.params;
      const response = apiSuccess({ operation: await readOperation(db, actor.id, operationId) });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } catch (error) {
      return apiFailure(error instanceof TradeError ? new ApiError(error.status, error.code, error.message) : error);
    }
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET']); }
