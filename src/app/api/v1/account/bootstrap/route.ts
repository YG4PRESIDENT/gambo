import { apiOptions, apiRoute, apiSuccess } from '@/lib/server/api-v1';
import { identityContext } from '@/lib/server/auth/identity';

export const runtime = 'nodejs';

export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    // No body identity/address is accepted. Login proves a DID, not wallet control.
    const { actor } = await identityContext(request, true);
    return apiSuccess({ user: { id: actor.id, privyDid: actor.did } });
  });
}

export function OPTIONS(request: Request): Response { return apiOptions(request, ['POST']); }
