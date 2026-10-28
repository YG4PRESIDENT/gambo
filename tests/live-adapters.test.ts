import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { encodeAbiParameters,encodeEventTopics,erc20Abi } from 'viem';
import { executionEnvironment,clientSandboxMode } from '@gambo/core/execution-env';
import { FUEL_USDC,FUEL_PACK_UNITS,fuelReviewSchema,fuelTransferData,fuelTransaction,requestFuelPayment } from '@gambo/core/fuel';
import { liveAiConfiguration,liveCopilot } from '../src/lib/server/interpretation/live-copilot';
import { kalshiInventory,compareKalshiLeg,rulesHash,KALSHI_CACHE_MS } from '../src/lib/server/reference/kalshi';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import { rawEvent } from './fixtures';
import { verifiedFuelEvidence } from '../src/lib/server/fuel/runtime';
import { migrationManifest,migrationHistoryMatches } from '../tools/lib/migrations.mjs';
import { namedDatabaseTarget,migrationSql } from '../tools/deploy-db.mjs';
import { publicClientEnvironment } from '../tools/export-client.mjs';
const payer=`0x${'1'.repeat(40)}` as const,merchant=`0x${'2'.repeat(40)}` as const,txhash=`0x${'a'.repeat(64)}` as const,blockHash=`0x${'b'.repeat(64)}` as const;
function review(){return fuelReviewSchema.parse({id:crypto.randomUUID(),ownerId:crypto.randomUUID(),ownerDid:'did:privy:fixture-only',ownerEoa:payer,merchant,chainId:137,asset:FUEL_USDC,
  amountUnits:FUEL_PACK_UNITS,credits:20,nonce:'3',gasLimit:'100000',maxFeePerGas:'30000000000',maxPriorityFeePerGas:'2000000000',startBlock:'9',
  issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+120000).toISOString(),checkoutApprovalRef:'FIXTURE-CHECKOUT-NOT-LIVE-ACCEPTANCE'});}
const env={EXECUTION_ENV:'live',OPENAI_API_KEY:'fixture-not-a-real-key',AI_USE_CASE_APPROVAL_REF:'fixture-only',AI_ACCOUNT_APPROVAL_REF:'fixture-only',AI_SPEND_APPROVAL_REF:'fixture-only'};
const event=normalizeGammaEvent(rawEvent(),{competition:'nfl',seriesId:'12185'})!;
const catalog={source:'polymarket-gamma' as const,priceKind:'indicative' as const,fetchedAt:new Date().toISOString(),coverage:{eventEndDateMin:new Date().toISOString()},events:[event],unavailableCompetitions:[],truncatedCompetitions:[]};
function responseFor(input:Record<string,unknown>,provider:'openai'|'gemini',bad=false){
  const data=JSON.parse(String(provider==='openai'?input.input:((input.contents as {parts:{text:string}[]}[])[0]!.parts[0]!.text)));
  const clauses=data.clauses.map((c:{id:string;candidates:{id:string;side:string;outcome:string}[]})=>{
    const selected=c.candidates.find((candidate)=>candidate.outcome==='Broncos')!;assert.ok(selected,'Fixture catalog supplied exact team outcomes');
    return {clauseId:c.id,candidateId:bad?'invented-market':selected.id,side:selected.side,question:null};
  });
  const text=JSON.stringify({clauses,recommendedMode:'SINGLE',commentary:'Exact fixture. Review the rules and your price.'});
  return provider==='openai'?{status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]}:{candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]};
}

test('execution mode fails closed on conflicts; public export cannot inherit server keys or publish Sandbox',()=>{
  assert.equal(executionEnvironment({}),'live');assert.equal(executionEnvironment({EXECUTION_ENV:'sandbox'}),'sandbox');assert.equal(clientSandboxMode(undefined,'true'),true);
  assert.throws(()=>executionEnvironment({EXECUTION_ENV:'live',SANDBOX_EXECUTION_MODE:'true'}),/conflicts/);
  assert.throws(()=>executionEnvironment({EXECUTION_ENV:'paper'}),/must be/);
  const clean=publicClientEnvironment({EXECUTION_ENV:'live',NODE_ENV:'production',EXPO_PUBLIC_API_URL:'https://api.example.com',OPENAI_API_KEY:'must-not-leak',SUPABASE_SERVICE_ROLE_KEY:'must-not-leak',POLY_BUILDER_SECRET:'must-not-leak'});
  assert.equal(clean.EXPO_PUBLIC_EXECUTION_ENV,'live');assert.equal(clean.EXPO_PUBLIC_SANDBOX_EXECUTION_MODE,'false');assert.equal(JSON.stringify(clean).includes('must-not-leak'),false);
  assert.throws(()=>publicClientEnvironment({EXECUTION_ENV:'sandbox',NODE_ENV:'production'}),/Sandbox/);
});

