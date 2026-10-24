import { apiOptions } from '@/lib/server/api-v1';
import { getDraftResponse, updateDraftResponse } from '@/lib/server/drafts/http';

export const runtime = 'nodejs';
type Context = { params: Promise<{ draftId: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return getDraftResponse(request, (await params).draftId);
}
export async function PUT(request: Request, { params }: Context): Promise<Response> {
  return updateDraftResponse(request, (await params).draftId);
}
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'PUT']); }
