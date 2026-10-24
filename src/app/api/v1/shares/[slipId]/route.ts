import { z } from '@gambo/core/validation';
import { ApiError, apiRoute, apiOptions, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { publicShareDatabase, readShare } from '@/lib/server/sharing/service';
import { rateLimit } from '@/lib/server/security/boundaries';
export const runtime = 'nodejs';
type Context = { params: Promise<{ slipId: string }> };
async function idFrom(context: Context) {
  const { slipId } = await context.params;
  if (!z.uuid().safeParse(slipId).success) throw new ApiError(404, 'SHARE_NOT_FOUND', 'This shared slip is unavailable.');
  return slipId;
}
export function OPTIONS(request: Request) { return apiOptions(request, ['GET', 'DELETE']); }
export async function GET(request: Request, context: Context) {
  return apiRoute(request, async () => {
    const id = await idFrom(context);
    const share = await readShare(publicShareDatabase(), id);
    const response = apiSuccess({ share });
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  });
}
export async function DELETE(request: Request, context: Context) {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    const id = await idFrom(context);
    await rateLimit(db, 'share_revoke', actor.id);
    const { error } = await db.from('gambo_public_slips').delete().eq('id', id).eq('owner_id', actor.id);
    if (error) throw new ApiError(503, 'SHARE_STORAGE_UNAVAILABLE', 'The shared link could not be removed.');
    // Identical response for absent, revoked and someone else's link.
    return apiSuccess({ removed: true });
  });
}
