import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {encodeAbiParameters,erc20Abi,erc1155Abi} from 'viem';
import {migrationManifest} from '../tools/lib/migrations.mjs';
import {canonicalFixture,historyWallet,historyHash,encodeEventTopics} from './solo-history-fixtures';
import {canonicalHistoryFills,canonicalHistoryFill,type HistoryLog} from '../src/lib/server/accounting/history-receipts';
import {observedRedemptionEvents,positionRedeemedAbi} from '../src/lib/server/accounting/history-redemptions';
import {readGlobalHistoryStatus} from '../src/lib/server/portfolio/history-sdk';
import {projectCanonicalHistory,indexedCyclesComplete} from '../src/lib/server/portfolio/history-sync';
import {coherentIndexedCoverage,historyCoverage,historyStreams} from '../packages/core/src/wallet-history';
import {inventoryTransfers,type InventoryTransfer} from '../packages/core/src/canonical-inventory';
import {walletSetupRequirements} from '../src/lib/server/accounts/wallet';
import {production} from '@polymarket/client';
const hex=(n:number|string)=>`0x${BigInt(n).toString(16)}`;
function transfers(input:ReturnType<typeof canonicalFixture>):InventoryTransfer[]{
 const c=walletSetupRequirements().contracts;
 return input.logs.filter(l=>l.address.toLowerCase()===c.positionManager.toLowerCase()).flatMap(l=>inventoryTransfers({...l,removed:false,blockNumber:hex(input.blockNumber),blockHash:input.blockHash,
  transactionHash:input.transactionHash,transactionIndex:hex(input.transactionIndex),logIndex:hex(l.logIndex!)},input.wallet));
}
function multiFixture(){const a=canonicalFixture(),b=canonicalFixture();return {...a,logs:[...a.logs,...b.logs.map(l=>({...l,logIndex:l.logIndex!+3}))]};}

test('offline multi-maker fills in one TX reconcile all logs/assets and canonical fees, never an arbitrary first fill',()=>{
 const input=multiFixture(),events=canonicalHistoryFills(input);assert.equal(events.length,2);assert.deepEqual(events.map(e=>e.logIndex),[3,6]);assert.deepEqual(events.map(e=>e.cashUnits),['8','8']);
 assert.throws(()=>canonicalHistoryFill(input),/Single-event/);
 const projection=projectCanonicalHistory(events,transfers(input));assert.equal(projection.unexplainedCanonicalEvents,0);
 assert.equal([...projection.lots.values()][0]!.reduce((s,l)=>s+BigInt(l.basisUnits!),0n),16n);
 const different=(2n<<248n)+77n,c=walletSetupRequirements().contracts,logs=input.logs.map(l=>l.logIndex===5?{...l,data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[different,3n])}:l.logIndex===6?{...l,data:encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],[0,different,7n,3n,1n,`0x${'0'.repeat(64)}`,`0x${'0'.repeat(64)}`])}:l);
 const assets=canonicalHistoryFills({...input,logs});assert.equal(new Set(assets.map(e=>e.inventoryAsset)).size,2);assert.ok(assets.every(e=>e.contract===c.positionManager.toLowerCase()));
 const bad={...input,logs:input.logs.filter(l=>l.logIndex!==5)};assert.throws(()=>canonicalHistoryFills(bad),/deltas differ/);
});

