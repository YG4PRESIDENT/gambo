// Offline canonical RPC recordings and actually applied isolated SQL only.
// No env files, network, live keys, customer/provider acceptance or money actions.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {encodeAbiParameters,encodeEventTopics,decodeFunctionData,erc20Abi,erc1155Abi,type Hex} from 'viem';
import {migrationManifest} from '../tools/lib/migrations.mjs';
import {INVENTORY_CONTRACTS,inventoryCoverage,inventoryFilters,inventoryStateSchema,inventoryTransfers,newInventory,inventoryAssetKey,stageInventory,
 type InventoryState,type ChainBlock} from '../packages/core/src/canonical-inventory';
import {advanceCanonicalInventory,canonicalInventoryRPC,type InventoryRPC,type InventoryTick} from '../src/lib/server/portfolio/chain-inventory';

const wallet='0x1111111111111111111111111111111111111111',external='0x2222222222222222222222222222222222222222';
const owner='10000000-0000-4000-8000-000000000001',walletId='10000000-0000-4000-8000-000000000002';
const binding={ownerId:owner,walletId,wallet};
const h=(n:number)=>`0x${n.toString(16).padStart(64,'0')}`;
const q=(n:number)=>`0x${n.toString(16)}`;
const c=INVENTORY_CONTRACTS;
function recording(){
 let branch=0,mismatch=false,failedReceipt=false,removed=false,malformed=false,conflict=false,canonicalMismatch=false,reject=true;
 let emptyCap=false;
 const calls:{method:string;params:unknown[]}[]=[];
 const b=(n:number):ChainBlock=>({number:String(n),hash:h(n+1000+(branch&&n>=5?100:0)),parentHash:n?h(n-1+1000+(branch&&n-1>=5?100:0)):h(0)});
 const log=(contract:string,event:'Transfer'|'TransferSingle'|'TransferBatch',n:number,from:string,to:string,ids:bigint[],values:bigint[],tx:number)=>{
  const abi=event==='Transfer'?erc20Abi:erc1155Abi;
  const args=event==='Transfer'?{from,to,value:values[0]}:event==='TransferSingle'?{operator:external,from,to,id:ids[0],value:values[0]}:{operator:external,from,to,ids,values};
  const data=event==='Transfer'?encodeAbiParameters([{type:'uint256'}],[values[0]!]):event==='TransferSingle'?encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[ids[0]!,values[0]!]):encodeAbiParameters([{type:'uint256[]'},{type:'uint256[]'}],[ids,values]);
  return {address:contract,blockNumber:q(n),blockHash:b(n).hash,transactionHash:h(tx),transactionIndex:'0x0',logIndex:'0x0',removed:false,
   topics:encodeEventTopics({abi,eventName:event,args} as Parameters<typeof encodeEventTopics>[0]),data};
 };
 const logs=()=>[
  log(c[0].address,'Transfer',1,external,wallet,[],[100n],1),
  log(c[3].address,'TransferBatch',2,external,wallet,Array.from({length:35},(_,i)=>BigInt(i+1)),Array(35).fill(10n),2),
  log(c[3].address,'TransferSingle',3,wallet,external,[1n],[10n],3),
  log(c[4].address,'TransferSingle',4,external,wallet,[77n],[7n],4),
  log(c[1].address,'Transfer',5,external,wallet,[],[20n],5),
  log(c[1].address,'Transfer',6,wallet,external,[],[3n],6),
  log(c[2].address,'Transfer',6,external,wallet,[],[40n],7),
  log(c[2].address,'Transfer',7,wallet,external,[],[2n],8),
  log(c[0].address,'Transfer',7,wallet,wallet,[],[9n],9),
  log(c[4].address,'TransferBatch',7,wallet,external,[77n],[2n],10),
 ];
 const result=async(method:string,params:unknown[]):Promise<unknown>=>{
  calls.push({method,params});
  if(method==='eth_chainId')return '0x89';
  if(method==='eth_getBlockByNumber'){
   const n=params[0]==='finalized'?7:Number(BigInt(String(params[0]))),v=b(n);
   return {...v,number:q(n),hash:canonicalMismatch&&n===1?h(999999):v.hash};
  }
  if(method==='eth_getLogs'){
   const f=params[0] as {address:string;fromBlock:string;toBlock:string;topics:(string|null)[]};
   if(reject&&BigInt(f.toBlock)-BigInt(f.fromBlock)>1n)throw new Error('RPC range cap -32005');
   if(emptyCap)return {logs:[],hasMore:true};
   const rows=logs().filter(l=>l.address===f.address&&BigInt(l.blockNumber)>=BigInt(f.fromBlock)&&BigInt(l.blockNumber)<=BigInt(f.toBlock)&&f.topics.every((t,i)=>t===null||t===l.topics[i]));
   return rows.flatMap(l=>[removed?{...l,removed:true}:malformed?{...l,data:'0x01'}:l,conflict?{...l,data:`0x${'0'.repeat(63)}1`}:l]); // exact duplicate RPC logs must not double holdings
  }
  if(method==='eth_getTransactionReceipt'){
   const l=logs().find(l=>l.transactionHash===params[0]);assert.ok(l);
   return {transactionHash:l.transactionHash,blockHash:l.blockHash,blockNumber:l.blockNumber,transactionIndex:l.transactionIndex,status:failedReceipt?'0x0':'0x1',logs:[l]};
  }
  if(method==='eth_call'){
   const call=params[0] as {to:string;data:Hex};assert.deepEqual(params[1],{blockHash:b(7).hash,requireCanonical:true});
   let units=call.to===c[0].address?100n:call.to===c[1].address?17n:call.to===c[2].address?38n:5n;
   if(call.to===c[3].address){const d=decodeFunctionData({abi:erc1155Abi,data:call.data});assert.equal(d.functionName,'balanceOf');if(d.functionName==='balanceOf')units=d.args[1]===1n?0n:10n;}
   else if(c.slice(0,3).some(c=>c.address===call.to)){const d=decodeFunctionData({abi:erc20Abi,data:call.data});assert.equal(d.functionName,'balanceOf');}
   if(mismatch)units++;
   return encodeAbiParameters([{type:'uint256'}],[units]);
  }
  throw new Error(`Unrecorded RPC ${method}`);
 };
 // Exercise real JSON-RPC wire serialization, pinned origin, method allowlist,
 // IDs, result/error envelopes and EIP-1898 calls. Never use global fetch.
 const transport:typeof fetch=async(input,init)=>{
  assert.equal(String(input),'https://polygon.drpc.org');assert.equal(init?.method,'POST');
  const req=JSON.parse(String(init.body));
  try{return Response.json({jsonrpc:'2.0',id:req.id,result:await result(req.method,req.params)});}
  catch{return Response.json({jsonrpc:'2.0',id:req.id,error:{code:-32005,message:'recorded rejection'}});}
 };
 return {rpc:canonicalInventoryRPC(transport),calls,b,logs,controls:(p:Partial<{branch:number;mismatch:boolean;failedReceipt:boolean;removed:boolean;malformed:boolean;conflict:boolean;canonicalMismatch:boolean;reject:boolean;emptyCap:boolean}>)=>{
  if(p.branch!==undefined)branch=p.branch;if(p.mismatch!==undefined)mismatch=p.mismatch;if(p.failedReceipt!==undefined)failedReceipt=p.failedReceipt;
  if(p.removed!==undefined)removed=p.removed;if(p.malformed!==undefined)malformed=p.malformed;if(p.conflict!==undefined)conflict=p.conflict;
  if(p.canonicalMismatch!==undefined)canonicalMismatch=p.canonicalMismatch;if(p.reject!==undefined)reject=p.reject;if(p.emptyCap!==undefined)emptyCap=p.emptyCap;
 }};
}
async function complete(rpc:InventoryRPC,initial:InventoryState|null=null,save?:(r:InventoryTick)=>Promise<void>){
 let state=initial;const ranges:InventoryTick[]=[];
 for(let i=0;i<200;i++){
  const r=await advanceCanonicalInventory(state,binding,rpc);if(save)await save(r);
  state=inventoryStateSchema.parse(JSON.parse(JSON.stringify(r.state))); // crash/restart boundary every tick
  if(r.range)ranges.push(r);
  if(state.phase==='complete')return {state,ranges};
 }
 throw new Error(`Inventory did not complete: ${state?.error}`);
}

