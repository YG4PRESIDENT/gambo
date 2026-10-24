import { importSPKI, jwtVerify } from 'jose';
import { z } from '@gambo/core/validation';

// Same issuer/audience/ES256 contract as Privy's server SDK. Public verification
// key only; no app secret, customer private key or server wallet authority.
export async function verifyPrivySession(token: string, appId: string, publicKey: string): Promise<string> {
  const key = await importSPKI(publicKey, 'ES256');
  const { payload } = await jwtVerify(token, key, {
    issuer: 'privy.io', audience: appId, algorithms: ['ES256'], typ: 'JWT', requiredClaims: ['sub', 'sid', 'iat', 'exp'],
  });
  z.number().int().parse(payload.iat);
  z.string().min(1).parse(payload.sid);
  return z.string().regex(/^did:privy:[^\s]+$/).parse(payload.sub);
}
