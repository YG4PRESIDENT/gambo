import { z } from '@gambo/core/validation';
import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { revokeUnusedAuthorization } from '@/lib/server/operations/journal';
import { TradeError } from '@/lib/server/trading/bridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request, context: { params: Promise<{ operationId: string }> }): Promise<Response> {
  return apiRoute(request, async () => {
    try {
      const { actor, db } = await authenticatedContext(request);
      await readApiJson(request, z.object({ confirmRevokeUnused: z.literal(true) }).strict());
      const { operationId } = await context.params;
      return apiSuccess({ operation: await revokeUnusedAuthorization(db, actor.id, operationId) });
    } catch (error) {
      return apiFailure(error instanceof TradeError ? new ApiError(error.status, error.code, error.message) : error);
    }
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['POST']); }
