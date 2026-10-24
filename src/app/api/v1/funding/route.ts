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
    if (query.operationId && !operation) throw new ApiError(404, 'OPERATION_NOT_FOUND', 'Funding operation not found.');
    const planId = operation?.planId ?? query.planId;
    const plan = planId ? await loadOwnedPlan(store, planId, actor) : null;
    if (plan && plan.kind !== 'funding') throw new ApiError(404, 'PLAN_NOT_FOUND', 'Funding plan not found.');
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
    // No accepted provider/destination/conversion or proven money-out route exists.
    // Do not invoke a funding modal, issue a destination or accept caller plans.
    throw new ApiError(503, 'FUNDING_NOT_READY', 'Deposits are disabled until the exact personal-wallet route and money-out support are verified.');
  } catch (error) { return apiFailure(error); }
}
