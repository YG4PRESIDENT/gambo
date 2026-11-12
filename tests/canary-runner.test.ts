import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,chmod,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canaryManifestSchema,assertCanaryActionStage,CANARY_ACK,type CanaryManifest} from '../packages/core/src/live-canary';
import {canaryHash,openCanaryJournal,readCanarySignature,readCanaryManifest} from '../src/lib/server/canary/journal';
import {canaryApiOrigin,type CanaryAPI} from '../src/lib/server/canary/api';
import {createCanaryRunner,type CanaryProofPorts} from '../src/lib/server/canary/runner';
import {liveCanaryReport} from '../src/lib/server/canary/report';
import {POLYGON_USDCE} from '@gambo/core/collateral-offramp';
import {signingChallengeSchema} from '@gambo/core/signing';
import {verifyOwnerSignature} from '../src/lib/server/trading/sdk-signing';
import {operationView} from '../src/lib/server/operations/journal';
import {readOriginalCanary} from '../src/lib/server/canary/original';
import type {SupabaseClient} from '@supabase/supabase-js';
import {walletActionRecord,walletActionView} from '../src/lib/server/withdrawals/journal';
import {acceptanceFixture,closeAcceptanceDatabase,ercAsset,cash} from './solo-acceptance-fixtures';
after(closeAcceptanceDatabase);
const address=`0x${'1'.repeat(40)}`,other=`0x${'2'.repeat(40)}`;
function manifest(patch:Record<string,unknown>={}):CanaryManifest{return canaryManifestSchema.parse({version:1,runId:crypto.randomUUID(),ownerId:crypto.randomUUID(),ownerDid:'did:privy:recorded-canary',ownerEoa:address,depositWallet:other,walletId:crypto.randomUUID(),leg:{eventId:'101',marketId:'1001',outcomeIndex:0},protocolVersion:'v2',take:'Explicit recorded canary pick, not a live venue or customer acceptance.',budgetUnits:'2000000',sourceAsset:POLYGON_USDCE,wrapUnits:'2000000',withdrawalRecipient:address,outputAsset:POLYGON_USDCE,allowanceUnits:'2000000',...patch});}

test('canary cap/stage/recipient/HTTPS boundaries cannot become a US route flag, all-stage command or native-USDC payout',()=>{
 for(const change of [{budgetUnits:'2000001'},{wrapUnits:'2000001'},{allowanceUnits:'2000001'},{withdrawalRecipient:other},{outputAsset:other},{budgetUnits:'2e6'},{budgetUnits:'2000000.1'}])assert.throws(()=>manifest(change));
 for(const stage of ['1','2','3'] as const)for(const action of ['prepare-setup','prepare-renewal','prepare-wrap','submit-buy','submit-sell','submit-withdrawal','verify'] as const){const okay=stage==='2'?['prepare-setup','prepare-renewal','prepare-wrap'].includes(action):stage==='3'?['submit-buy','submit-sell','submit-withdrawal','verify'].includes(action):false;if(okay)assert.doesNotThrow(()=>assertCanaryActionStage(stage,action));else assert.throws(()=>assertCanaryActionStage(stage,action));}
 for(const url of ['http://localhost:3010','https://127.0.0.1','https://[::1]','https://api.example.invalid','https://user:secret@canary.operator.org','https://canary.operator.org/?key=secret','https://canary.operator.org/path'])assert.throws(()=>canaryApiOrigin(url));
 assert.equal(canaryApiOrigin('https://canary.operator.org'),'https://canary.operator.org');
});

