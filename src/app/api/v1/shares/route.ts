import { z } from '@gambo/core/validation';
import { apiRoute, apiOptions, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { publishShare } from '@/lib/server/sharing/service';
export const runtime = 'nodejs';
const publication = z.object({ draftId: z.uuid(), draftRevisionId: z.uuid(), confirmPublic: z.literal(true) }).strict();

/** Explicit publication consent only; this endpoint never authorizes money movement. */
export function OPTIONS(request: Request) { return apiOptions(request, ['POST']); }
export async function POST(request: Request) {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    const input = publication.parse(await boundedJson(request));
    const share = await publishShare(db, actor.id, input.draftId, input.draftRevisionId);
    const response = apiSuccess({ share, path: `/s/${share.id}` }, 201);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  });
}