test('live Co-Pilot makes one bounded structured OpenAI/Gemini request; unknown IDs never become picks',async()=>{
  for(const provider of ['openai','gemini'] as const){
    let calls=0;const selectedEnv=provider==='openai'?env:{...env,OPENAI_API_KEY:undefined,GEMINI_API_KEY:'fixture-only-key'};
    const transport:typeof fetch=async(url,options)=>{calls++;assert.ok(String(url).startsWith(provider==='openai'?'https://api.openai.com/':'https://generativelanguage.googleapis.com/'));
      assert.ok(!String(url).includes('fixture-only-key'));assert.equal(options?.redirect,'error');const body=JSON.parse(String(options?.body));
      assert.equal(provider==='openai'?body.max_output_tokens:body.generationConfig.maxOutputTokens,1500);
      if(provider==='openai')assert.equal(body.text.format.strict,true);else assert.equal(body.generationConfig.responseFormat.text.mimeType,'APPLICATION_JSON');
      return Response.json(responseFor(body,provider));};
    const result=await liveCopilot('Broncos win $30.000001',catalog,{env:selectedEnv,reserve:async()=>true,transport});
    assert.equal(calls,1);assert.equal(result.engine,provider);assert.equal(result.mentionedAmount,'30.000001');assert.equal(result.selections[0]!.leg.marketId,event.markets[0]!.id);
  }
  const rejected=await liveCopilot('Broncos win',catalog,{env,reserve:async()=>true,transport:async(_url,options)=>Response.json(responseFor(JSON.parse(String(options?.body)),'openai',true))});
  assert.equal(rejected.selections.length,0);assert.ok(rejected.questions.length);
});

test('no keys, Sandbox, denied quota, malformed or offline AI return catalog without retry/market substitution',async()=>{
  for(const configuration of [{EXECUTION_ENV:'live'},{...env,EXECUTION_ENV:'sandbox'},env]){
    let calls=0;const result=await liveCopilot('Broncos win',catalog,{env:configuration,reserve:async()=>false,transport:async()=>{calls++;throw new Error('Unexpected paid request');}});
    assert.equal(result.engine,'catalog-copilot');assert.equal(calls,0);assert.equal(result.selections[0]!.leg.marketId,event.markets[0]!.id);
  }
  let calls=0;const offline=await liveCopilot('Broncos win',catalog,{env,reserve:async()=>true,transport:async()=>{calls++;throw new Error('fixture network timeout');}});
  assert.equal(calls,1);assert.equal(offline.engine,'catalog-copilot');assert.equal(liveAiConfiguration({OPENAI_API_KEY:'fixture-only'}).enabled,false);
  for(const amount of ['$20abc','$30.0000001','$20 each']){
    const invalid=await liveCopilot(`Broncos win ${amount}`,catalog,{env:{EXECUTION_ENV:'live'}});assert.equal(invalid.mentionedAmount,null);assert.ok(invalid.questions.length);
  }
});

test('Kalshi live public inventory caches only 15 seconds; unreviewed/insufficient references are not arbitrage/model fallbacks',async()=>{
  const original=globalThis.fetch,clock=Date.now;let now=clock(),calls=0;
  try{
    Date.now=()=>now;globalThis.fetch=async()=>{calls++;return Response.json({markets:[{ticker:'TEST-NBA',title:'Fixture',rules_primary:'Fixture rules',status:'active'}]});};
    await kalshiInventory('nba');await kalshiInventory('nba');assert.equal(calls,1);now+=KALSHI_CACHE_MS+1;await kalshiInventory('nba');assert.equal(calls,2);
  }finally{globalThis.fetch=original;Date.now=clock;}
  const leg={eventId:'991',marketId:'992',outcomeIndex:0,label:'Fixture',pricePpm:'400000',source:'live-reference' as const};
  const missing=await compareKalshiLeg(leg,{model:false,rules:'Fixture rules',executionAskPpm:'400000',pairs:[]});
  assert.equal(missing.source,'unavailable');assert.equal(missing.improvementBps,null);
  const thin=await compareKalshiLeg(leg,{model:false,rules:'Fixture rules',executionAskPpm:'400000',sharesUnits:'2000000',pairs:[{legKey:'991:992:0',ticker:'FIXTURE',side:'yes',polymarketRulesHash:rulesHash('Fixture rules'),kalshiRulesHash:rulesHash('Fixture rules\n'),reviewRef:'FIXTURE-NOT-REAL-APPROVAL'}],
    transport:async(url)=>Response.json(String(url).endsWith('/orderbook?depth=20')?{orderbook_fp:{no_dollars:[['0.5500','1.00']],yes_dollars:[]}}:{market:{ticker:'FIXTURE',title:'Fixture',rules_primary:'Fixture rules',status:'active'}})});
  assert.equal(thin.source,'kalshi');assert.equal(thin.improvementBps,null);
});

