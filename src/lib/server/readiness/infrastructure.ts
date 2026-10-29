import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { nodeFinancialDatabase } from '../trading/runtime';
import { databaseReadiness } from './live';
export async function workerReadiness(db: SupabaseClient, mode: 'sandbox' | 'live', now = Date.now()) {
  try {
    const result = await db.from('gambo_worker_heartbeats').select('status,reported_at,last_completed_at').eq('execution_env', mode).neq('status', 'stopped').order('reported_at', { ascending: false }).limit(1).maybeSingle();
    if (result.error || !result.data) throw new Error('No worker heartbeat.');
    const row = z.object({ status: z.enum(['starting','ticking','ok','degraded']), reported_at: z.string(), last_completed_at: z.string().nullable() }).parse(result.data);
    const age = now - Date.parse(row.reported_at), completedAge = row.last_completed_at ? now - Date.parse(row.last_completed_at) : Infinity;
    const ready = ['ok','ticking'].includes(row.status) && age >= -5000 && age <= 90000 && completedAge >= -5000 && completedAge <= 300000;
    return { ready, status: row.status, heartbeatAgeMs: Number.isFinite(age) ? age : null, lastCompletedAt: row.last_completed_at, reason: ready ? 'ACTUAL_WORKER_HEARTBEAT_AND_PROGRESS' : 'WORKER_STALE_STARTING_OR_DEGRADED' };
  } catch { return { ready: false, status: 'unverified', heartbeatAgeMs: null, lastCompletedAt: null, reason: 'WORKER_HEARTBEAT_UNAVAILABLE' }; }
}
/** Infrastructure ONLY: no venue/feed/model/billing/store/customer-permission probe.
 * A healthy LOCAL profile may be ready infrastructure; its scope is never relabeled hosted. */
export async function infrastructureReadiness() {
  const mode = executionEnvironment(process.env), actual = await databaseReadiness();
  const database = { ...actual, ready: actual.connected && actual.migrations.verified, hosted: actual.scope === 'deployed', reason: actual.connected && actual.migrations.verified ? actual.scope === 'local' ? 'HEALTHY_LOCAL_INFRASTRUCTURE_NOT_HOSTED' : 'IMMUTABLE_HISTORY_MATCHES' : actual.reason };
  let worker: Awaited<ReturnType<typeof workerReadiness>>;
  try { worker = await workerReadiness(nodeFinancialDatabase(), mode); }
  catch { worker = { ready: false, status: 'unverified', heartbeatAgeMs: null, lastCompletedAt: null, reason: 'WORKER_HEARTBEAT_UNAVAILABLE' }; }
  return { scope: 'infrastructure-only' as const, executionEnv: mode, ready: database.ready && worker.ready,
    database, worker, capabilitiesUrl: '/api/health/capabilities', financialClearance: false as const,
    optionalFeedsAffectReadiness: false as const, checkedAt: new Date().toISOString() };
}
