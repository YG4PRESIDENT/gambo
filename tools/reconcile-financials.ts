import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { executionEnvironment } from '@gambo/core/execution-env';
import { recoverFuelPurchases } from '../src/lib/server/fuel/runtime';
import { nodeFinancialDatabase } from '../src/lib/server/trading/runtime';
import { runNodeFinancialRecovery } from '../src/lib/server/operations/worker';
import { reconcileFinancialLedger } from '../src/lib/server/accounting/ledger';
import { publishLiveSquadReceipts } from '../src/lib/server/squads/live';
import { refreshLiveSquadMarks } from '../src/lib/server/squads/marks';
import { runMessagingRecovery } from '../src/lib/server/messaging/runtime';
import { recoverWalletProvisioning } from '../src/lib/server/accounts/provisioning';
import { recoverConversionRefresh } from '../src/lib/server/funding/wrap-recovery';
// Money recovery remains observation-only. Social messaging has its own durable,
// explicitly enabled delivery gate; it never signs/prepares/resubmits money.
async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--watch')) throw new Error('Only --watch is supported');
  if (process.env.GAMBO_RECONCILIATION_ENABLED !== 'true') {
    console.log(JSON.stringify({ enabled: false, buyInspected: 0, sellInspected: 0, walletInspected: 0 })); return;
  }
  const watch = args.includes('--watch'), stop = new AbortController(), db = nodeFinancialDatabase(), id = randomUUID(), mode = executionEnvironment(process.env);
  process.once('SIGINT', () => stop.abort()); process.once('SIGTERM', () => stop.abort());
  const pulse = async (status: string) => { const r = await db.rpc('gambo_worker_heartbeat', { p_id: id, p_env: mode, p_status: status }).abortSignal(AbortSignal.timeout(8000)); if (r.error || r.data !== true) throw new Error('Worker heartbeat unavailable.'); };
  let health = 'starting'; await pulse(health);
  // Heartbeat advances liveness, NOT last_completed_at. Only a real successful tick does that.
  const timer = setInterval(() => void pulse(health === 'ok' ? 'ticking' : health).catch(() => undefined), 15000);
  let marksBusy = false;
  const marks = async () => { if (mode !== 'live' || marksBusy || stop.signal.aborted) return; marksBusy = true; try { await refreshLiveSquadMarks(db); } finally { marksBusy = false; } };
  const markTimer = setInterval(() => void marks().catch(() => undefined), 10000);
  let chatBusy=false;
  const chat=async()=>{if(chatBusy||stop.signal.aborted)return;chatBusy=true;try{return await runMessagingRecovery(db);}finally{chatBusy=false;}};
  const chatTimer=watch?setInterval(()=>void chat().catch(()=>console.error(JSON.stringify({code:'CHAT_RECOVERY_UNCONFIRMED',financialAuthority:false}))),5000):undefined;
  try { do {
    try {
      health = 'ticking'; await pulse(health); const result = await runNodeFinancialRecovery(db, { enabled: true, limit: 5 });
      const conversionRefreshInspected = mode === 'live' ? await recoverConversionRefresh(db) : 0;
      const setupInspected = mode === 'live' ? await recoverWalletProvisioning(db) : 0;
      const fuelInspected = mode === 'live' ? await recoverFuelPurchases(db) : 0;
      const ledgerInspected = mode === 'live' ? await reconcileFinancialLedger(db) : 0;
      const squadInspected = mode === 'live' ? await publishLiveSquadReceipts(db) : 0;
      await marks();
      const chatInspected=await chat().catch(()=>({inbox:0,outbound:0,unconfirmed:true}));
      health = 'ok'; await pulse(health); console.log(JSON.stringify({ ...result, setupInspected, conversionRefreshInspected, fuelInspected, ledgerInspected, squadInspected, chatInspected }));
    } catch { health = 'degraded'; await pulse(health).catch(() => undefined); console.error(JSON.stringify({ code: 'RECOVERY_TICK_UNCONFIRMED', mayResubmit: false })); if (!watch) process.exitCode = 1; }
    if (watch && !stop.signal.aborted) try { await setTimeout(30000, undefined, { signal: stop.signal }); } catch { /* drain original bounded reads */ }
  } while (watch && !stop.signal.aborted); }
  finally { clearInterval(timer); clearInterval(markTimer); clearInterval(chatTimer); await pulse('stopped').catch(() => undefined); }
}
void main().catch(() => { console.error(JSON.stringify({ code: 'RECOVERY_START_UNCONFIRMED', mayResubmit: false })); process.exitCode = 1; });