test('actual global status schema establishes a fixed indexed lower bound only for coherent six completed cycles; bounded HTTPS parser',async()=>{
 const recorded={data:{computed_at:'2026-10-30T08:20:26Z',age_seconds:16,serving:{lag_seconds:1},ingestion:{network:'polygon',chain_id:137,min_synced_block:96428645,max_synced_block:96428646}}};
 const observedAt=Date.parse(recorded.data.computed_at)+16000,target={number:'96428645',hash:`0x${'b'.repeat(64)}`,timestamp:Date.parse(recorded.data.computed_at)/1000-2,inventoryEpoch:0};
 const status=await readGlobalHistoryStatus(async(input,init)=>{assert.equal(input,'https://data-api.polymarket.com/v2/status');assert.equal(init?.redirect,'error');return Response.json(recorded);});
 assert.equal(coherentIndexedCoverage(status,target,observedAt),true);
 for(const t of [{...target,number:'96428646'},{...target,timestamp:target.timestamp+3}])assert.equal(coherentIndexedCoverage(status,t,observedAt),false);
 assert.equal(coherentIndexedCoverage(status,target,observedAt+100000),false);
 const streams=historyStreams.map(stream=>({stream,epoch:0,exhausted:true,capped:false,conflict:false}));
 const cycles=historyStreams.map(stream=>({stream,epoch:0,target,status:{response:status,observedAt},started_at:new Date(observedAt+1).toISOString(),completed_at:new Date(observedAt+10).toISOString()}));
 assert.equal(indexedCyclesComplete(streams,cycles,0),true);
 const coverage=historyCoverage({feeds:streams,canonicalBlock:target.number,verifiedStart:true,contiguousTransfers:true,balanceReconciled:true,unresolvedEvents:0,indexerCaughtUp:indexedCyclesComplete(streams,cycles,0)});assert.equal(coverage.state,'complete');
 assert.equal(indexedCyclesComplete(streams,cycles.slice(1),0),false);assert.equal(indexedCyclesComplete(streams,cycles,1),false);
 assert.equal(indexedCyclesComplete(streams.map((s,i)=>i? s:{...s,capped:true}),cycles,0),false);
 assert.equal(indexedCyclesComplete(streams,cycles.map((c,i)=>i?c:{...c,target:{...target,hash:`0x${'c'.repeat(64)}`}}),0),false);
 await assert.rejects(readGlobalHistoryStatus(async()=>new Response('x'.repeat(65537))),/oversized/);
});

test('canonical transfer holdings retain null opening basis; fee-inclusive fractional exits conserve final remainder and expose realized P&L',()=>{
 const input=canonicalFixture(),buy=canonicalHistoryFill(input),raw=transfers(input),gift={...raw[0]!,id:'gift',transactionHash:`0x${'c'.repeat(64)}`,blockNumber:'99'};
 const unknown=projectCanonicalHistory([], [gift]);assert.equal(unknown.lots.get(gift.asset)![0]!.basisUnits,null);
 const sell=(units:string,blockNumber:string,logIndex:number)=>({...buy,id:`sell-${blockNumber}`,side:'SELL' as const,units,cashUnits:'4',blockNumber,logIndex,transactionHash:`0x${blockNumber.padStart(64,'0')}`});
 const exits=[sell('1','101',3),sell('1','102',3),sell('1','103',3)];
 const out=exits.map(e=>({...raw[0]!,id:e.id,blockNumber:e.blockNumber,logIndex:String(e.logIndex),delta:'-1',units:'1',transactionHash:e.transactionHash}));
 const p=projectCanonicalHistory([buy,...exits],[...raw,...out]);assert.deepEqual(p.exits.map(e=>e.basisUnits),['2','3','3']);assert.deepEqual(p.exits.map(e=>e.realizedPnlUnits),['2','1','1']);assert.equal(p.lots.get(buy.inventoryAsset)!.length,0);
});

function redemptionFixture(){
 const input=canonicalFixture(),c=walletSetupRequirements().contracts,module=(production as unknown as {contracts:{combinatorialModule:`0x${string}`}}).contracts.combinatorialModule,
  wallet=historyWallet as `0x${string}`,router=c.router as `0x${string}`,zero=`0x${'0'.repeat(40)}` as `0x${string}`,id=(3n<<248n)+1n;
 const position=(from:`0x${string}`,to:`0x${string}`,logIndex:number):HistoryLog=>({address:c.positionManager,logIndex,topics:encodeEventTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:router,from,to}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[id,3n])});
 const logs:HistoryLog[]=[position(wallet,module,1),position(module,zero,2),{address:c.collateralToken,logIndex:3,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:zero,to:wallet}}),data:encodeAbiParameters([{type:'uint256'}],[2n])},
  {address:module,logIndex:4,topics:encodeEventTopics({abi:positionRedeemedAbi,eventName:'PositionRedeemed',args:{initiator:router,positionId:id,recipient:wallet}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[3n,2n])}];
 return {...input,logs};
}
test('external redemption is an observation, not a fabricated review; exact module movement + burn + collateral mint only',()=>{
 const input=redemptionFixture(),events=observedRedemptionEvents(input);assert.equal(events.length,1);assert.equal(events[0]!.side,'REDEEM');assert.equal(events[0]!.cashUnits,'2');
 assert.throws(()=>observedRedemptionEvents({...input,logs:input.logs.filter(l=>l.logIndex!==2)}),/evidence missing/);
 const unrelated={...input.logs[2]!,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:'0x3333333333333333333333333333333333333333',to:historyWallet}})};
 assert.throws(()=>observedRedemptionEvents({...input,logs:input.logs.map(l=>l.logIndex===3?unrelated:l)}),/evidence missing/);
 // Unrelated incoming cash is not included in the exact payout attribution.
 assert.equal(observedRedemptionEvents({...input,logs:[...input.logs,{...unrelated,logIndex:5}]})[0]!.cashUnits,'2');
});