test('canonical genesis inventory truly completes: adaptive multi-range resumes, >20 offline IDs, batches, both directions, exact duplicates, closed zero balances, no invented basis',async()=>{
 assert.equal(inventoryFilters(wallet).length,14);
 const f=recording();const {state,ranges}=await complete(f.rpc);
 assert.equal(inventoryCoverage(state).state,'complete');assert.equal(Object.keys(state.assets).length,39);
 assert.equal(state.assets[inventoryAssetKey(c[3].address,'1')]!.observedUnits,'0');
 assert.equal(state.assets[inventoryAssetKey(c[0].address,null)]!.observedUnits,'100');
 assert.equal(state.assets[inventoryAssetKey(c[1].address,null)]!.observedUnits,'17');
 assert.equal(state.assets[inventoryAssetKey(c[2].address,null)]!.observedUnits,'38');
 assert.ok(ranges.length>2);assert.equal(ranges[0]!.range!.number,'1');
 let next=0n;for(const r of ranges){const qs=f.calls.filter(c=>c.method==='eth_getLogs').map(c=>c.params[0] as {fromBlock:string;toBlock:string});assert.ok(qs.some(q=>BigInt(q.fromBlock)===next&&BigInt(q.toBlock)===BigInt(r.range!.number)));next=BigInt(r.range!.number)+1n;}
 assert.equal(next,8n);assert.equal(ranges.flatMap(r=>r.transfers).length,44);
 assert.equal(new Set(ranges.flatMap(r=>r.transfers.map(t=>t.id))).size,44);
 assert.ok(ranges.flatMap(r=>r.transfers).every(t=>t.basisUnits===null&&t.proceedsUnits===null&&t.attribution==='unknown'));
 assert.equal(inventoryCoverage(state).indexerCaughtUp,false);assert.equal(inventoryCoverage(state).basisComplete,false);
 assert.equal(f.calls.filter(c=>c.method==='eth_call').length,39);
 await assert.rejects(f.rpc('eth_sendRawTransaction',['0x']),/read-only/);
});