test('Fuel wallet request pins native USDC/merchant/nonce/gas; no automatic send retry or foreign wallet',async()=>{
  const r=review(),methods:string[]=[];let sent:unknown;
  const rpc=async(request:{method:string;params?:unknown[]})=>{methods.push(request.method);if(request.method==='eth_chainId')return '0x89';if(request.method==='eth_accounts')return [payer];if(request.method==='eth_getTransactionCount')return '0x3';sent=request.params?.[0];return txhash;};
  assert.equal(await requestFuelPayment(r,payer,rpc),txhash);assert.deepEqual(sent,fuelTransaction(r));assert.equal(methods.filter((m)=>m==='eth_sendTransaction').length,1);
  await assert.rejects(requestFuelPayment(r,merchant,rpc),/account changed/);
  const before=methods.length;await assert.rejects(requestFuelPayment({...r,asset:'0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174'},payer,rpc));assert.equal(methods.length,before);
  let writes=0;await assert.rejects(requestFuelPayment(r,payer,async(request)=>{if(request.method==='eth_chainId')return '0x89';if(request.method==='eth_accounts')return [payer];if(request.method==='eth_getTransactionCount')return '0x4';writes++;return txhash;}),/nonce changed/);assert.equal(writes,0);
});

function receiptFixture(r:ReturnType<typeof review>){
  const log={address:FUEL_USDC,data:encodeAbiParameters([{type:'uint256'}],[4990000n]),topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:payer,to:merchant}}),logIndex:1};
  const tx={hash:txhash,from:payer,to:FUEL_USDC,value:0n,input:fuelTransferData(merchant),nonce:3,chainId:137,maxFeePerGas:30000000000n,maxPriorityFeePerGas:2000000000n,gas:100000n,blockHash};
  const receipt={status:'success',transactionHash:txhash,gasUsed:50000n,blockNumber:10n,blockHash,logs:[log]};
  let finalized=11n,canonical=blockHash;
  const chain={getChainId:async()=>137,getTransaction:async()=>tx,getTransactionReceipt:async()=>receipt,getBlock:async(args:{blockTag?:string})=>({number:args.blockTag==='finalized'?finalized:10n,hash:args.blockTag==='finalized'?txhash:canonical})};
  return {r,log,tx,receipt,chain,setFinalized:(n:bigint)=>{finalized=n;},setCanonical:(h:typeof blockHash)=>{canonical=h;}};
}
test('Fuel credit requires the exact sole debit and finalized canonical receipt, never acknowledgements or counterfeit asset',async()=>{
  const f=receiptFixture(review());const evidence=await verifiedFuelEvidence(f.r,txhash,f.chain as never);assert.equal(evidence.amountUnits,'4990000');assert.equal(evidence.finalized,true);
  f.receipt.logs.push({...f.log,logIndex:2});await assert.rejects(verifiedFuelEvidence(f.r,txhash,f.chain as never),/sole USDC debit/);f.receipt.logs.pop();
  f.setFinalized(9n);await assert.rejects(verifiedFuelEvidence(f.r,txhash,f.chain as never),/not proved/);f.setFinalized(11n);
  f.tx.nonce=4;await assert.rejects(verifiedFuelEvidence(f.r,txhash,f.chain as never),/not proved/);f.tx.nonce=3;
  f.log.address=merchant;await assert.rejects(verifiedFuelEvidence(f.r,txhash,f.chain as never),/sole USDC debit/);
});

