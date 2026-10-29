import { setTimeout } from 'node:timers/promises';
import { executionEnvironment } from '@gambo/core/execution-env';
import { recoverFuelPurchases } from '../src/lib/server/fuel/runtime';
import { nodeFinancialDatabase } from '../src/lib/server/trading/runtime';
import { runNodeFinancialRecovery } from '../src/lib/server/operations/worker';
import { reconcileFinancialLedger } from '../src/lib/server/accounting/ledger';
import { publishLiveSquadReceipts } from '../src/lib/server/squads/live';

// Full Node 24 process, never an HTTP request poller or an execution retry queue.
// One finite tick by default. --watch is an explicitly launched read-only worker;
// no process is started by importing application code, installing or deploying.
async function main(){
const args=process.argv.slice(2);
if(args.some((arg)=>arg!=='--watch'))throw new Error('Only --watch is supported');
if(process.env.GAMBO_RECONCILIATION_ENABLED!=='true'){
  console.log(JSON.stringify({enabled:false,buyInspected:0,sellInspected:0,walletInspected:0}));
}else{
  const watch=args.includes('--watch'),stop=new AbortController(),db=nodeFinancialDatabase();
  process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort());
  do{
    try{const result=await runNodeFinancialRecovery(db,{enabled:true,limit:5});
      const fuelInspected=executionEnvironment(process.env)==='live'?await recoverFuelPurchases(db):0;
      const ledgerInspected=executionEnvironment(process.env)==='live'?await reconcileFinancialLedger(db):0;
      const squadInspected=executionEnvironment(process.env)==='live'?await publishLiveSquadReceipts(db):0;
      console.log(JSON.stringify({...result,fuelInspected,ledgerInspected,squadInspected}));}
    catch{console.error(JSON.stringify({code:'RECOVERY_TICK_UNCONFIRMED',mayResubmit:false}));if(!watch)process.exitCode=1;}
    if(watch&&!stop.signal.aborted)try{await setTimeout(30000,undefined,{signal:stop.signal});}catch{/* stop after bounded current reads */}
  }while(watch&&!stop.signal.aborted);
}
}
void main().catch(()=>{console.error(JSON.stringify({code:'RECOVERY_START_UNCONFIRMED',mayResubmit:false}));process.exitCode=1;});