test('a busy single block resumes more than32 receipt proofs without stranding inventory or repeating economic transfers',async()=>{
 const f=recording(),base=f.logs()[0]!;
 const rows=Array.from({length:130},(_,i)=>({...base,transactionHash:h(2000+i),transactionIndex:q(i),data:encodeAbiParameters([{type:'uint256'}],[1n])}));
 let receipts=0,previous=0,chunked=false;
 const rpc:InventoryRPC=async(method,params)=>{
  if(method==='eth_getLogs'){const filter=params[0] as {address:string;fromBlock:string;toBlock:string;topics:(string|null)[]};return rows.filter(l=>l.address===filter.address&&BigInt(l.blockNumber)>=BigInt(filter.fromBlock)&&BigInt(l.blockNumber)<=BigInt(filter.toBlock)&&filter.topics.every((t,i)=>t===null||t===l.topics[i]));}
  if(method==='eth_getTransactionReceipt'){receipts++;const l=rows.find(l=>l.transactionHash===params[0]);assert.ok(l);return {transactionHash:l.transactionHash,blockHash:l.blockHash,blockNumber:l.blockNumber,transactionIndex:l.transactionIndex,status:'0x1',logs:[l]};}
  if(method==='eth_call'){const call=params[0] as {to:string};return encodeAbiParameters([{type:'uint256'}],[call.to===c[0].address?130n:0n]);}
  return f.rpc(method,params);
 };
 const result=await complete(rpc,null,async tick=>{assert.ok(receipts-previous<=32);previous=receipts;if(tick.state.filterCursor>0)chunked=true;});
 assert.equal(chunked,true);assert.equal(receipts,130);assert.equal(result.ranges.flatMap(r=>r.transfers).length,130);
 assert.equal(inventoryCoverage(result.state).state,'complete');assert.equal(result.state.assets[inventoryAssetKey(c[0].address,null)]!.observedUnits,'130');
});

test('errors/caps never skip ranges; removed/malformed/failed/conflicting/noncanonical receipts cannot advance or fabricate holdings',async()=>{
 for(const control of [{removed:true},{malformed:true},{failedReceipt:true},{conflict:true},{canonicalMismatch:true}]){
  const f=recording();f.controls({reject:false,...control});
  const state=newInventory(owner,walletId,wallet,f.b(0),f.b(7));state.nextBlock='1';state.rangeEnd='1';state.filter=1; // first inbound filter
  const r=await advanceCanonicalInventory(state,binding,f.rpc);
  assert.equal(r.state.nextBlock,'1');assert.equal(r.state.filter,1);assert.equal(r.state.error,'malformed_or_noncanonical_transfer_evidence');
  assert.equal(r.transfers.length,0);assert.equal(r.state.assets[inventoryAssetKey(c[0].address,null)]!.netUnits,'0');
 }
 const f=recording();f.controls({emptyCap:true});const s=newInventory(owner,walletId,wallet,f.b(0),f.b(7));s.span=1;
 const capped=await advanceCanonicalInventory(s,binding,f.rpc);assert.equal(capped.state.nextBlock,'0');assert.equal(capped.state.error,'single_block_range_unavailable');
 const foreign={...f.logs()[0]!,address:external};assert.throws(()=>inventoryTransfers(foreign,wallet),/Unpinned/);
 const original=inventoryTransfers(f.logs()[0],wallet);stageInventory(s,original);assert.throws(()=>stageInventory(s,[{...original[0]!,delta:'999'}]),/Conflicting/);
 await assert.rejects(advanceCanonicalInventory(s,{...binding,wallet:external},f.rpc),/binding/);
});

