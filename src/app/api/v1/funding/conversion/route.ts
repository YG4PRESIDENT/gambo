import { z } from '@gambo/core/validation';
import { ApiError, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { createRuntimeWalletActions, walletActionRequestSchema } from '@/lib/server/withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '@/lib/server/withdrawals/policy';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const { operationId } = z.object({ operationId: z.uuid() }).strict().parse(Object.fromEntries(new URL(request.url).searchParams));
    const operation = await createRuntimeWalletActions(request, auth).read(operationId);
    if (operation.challenge.review.terms.kind !== 'wrap_collateral_to_pusd') throw new ApiError(404, 'CONVERSION_NOT_FOUND', 'Original conversion not found.');
    const response = apiSuccess(operation); response.headers.set('Cache-Control', 'private, no-store'); return response;
  });
}
/** Explicit owner action only. Funding callbacks/login never call or authorize
 * this route. Existing independently issued policy must recognize this purpose;
 * until the issuer supports its exact asset/amount binding, preparation denies. */
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const input = walletActionRequestSchema.parse(await boundedJson(request, 4096));
    const service = createRuntimeWalletActions(request, auth, { policy: createNodeMoneyOutPolicy(auth.db) });
    if (input.action === 'prepare') {
      if (input.kind !== 'wrap_collateral_to_pusd') throw new ApiError(400, 'CONVERSION_PURPOSE_REQUIRED', 'Separate exact conversion review required.');
    } else if ('operationId' in input) {
      const original = await service.read(input.operationId);
      if (original.challenge.review.terms.kind !== 'wrap_collateral_to_pusd') throw new ApiError(404, 'CONVERSION_NOT_FOUND', 'Original conversion not found.');
    } else throw new ApiError(400, 'CONVERSION_PURPOSE_REQUIRED', 'Exact original conversion action required.');
    return apiSuccess(await service.act(input));
  });
}
