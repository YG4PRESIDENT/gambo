import { z } from '@gambo/core/validation';
import { apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { createRuntimeWalletActions } from '@/lib/server/withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '@/lib/server/withdrawals/policy';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const { operationId } = z.object({ operationId: z.uuid() }).strict().parse(Object.fromEntries(new URL(request.url).searchParams));
    // Original status stays readable after expiry or when new submissions are disabled.
    return apiSuccess(await createRuntimeWalletActions(request, auth).read(operationId));
  });
}
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const body = await boundedJson(request, 4096);
    // No default approval flags/geo headers. The runtime requires a trusted
    // purpose-specific provider policy before preparation or first submission.
    // Read/revoke of an existing owned operation never creates spending consent.
    return apiSuccess(await createRuntimeWalletActions(request, auth, { policy: createNodeMoneyOutPolicy(auth.db) }).act(body));
  });
}
