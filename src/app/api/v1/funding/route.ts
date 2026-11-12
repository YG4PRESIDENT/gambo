import { z } from '@gambo/core/validation';
import { AUTO_POLICY_MONEY_READINESS, UNCONFIGURED_MONEY_READINESS, type MoneyStatus } from '@gambo/core/funding';
import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { createMoneyStore, loadOwnedPlan, MoneyError } from '@/lib/server/funding/service';
import { boundedJson } from '@/lib/server/security/boundaries';
import { autoSessionPolicyEnabled } from '@/lib/server/security/session-policy';
import { claimLiveFunding, prepareLiveFunding } from '@/lib/server/funding/runtime';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    try {
      const { actor, db } = await authenticatedContext(request);
      const query = z.object({ planId: z.uuid().optional(), operationId: z.uuid().optional(), platform: z.enum(['native', 'web']).optional() }).strict()
        .refine((v) => !(v.planId && v.operationId) && (!v.platform || !!v.planId)).parse(Object.fromEntries(new URL(request.url).searchParams));
      const store = createMoneyStore(db);
      const operation = query.operationId ? await store.getOperation(query.operationId, actor.id) : null;
      if (query.operationId && !operation) throw new ApiError(404, 'OPERATION_NOT_FOUND', 'Funding operation not found.');
      const planId = operation?.planId ?? query.planId;
      const plan = planId ? await loadOwnedPlan(store, planId, actor) : null;
      if (plan && plan.kind !== 'funding') throw new ApiError(404, 'PLAN_NOT_FOUND', 'Funding plan not found.');
      const auto = autoSessionPolicyEnabled();
      // A stored plan or public provider feature is not fresh platform acceptance.
      // Automatic session policy is the local/staging unblock; production must opt in.
      if (query.platform && !auto) throw new ApiError(503, 'FUNDING_NOT_READY', 'Platform funding, spendable-collateral conversion and money-out must be independently verified before opening a funding provider.');
      const response = apiSuccess<MoneyStatus>({ readiness: auto ? AUTO_POLICY_MONEY_READINESS : UNCONFIGURED_MONEY_READINESS, plan, operation });
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) { return apiFailure(error instanceof MoneyError ? new ApiError(error.status, error.code, error.message) : error); }
  });
}
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request), raw = await boundedJson(request, 4096);
    const invoke = z.object({ action: z.literal('invoke'), planId: z.uuid(), platform: z.enum(['web','native']) }).strict().safeParse(raw);
    if (invoke.success) return apiSuccess(await claimLiveFunding(actor, db, invoke.data.planId, invoke.data.platform));
    return apiSuccess(await prepareLiveFunding(actor, db, raw));
  });
}