test('actual private files retain immutable original reviews, single active owner, permanent pre-I/O claims, no signatures and no symlink/group-readable handoff',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gambo-canary-journal-'));try{const m=manifest(),j=await openCanaryJournal(m,'https://canary.operator.org',{root}),run=await j.load();
  const op=crypto.randomUUID(),review={id:op,amountUnits:'2000000'},h=canaryHash(review);run.originals.push({key:'BUY',operationId:op,reviewHash:h,review,state:'prepared',submissionAttempted:false,result:null,createdAt:new Date().toISOString()});await j.save(run);
  await j.claimSubmission('BUY',op,h);await assert.rejects(j.claimSubmission('BUY',op,h),/EEXIST/);
  run.originals[0]!.submissionAttempted=true;run.originals[0]!.state='unknown';await j.save(run);const rewind=await j.load();rewind.originals[0]!.submissionAttempted=false;await assert.rejects(j.save(rewind),/ORIGINAL_REPLACEMENT/);
  const altered=await j.load();altered.originals[0]!.review.amountUnits='1';await assert.rejects(j.save(altered),/ORIGINAL_REVIEW_CHANGED/);
  const secret=await j.load();secret.originals[0]!.result={signature:`0x${'ab'.repeat(65)}`};await assert.rejects(j.save(secret),/SECRET_PERSISTENCE/);
  await assert.rejects(openCanaryJournal({...m,runId:crypto.randomUUID()},'https://canary.operator.org',{root}),/ORIGINAL_RUN_REQUIRED/);
  const packet=join(root,'signature.json');await writeFile(packet,JSON.stringify({operationId:op,reviewHash:h,signature:`0x${'ab'.repeat(65)}`}),{mode:0o600});assert.match(await readCanarySignature(packet,op,h),/^0x/);await assert.rejects(readCanarySignature(packet,crypto.randomUUID(),h),/ORIGINAL_SIGNATURE/);
  await chmod(packet,0o644);await assert.rejects(readCanarySignature(packet,op,h),/PRIVATE_FILE/);await chmod(packet,0o600);const link=join(root,'link.json');await symlink(packet,link);await assert.rejects(readCanarySignature(link,op,h),/PRIVATE_FILE/);
  const manifestFile=join(root,'manifest.json');await writeFile(manifestFile,JSON.stringify(m),{mode:0o600});assert.equal((await readCanaryManifest(manifestFile)).runId,m.runId);
  assert.ok(!(await readFile(j.file,'utf8')).includes('abababab'));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('RECORDED canary wrapper drives actual SDK/SQL $2 BUY: exact owner crypto, durable original before sole POST, ack-loss recovery and fee-inclusive FIFO without replacement',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gambo-canary-connected-')),f=await acceptanceFixture(POLYGON_USDCE,{budgetUnits:'2000000',wrapUnits:'2000000'});
 try{
  await f.fundAndWrap(false);
  const m=manifest({ownerId:f.actor.id,ownerDid:f.actor.did,ownerEoa:f.signer.address,withdrawalRecipient:f.signer.address,depositWallet:f.wallet.depositWallet,walletId:f.wallet.id}),j=await openCanaryJournal(m,'https://canary.operator.org',{root}),run=await j.load();run.walletReady=true;
  const wrap=walletActionView(walletActionRecord((await f.db.query('select * from gambo_wallet_actions')).rows[0]));run.originals.push({key:'WRAP',operationId:wrap.id,reviewHash:canaryHash(wrap),review:{...wrap},state:'observed',submissionAttempted:true,result:{...wrap},createdAt:new Date().toISOString()});await j.save(run);
  let lostPreparation=true,infrastructureReady=true;const dbReads={from(table:string){assert.ok(['gambo_signing_challenges','gambo_sell_operations','gambo_wallet_actions'].includes(table));const pairs:[string,unknown][]=[];const query={select(){return query;},eq(key:string,value:unknown){assert.ok(['owner_id','quote_id','idempotency_key'].includes(key));pairs.push([key,value]);return query;},async maybeSingle(){const rows=await f.db.query(`select * from ${table} where ${pairs.map(([k],i)=>`${k}=$${i+1}`).join(' and ')}`,pairs.map(([,v])=>v));assert.ok(rows.rows.length<=1);return {data:rows.rows[0]??null,error:null};}};return query;}} as unknown as SupabaseClient;
  let draft:typeof run.draft=null;const calls:{path:string;body?:unknown}[]=[];
  const api:CanaryAPI={async request(path,body){calls.push({path,body});if(path==='/api/health/readiness')return {executionEnv:'live',ready:infrastructureReady,database:{scope:'deployed',migrations:{verified:true}}};
   if(path==='/api/v1/drafts'){draft=(body as {revision:NonNullable<typeof draft>}).revision;return {draft};}
   if(path==='/api/v1/quotes'){assert.ok(draft);return {quote:(await f.quote('single',draft)).quote};}
   if(path==='/api/prepare-supertake'){const c=await f.bridge.prepare(f.request,body);if(lostPreparation){lostPreparation=false;throw new TypeError('RECORDED preparation acknowledgement loss');}return c;}
   if(path.startsWith('/api/v1/canary/original?'))return readOriginalCanary(dbReads,f.actor,Object.fromEntries(new URL(`https://recorded.invalid${path}`).searchParams));
   if(path==='/api/execute-supertake'){const original=(await j.load()).originals.find(s=>s.key==='BUY')!;assert.equal(original.state,'attempting');assert.equal(original.submissionAttempted,true);assert.equal(original.operationId,(body as {challengeId:string}).challengeId);return f.bridge.execute(f.request,body);}
   if(path.startsWith('/api/v1/operations/'))return {operation:operationView(await f.getRecord(path.split('/').at(-1)!))};
   throw new Error('RECORDED_UNEXPECTED_API');}};
  const proof:CanaryProofPorts={async assertEmptyPosition(){assert.equal(f.custody.get(`erc1155:137:0x006f54f7f9a22e0000cc2ab60031000000ae9fef:${f.tokens[0]}`)??0n,0n);},
   async inventory(_run,operation){const value=operation as {fills:{quantityUnits:string;principalUnits:string;platformFeeUnits:string;builderFeeUnits:string}[]},rows=await f.lotRows();assert.equal(rows.reduce((n,r)=>n+BigInt(r.remaining_units),0n),value.fills.reduce((n,r)=>n+BigInt(r.quantityUnits),0n));assert.equal(rows.reduce((n,r)=>n+BigInt(r.remaining_basis_units),0n),value.fills.reduce((n,r)=>n+BigInt(r.principalUnits)+BigInt(r.platformFeeUnits)+BigInt(r.builderFeeUnits),0n));return {scope:'RECORDED_SQL_NOT_LIVE_ACCEPTANCE',wholeWalletHistoryComplete:false};},
   async verify(){throw new Error('NO_FABRICATED_LIVE_REPORT');},async signatureValid(key,raw,signature){assert.equal(key,'BUY');const c=signingChallengeSchema.parse(raw);return verifyOwnerSignature(c.typedData,signature,c.review.ownerEoa);}};
  const runner=createCanaryRunner(j,api,proof),before=f.moneyPosts().length;await runner.act({stage:'3',action:'status'});assert.equal(f.moneyPosts().length,before);
  await assert.rejects(runner.act({stage:'3',action:'prepare-buy'}),/preparation acknowledgement loss/);const pending=await j.load();assert.equal(pending.pendingOriginal?.kind,'buy');assert.equal(f.moneyPosts().length,before);await assert.rejects(runner.act({stage:'3',action:'prepare-buy'}),/PREPARATION_OUTCOME_UNCONFIRMED/);
  assert.deepEqual(await readOriginalCanary(dbReads,{...f.actor,id:crypto.randomUUID()},{kind:'buy',key:pending.pendingOriginal!.key}),{found:false,mayResubmit:false});
  infrastructureReady=false;const healthReads=calls.filter(c=>c.path==='/api/health/readiness').length;await runner.act({stage:'3',action:'reconcile-preparation'});assert.equal(calls.filter(c=>c.path==='/api/health/readiness').length,healthReads,'original read needs neither fresh OPEN nor worker readiness');infrastructureReady=true;assert.equal(calls.filter(c=>c.path==='/api/prepare-supertake').length,1);
  const s=(await j.load()).originals.find(s=>s.key==='BUY')!,c=signingChallengeSchema.parse(s.review);assert.ok(BigInt(c.review.totalDebitUnits)<=2000000n);assert.equal(f.moneyPosts().length,before);
  await assert.rejects(runner.act({stage:'3',action:'submit-buy',approveReview:'0'.repeat(64),acknowledgement:CANARY_ACK,signature:await f.signBuy(c)}),/EXACT_REVIEW/);
  const signature=await f.signBuy(c);f.dropNext();const result=await runner.act({stage:'3',action:'submit-buy',approveReview:s.reviewHash,acknowledgement:CANARY_ACK,signature});assert.equal(result.state,'ORIGINAL_SUBMITTED_NOT_CONFIRMED');assert.equal(f.moneyPosts().length,before+1);assert.equal((await j.load()).originals.at(-1)!.state,'unknown');
  await assert.rejects(runner.act({stage:'3',action:'submit-buy',approveReview:s.reviewHash,acknowledgement:CANARY_ACK,signature}),/ALREADY_ATTEMPTED/);assert.equal(f.moneyPosts().length,before+1);
  await f.recover(s.operationId,false);assert.equal(await f.scalar('select released v from gambo_operation_reservations where operation_id=$1',[s.operationId]),false);
  await f.recover(s.operationId);await runner.act({stage:'3',action:'reconcile-buy'});assert.equal((await j.load()).originals.at(-1)!.state,'observed');assert.equal(f.moneyPosts().length,before+1);assert.equal(await f.pending(),false);
  assert.equal(await f.scalar('select count(*)::int v from ledger_entries where not gambo_balanced_postings(postings)'),0);
  assert.ok(!JSON.stringify(await j.load()).includes(signature));assert.equal(calls.filter(c=>c.path==='/api/execute-supertake').length,1);
  const missing=await j.load();assert.throws(()=>liveCanaryReport(missing,{}));
  assert.equal(ercAsset(POLYGON_USDCE).startsWith('erc20:137:'),true);assert.match(cash,/erc20:137:/);
 }finally{await f.db.exec('reset role');await rm(root,{recursive:true,force:true});}
});
