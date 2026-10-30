import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import type {SupabaseClient} from '@supabase/supabase-js';
import {readWalletHistoryDiagnostics} from '../src/lib/server/portfolio/history-sync';
import {readOwnedHistoryPage,historyQuerySchema} from '../src/lib/server/portfolio/history-page';
import {encodeAbiParameters,encodeEventTopics,decodeFunctionData,erc20Abi,erc1155Abi,type Hex} from 'viem';
import {migrationManifest} from '../tools/lib/migrations.mjs';
import {INVENTORY_CONTRACTS,inventoryStateSchema,type InventoryState} from '@gambo/core/canonical-inventory';
import {advanceCanonicalInventory,type InventoryRPC} from '../src/lib/server/portfolio/chain-inventory';

test('canonical funding/transfer custody is immutable and balanced without inventing trade basis, including a 300-position receipt',async()=>{
 const db=new PGlite(),owner=crypto.randomUUID(),walletId=crypto.randomUUID();
 const wallet='0x1111111111111111111111111111111111111111',external='0x2222222222222222222222222222222222222222',c=INVENTORY_CONTRACTS;
 const h=(n:number)=>`0x${n.toString(16).padStart(64,'0')}`;
 const block=(n:number)=>({number:`0x${n.toString(16)}`,hash:h(1000+n),parentHash:h(999+n)});
 const topics=(input:Parameters<typeof encodeEventTopics>[0])=>encodeEventTopics(input).map(t=>{if(typeof t!=='string')throw new Error('Exact topic required');return t;});
 const logs=[
  {address:c[2].address,blockNumber:'0x1',blockHash:block(1).hash,transactionHash:h(1),transactionIndex:'0x0',logIndex:'0x0',removed:false,
   topics:topics({abi:erc20Abi,eventName:'Transfer',args:{from:external,to:wallet}}),data:encodeAbiParameters([{type:'uint256'}],[12345n])},
  {address:c[3].address,blockNumber:'0x2',blockHash:block(2).hash,transactionHash:h(2),transactionIndex:'0x0',logIndex:'0x0',removed:false,
   topics:topics({abi:erc1155Abi,eventName:'TransferBatch',args:{operator:external,from:external,to:wallet}}),data:encodeAbiParameters([{type:'uint256[]'},{type:'uint256[]'}],[Array.from({length:300},(_,i)=>BigInt(i+1)),Array<bigint>(300).fill(1n)])},
 ];
 const rpc:InventoryRPC=async(method,params)=>{
  if(method==='eth_chainId')return '0x89';
  if(method==='eth_getBlockByNumber')return block(params[0]==='finalized'?2:Number(BigInt(String(params[0]))));
  if(method==='eth_getLogs'){const f=params[0] as {address:string;fromBlock:string;toBlock:string;topics:(string|null)[]};return logs.filter(l=>l.address===f.address&&BigInt(l.blockNumber)>=BigInt(f.fromBlock)&&BigInt(l.blockNumber)<=BigInt(f.toBlock)&&f.topics.every((t,i)=>t===null||t===l.topics[i]));}
  if(method==='eth_getTransactionReceipt'){const l=logs.find(l=>l.transactionHash===params[0]);assert.ok(l);return {...l,status:'0x1',logs:[l]};}
  if(method==='eth_call'){const call=params[0] as {to:string;data:Hex};if(call.to===c[3].address){const d=decodeFunctionData({abi:erc1155Abi,data:call.data});assert.equal(d.functionName,'balanceOf');return encodeAbiParameters([{type:'uint256'}],[1n]);}return encodeAbiParameters([{type:'uint256'}],[call.to===c[2].address?12345n:0n]);}
  throw new Error(`Unrecorded read ${method}`);
 };
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  for(const m of await migrationManifest())await db.exec(m.sql);
  await db.query('insert into gambo_users(id,privy_did) values($1,$2)',[owner,'did:privy:custodyfixture']);
  await db.query('insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address) values($1,$2,137,$3,$3)',[walletId,owner,wallet]);
  await db.exec('set role service_role');let state:InventoryState|null=null;
  for(let i=0;i<100;i++){
   const claim=(await db.query<{v:{lease:string;revision:number;state:unknown}}>('select gambo_claim_canonical_inventory($1,$2) v',[owner,walletId])).rows[0]!.v;
   const result=await advanceCanonicalInventory(claim.state===null?null:inventoryStateSchema.parse(claim.state),{ownerId:owner,walletId,wallet},rpc);
   await db.query('select gambo_apply_canonical_inventory($1,$2,$3,$4,$5,$6,$7,$8)',[owner,walletId,claim.lease,claim.revision,JSON.stringify(result.state),JSON.stringify(result.transfers),result.range?JSON.stringify(result.range):null,result.invalidated]);
   state=result.state;if(state.phase==='complete')break;
  }
  assert.equal(state?.phase,'complete');
  await db.query('select gambo_enroll_canonical_history($1,$2)',[owner,walletId]);
  for(let i=0;i<2;i++){
   const claim=(await db.query<{v:{transaction_hash:string;lease:string}}>('select gambo_claim_history_receipt($1,$2) v',[owner,walletId])).rows[0]!.v;
   const rows=(await db.query<{payload:{id:string;blockNumber:string;blockHash:string}}>("select payload from gambo_canonical_inventory_transfers where owner_id=$1 and wallet_id=$2 and epoch=0 and payload->>'transactionHash'=$3",[owner,walletId,claim.transaction_hash])).rows.map(r=>r.payload);
   assert.ok(rows.length);const ids=rows.map(r=>r.id),first=rows[0]!;
   await assert.rejects(db.query('select gambo_confirm_history_transfer($1,$2,$3,$4,$5,$6,$7)',[owner,walletId,claim.transaction_hash,claim.lease,first.blockNumber,first.blockHash,JSON.stringify([...ids,'forged'])]),/Complete current-epoch/);
   const result=await db.query<{v:boolean}>('select gambo_confirm_history_transfer($1,$2,$3,$4,$5,$6,$7) v',[owner,walletId,claim.transaction_hash,claim.lease,first.blockNumber,first.blockHash,JSON.stringify(ids)]);assert.equal(result.rows[0]!.v,true);
  }
  assert.equal((await db.query<{n:number}>("select count(*)::int n from gambo_history_receipts where status='canonical_transfer'")).rows[0]!.n,2);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_history_transfer_receipts where not gambo_balanced_transfer_postings(postings)')).rows[0]!.n,0);
  const actual=await db.query<{delta:string}>("select sum((p->>'delta')::numeric)::text delta from gambo_history_transfer_receipts t cross join lateral jsonb_array_elements(t.postings) p where p->>'account'='user_asset_available' and p->>'asset'=$1",[`erc20:137:${c[2].address}`]);assert.equal(actual.rows[0]!.delta,'12345');
  assert.ok((await db.query<{n:number}>('select max(jsonb_array_length(postings))::int n from gambo_history_transfer_receipts')).rows[0]!.n>256,'a bulk transfer does not strand custody classification');
  assert.equal((await db.query('select * from gambo_history_events')).rows.length,0,'plain custody is not a fabricated buy or redemption');
  assert.equal((await db.query('select * from gambo_position_lots')).rows.length,0,'unknown transfer opening basis is not zero-cost purchase inventory');
  const computed=Math.floor(Date.now()/1000)-2,target={number:'2',hash:block(2).hash,timestamp:computed-1,inventoryEpoch:0};
  const proof={response:{data:{computed_at:new Date(computed*1000).toISOString(),age_seconds:2,serving:{lag_seconds:1},ingestion:{network:'polygon',chain_id:137,min_synced_block:2,max_synced_block:3}}},observedAt:Date.now()};
  for(let i=0;i<6;i++){const claim=(await db.query<{v:{stream:string;lease:string;cursor:string|null}}>('select gambo_claim_complete_history_page($1,$2,$3,$4) v',[owner,walletId,JSON.stringify(target),JSON.stringify(proof)])).rows[0]!.v;
   await db.query("select gambo_apply_history_page($1,$2,$3,$4,$5,null,true,false,'[]')",[owner,walletId,claim.stream,claim.lease,claim.cursor]);}
  const diagnostics=await readWalletHistoryDiagnostics(sqlReadAdapter(db),owner,walletId);
  assert.equal(diagnostics.state,'complete',JSON.stringify({reasons:diagnostics.reasons,cash:diagnostics.cashFlowReconciliation,indexer:diagnostics.indexerCaughtUp,truncated:diagnostics.receiptDiagnosticsTruncated,unresolved:diagnostics.unresolvedEvents,feeds:diagnostics.streams}));
  assert.equal(diagnostics.cashFlowReconciled,true);assert.ok(diagnostics.cashFlowReconciliation.every(c=>c.discrepancyUnits==='0'));
  assert.equal(diagnostics.financialBasisComplete,false,'complete custody/history never invents external opening cost');
  const seen=new Set<string>();let cursor:string|undefined;
  do{const page=await readOwnedHistoryPage(sqlReadAdapter(db),owner,walletId,{transferCursor:cursor,inventoryEpoch:'0'});
   assert.ok(page.canonicalTransfers.length<=100);assert.equal(page.doNotSumEconomicEventsAndTransfers,true);assert.equal(page.events.length,0);
   for(const row of page.canonicalTransfers){assert.ok(!seen.has(row.event_id));seen.add(row.event_id);assert.equal(row.payload.basisUnits,null);}
   cursor=page.nextTransferCursor??undefined;
  }while(cursor);
  assert.equal(seen.size,301,'paged history includes all NFT items plus incoming funding, not just imported trades');
  assert.throws(()=>historyQuerySchema.parse({transferCursor:'original'}),/original inventory epoch/);
  await assert.rejects(readOwnedHistoryPage(sqlReadAdapter(db),owner,walletId,{inventoryEpoch:'1'}),/Canonical history changed/);
  await assert.rejects(readOwnedHistoryPage(sqlReadAdapter(db),crypto.randomUUID(),walletId,{}),/Personal wallet not found/);
  const missing=await readWalletHistoryDiagnostics(sqlReadAdapter(db,true),owner,walletId);
  assert.equal(missing.cashFlowReconciled,false);assert.equal(missing.state,'partial','missing custody accounting cannot produce a complete flag');
  await assert.rejects(db.query("update gambo_history_transfer_receipts set postings='[]'"),/permission denied/);
  await db.exec('reset role;set role authenticated');await assert.rejects(db.query('select * from gambo_history_transfer_receipts'),/permission denied/);
 }finally{await db.close();}
});

