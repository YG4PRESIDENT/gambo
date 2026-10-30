import { z } from '@gambo/core/validation';
import { apiOptions, apiRoute, apiSuccess, ApiError, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { assertLiveSquads, liveSquadRealtime, liveSquadWrite, readLiveSquadRoom } from '@/lib/server/squads/live';
import { liveSquadStream } from '@/lib/server/squads/stream';
import { nodeFinancialDatabase } from '@/lib/server/trading/runtime';
export const runtime = 'nodejs';
type Context = { params: Promise<{ path: string[] }> };
export function OPTIONS(request: Request) { return apiOptions(request, ['GET', 'POST']); }
export async function GET(request: Request, context: Context) {
  return apiRoute(request, async () => {
    assertLiveSquads(); const { path } = await context.params;
    if (path[0] !== 'rooms' || !path[1] || path.length > 3) throw new ApiError(404, 'NOT_FOUND', 'Unknown room path.');
    const auth = request.headers.has('authorization') || request.headers.has('privy-id-token') ? await authenticatedContext(request) : null, db = auth?.db ?? nodeFinancialDatabase();
    if (path[2] === 'stream') return liveSquadStream(request, path[1], db, auth?.actor);
    if (path[2] === 'realtime' && auth) return apiSuccess(await liveSquadRealtime(auth.actor, db, path[1]));
    if (path.length !== 2) throw new ApiError(404, 'NOT_FOUND', 'Unknown room path.');
    return apiSuccess({ room: await readLiveSquadRoom(request, path[1], auth?.actor, db) });
  });
}
export async function POST(request: Request, context: Context) {
  return apiRoute(request, async () => {
    assertLiveSquads(); const { path } = await context.params;
    if (path[0] !== 'rooms' || path.length > 2) throw new ApiError(404, 'NOT_FOUND', 'Unknown room path.');
    const { actor, db } = await authenticatedContext(request);
    return apiSuccess(await liveSquadWrite(request, actor, db, path[1] ?? null, await readApiJson(request, z.unknown())));
  });
}