test('uint256 precision, exact array identities and mid-range rejection retain proof boundaries',async()=>{
 const f=recording(),raw=f.logs()[0]!,large=(1n<<200n)+123n;
 const precise=inventoryTransfers({...raw,data:encodeAbiParameters([{type:'uint256'}],[large])},wallet);
 assert.equal(precise[0]!.units,large.toString());assert.equal(precise[0]!.delta,large.toString());
 assert.throws(()=>inventoryTransfers({...raw,data:`${raw.data}00`},wallet),/encoding/);
 const batch=f.logs()[1]!;
 const repeated=inventoryTransfers({...batch,data:encodeAbiParameters([{type:'uint256[]'},{type:'uint256[]'}],[[1n,1n],[2n,3n]])},wallet);
 assert.equal(repeated.length,2);assert.notEqual(repeated[0]!.id,repeated[1]!.id);
 assert.throws(()=>inventoryTransfers({...batch,data:encodeAbiParameters([{type:'uint256[]'},{type:'uint256[]'}],[[1n,2n],[2n]])},wallet),/batch/);
 f.controls({reject:false});let s=newInventory(owner,walletId,wallet,f.b(0),f.b(7));s.nextBlock='1';s.rangeEnd='1';s.filter=1;
 s=(await advanceCanonicalInventory(s,binding,f.rpc)).state;assert.ok(s.staged.length);assert.equal(s.filter,2);
 f.controls({emptyCap:true});s=(await advanceCanonicalInventory(s,binding,f.rpc)).state;
 assert.equal(s.nextBlock,'1');assert.equal(s.filter,0);assert.equal(s.staged.length,0);
 assert.equal(s.assets[inventoryAssetKey(c[0].address,null)]!.netUnits,'0');
});

test('unknown mid-history opening, unmatched balances and RPC failures remain partial; target reorg invalidates then replays canonical inventory',async()=>{
 const f=recording();const mid=newInventory(owner,walletId,wallet,f.b(4),f.b(7));
 let state:InventoryState=mid;
 for(let i=0;i<130;i++){state=(await advanceCanonicalInventory(state,binding,f.rpc)).state;if(state.error==='unproved_history_start')break;}
 assert.equal(state.error,'unproved_history_start');assert.equal(inventoryCoverage(state).state,'partial');
 assert.ok(Object.values(state.assets).every(a=>a.expectedUnits===null));
 const done=await complete(f.rpc);f.controls({mismatch:true});
 const checking=structuredClone(done.state);checking.phase='reconcile';checking.reconcileAfter=null;checking.balanceReconciled=false;
 for(let i=0;i<2;i++)state=(await advanceCanonicalInventory(i?state:checking,binding,f.rpc)).state;
 assert.equal(state.error,'balance_not_reconciled');assert.equal(inventoryCoverage(state).state,'partial');
 const unavailable=await advanceCanonicalInventory(checking,binding,async(m,p)=>{if(m==='eth_call')throw new Error('offline');return f.rpc(m,p);});
 assert.equal(unavailable.state.error,'canonical_balances_unavailable');assert.equal(unavailable.state.reconcileAfter,null);
 f.controls({mismatch:false,branch:1});const reorg=await advanceCanonicalInventory(done.state,binding,f.rpc);
 assert.equal(reorg.invalidated,true);assert.equal(reorg.state.epoch,1);assert.equal(reorg.state.nextBlock,'0');assert.equal(inventoryCoverage(reorg.state).state,'partial');
 const replay=await complete(f.rpc,reorg.state);assert.equal(replay.state.epoch,1);assert.equal(inventoryCoverage(replay.state).state,'complete');
});