test('Fuel SQL admits one wallet attempt, credits +20 once, preserves analysis idempotency and denies direct credit writes',async()=>{
  const db=new PGlite();try{
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
    const manifest=await migrationManifest();for(const m of manifest)await db.exec(m.sql);
    const r=review(),challenge=crypto.randomUUID();
    await db.query('insert into gambo_users(id,privy_did) values($1,$2)',[r.ownerId,r.ownerDid]);
    await db.query("insert into gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at) values($1,$2,$3,$4,'{}','linked',now()+interval '2 minutes')",[challenge,r.ownerId,payer,crypto.randomUUID()]);
    await db.query('insert into gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id) values($1,$2,$3)',[r.ownerId,payer,challenge]);
    await db.query('select gambo_prepare_fuel($1,$2::jsonb)',[r.ownerId,JSON.stringify(r)]);
    const claim=()=>db.query<{value:boolean}>('select gambo_claim_fuel($1,$2) value',[r.ownerId,r.id]);
    assert.equal((await claim()).rows[0]!.value,true);assert.equal((await claim()).rows[0]!.value,false);
    assert.equal((await db.query<{value:boolean}>('select gambo_revoke_fuel($1,$2) value',[r.ownerId,r.id])).rows[0]!.value,false);
    await db.query('select gambo_attach_fuel_hash($1,$2,$3)',[r.ownerId,r.id,txhash]);
    const proof={chainId:137,transactionHash:txhash,payer,merchant,amountUnits:'4990000',logIndex:1,finalized:true};
    await assert.rejects(db.query('select gambo_confirm_fuel($1,$2,$3::jsonb)',[r.ownerId,r.id,JSON.stringify({...proof,finalized:false})]),/Verified original receipt/);
    for(let i=0;i<2;i++)await db.query('select gambo_confirm_fuel($1,$2,$3::jsonb)',[r.ownerId,r.id,JSON.stringify(proof)]);
    assert.equal((await db.query<{fuel_balance:number}>('select fuel_balance from gambo_users where id=$1',[r.ownerId])).rows[0]!.fuel_balance,25);
    const action=crypto.randomUUID(),result={engine:'openai',heading:'FIXTURE',summary:'Fixture compute receipt, not live acceptance'};
    for(let i=0;i<2;i++)await db.query('select gambo_consume_fuel($1,$2,$3,$4,$5::jsonb)',[r.ownerId,action,'deep_scan','fixture-input-hash',JSON.stringify(result)]);
    assert.equal((await db.query<{fuel_balance:number}>('select fuel_balance from gambo_users where id=$1',[r.ownerId])).rows[0]!.fuel_balance,24);
    const reservation=crypto.randomUUID();
    assert.equal((await db.query<{value:boolean}>('select gambo_reserve_ai($1,1,1) value',[reservation])).rows[0]!.value,true);
    assert.equal((await db.query<{value:boolean}>('select gambo_reserve_ai($1,1,1) value',[reservation])).rows[0]!.value,false);
    assert.equal((await db.query<{value:boolean}>('select gambo_reserve_ai($1,1,1) value',[crypto.randomUUID()])).rows[0]!.value,false);
    await db.exec('set role service_role');await assert.rejects(db.query('update gambo_users set fuel_balance=999 where id=$1',[r.ownerId]),/permission denied/);
    await assert.rejects(db.query('insert into gambo_users(privy_did,fuel_balance) values($1,999)',['did:privy:forged-fuel']),/permission denied/);
    await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from gambo_fuel_receipts'),/permission denied/);
  }finally{await db.close();}
});

test('remote migration plan is immutable and named-target/TLS guarded; it does not pretend keys equal deployed history',async()=>{
  const manifest=await migrationManifest();assert.equal(manifest.length,16);assert.equal(migrationHistoryMatches(manifest,manifest),true);assert.equal(migrationHistoryMatches(manifest,manifest.slice(0,-1)),false);
  const project='abcdefghijklmnopqrst',target={SUPABASE_URL:`https://${project}.supabase.co`,DATABASE_URL:`postgresql://postgres:fixture-password@db.${project}.supabase.co:5432/postgres`};
  const connection=namedDatabaseTarget(target,project,project);assert.equal(connection.PGSSLMODE,'verify-full');assert.equal(connection.PGHOST,`db.${project}.supabase.co`);
  assert.throws(()=>namedDatabaseTarget(target,project,'anotherproject'),/explicit/);assert.throws(()=>namedDatabaseTarget({...target,SUPABASE_URL:'https://different.supabase.co'},project,project),/do not match/);
  const sql=migrationSql(manifest);assert.ok(sql.includes('Unknown or changed migration history'));assert.ok(sql.includes('begin;'));assert.ok(sql.endsWith('commit;\n'));assert.equal(sql.includes('fixture-password'),false);
});