test('all33 compose: atomic multi-event import, exact same-TX overlap, idempotence/reorg immutability, six durable cycles and ordinary-role denial',async()=>{
 const db=new PGlite();try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  const manifest=await migrationManifest();assert.equal(manifest.length,33);for(const m of manifest)await db.exec(m.sql);
  const owner=crypto.randomUUID(),wallet=crypto.randomUUID(),other=crypto.randomUUID();
  await db.query('insert into gambo_users(id,privy_did)values($1,$2),($3,$4)',[owner,'did:privy:complete-history',other,'did:privy:foreign-complete-history']);
  await db.query('insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address)values($1,$2,137,$3,$3)',[wallet,owner,historyWallet]);
  const events=canonicalHistoryFills(multiFixture());
  await db.query('insert into gambo_history_receipts(owner_id,wallet_id,transaction_hash)values($1,$2,$3)',[owner,wallet,historyHash]);
  // Only the first exact canonical original exists; same TX's second fill must
  // remain an independent canonical import even when its economics are equal.
  const original=events[0]!;
  await db.query("insert into ledger_entries(event_key,owner_id,wallet_id,source_kind,source_operation,source_item,phase,purpose,postings,evidence)values('local',$1,$2,'BUY',$3,$4,'CONFIRMED','BUY',$5::jsonb,$6::jsonb)",[owner,wallet,crypto.randomUUID(),`137:${historyHash}:3`,JSON.stringify(original.postings),JSON.stringify({transactionHash:historyHash})]);
  await db.exec('set role service_role');
  const lease=async()=> (await db.query<{v:{lease:string}}>('select gambo_claim_history_receipt($1,$2) v',[owner,wallet])).rows[0]!.v.lease;
  const save=(l:string,e:unknown)=>db.query<{v:string}>('select gambo_apply_history_receipt_events($1,$2,$3,$4,$5::jsonb,null) v',[owner,wallet,historyHash,l,JSON.stringify(e)]);
  const l=await lease();await assert.rejects(save(l,[events[0],{...events[1],units:'9'}]),/economics differ/);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_events')).rows[0]!.n,0);
  await save(l,events);await assert.rejects(save(l,events),/Stale/);
  const rows=await db.query<{original_event_key:string|null}>('select original_event_key from gambo_unified_history order by event_id');
  assert.equal(rows.rows.length,2);assert.deepEqual(rows.rows.map(r=>r.original_event_key),['local',null]);
  assert.equal((await db.query<{status:string}>('select status from gambo_history_receipts')).rows[0]!.status,'canonical');
  await db.exec('reset role');await db.query("update gambo_history_receipts set checked_at=now()-interval '6 minutes'");await db.exec('set role service_role');await save(await lease(),events);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_events')).rows[0]!.n,2);
  await db.exec('reset role');await db.query("update gambo_history_receipts set checked_at=now()-interval '6 minutes'");await db.exec('set role service_role');
  assert.equal((await save(await lease(),events.map(e=>({...e,blockHash:`0x${'d'.repeat(64)}`})))).rows[0]!.v,'reorg');
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_unified_history where provenance=\'canonical_receipt\'')).rows[0]!.n,0);
  await assert.rejects(db.exec('delete from gambo_history_receipt_batches'),/permission denied/);
  // Six durable cycles share one fixed target and status proof.
  const computed=Math.floor(Date.now()/1000)-2,target={number:'100',hash:`0x${'b'.repeat(64)}`,timestamp:computed-1,inventoryEpoch:0},response={data:{computed_at:new Date(computed*1000).toISOString(),age_seconds:2,serving:{lag_seconds:1},ingestion:{network:'polygon',chain_id:137,min_synced_block:100,max_synced_block:101}}};
  const proof={response,observedAt:Date.now()};
  for(let i=0;i<6;i++){const claim=(await db.query<{v:{stream:string;lease:string;cursor:string|null}}>('select gambo_claim_complete_history_page($1,$2,$3::jsonb,$4::jsonb) v',[owner,wallet,JSON.stringify(target),JSON.stringify(proof)])).rows[0]!.v;
   await db.query('select gambo_apply_history_page($1,$2,$3,$4,$5,null,true,false,\'[]\')',[owner,wallet,claim.stream,claim.lease,claim.cursor]);}
  const streams=await db.query<Parameters<typeof indexedCyclesComplete>[0][number]>('select stream,epoch::int,exhausted,capped,conflict from gambo_history_streams'),cycles=await db.query<Parameters<typeof indexedCyclesComplete>[1][number]>('select stream,epoch::int,target,status,started_at::text,completed_at::text from gambo_history_cycles');
  assert.equal(indexedCyclesComplete(streams.rows,cycles.rows,0),true);
  assert.equal(indexedCyclesComplete(streams.rows,cycles.rows,0,{number:'101',hash:target.hash}),false);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_cycle_pages')).rows[0]!.n,6);
  // Enrollment uses the current scanner epoch even when all Data API streams
  // have hit a cap. Old evidence is retained, not enrolled as current truth.
  await db.exec('reset role');
  const oldHash=`0x${'e'.repeat(64)}`,offlineHash=`0x${'f'.repeat(64)}`;
  await db.query('insert into gambo_canonical_inventory(owner_id,wallet_id,state)values($1,$2,\'{"epoch":1}\')',[owner,wallet]);
  for(const [epoch,hash] of [[0,oldHash],[1,offlineHash]] as const)await db.query('insert into gambo_canonical_inventory_transfers(owner_id,wallet_id,epoch,event_id,payload)values($1,$2,$3,$4,$5::jsonb)',[owner,wallet,epoch,`event-${epoch}`,JSON.stringify({...transfers(canonicalFixture())[0],transactionHash:hash})]);
  await db.exec('update gambo_history_streams set capped=true;set role service_role');
  await db.query('select gambo_enroll_canonical_history($1,$2)',[owner,wallet]);
  const hashes=(await db.query<{transaction_hash:string}>('select transaction_hash from gambo_history_receipts')).rows.map(r=>r.transaction_hash);
  assert.ok(hashes.includes(offlineHash));assert.ok(!hashes.includes(oldHash));
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_transfers')).rows[0]!.n,2);
  await assert.rejects(db.query('select gambo_enroll_canonical_history($1,$2)',[other,wallet]),/Personal wallet/);
  await db.exec('reset role');
  const redemptionHash=`0x${'9'.repeat(64)}`,redemptionLease=crypto.randomUUID(),redeemed=observedRedemptionEvents({...redemptionFixture(),transactionHash:redemptionHash});
  assert.equal(redeemed[0]!.orderHash,null);
  await db.query("insert into gambo_history_receipts(owner_id,wallet_id,transaction_hash,lease,lease_until)values($1,$2,$3,$4,now()+interval '30 seconds')",[owner,wallet,redemptionHash,redemptionLease]);
  await db.exec('set role service_role');
  await db.query('select gambo_apply_history_receipt_events($1,$2,$3,$4,$5::jsonb,null)',[owner,wallet,redemptionHash,redemptionLease,JSON.stringify(redeemed)]);
  assert.equal((await db.query<{side:string}>('select side from gambo_history_events where transaction_hash=$1',[redemptionHash])).rows[0]!.side,'REDEEM');
  await db.exec('reset role;set role authenticated');
  for(const sql of ['select * from gambo_unified_history','select * from gambo_history_cycles','select * from gambo_history_receipt_batches','select * from gambo_history_cycle_pages','select * from gambo_history_targets'])await assert.rejects(db.exec(sql),/permission denied/);
  await assert.rejects(db.query('select gambo_apply_history_receipt_events($1,$2,$3,$4,$5::jsonb,null)',[owner,wallet,historyHash,crypto.randomUUID(),JSON.stringify(events)]),/permission denied/);
  await assert.rejects(db.query('select gambo_enroll_canonical_history($1,$2)',[owner,wallet]),/permission denied/);
  await assert.rejects(db.query('select gambo_claim_complete_history_page($1,$2,null,null)',[owner,wallet]),/permission denied/);
 }finally{await db.close();}
});
