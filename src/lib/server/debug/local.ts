import 'server-only';
import {z} from '@gambo/core/validation';
import {assertSandboxRequest,sandboxActor,sandboxDatabase} from '../sandbox/access';
import {ApiError} from '../api-v1';
import {liveAiConfiguration} from '../interpretation/live-copilot';
import {kalshiFeedStatus} from '../reference/kalshi';
import {databaseReadiness} from '../readiness/live';
import {workerReadiness} from '../readiness/infrastructure';
import {simulateChat,readLocalTranscript,linkLocalChat} from '../messaging/runtime';
import {readSquadRoom} from '../sandbox/rooms';
export async function debugStatus(request:Request){
 assertSandboxRequest(request);const database=sandboxDatabase();
 const probe=async(id:string,label:string,work:()=>Promise<{state:string;payload:unknown}>)=>{const started=Date.now();try{const value=await work();return {id,label,...value,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}catch{return{id,label,state:'UNAVAILABLE',payload:{reason:'Probe unavailable; no simulation was substituted for provider evidence.'},latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}};
 const publicGet=async(url:string)=>{const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3500),cache:'no-store'});await r.body?.cancel();return {state:r.ok?'LIVE':'UNAVAILABLE',payload:{readOnly:true,url,status:r.status,financialPermission:false}};};
 const [dbStatus,worker]=await Promise.all([databaseReadiness(),workerReadiness(database,'sandbox')]);
 const systems=await Promise.all([
  probe('ai','AI Co-Pilot · DeepSeek / GLM',async()=>({state:'SANDBOX',payload:{engine:'deterministic catalog Co-Pilot',configured:liveAiConfiguration().enabled,paidModelCalled:false,reason:'Sandbox never calls paid model slots. Real keys/use-case/spend approval remain separate.'}})),
  probe('venue','Polymarket CLOB / Combos',async()=>{const value=await publicGet('https://clob.polymarket.com/time');return{...value,payload:{...value.payload,combo:'Authenticated personal RFQ not attempted',ordersSubmitted:0}};}),
  probe('kalshi','Kalshi Informational Benchmark',async()=>{const feed=await kalshiFeedStatus();return{state:feed.available?'LIVE':'UNAVAILABLE',payload:{...feed,readOnly:true,comparison_mode:'INFORMATIONAL_BENCHMARK',rulesDiffer:true,pricesForPracticeMarkets:false}};}),
  probe('privy','Privy Wallet / Auth',async()=>({state:'SANDBOX',payload:{practiceSession:'separate signed chain-31337 identity',privyConfigured:!!process.env.PRIVY_APP_ID,actualPrivySessionVerified:false,noRealWalletCreated:true}})),
  probe('relayer','Relayer V2 / CollateralOfframp',async()=>{const value=await publicGet('https://relayer-v2.polymarket.com/');return{...value,payload:{...value.payload,offramp:'Source wired; no live unwrap acceptance or transaction',sandboxWithdraw:'virtual USD only; no actual USDC.e delivery'}};}),
  probe('sql','Postgres Squad Sync',async()=>({state:dbStatus.connected&&dbStatus.migrations.verified?'LIVE':'UNAVAILABLE',payload:{database:dbStatus,worker,scope:'actual local SQL; local Squad positions remain virtual'}})),
 ]);
 return {realm:'sandbox',systems,financialPermission:false,flow:{configured:!!process.env.FLOW_MESSAGING_KEY,sendEnabled:false,mode:'local transcript; no network send',realGroupSupport:'Dedicated iMessage only in current Flow contract'},checkedAt:new Date().toISOString()};
}
async function rows(request:Request,ids:string[],roomId?:string){
 const owner=await sandboxActor(request),db=sandboxDatabase();const account=await db.from('gambo_sandbox_accounts').select('owner_eoa,payload').eq('owner_eoa',owner).single();if(account.error||!account.data)throw new ApiError(503,'DEBUG_ROWS_UNAVAILABLE','Practice rows unavailable.');
 const operations=ids.length?await db.from('gambo_sandbox_operations').select('id,owner_eoa,fingerprint,result').eq('owner_eoa',owner).in('id',ids):{data:[],error:null};
 const ledger=ids.length?await db.from('gambo_sandbox_ledger_entries').select('id,owner_eoa,kind,postings').eq('owner_eoa',owner).in('id',ids):{data:[],error:null};
 if(operations.error||ledger.error)throw new ApiError(503,'DEBUG_ROWS_UNAVAILABLE','Actual operation/ledger rows unavailable.');
 const balances=new Map<string,bigint>();for(const row of ledger.data??[])for(const p of row.postings)balances.set(p.asset,(balances.get(p.asset)??0n)+BigInt(p.delta));
 const payload=account.data.payload;
 return {scope:'actual LOCAL Sandbox DB rows, never venue receipts',tables:{gambo_sandbox_accounts:{owner_eoa:owner,version:payload.version,balanceUnits:payload.balanceUnits,fuel:payload.fuel,positions:payload.positions.filter((p:{quoteId:string;id:string})=>ids.includes(p.quoteId)||ids.includes(p.id)),quoteReviews:payload.quotes.map((q:{id:string;kind:string;amountUnits:string;resultUnits:string;preview?:{legs?:unknown[]}})=>({id:q.id,kind:q.kind,amountUnits:q.amountUnits,resultUnits:q.resultUnits,legCount:q.preview?.legs?.length??null})).slice(-10)},gambo_sandbox_operations:operations.data,gambo_sandbox_ledger_entries:ledger.data},
  invariant:{balanced:[...balances.values()].every((v)=>v===0n),completeForSelectedOperations:(ledger.data?.length??0)===(operations.data?.length??0),assetNetUnits:Object.fromEntries([...balances].map(([a,v])=>[a,v.toString()])),actualMoneyMoved:false},room:roomId?await readSquadRoom(request,roomId,owner):null};
}
export async function debugRead(request:Request,path:string){
 assertSandboxRequest(request);if(path==='debug/status')return debugStatus(request);
 if(path.startsWith('debug/solo-proof/')){const owner=await sandboxActor(request),id=z.uuid().parse(path.slice('debug/solo-proof/'.length));return(await import('./solo-proof')).readSoloProof(owner,id);}
 if(path.startsWith('debug/chat-latest/')){const parts=path.split('/'),channel=z.enum(['imessage','whatsapp','telegram']).parse(parts[2]),owner=await sandboxActor(request),database=sandboxDatabase();let q=database.from('gambo_chat_conversations').select('id').eq('realm','sandbox').eq('delivery_mode','local').eq('channel',channel);
  if(parts[3]){const roomId=z.uuid().parse(parts[3]),room=await readSquadRoom(request,roomId,owner);if(!room.me)throw new ApiError(403,'SQUAD_JOIN_REQUIRED','Join first.');const links=await database.from('gambo_chat_links').select('conversation_id').eq('room_id',roomId).eq('owner_scope',owner).eq('realm','sandbox').limit(24);if(links.error)throw new ApiError(503,'CHAT_READ_UNAVAILABLE','Original chat link unavailable.');if(!links.data?.length)return{id:null};q=q.in('id',links.data.map((l)=>l.conversation_id));}else q=q.eq('owner_scope',owner);
  const r=await q.order('created_at',{ascending:false}).limit(1).maybeSingle();if(r.error)throw new ApiError(503,'CHAT_READ_UNAVAILABLE','Original chat unavailable.');return{id:r.data?.id??null};}
 if(path.startsWith('debug/chat/'))return readLocalTranscript(request,path.slice('debug/chat/'.length));
 if(path==='debug/rows'){const params=new URL(request.url).searchParams;const ids=z.array(z.uuid()).max(20).parse(params.getAll('id'));return rows(request,ids,params.get('roomId')??undefined);}
 throw new ApiError(404,'NOT_FOUND','Unknown local debug read.');
}
export async function debugWrite(request:Request,path:string,raw:unknown){
 assertSandboxRequest(request);if(path==='debug/chat')return simulateChat(request,raw);
 const owner=await sandboxActor(request),db=sandboxDatabase();
 if(path==='debug/solo-proof'){z.object({confirmOfflineProtocolProof:z.literal(true)}).strict().parse(raw);return(await import('./solo-proof')).startSoloProof(owner);}
 if(path==='debug/link'){const b=z.object({conversationId:z.uuid(),roomId:z.uuid(),shareOwnReceipts:z.literal(true)}).strict().parse(raw);const room=await readSquadRoom(request,b.roomId,owner);if(!room.me)throw new ApiError(403,'SQUAD_JOIN_REQUIRED','Join with your own practice account.');
  const linked=await db.from('gambo_chat_links').select('room_id').eq('conversation_id',b.conversationId).eq('room_id',b.roomId).eq('realm','sandbox').limit(1);if(linked.error||!linked.data?.length)throw new ApiError(403,'CHAT_LINK_REQUIRED','That chat is not linked to this room.');await linkLocalChat(db,b.conversationId,b.roomId,owner);return{linked:true,shareOwnReceipts:true};}
 if(path==='debug/run'){const b=z.object({id:z.uuid(),test:z.number().int().min(1).max(5),operationIds:z.array(z.uuid()).max(20),roomId:z.uuid().optional(),quoteId:z.uuid().optional(),summary:z.string().max(1000)}).strict().parse(raw);if(new Set(b.operationIds).size!==b.operationIds.length)throw new ApiError(400,'DEBUG_DUPLICATE_ID','Original operation IDs must be unique.');
  const evidence=await rows(request,b.operationIds,b.roomId);if(evidence.tables.gambo_sandbox_operations?.length!==b.operationIds.length||!evidence.invariant.balanced||!evidence.invariant.completeForSelectedOperations)throw new ApiError(409,'DEBUG_EVIDENCE_UNCONFIRMED','Original DB operation/ledger evidence does not match.');
  const receipts=(evidence.tables.gambo_sandbox_operations??[]).map((r)=>r.result);
  const buy=receipts.find((r)=>r.kind==='buy'),sell=receipts.find((r)=>r.kind==='sell'),withdraw=receipts.find((r)=>r.kind==='withdraw'),fuel=receipts.find((r)=>r.kind==='fuel_topup');
  const proved=b.test===1?receipts.length===0&&!!b.quoteId&&evidence.tables.gambo_sandbox_accounts.quoteReviews.some((q:{id:string;legCount:number|null})=>q.id===b.quoteId&&q.legCount===2):
   b.test===2?receipts.length===3&&buy?.amountUnits==='10000000'&&sell?.positionId===buy?.positionId&&withdraw?.amountUnits===sell?.resultUnits:
   b.test===3?receipts.length===1&&buy?.kind==='buy':
   b.test===4?receipts.length===2&&buy?.kind==='buy'&&sell?.positionId===buy?.positionId&&evidence.room?.members.length===3&&evidence.room.members.filter((m)=>m.openPositions===1).length===2:
   receipts.length===1&&fuel?.amountUnits==='4990000'&&fuel?.fuelCredits===20;
  if(!proved)throw new ApiError(409,'DEBUG_SCENARIO_NOT_PROVEN','The actual owned rows do not prove this diagnostic scenario.');
  const saved=await db.from('gambo_debug_runs').insert({id:b.id,owner_scope:owner,test:b.test,payload:{operationIds:b.operationIds,roomId:b.roomId??null,summary:b.summary,financialPermission:false}});if(saved.error)throw new ApiError(409,'DEBUG_RUN_UNCONFIRMED','Keep the original debug run identity.');return {id:b.id,...evidence};}
 throw new ApiError(404,'NOT_FOUND','Unknown local debug action.');
}
