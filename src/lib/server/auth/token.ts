import 'server-only';
import { ApiError } from '../api-v1';
/** Explicit headers only. No cookie/body/query token and no downgrade after a malformed Bearer.
 * The alternate header still MUST pass the same ES256 app/session-claim verification;
 * an identity-only token missing sid is not a mutation credential. */
export function privySessionToken(headers: Headers): string {
  const authorization = headers.get('authorization'), alternate = headers.get('privy-id-token');
  const bearer = authorization === null ? undefined : /^Bearer ([^\s]+)$/i.exec(authorization)?.[1];
  if (authorization !== null && !bearer || bearer && alternate && bearer !== alternate) throw new ApiError(401, 'INVALID_SESSION', 'Use one unambiguous verified personal session.');
  const token = bearer ?? alternate;
  if (!token || token.length > 16384 || /\s/.test(token)) throw new ApiError(401, 'SIGN_IN_REQUIRED', 'Sign in to your own account.');
  return token;
}
