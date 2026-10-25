import { apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { loadOwnedDraftHistory } from '@/lib/server/drafts/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request, context: { params: Promise<{ draftId: string }> }): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    const { draftId } = await context.params;
    return apiSuccess(await loadOwnedDraftHistory(db, actor, draftId));
  });
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET']); }
