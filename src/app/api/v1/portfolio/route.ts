import { apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { readPortfolio } from '@/lib/server/portfolio/service';
import { z } from '@gambo/core/validation';
import { refreshNodePortfolio } from '@/lib/server/portfolio/node-portfolio';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const { actor, db } = await authenticatedContext(request);
    const query = z.object({ refresh: z.literal('true').optional() }).strict().parse(Object.fromEntries(new URL(request.url).searchParams));
    const response = apiSuccess(query.refresh ? await refreshNodePortfolio(db, actor, request.signal) : await readPortfolio(db, actor.id));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return apiFailure(error); } });
}
