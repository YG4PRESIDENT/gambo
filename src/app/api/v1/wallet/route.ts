import { authenticatedContext, apiSuccess, apiRoute, apiOptions } from '@/lib/server/api-v1';
import { readPersonalWallet } from '@/lib/server/accounts/wallet';
export const runtime = 'nodejs';
export async function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    return apiSuccess({ wallet: await readPersonalWallet(actor, db) });
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET']); }
