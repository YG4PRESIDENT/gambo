import { authenticatedContext, apiSuccess, apiRoute, apiOptions, readApiJson } from '@/lib/server/api-v1';
import { prepareWalletSetup, prepareWalletSchema } from '@/lib/server/accounts/wallet';
export const runtime = 'nodejs';
export async function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    return apiSuccess(await prepareWalletSetup(actor, db, await readApiJson(request, prepareWalletSchema)));
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['POST']); }
