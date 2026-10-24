import 'server-only';
import { draftRevisionSchema } from '@gambo/core/bets';
import { z } from '@gambo/core/validation';
import { apiRoute, apiSuccess, authenticatedContext, readApiJson } from '../api-v1';
import { appendOwnedDraftRevision, listOwnedDrafts, loadOwnedDraftRevision } from './store';

const createSchema = z.object({ revision: draftRevisionSchema }).strict();
const updateSchema = z.object({
  revision: draftRevisionSchema,
  expectedRevision: z.number().int().min(1).max(2_147_483_646),
}).strict();

export function createDraftResponse(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    const { revision } = await readApiJson(request, createSchema);
    const draft = await appendOwnedDraftRevision(db, actor, revision, 0);
    return apiSuccess({ draft }, 201);
  });
}

export function listDraftsResponse(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    return apiSuccess({ drafts: await listOwnedDrafts(db, actor) });
  });
}

export function getDraftResponse(request: Request, draftId: string): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    return apiSuccess({ draft: await loadOwnedDraftRevision(db, actor, draftId) });
  });
}

export function updateDraftResponse(request: Request, draftId: string): Promise<Response> {
  return apiRoute(request, async () => {
    const { actor, db } = await authenticatedContext(request);
    const { revision, expectedRevision } = await readApiJson(request, updateSchema);
    const draft = await appendOwnedDraftRevision(db, actor, revision, expectedRevision, draftId);
    return apiSuccess({ draft });
  });
}
