export type AccountAction = 'read' | 'open' | 'close' | 'withdraw';
export type PolicyEvidence = Readonly<{
  ownerId: string; action: AccountAction; decision: 'allow' | 'deny';
  checkedAt: number; expiresAt: number; source: 'server-policy-adapter';
}>;
/** Framework-free validation of evidence from a trusted server adapter, NEVER a request body.
 * This is not a legal/geolocation service. An open assessment cannot authorize any
 * read, close or withdrawal action; each needs its own provider/ownership checks.
 */
export function evaluateActionPolicy(action: AccountAction, ownerId: string, evidence: PolicyEvidence | null, now = Date.now()): 'allow' | 'deny' | 'assessment_required' {
  if (!evidence || !Number.isFinite(now) || !Number.isFinite(evidence.checkedAt) || !Number.isFinite(evidence.expiresAt)
    || evidence.source !== 'server-policy-adapter' || evidence.ownerId !== ownerId || evidence.action !== action
    || evidence.checkedAt > now || now - evidence.checkedAt > 300000 || evidence.expiresAt <= now
    || evidence.expiresAt <= evidence.checkedAt) return 'assessment_required';
  return evidence.decision === 'allow' ? 'allow' : 'deny';
}
