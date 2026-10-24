import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../api-v1';
import { evaluateActionPolicy, type AccountAction, type PolicyEvidence } from './action-policy';
export type { AccountAction, PolicyEvidence } from './action-policy';

/** Read the stream with an actual cap; Content-Length alone is not a body limit. */
export async function boundedJson(request: Request, maxBytes = 2048): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') throw new ApiError(415, 'JSON_REQUIRED', 'Send JSON.');
  if (!request.body) throw new ApiError(400, 'INVALID_JSON', 'A JSON body is required.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new ApiError(413, 'BODY_TOO_LARGE', 'Request is too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ApiError(400, 'INVALID_JSON', 'Invalid JSON.'); }
}

/** Durable, atomic service-only limiter, not an in-process serverless counter.
 * subject is a server-derived owner ID or a fixed public global budget, NEVER caller IP headers.
 */
export async function rateLimit(db: SupabaseClient, scope: 'share_publish' | 'share_read' | 'share_revoke', subject: string): Promise<void> {
  const key = createHash('sha256').update(`${scope}:${subject}`).digest('hex');
  const { data, error } = await db.rpc('gambo_consume_security_budget', { p_key: key, p_limit: { share_publish: 5, share_read: 600, share_revoke: 30 }[scope] });
  if (error) throw new ApiError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is unavailable.');
  if (data !== true) throw new ApiError(429, 'RATE_LIMITED', 'Please try again later.');
}

/** Call only with evidence returned by a trusted, action-specific server adapter.
 * This is NOT legal clearance, a geo lookup, or an env-flag bypass. Authentication/
 * ownership, provider entitlements, customer/operator/region and payout checks belong
 * in that adapter. In particular an open denial must not erase read/exit access.
 */
export function assertActionPolicy(action: AccountAction, ownerId: string, evidence: PolicyEvidence | null, now = Date.now()): void {
  const decision = evaluateActionPolicy(action, ownerId, evidence, now);
  if (decision === 'assessment_required') throw new ApiError(503, 'ACTION_POLICY_UNAVAILABLE', 'This action requires a current, verified policy assessment.');
  if (decision !== 'allow') throw new ApiError(403, 'ACTION_NOT_PERMITTED', 'This action is not permitted.');
}

export type AuditEvent = { action: 'share_publish' | 'share_read' | 'policy_check'; outcome: 'allowed' | 'denied' | 'unavailable'; requestId: string };
export async function recordAudit(db: SupabaseClient, input: AuditEvent): Promise<void> {
  const safe = redactAudit(input);
  const { error } = await db.from('gambo_security_audit').insert({ action: safe.action, outcome: safe.outcome, request_id: safe.requestId });
  if (error) throw new ApiError(503, 'AUDIT_UNAVAILABLE', 'Security audit storage is unavailable.');
}
/** Positive projection only: do not log request bodies, URLs, errors, auth or provider payloads. */
export function redactAudit(input: AuditEvent): AuditEvent {
  return { action: ['share_publish', 'share_read', 'policy_check'].includes(input.action) ? input.action : 'policy_check',
    outcome: ['allowed', 'denied', 'unavailable'].includes(input.outcome) ? input.outcome : 'unavailable',
    requestId: /^[0-9a-f-]{36}$/i.test(input.requestId) ? input.requestId : 'redacted' };
}
