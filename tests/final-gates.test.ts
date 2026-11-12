// Isolated protocol/SQL fixtures. No provider approval, financial receipt or live user is manufactured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { workerReadiness } from '../src/lib/server/readiness/infrastructure';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { provisioningReviewSchema, setupApprovalCalls, SETUP_ACKNOWLEDGEMENT, DUAL_V2_SETUP_ACKNOWLEDGEMENT, clobCredentialTypedData, validateProvisioningChallenge } from '@gambo/core/wallet-provisioning';
import { walletBatchSchema } from '@gambo/core/wallet-actions';
import { verifySetupSignature, prepareSetupApprovalBatch, submitSetup } from '../src/lib/server/accounts/provision-sdk';
import { encryptProvisionAuth, decryptProvisionAuth, encryptL2Credentials, decryptL2Credentials } from '../src/lib/server/accounts/credentials';
import { createDraft } from '@gambo/core/bets';
import { positionMidpointMark } from '@gambo/core/position-marks';
import { informationalReferenceLabel } from '@gambo/core/supertake';
import { accountingJournalSchema } from '@gambo/core/ledger';
import { catalogEventSchema } from '@gambo/core/markets';
import { compareInformationalMarket } from '../src/lib/server/reference/canonical-sports';
import { migrationManifest } from '../tools/lib/migrations.mjs';
const owner='0x1111111111111111111111111111111111111111',wallet='0x2222222222222222222222222222222222222222';
const hash=`0x${'a'.repeat(64)}`;
test('worker readiness requires actual recent successful progress; startup, stale or degraded workers cannot qualify',async()=>{
 const now=Date.now();let row={status:'ok',reported_at:new Date(now).toISOString(),last_completed_at:new Date(now-1000).toISOString() as string|null};
 const query={select(){return this;},eq(){return this;},neq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return{data:row,error:null};}};
 const db={from(){return query;}} as unknown as Parameters<typeof workerReadiness>[0];
 assert.equal((await workerReadiness(db,'live',now)).ready,true);
 for(const change of [{status:'starting'},{status:'degraded'},{reported_at:new Date(now-91000).toISOString()},{last_completed_at:null},{last_completed_at:new Date(now-300001).toISOString()}]){const before=row;row={...row,...change};assert.equal((await workerReadiness(db,'live',now)).ready,false);row=before;}
});
test('different legal rules are a nonzero INFORMATIONAL_BENCHMARK, not an arbitrage approval or mismatched handicap',()=>{
  const rules='In the upcoming NBA game, scheduled for October 28 at 7:00PM ET: If the Heat win, the market will resolve to "Heat". If the Hawks win, the market will resolve to "Hawks". If the game is postponed, this market will remain open until the game has been completed. If the game is canceled entirely, with no make-up game, this market will resolve 50-50. The result will be determined based on the final score including any overtime periods.';
  const event=catalogEventSchema.parse({id:'1232654',title:'Heat vs. Hawks',slug:'nba-mia-atl',competition:'nba',sport:'basketball',startsAt:'2026-10-28T23:00:00Z',fixture:{away:'Heat',home:'Hawks',source:'gamma-ordering'},live:false,volume:0,markets:[{id:'6032746',eventId:'1232654',question:'Heat vs. Hawks',slug:'game',marketType:'moneyline',rules,conditionId:null,groupTitle:null,line:null,clobStatus:'paused',comboStatus:'unknown',outcomes:[{index:0,label:'Heat',clobTokenId:null,comboPositionId:null,referencePrice:null},{index:1,label:'Hawks',clobTokenId:null,comboPositionId:null,referencePrice:null}]}]});
  const reference={ticker:'KXNBAGAME-26OCT28MIAATL-MIA',title:'Miami wins',rules_primary:'If Miami wins the Miami vs Atlanta Pro Basketball game originally scheduled for Oct 28, 2026, then the market resolves to Yes.',rules_secondary:'Different CFTC/source-agency cancellation rules. Fair-price/48-hour policy.'};
  const result=compareInformationalMarket(event,event.markets[0]!,0,reference);
  assert.equal(result.informationalMatch,true);assert.equal(result.comparison_mode,'INFORMATIONAL_BENCHMARK');assert.equal(result.termsVerified,false);assert.equal(result.rulesDiffer,true);
  assert.equal(compareInformationalMarket(event,event.markets[0]!,0,{...reference,rules_primary:reference.rules_primary.replace('Oct 28','Oct 29')}).informationalMatch,false);
  assert.equal(compareInformationalMarket(event,{...event.markets[0]!,rules:rules.replace('upcoming NBA game','upcoming NBA first half game')},0,reference).informationalMatch,false);
  assert.equal(informationalReferenceLabel('450001'),'Ref: Kalshi 45.0001¢ (Informational — rules differ)');
});
test('midpoint marks conserve fractional units and keep realized proceeds/cash-out separate',()=>{
  assert.deepEqual(positionMidpointMark({sharesUnits:'10000000',costBasisUnits:'6150000',bidPpm:'650000',askPpm:'750000'}),{markUnits:'7000000',unrealizedPnlUnits:'850000',midpointNumeratorPpm:'1400000',midpointDenominator:2,indicativeOnly:true});
  assert.equal(positionMidpointMark({sharesUnits:'3',costBasisUnits:'1',bidPpm:'333333',askPpm:'333334'}).markUnits,'1');
  assert.throws(()=>positionMidpointMark({sharesUnits:'1',costBasisUnits:'0',bidPpm:'700000',askPpm:'600000'}));
});
async function database(){const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');for(const m of await migrationManifest())await db.exec(m.sql);return db;}
test('SQL atomically posts reserves/fills/failures, marks tracked lots and exits only one member; no ack can mint an exit',async()=>{
 const db=await database();try{
  assert.deepEqual((await db.query('select * from gambo_accounting_backfill_candidates(5)')).rows,[]);
  await assert.rejects(db.query('select * from gambo_accounting_backfill_candidates(6)'),/Bounded/);
  const a=crypto.randomUUID(),b=crypto.randomUUID(),wa=crypto.randomUUID(),wb=crypto.randomUUID(),room=crypto.randomUUID(),member=crypto.randomUUID(),leg={eventId:'101',marketId:'201',outcomeIndex:0};
  for(const [id,did,w,deposit]of[[a,'did:privy:accounting-a-fixture',wa,wallet],[b,'did:privy:accounting-b-fixture',wb,'0x3333333333333333333333333333333333333333']]){await db.query('insert into gambo_users(id,privy_did) values($1,$2)',[id,did]);await db.query("insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')",[w,id,owner,deposit]);}
  const draft={input:{text:'Squad draft',budgetUnits:'25000000',mode:'single',legs:[leg]},picks:[{leg,label:'Fixture outcome',addedBy:member}],source:'live'};
  await db.query("select gambo_squad_mutate($1,$2,'create',1,$3::jsonb)",[a,room,JSON.stringify({title:'Independent fixture room',displayName:'A',memberId:member,draft})]);
  await db.query("select gambo_squad_mutate($1,$2,'join',1,'{\"displayName\":\"B\"}')",[b,room]);await db.query("select gambo_squad_mutate($1,$2,'lock',1,'{}')",[a,room]);
  async function buy(id:string,w:string,inRoom=true){const d=createDraft({text:'Personal fixture',budgetUnits:'10000000',mode:'single',legs:[leg]},id),q=crypto.randomUUID(),op=crypto.randomUUID();
   await db.query('select gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[id,d.draftId,d.id,JSON.stringify(d.input)]);
   if(inRoom)await db.query("select gambo_bind_squad($1,$2,$3,1,'ride',null)",[id,d.id,room]);
   await db.query("insert into gambo_buy_quotes(id,owner_id,wallet_id,draft_revision_id,payload,expires_at) values($1,$2,$3,$4,'{\"mode\":\"single\"}',now()+interval '2 minutes')",[q,id,w,d.id]);
   await db.query("insert into gambo_execution_quotes(id,owner_id,wallet_id,payload,expires_at,review_quote_id)values($1,$2,$3,$4::jsonb,now()+interval '2 minutes',$1)",[q,id,w,JSON.stringify({draftRevisionId:d.id})]);
   await db.query("insert into gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5::jsonb,now()+interval '2 minutes')",[op,q,id,w,JSON.stringify({challenge:{review:{mode:'single',order:{tokenId:'777'},labels:['Fixture'],totalDebitUnits:'10000000'}}})]);
   assert.equal((await db.query<{ok:boolean}>('select gambo_claim_signature($1,$2) ok',[op,id])).rows[0]!.ok,true);return op;}
  const oa=await buy(a,wa),ob=await buy(b,wb);
  const fill=(id:string,quantity:string,principal:string)=>({id,positionId:'777',quantityUnits:quantity,principalUnits:principal,platformFeeUnits:'100000',builderFeeUnits:'50000',transactionHash:hash});
  await db.query("update gambo_signing_challenges set state='filled',result=$1::jsonb where id=$2",[JSON.stringify({fills:[fill('fixture-buy-a','10000000','6000000')]}),oa]);
  await db.query("update gambo_signing_challenges set state='filled',result=$1::jsonb where id=$2",[JSON.stringify({fills:[fill('fixture-buy-b','3000000','1800000')]}),ob]);
  assert.equal((await db.query('select * from squad_receipts')).rows.length,2);
  assert.equal((await db.query<{ok:boolean}>('select gambo_store_squad_mark($1,$2,$3,650000,750000,now(),$4) ok',[oa,'10000000','6150000','a'.repeat(64)])).rows[0]!.ok,true);
  const exposure=await db.query<{v:{receipt_id:string;mark_units:string;unrealized_pnl_units:string}[]}>('select gambo_squad_exposure($1) v',[room]);assert.equal(exposure.rows[0]!.v.find((r)=>r.receipt_id===oa)!.mark_units,'7000000');assert.equal(exposure.rows[0]!.v.find((r)=>r.receipt_id===oa)!.unrealized_pnl_units,'850000');
  const sale=crypto.randomUUID(),quote=crypto.randomUUID(),challenge={id:sale,ownerId:a,walletId:wa,purpose:'sell_owned_position',quote:{id:quote,ownerId:a,walletId:wa,purpose:'sell_owned_position',maxDebitUnits:'0',sizeUnits:'10000000',asset:{kind:'clob',tokenId:'777'}}};
  await db.query("insert into gambo_sell_quotes(id,owner_id,wallet_id,payload,expires_at)values($1,$2,$3,$4::jsonb,now()+interval '2 minutes')",[quote,a,wa,JSON.stringify({quote:challenge.quote,prepared:{typedData:{message:{contents:{side:1}}}}})]);
  await db.query("insert into gambo_sell_operations(id,quote_id,owner_id,wallet_id,payload,signing_digest,expires_at)values($1,$2,$3,$4,$5::jsonb,$6,now()+interval '2 minutes')",[sale,quote,a,wa,JSON.stringify({challenge}),`0x${'b'.repeat(64)}`]);
  await db.query("update gambo_sell_operations set state='submitting' where id=$1",[sale]);await db.query("update gambo_sell_operations set state='submitted' where id=$1",[sale]);
  assert.equal((await db.query<{position_status:string}>('select position_status from squad_receipts where id=$1',[oa])).rows[0]!.position_status,'ACTIVE');
  await db.query("update gambo_sell_operations set state='filled',result=$1::jsonb where id=$2",[JSON.stringify({fills:[{id:'fixture-sell-a',positionId:'777',quantityUnits:'10000000',grossReceiveUnits:'8150000',netReceiveUnits:'8000000',platformFeeUnits:'100000',builderFeeUnits:'50000',transactionHash:hash}]}),sale]);
  const receipts=await db.query<{id:string;position_status:string;realized_exit_units:number}>('select id,position_status,realized_exit_units from squad_receipts');assert.equal(receipts.rows.find((r)=>r.id===oa)!.position_status,'EXITED');assert.equal(String(receipts.rows.find((r)=>r.id===oa)!.realized_exit_units),'8000000');assert.equal(receipts.rows.find((r)=>r.id===ob)!.position_status,'ACTIVE');
  assert.equal(String((await db.query<{remaining_units:string}>('select remaining_units from gambo_position_lots where buy_operation=$1',[ob])).rows[0]!.remaining_units),'3000000');
  assert.equal((await db.query<{ok:boolean}>('select gambo_store_squad_mark($1,$2,$3,650000,750000,now(),$4) ok',[oa,'10000000','6150000','a'.repeat(64)])).rows[0]!.ok,false);
  assert.equal((await db.query("select * from squad_events where kind='sell'")).rows.length,1);
  const failed=await buy(a,wa,false);await db.query("update gambo_signing_challenges set state='failed',result='{\"fills\":[]}' where id=$1",[failed]);
  const invariant=(await db.query<{v:{balanced:boolean;reservationViolations:number;lotViolations:number}}>('select gambo_accounting_invariants() v')).rows[0]!.v;assert.equal(invariant.balanced,true);assert.equal(invariant.reservationViolations,0);assert.equal(invariant.lotViolations,0);
  const journals=await db.query<Record<string,unknown>>('select * from ledger_entries');for(const row of journals.rows)accountingJournalSchema.parse({...row,created_at:String(row.created_at)});
  await db.exec('set role service_role');await assert.rejects(db.query("insert into ledger_entries(event_key)values('forged')"),/permission denied/);await db.exec('reset role');await assert.rejects(db.query("update ledger_entries set phase='forged'"),/immutable/);
 }finally{await db.close();}
});
test('owner-reviewed provisioning is monotonic/idempotent; unknown cannot redeploy/reapprove, credentials are AAD-bound and READY needs a real refresh proof',async()=>{
 const db=await database(),priorKey=process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY;process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
 try{
  const signer=privateKeyToAccount(generatePrivateKey()),eoa=signer.address.toLowerCase(),user=crypto.randomUUID(),wid=crypto.randomUUID(),did='did:privy:provision-fixture',link=crypto.randomUUID(),now=Date.now();
  await db.query('insert into gambo_users(id,privy_did)values($1,$2)',[user,did]);
  await db.query("insert into gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at)values($1,$2,$3,$4,'{}','linked',now()+interval '2 minutes')",[link,user,eoa,crypto.randomUUID()]);await db.query('insert into gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id)values($1,$2,$3)',[user,eoa,link]);
  const begin=()=>db.query<{id:string}>('select gambo_begin_wallet_provision($1,$2,$3,$4,$5,$6) id',[user,did,eoa,wid,wallet,'20000000']);
  assert.equal((await begin()).rows[0]!.id,wid);assert.equal((await begin()).rows[0]!.id,wid);
  const base={ownerId:user,ownerDid:did,walletId:wid,ownerEoa:eoa,depositWallet:wallet,chainId:137,allowanceUnits:'20000000',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+120000).toISOString(),sponsorshipApprovalId:'FIXTURE-NOT-REAL-SPONSORSHIP',assessmentId:crypto.randomUUID(),acknowledgement:SETUP_ACKNOWLEDGEMENT,calls:[],credentialNonce:null,credentialTimestamp:null};
  const make=(phase:'DEPLOY'|'APPROVALS'|'CREDENTIALS')=>provisioningReviewSchema.parse({...base,id:crypto.randomUUID(),phase,calls:phase==='APPROVALS'?setupApprovalCalls('20000000'):[],credentialNonce:phase==='CREDENTIALS'?0:null,credentialTimestamp:phase==='CREDENTIALS'?String(Math.floor(now/1000)):null});
  const store=async(challenge:unknown,id:string,key=crypto.randomUUID())=>(await db.query<{v:{id:string;state:string}}>('select gambo_store_provision_step($1,$2,$3,$4::jsonb) v',[user,id,key,JSON.stringify(challenge)])).rows[0]!.v;
  const claim=async(id:string,auth:string|null=null)=>(await db.query<{ok:boolean}>('select gambo_claim_provision_step($1,$2,$3) ok',[id,user,auth])).rows[0]!.ok;
  const proof={chainId:137,wallet,finalized:true,deployed:true,nonceConsumed:true,codeHash:`0x${'c'.repeat(64)}`,blockHash:hash,blockNumber:'99'};
  const complete=(id:string,extra:unknown={})=>db.query('select gambo_complete_provision_step($1,$2,$3::jsonb)',[id,user,JSON.stringify({...proof,...extra as object})]);
  const deploy=make('DEPLOY'),dc={review:deploy,deploymentEnvelope:{from:eoa,to:'0x00000000000Fb5C9ADea0298D729A0CB3823Cc07',type:'WALLET-CREATE',metadata:'Deploy Deposit Wallet'}};
  validateProvisioningChallenge(dc,deploy,eoa);const key=crypto.randomUUID();await store(dc,deploy.id,key);assert.equal((await store(dc,deploy.id,key)).id,deploy.id);assert.equal(await claim(deploy.id),true);assert.equal(await claim(deploy.id),false);
  await db.query("select gambo_record_provision_submission($1,$2,null,null,true)",[deploy.id,user]);assert.equal(await claim(deploy.id),false);assert.equal((await db.query<{p:boolean}>('select gambo_wallet_has_pending($1,$2) p',[user,wid])).rows[0]!.p,true);
  assert.equal((await db.query<{ok:boolean}>('select gambo_revoke_provision_step($1,$2) ok',[deploy.id,crypto.randomUUID()])).rows[0]!.ok,false);
  assert.equal((await db.query<{s:string}>('select state s from gambo_wallet_provision_steps where id=$1',[deploy.id])).rows[0]!.s,'unknown');
  await complete(deploy.id);assert.equal((await db.query<{state:string}>('select state from gambo_wallet_provisioning')).rows[0]!.state,'DEPLOYED');
  const approvals=make('APPROVALS'),batch=walletBatchSchema.parse({domain:{name:'DepositWallet',version:'1',chainId:137,verifyingContract:wallet},primaryType:'Batch',types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}],Batch:[{name:'wallet',type:'address'},{name:'nonce',type:'uint256'},{name:'deadline',type:'uint256'},{name:'calls',type:'Call[]'}],Call:[{name:'target',type:'address'},{name:'value',type:'uint256'},{name:'data',type:'bytes'}]},message:{wallet,nonce:'7',deadline:String(Math.floor(now/1000)+600),calls:approvals.calls}}),ac={review:approvals,typedData:batch};
  validateProvisioningChallenge(ac,approvals,eoa);const signature=await signer.signTypedData(batch as never);assert.equal(await verifySetupSignature(ac,signature),true);
  assert.throws(()=>validateProvisioningChallenge({...ac,typedData:{...batch,message:{...batch.message,calls:batch.message.calls.slice(1)}}},approvals,eoa));assert.throws(()=>setupApprovalCalls(((1n<<256n)-1n).toString()));
  await store(ac,approvals.id);assert.equal(await claim(approvals.id),true);await assert.rejects(complete(approvals.id,{approvalsVerified:true,allowanceUnits:'21000000'}),/bounded/);await complete(approvals.id,{approvalsVerified:true,allowanceUnits:'20000000'});
  const auth=make('CREDENTIALS'),cc={review:auth,typedData:clobCredentialTypedData(eoa,0,auth.credentialTimestamp!)};validateProvisioningChallenge(cc,auth,eoa);
  const authSignature=await signer.signTypedData(cc.typedData as never);assert.equal(await verifySetupSignature(cc,authSignature),true);
  const binding={ownerId:user,walletId:wid},cipher=encryptProvisionAuth(authSignature,binding,auth.id);assert.equal(decryptProvisionAuth(cipher,binding,auth.id),authSignature);assert.throws(()=>decryptProvisionAuth(cipher,{...binding,walletId:crypto.randomUUID()},auth.id));
  await store(cc,auth.id);assert.equal(await claim(auth.id,cipher),true);
  const l2={key:crypto.randomUUID(),secret:'FIXTURE-NOT-A-KEY',passphrase:'FIXTURE'},encrypted=encryptL2Credentials(l2,binding);
  await db.query('select gambo_store_provision_credentials($1,$2,$3)',[auth.id,user,encrypted]);assert.deepEqual(decryptL2Credentials(encrypted,binding),l2);
  await assert.rejects(complete(auth.id,{approvalsVerified:true,l2Authenticated:true}),/refresh/);await complete(auth.id,{approvalsVerified:true,l2Authenticated:true,balanceAllowanceRefreshed:true});
  assert.equal((await db.query<{state:string}>('select state from gambo_wallet_provisioning')).rows[0]!.state,'READY');
  await db.query('select gambo_begin_wallet_provision($1,$2,$3,$4,$5,$6,true)',[user,did,eoa,wid,wallet,'30000000']);assert.equal((await db.query<{state:string}>('select state from gambo_wallet_provisioning')).rows[0]!.state,'DEPLOYED');
  await db.exec('set role service_role');await assert.rejects(db.query("update gambo_wallet_provisioning set state='READY'"),/permission denied/);await assert.rejects(db.query('insert into gambo_wallet_setup_assessments(id)values($1)',[crypto.randomUUID()]),/permission denied/);
 }finally{if(priorKey===undefined)delete process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY;else process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY=priorKey;await db.close();}
});
test('pinned SDK setup uses real WALLET-CREATE and captures bounded Batch without fake L2 credentials or a hidden submission',async()=>{
 const originalFetch=globalThis.fetch,keys=['POLY_BUILDER_API_KEY','POLY_BUILDER_SECRET','POLY_BUILDER_PASSPHRASE'] as const,old=Object.fromEntries(keys.map((k)=>[k,process.env[k]]));
 process.env.POLY_BUILDER_API_KEY=crypto.randomUUID();process.env.POLY_BUILDER_SECRET=Buffer.alloc(32,5).toString('base64');process.env.POLY_BUILDER_PASSPHRASE='FIXTURE-NOT-PROVIDER-ACCESS';
 try{
  const now=Date.now(),base={id:crypto.randomUUID(),ownerId:crypto.randomUUID(),ownerDid:'did:privy:recorded-sdk-fixture',walletId:crypto.randomUUID(),ownerEoa:owner,depositWallet:wallet,chainId:137,phase:'APPROVALS',allowanceUnits:'20000000',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+120000).toISOString(),sponsorshipApprovalId:'FIXTURE',assessmentId:crypto.randomUUID(),approvalVersion:'dual-v2',acknowledgement:DUAL_V2_SETUP_ACKNOWLEDGEMENT,calls:setupApprovalCalls('20000000','dual-v2'),credentialNonce:null,credentialTimestamp:null};
  let writes=0,reads=0;
  globalThis.fetch=async(input,init)=>{const request=new Request(input,init),url=new URL(request.url);assert.equal(url.origin,'https://relayer-v2.polymarket.com');
   if(request.method==='GET'){reads++;assert.equal(url.pathname,'/v1/account/transactions/params');assert.equal(url.searchParams.get('type'),'WALLET');return Response.json({address:owner,nonce:'7'});}
   writes++;assert.equal(url.pathname,'/submit');const body=await request.json();assert.deepEqual(body,{from:owner,metadata:'Deploy Deposit Wallet',to:'0x00000000000Fb5C9ADea0298D729A0CB3823Cc07',type:'WALLET-CREATE'});return Response.json({transactionID:'fixture-original-deploy',transactionHash:null,state:'STATE_NEW'});
  };
  const account={id:base.walletId,ownerEoa:owner,depositWallet:wallet},review=provisioningReviewSchema.parse(base),prepared=await prepareSetupApprovalBatch(account,review);assert.equal(reads,1);assert.equal(writes,0);validateProvisioningChallenge(prepared,review,owner);
  const deployReview=provisioningReviewSchema.parse({...base,phase:'DEPLOY',calls:[]}),challenge={review:deployReview,deploymentEnvelope:{from:owner,to:'0x00000000000Fb5C9ADea0298D729A0CB3823Cc07',type:'WALLET-CREATE' as const,metadata:'Deploy Deposit Wallet' as const}};
  assert.equal((await submitSetup(account,challenge)).transactionId,'fixture-original-deploy');assert.equal(writes,1);
  writes=0;globalThis.fetch=async()=>{writes++;throw new Error('FIXTURE lost acknowledgement');};await assert.rejects(submitSetup(account,challenge));assert.equal(writes,1);
 }finally{globalThis.fetch=originalFetch;for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});