test('actual migrations through31: owner/service-only leases, durable split/resume, complete holdings, replay preserves old evidence and financial journals',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  const manifest=await migrationManifest();assert.equal(manifest.filter(m=>m.name<='20261101120000_chat_delivery_capabilities.sql').length,26);
  for(const m of manifest.filter(m=>m.name<='20261102150000_canonical_wallet_inventory.sql'))await db.exec(m.sql);
  const other='10000000-0000-4000-8000-000000000003';
  await db.query('insert into gambo_users(id,privy_did)values($1,$2),($3,$4)',[owner,'did:privy:canonical-fixture',other,'did:privy:foreign-canonical-fixture']);
  await db.query('insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address)values($1,$2,137,$3,$3)',[walletId,owner,wallet]);
  const before=(await db.query('select count(*) from ledger_entries')).rows;
  await db.exec('set role service_role');
  type Claim={lease:string;revision:number;state:InventoryState|null};
  const claim=async()=> (await db.query<{v:Claim}>('select gambo_claim_canonical_inventory($1,$2) v',[owner,walletId])).rows[0]!.v;
  const apply=(cl:Claim,r:InventoryTick)=>db.query('select gambo_apply_canonical_inventory($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',[owner,walletId,cl.lease,cl.revision,JSON.stringify(r.state),JSON.stringify(r.transfers),r.range?JSON.stringify(r.range):null,r.invalidated]);
  await assert.rejects(db.query('select gambo_claim_canonical_inventory($1,$2)',[other,walletId]),/Personal wallet/);
  await assert.rejects(db.query('select gambo_read_canonical_inventory($1,$2)',[other,walletId]),/Personal wallet/);
  const f=recording();let cl=await claim();assert.equal((await claim()),null);
  let r=await advanceCanonicalInventory(cl.state,binding,f.rpc);
  const corrupt=structuredClone(r);corrupt.state.wallet=external;await assert.rejects(apply(cl,corrupt),/Bound canonical/);
  const fakeComplete=structuredClone(r);fakeComplete.state.phase='complete';fakeComplete.state.nextBlock='8';fakeComplete.state.balanceReconciled=true;
  await assert.rejects(apply(cl,fakeComplete),/Initial inventory/);
  await apply(cl,r);await assert.rejects(apply(cl,r),/Stale/);
  let completed:InventoryState|null=null;
  for(let i=0;i<200;i++){
   cl=await claim();r=await advanceCanonicalInventory(cl.state,binding,f.rpc);await apply(cl,r);
   if(r.state.phase==='complete'){completed=r.state;break;}
  }
  assert.ok(completed);assert.equal(inventoryCoverage(completed).state,'complete');
  const read=(await db.query<{v:InventoryState}>('select gambo_read_canonical_inventory($1,$2) v',[owner,walletId])).rows[0]!.v;
  assert.deepEqual(read,completed);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_transfers where epoch=0')).rows[0]!.n,44);
  assert.ok((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_ranges')).rows[0]!.n>2);
  await assert.rejects(db.exec("update gambo_canonical_inventory set state=null"),/permission denied/);
  await assert.rejects(db.exec('delete from gambo_canonical_inventory_transfers'),/permission denied/);
  f.controls({branch:1});cl=await claim();r=await advanceCanonicalInventory(cl.state,binding,f.rpc);await apply(cl,r);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_reorgs')).rows[0]!.n,1);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_transfers where epoch=0')).rows[0]!.n,44);
  for(let i=0;i<200;i++){cl=await claim();r=await advanceCanonicalInventory(cl.state,binding,f.rpc);await apply(cl,r);if(r.state.phase==='complete')break;}
  assert.equal(r.state.phase,'complete');assert.equal(r.state.epoch,1);
  assert.equal((await db.query<{n:number}>('select count(*)::int n from gambo_canonical_inventory_transfers where epoch=1')).rows[0]!.n,44);
  assert.deepEqual((await db.query('select count(*) from ledger_entries')).rows,before);
  await db.exec('reset role;set role authenticated');
  await assert.rejects(db.query('select gambo_claim_canonical_inventory($1,$2)',[owner,walletId]),/permission denied/);
  await assert.rejects(db.query('select gambo_read_canonical_inventory($1,$2)',[owner,walletId]),/permission denied/);
  const visible=await db.query<{tablename:string;rowsecurity:boolean}>('select tablename,rowsecurity from pg_tables where tablename like $1',['gambo_canonical_inventory%']);assert.ok(visible.rows.every(r=>r.rowsecurity));
 }finally{await db.close();}
});
