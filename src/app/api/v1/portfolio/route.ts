import { apiFailure, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { readPortfolio } from '@/lib/server/portfolio/service';

export const runtime = 'nodejs';
export async function GET(request: Request): Promise<Response> {
  try {
    const { actor, db } = await authenticatedContext(request);
    const response = apiSuccess(await readPortfolio(db, actor.id));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return apiFailure(error); }
}
