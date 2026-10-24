import { z } from '@gambo/core/validation';
import { readJson } from '../http';
import { TradeError } from './bridge';
import { runtimeBridge } from './runtime';

function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get('origin');
  if (!origin) return null; // native requests still require verified Bearer authentication
  const allowed = (process.env.GAMBO_CLIENT_ORIGINS ?? '').split(',').map((s) => s.trim());
  if (process.env.NODE_ENV !== 'production') allowed.push('http://localhost:8081', 'http://127.0.0.1:8081');
  if (!allowed.includes(origin)) throw new TradeError(403, 'ORIGIN_NOT_ALLOWED', 'This client origin is not enabled.');
  return origin;
}
export async function tradeResponse(request: Request, operation: 'prepare' | 'execute'): Promise<Response> {
  let origin: string | null = null;
  try {
    origin = allowedOrigin(request);
    const body = await readJson(request, z.unknown());
    const bridge = runtimeBridge();
    const result = operation === 'prepare' ? await bridge.prepare(request, body) : await bridge.execute(request, body);
    return Response.json(result, { status: operation === 'prepare' ? 201 : 202, headers: responseHeaders(origin) });
  } catch (error) {
    const status = error instanceof TradeError ? error.status : error instanceof z.ZodError ? 400 : 503;
    const code = error instanceof TradeError ? error.code : error instanceof z.ZodError ? 'INVALID_REQUEST' : 'EXECUTION_SERVICE_UNAVAILABLE';
    return Response.json({ code, error: error instanceof TradeError ? error.message : 'This request cannot be executed safely. No new trade should be assumed.' }, { status, headers: responseHeaders(origin) });
  }
}
function responseHeaders(origin: string | null): Record<string, string> {
  return { 'Cache-Control': 'no-store', Vary: 'Origin', ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}) };
}
export function tradeOptions(request: Request): Response {
  try { return new Response(null, { status: 204, headers: { ...responseHeaders(allowedOrigin(request)), 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' } }); }
  catch { return new Response(null, { status: 403 }); }
}
