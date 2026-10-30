import { importSPKI, jwtVerify } from 'jose';
import { z } from '@gambo/core/validation';

// Same issuer/audience/ES256 contract as Privy's server SDK. Public verification
// key only; no app secret, customer private key or server wallet authority.
export async function verifyPrivySession(token: string, appId: string, publicKey: string): Promise<string> {
  const key = await importSPKI(publicKey, 'ES256');
  const { payload } = await jwtVerify(token, key, {
    issuer: 'privy.io', audience: appId, algorithms: ['ES256'], typ: 'JWT', requiredClaims: ['sub', 'sid', 'iat', 'exp'],
  });
  const issued = z.number().int().nonnegative().parse(payload.iat), expires = z.number().int().nonnegative().parse(payload.exp);
  if (issued > Math.floor(Date.now() / 1000) + 30 || expires <= issued) throw new Error('Invalid session chronology');
  z.string().min(1).max(512).parse(payload.sid);
  return z.string().regex(/^did:privy:[^\s]+$/).max(512).parse(payload.sub);
}
