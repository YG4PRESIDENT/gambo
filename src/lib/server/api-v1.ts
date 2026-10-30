import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResult } from '@gambo/core/api';
import { z } from '@gambo/core/validation';
import type { Actor } from './trading/bridge';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export function apiSuccess<T>(data: T, status = 200): Response {
  const result: ApiResult<T> = { ok: true, data };
  return Response.json(result, { status, headers: { 'Cache-Control': 'no-store', Vary: 'Origin' } });
}

export function apiFailure(error: unknown): Response {
  const problem = error instanceof ApiError ? error
    : error instanceof z.ZodError || error instanceof SyntaxError
      ? new ApiError(400, 'INVALID_REQUEST', 'The request does not match the required format.')
      : new ApiError(500, 'INTERNAL_ERROR', 'The request could not be completed.');
  const result: ApiResult<never> = { ok: false, error: { code: problem.code, message: problem.message } };
  return Response.json(result, { status: problem.status, headers: { 'Cache-Control': 'no-store', Vary: 'Origin' } });
}

/** Existing Actor model; this grants identity only, never wallet or trading authority. */
export async function authenticatedContext(request: Request): Promise<{ actor: Actor; db: SupabaseClient }> {
  const { identityContext } = await import('./auth/identity');
  return identityContext(request);
}

function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get('origin');
  if (!origin) return null; // native uses Bearer tokens, not ambient browser cookies
  const allowed = (process.env.GAMBO_CLIENT_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  if (process.env.NODE_ENV !== 'production') allowed.push('http://localhost:8081', 'http://127.0.0.1:8081');
  if (!allowed.includes(origin)) throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'This client origin is not enabled.');
  return origin;
}

/** Opt-in wrapper for v1 handlers; rejected origins do not receive CORS permission. */
export async function apiRoute(request: Request, action: () => Promise<Response>): Promise<Response> {
  let origin: string | null = null;
  let response: Response;
  try {
    origin = allowedOrigin(request);
    response = await action();
  } catch (error) { response = apiFailure(error); }
  if (origin) response.headers.set('Access-Control-Allow-Origin', origin);
  return response;
}

export function apiOptions(request: Request, methods: readonly string[]): Response {
  try {
    const origin = allowedOrigin(request);
    return new Response(null, { status: 204, headers: {
      'Cache-Control': 'no-store', Vary: 'Origin',
      'Access-Control-Allow-Methods': [...methods, 'OPTIONS'].join(', '),
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, privy-id-token',
      ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    } });
  } catch (error) { return apiFailure(error); }
}

/** Bound actual streamed bytes, not just the caller-controlled Content-Length. */
export async function readApiJson<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const limit = 65_536;
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new ApiError(413, 'REQUEST_TOO_LARGE', 'The request is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'INVALID_REQUEST', 'A JSON request body is required.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new ApiError(413, 'REQUEST_TOO_LARGE', 'The request is too large.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return schema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}
