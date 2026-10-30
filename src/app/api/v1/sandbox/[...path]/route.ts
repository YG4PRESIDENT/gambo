import { apiOptions, apiRoute, apiSuccess } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { sandboxRead, sandboxWrite } from '@/lib/server/sandbox/runtime';
import { squadStream } from '@/lib/server/sandbox/stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request, context: Context): Promise<Response> {
  return apiRoute(request, async () => {
    const parts = (await context.params).path;
    if (parts.length === 3 && parts[0] === 'rooms' && parts[2] === 'stream') return squadStream(request, parts[1]!);
    return apiSuccess(await sandboxRead(request, parts.join('/')));
  });
}
export function POST(request: Request, context: Context): Promise<Response> {
  return apiRoute(request, async () => apiSuccess(await sandboxWrite(request, (await context.params).path.join('/'), await boundedJson(request, 32768))));
}
