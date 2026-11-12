import { Platform } from 'react-native';
import { signingChallengeSchema, type SigningChallenge } from '@gambo/core/signing';
import { apiProblemSchema, type ApiResult } from '@gambo/core/api';

export function apiBase(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  const developmentHost = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
  const base = configured || (__DEV__ ? `http://${developmentHost}:3010` : '');
  if (!base) throw new Error('The app API has not been configured.');
  const url = new URL(base);
  if (!__DEV__ && url.protocol !== 'https:') throw new Error('Production requires an owned HTTPS API.');
  return url.origin;
}
export async function apiRequest(path: string, options: { token?: string | null; body?: unknown; signal?: AbortSignal } = {}) {
  if (!path.startsWith('/api/')) throw new Error('Invalid API path');
  const response = await fetch(`${apiBase()}${path}`, { method: options.body === undefined ? 'GET' : 'POST', redirect: 'error', signal: options.signal ?? AbortSignal.timeout(15_000), headers: {
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error.replace(/\bpUSD\b/g, 'dollars') : 'This operation is not available.');
  return data;
}
export class ApiV1Error extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) { super(message); this.name = 'ApiV1Error'; }
}

/** Only v1 envelopes; legacy catalog/signing helpers deliberately retain their wire format. */
export async function apiV1Request<T>(path: string, options: { token?: string | null; body?: unknown; signal?: AbortSignal; method?: 'GET' | 'POST' | 'PUT' | 'DELETE' } = {}): Promise<T> {
  if (!/^\/api\/(?:v1\/[a-zA-Z0-9/?=&%_.-]+|local\/live-canary)$/.test(path) || path.includes('..')) throw new Error('Invalid v1 API path');
  // Preserve draft-update compatibility; explicit methods support owner-only share revocation.
  const method = options.method ?? (options.body === undefined ? 'GET' : /^\/api\/v1\/drafts\/[\da-f-]{36}$/i.test(path) ? 'PUT' : 'POST');
  if (method === 'GET' && options.body !== undefined) throw new Error('GET cannot carry an action body');
  const response = await fetch(`${apiBase()}${path}`, {
    method, redirect: 'error', // Never replay an authorized POST through an HTTP redirect.
    signal: options.signal ?? AbortSignal.timeout(15_000),
    headers: { Accept: 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  let raw: unknown;
  try { raw = await response.json(); } catch { throw new ApiV1Error('INVALID_RESPONSE', 'The API returned an unreadable response.', response.status); }
  if (!raw || typeof raw !== 'object' || !('ok' in raw)) throw new ApiV1Error('INVALID_RESPONSE', 'The API returned an invalid v1 envelope.', response.status);
  const result = raw as ApiResult<T>;
  if (result.ok === false) {
    const problem = apiProblemSchema.safeParse(result.error);
    if (!problem.success) throw new ApiV1Error('INVALID_RESPONSE', 'The API returned an invalid problem.', response.status);
    throw new ApiV1Error(problem.data.code, problem.data.message.replace(/\bpUSD\b/g, 'dollars'), response.status);
  }
  if (!response.ok || result.ok !== true || !('data' in result)) throw new ApiV1Error('INVALID_RESPONSE', 'The API did not confirm this request.', response.status);
  return result.data;
}
export async function prepareTrade(quoteId: string, token: string | null): Promise<SigningChallenge> {
  if (!token) throw new Error('Sign in before reviewing an executable quote.');
  return signingChallengeSchema.parse(await apiRequest('/api/prepare-supertake', { token, body: { quoteId } }));
}
