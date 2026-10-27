import { z } from '@gambo/core/validation';
import { UNCONFIGURED_MONEY_READINESS, type MoneyStatus } from '@gambo/core/funding';
import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { createMoneyStore, loadOwnedPlan, MoneyError } from '@/lib/server/funding/service';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const { actor, db } = await authenticatedContext(request);
    const query = z.object({ planId: z.uuid().optional(), operationId: z.uuid().optional() }).strict()
      .refine((v) => !(v.planId && v.operationId)).parse(Object.fromEntries(new URL(request.url).searchParams));
    const store = createMoneyStore(db);
    const operation = query.operationId ? await store.getOperation(query.operationId, actor.id) : null;
    if (query.operationId && !operation) throw new ApiError(404, 'OPERATION_NOT_FOUND', 'Withdrawal operation not found.');
    const planId = operation?.planId ?? query.planId;
    const plan = planId ? await loadOwnedPlan(store, planId, actor) : null;
    if (plan?.kind === 'funding') throw new ApiError(404, 'PLAN_NOT_FOUND', 'Withdrawal plan not found.');
    const response = apiSuccess<MoneyStatus>({ readiness: UNCONFIGURED_MONEY_READINESS, plan, operation });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return apiFailure(error instanceof MoneyError ? new ApiError(error.status, error.code, error.message) : error);
  } });
}
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    await authenticatedContext(request);
    // This endpoint is the historical multi-leg route journal, not the connected
    // owner-signed pUSD Batch adapter at /api/v1/wallet/actions.
    throw new ApiError(503, 'WITHDRAWAL_NOT_READY', 'Use the exact wallet-action review for supported owner-EOA pUSD transfers. External USDC conversion, arbitrary recipients and bank/card payouts are not verified.');
  } catch (error) { return apiFailure(error); } });
}
