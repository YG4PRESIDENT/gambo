// Credential-independent fixtures only: no network, provider/customer acceptance,
// customer key, or fake completion assertion. All SQL is actually applied.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {migrationManifest} from '../tools/lib/migrations.mjs';
import {historyCandidate,historyCoverage,historyStreams} from '../packages/core/src/wallet-history';
import {readHistoryPage} from '../src/lib/server/portfolio/history-sdk';
import {canonicalHistoryFill} from '../src/lib/server/accounting/history-receipts';
import {canonicalFixture,historyWallet,historyHash} from './solo-history-fixtures';

test('pinned SDK actually requests full v2 maker+dust trades and resumes the exact opaque cursor on recorded transport',async()=>{
 const seen:URL[]=[];
 const transport:typeof fetch=async(input,init)=>{
  const request=new Request(input,init),url=new URL(request.url);seen.push(url);
  assert.equal(request.method,'GET');assert.equal(url.origin,'https://data-api.polymarket.com');assert.equal(url.pathname,'/v2/trades');
  assert.equal(url.searchParams.get('user'),historyWallet);assert.equal(url.searchParams.get('taker_only'),'false');assert.equal(url.searchParams.get('filter_amount'),'0');
  const data=seen.length===1?[{proxy_wallet:historyWallet,side:'BUY',token_id:'77',condition_id:`0x${'1'.repeat(64)}`,size:'0.000003',price:'0.4',timestamp:1800000000,transaction_hash:historyHash,
   title:'',slug:'',icon:'',event_slug:'',outcome:'',outcome_index:999,name:'',pseudonym:'',bio:'',profile_image:'',profile_image_optimized:''}]:[];
  return Response.json({data,pagination:{limit:100,offset:0,has_more:seen.length===1,next_cursor:seen.length===1?'recorded-next':null}});
 };
 const first=await readHistoryPage('trades',historyWallet,null,transport);assert.equal(first.items.length,1);assert.equal(first.nextCursor,'recorded-next');assert.equal(first.exhausted,false);
 const second=await readHistoryPage('trades',historyWallet,first.nextCursor,transport);assert.equal(second.exhausted,true);assert.equal(seen[1]!.searchParams.get('cursor'),'recorded-next');
 const row=historyCandidate('trades',first.items[0],historyWallet);assert.equal(row.asset,'clob:77');assert.equal(row.timestamp,1800000000000);
 assert.throws(()=>historyCandidate('trades',first.items[0],'0x2222222222222222222222222222222222222222'),/Foreign/);
});

test('feed exhaustion, cap and lag cannot prove complete wallet history or zero opening basis',()=>{
 const input={feeds:historyStreams.map(()=>({exhausted:true,capped:false,conflict:false})),canonicalBlock:'100',verifiedStart:true,contiguousTransfers:true,balanceReconciled:true,unresolvedEvents:0,indexerCaughtUp:true};
 assert.equal(historyCoverage(input).state,'complete');
 for(const patch of [{verifiedStart:false},{contiguousTransfers:false},{balanceReconciled:false},{indexerCaughtUp:false},{unresolvedEvents:1},{canonicalBlock:null}])assert.equal(historyCoverage({...input,...patch}).state,'partial');
 assert.equal(historyCoverage({...input,feeds:[{exhausted:true,capped:true,conflict:false}]}).state,'partial');
 assert.equal(historyCoverage({...input,feeds:[]}).state,'partial');
});

