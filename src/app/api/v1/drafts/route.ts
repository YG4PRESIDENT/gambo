import { apiOptions } from '@/lib/server/api-v1';
import { createDraftResponse, listDraftsResponse } from '@/lib/server/drafts/http';

export const runtime = 'nodejs';

export function GET(request: Request): Promise<Response> { return listDraftsResponse(request); }
export function POST(request: Request): Promise<Response> { return createDraftResponse(request); }
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
