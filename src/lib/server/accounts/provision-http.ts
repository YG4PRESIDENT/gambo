import { apiRoute, apiSuccess, authenticatedContext, readApiJson } from '../api-v1';
import { createWalletProvisioning, provisioningRequestSchema } from './provisioning';
export function ensureReadyHttp(request: Request) { return apiRoute(request, async () => {
  const { actor, db } = await authenticatedContext(request);
  return apiSuccess(await createWalletProvisioning(actor, db).act(await readApiJson(request, provisioningRequestSchema)));
}); }