test('all immutable migrations compose:  atomic owner-bound pagination, overlap/conflicts, canonical offline import/reorg, balanced SQL and original dedupe',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  const manifest=await migrationManifest();
  const baseline=manifest.filter(m=>m.name<='20261101120000_chat_delivery_capabilities.sql');assert.equal(baseline.length,26);
  for(const m of manifest)await db.exec(m.sql);
  const owner=crypto.randomUUID(),wallet=crypto.randomUUID(),other=crypto.randomUUID();
  await db.query('insert into gambo_users(id,privy_did)values($1,$2),($3,$4)',[owner,'did:privy:history-fixture',other,'did:privy:foreign-history-fixture']);
  await db.query('insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address)values($1,$2,137,$3,$3)',[wallet,owner,historyWallet]);
  await db.exec('set role service_role');
  type Claim={stream:string;cursor:string|null;lease:string};
  const claim=async()=> (await db.query<{v:Claim}>('select gambo_claim_history_page($1,$2) v',[owner,wallet])).rows[0]!.v;
  const apply=(c:Claim,rows:unknown[],next:string|null=null,exhausted=true)=>db.query('select gambo_apply_history_page($1,$2,$3,$4,$5,$6,$7,false,$8::jsonb)',[owner,wallet,c.stream,c.lease,c.cursor,next,exhausted,JSON.stringify(rows)]);
  await assert.rejects(db.query('select gambo_claim_history_page($1,$2)',[other,wallet]),/Personal wallet/);
  const first=await claim();assert.equal(first.stream,'activity');
  const hash=(n:number)=>`0x${n.toString(16).padStart(64,'0')}`;
  const row=(n:number)=>({key:`event-${n}`,asset:`clob:${n+1}`,transactionHash:n===0?historyHash:hash(n),timestamp:1800000000000,payload:{type:'TRADE',side:'BUY',assetId:String(n+1),amount:'0.000008'}});
  const hundred=Array.from({length:100},(_,n)=>row(n));
  await apply(first,hundred,'tie-cursor',false);
  await assert.rejects(apply(first,hundred,'tie-cursor',false),/Stale/);
  let resumed=await claim();while(resumed.stream!=='activity'){await apply(resumed,[]);resumed=await claim();}
  assert.equal(resumed.cursor,'tie-cursor');
  await apply(resumed,[row(99),row(100)]);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_discoveries')).rows[0]!.n,101);
  const candidates=await db.query<{asset:string}>('select * from gambo_history_inventory_candidates($1,$2)',[owner,wallet]);assert.equal(candidates.rows.length,20);
  const balances=candidates.rows.map(r=>({asset:r.asset,units:'1'}));
  await db.query('select gambo_record_history_balances($1,$2,$3,$4,$5::jsonb)',[owner,wallet,'100',`0x${'b'.repeat(64)}`,JSON.stringify(balances)]);
  const next=await db.query<{asset:string}>('select * from gambo_history_inventory_candidates($1,$2)',[owner,wallet]);assert.equal(next.rows.some(r=>balances.some(b=>b.asset===r.asset)),false);
  // A canonical receipt fixture is not a provider receipt or customer acceptance.
  const event=canonicalHistoryFill(canonicalFixture());
  await db.exec('reset role');
  await db.query('update gambo_history_receipts set checked_at=now() where transaction_hash<>$1',[historyHash]);
  await db.exec('set role service_role');
  const receipt=async()=> (await db.query<{v:{lease:string}}>('select gambo_claim_history_receipt($1,$2) v',[owner,wallet])).rows[0]!.v;
  const rc=await receipt();assert.ok(rc?.lease);
  assert.equal((await db.query<{v:unknown}>('select gambo_claim_history_receipt($1,$2) v',[owner,wallet])).rows[0]!.v,null);
  const save=(lease:string,e:unknown)=>db.query('select gambo_apply_history_receipt($1,$2,$3,$4,$5::jsonb,null)',[owner,wallet,historyHash,lease,JSON.stringify(e)]);
  await save(rc.lease,event);
  await assert.rejects(save(rc.lease,event),/Stale/);
  const imported=(await db.query<{postings:unknown;original_event_key:string|null}>('select postings,original_event_key from gambo_history_events')).rows[0]!;
  assert.equal(imported.original_event_key,null);assert.equal((await db.query<{v:boolean}>('select gambo_balanced_postings($1::jsonb) v',[JSON.stringify(imported.postings)])).rows[0]!.v,true);
  // Late original recovery must supersede imported projection, not duplicate it.
  await db.exec('reset role');
  await db.query("insert into ledger_entries(event_key,owner_id,wallet_id,source_kind,source_operation,source_item,phase,purpose,postings,evidence)values('original-late',$1,$2,'BUY',$3,'137:'||$6||':3','CONFIRMED','BUY',$4::jsonb,$5::jsonb)",[owner,wallet,crypto.randomUUID(),JSON.stringify(event.postings),JSON.stringify({transactionHash:historyHash}),historyHash]);
  assert.equal((await db.query<{status:string}>('select status from gambo_history_receipts where transaction_hash=$1',[historyHash])).rows[0]!.status,'linked_original');
  await db.query("update gambo_history_receipts set checked_at=now()-interval '6 minutes' where transaction_hash=$1",[historyHash]);
  await db.exec('set role service_role');
  const recheck=await receipt();await save(recheck.lease,{...event,blockHash:`0x${'c'.repeat(64)}`});
  assert.equal((await db.query<{status:string}>('select status from gambo_history_receipts where transaction_hash=$1',[historyHash])).rows[0]!.status,'reorg');
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_events')).rows[0]!.n,1);
  await assert.rejects(db.exec("update gambo_history_events set side='SELL'"),/permission denied/);
  // Resume a new epoch explicitly, and conflicting immutable discovery stops it.
  await db.exec('reset role');await db.query("update gambo_history_streams set updated_at=now()-interval '2 minutes',pages=0 where stream='activity'");await db.exec('set role service_role');
  let conflict=await claim();while(conflict.stream!=='activity'){await apply(conflict,[]);conflict=await claim();}
  await apply(conflict,[{...row(0),payload:{amount:'999'}}]);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_conflicts')).rows[0]!.n,1);
  assert.equal((await db.query<{conflict:boolean}>("select conflict from gambo_history_streams where stream='activity'")).rows[0]!.conflict,true);
  await db.exec('reset role;set role authenticated');await assert.rejects(db.query('select gambo_claim_history_page($1,$2)',[owner,wallet]),/permission denied/);
 }finally{await db.close();}
});
