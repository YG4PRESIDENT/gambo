import 'server-only';
import { executionEnvironment } from '@gambo/core/execution-env';
import { createClient } from '@supabase/supabase-js';
import { jwtVerify } from 'jose';
import { moneyAddressSchema } from '@gambo/core/funding';
import { ApiError } from '../api-v1';
export const sandboxIssuer = 'gambo-local-sandbox';
export function assertSandboxRequest(request: Request): void {
  let local = false;
  try { local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.SUPABASE_URL ?? '').hostname); } catch { /* closed */ }
  if (executionEnvironment(process.env) !== 'sandbox' || process.env.GAMBO_LOCAL_PROFILE !== 'true' || !local
    || !['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(new URL(request.url).hostname)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
}
export function sandboxKey() {
  const value = process.env.GAMBO_SANDBOX_JWT_SECRET;
  if (!value || value.length < 48) throw new ApiError(503, 'SANDBOX_SETUP', 'Restart the local sandbox.');
  return new TextEncoder().encode(value);
}
export function sandboxDatabase() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}
export async function sandboxActor(request: Request): Promise<string> {
  assertSandboxRequest(request);
  const raw = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!raw || raw.length > 8192) throw new ApiError(401, 'SANDBOX_SIGN_IN', 'Sign in to continue.');
  try {
    const { payload } = await jwtVerify(raw, sandboxKey(), { algorithms: ['HS256'], issuer: sandboxIssuer, audience: 'gambo-sandbox-session' });
    if (payload.realm !== 'sandbox') throw new Error('Wrong realm');
    return moneyAddressSchema.parse(payload.sub).toLowerCase();
  } catch { throw new ApiError(401, 'SANDBOX_SIGN_IN', 'Sign in to continue.'); }
}
