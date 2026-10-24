import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { importSPKI } from 'jose';
import { z } from '@gambo/core/validation';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import { verifyPrivySession } from '../trading/session';

const didSchema = z.string().regex(/^did:privy:[^\s]+$/).max(512);
const userSchema = z.object({ id: z.uuid(), privy_did: didSchema });

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ApiError(503, 'SERVER_SETUP_REQUIRED', 'Account services have not been configured.');
  return value;
}

function database(): SupabaseClient {
  const url = required('SUPABASE_URL');
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  try {
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  } catch {
    throw new ApiError(503, 'SERVER_SETUP_REQUIRED', 'Account storage has not been configured.');
  }
}

/** Internal server port: the DID must have already passed verifyPrivySession. No body owner is accepted. */
export async function actorForVerifiedDid(db: SupabaseClient, verifiedDid: string, bootstrap = false): Promise<Actor> {
  const did = didSchema.parse(verifiedDid);
  if (bootstrap) {
    // DO NOTHING, not DO UPDATE: no update grant, timestamp churn, or new UUID on retry.
    const { error } = await db.from('gambo_users').upsert({ privy_did: did }, { onConflict: 'privy_did', ignoreDuplicates: true });
    if (error) throw new ApiError(503, 'ACCOUNT_STORAGE_UNAVAILABLE', 'Personal account setup is unavailable. Retry after service recovery.');
  }
  const { data, error } = await db.from('gambo_users').select('id,privy_did').eq('privy_did', did).maybeSingle();
  if (error) throw new ApiError(503, 'ACCOUNT_STORAGE_UNAVAILABLE', 'Personal account storage is unavailable.');
  if (!data) throw new ApiError(409, 'ACCOUNT_SETUP_REQUIRED', 'Finish your personal account setup.');
  const user = userSchema.safeParse(data);
  if (!user.success || user.data.privy_did !== did) throw new ApiError(503, 'ACCOUNT_STORAGE_UNAVAILABLE', 'Personal account identity could not be verified.');
  return { id: user.data.id, did: user.data.privy_did };
}

export async function identityContext(request: Request, bootstrap = false): Promise<{ actor: Actor; db: SupabaseClient }> {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token || token.length > 16_384) throw new ApiError(401, 'SIGN_IN_REQUIRED', 'Sign in to your own account.');
  const appId = required('PRIVY_APP_ID');
  const publicKey = required('PRIVY_VERIFICATION_KEY').replace(/\\n/g, '\n');
  const db = database(); // no in-memory fallback when a project/key is missing
  try { await importSPKI(publicKey, 'ES256'); }
  catch { throw new ApiError(503, 'SERVER_SETUP_REQUIRED', 'Account verification has not been configured.'); }
  let did: string;
  try {
    // Pins ES256, privy.io issuer, this app's audience, required exp/iat/sid/sub and expiry.
    did = await verifyPrivySession(token, appId, publicKey);
    didSchema.parse(did);
  } catch { throw new ApiError(401, 'INVALID_SESSION', 'Sign in again.'); }
  return { actor: await actorForVerifiedDid(db, did, bootstrap), db };
}
