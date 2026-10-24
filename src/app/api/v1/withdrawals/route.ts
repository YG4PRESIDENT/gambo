import { z } from '@gambo/core/validation';
import { UNCONFIGURED_MONEY_READINESS, type MoneyStatus } from '@gambo/core/funding';
import { ApiError, apiFailure, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { createMoneyStore, loadOwnedPlan, MoneyError } from '@/lib/server/funding/service';

export const runtime = 'nodejs';
export async function GET(request: Request): Promise<Response> {
  try {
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
  }
}
export async function POST(request: Request): Promise<Response> {
  try {
    await authenticatedContext(request);
    // No crypto submission or bank/card payout route is approved or connected.
    // A generic server signer or caller-supplied recipient is never a substitute.
    throw new ApiError(503, 'WITHDRAWAL_NOT_READY', 'Crypto transfers and bank/card payouts require separately verified routes, destinations and purpose-specific user authorization.');
  } catch (error) { return apiFailure(error); }
}