// Query-shape adapter only: every diagnostic row/aggregate still comes from the
// actual composed SQL schema and current service-role privileges, not flags.
function sqlReadAdapter(db:PGlite,omitCustody=false):SupabaseClient {
 return {rpc:async(name:string,args:{p_owner:string;p_wallet:string})=>{assert.equal(name,'gambo_read_canonical_inventory');return {error:null,data:(await db.query<{v:unknown}>('select gambo_read_canonical_inventory($1,$2) v',[args.p_owner,args.p_wallet])).rows[0]!.v};},
  from(table:string){assert.match(table,/^[a-z_]+$/);let fields='*';const values:unknown[]=[],where:string[]=[],orders:string[]=[];let range:[number,number]|null=null;
   const column=(key:string)=>{assert.match(key,/^[a-z_]+$/);return `"${key}"`;};
   const query={select(s:string){assert.match(s,/^(\*|[a-z_,]+)$/);fields=s==='*'?'*':s.split(',').map(column).join(',');return query;},
    eq(key:string,value:unknown){values.push(value);where.push(`${column(key)}=$${values.length}`);return query;},
    gt(key:string,value:unknown){values.push(value);where.push(`${column(key)}>$${values.length}`);return query;},
    order(key:string,options?:{ascending?:boolean}){orders.push(`${column(key)} ${options?.ascending===false?'desc':'asc'}`);return query;},
    range(start:number,end:number){range=[start,end];return query;},
    limit(size:number){range=[0,size-1];return query;},
    then(resolve:(value:unknown)=>unknown,reject:(error:unknown)=>unknown){return (async()=>{const base=`from public."${table}"${where.length?' where '+where.join(' and '):''}`;
     const count=Number((await db.query<{n:number}>(`select count(*)::int n ${base}`,values)).rows[0]!.n);
     const result=await db.query(`select ${fields} ${base}${orders.length?' order by '+orders.join(','):''}${range?` offset ${range[0]} limit ${range[1]-range[0]+1}`:''}`,values);
     return omitCustody&&table==='gambo_history_transfer_receipts'?{error:null,data:[],count:0}:{error:null,data:JSON.parse(JSON.stringify(result.rows)),count};})().then(resolve,reject);}};
   return query;
  }} as unknown as SupabaseClient;
}
