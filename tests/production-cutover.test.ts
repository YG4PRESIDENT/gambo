// All identities, signatures, approvals and receipts below are isolated test fixtures.
// Public rule text is an observed counterexample, NOT a real-money/provider acceptance seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportSPKI, SignJWT } from 'jose';
import { encodeAbiParameters, encodeEventTopics, erc20Abi } from 'viem';
import { PGlite } from '@electric-sql/pglite';
import { createDraft } from '@gambo/core/bets';
import { fundingDollarCap } from '@gambo/core/funding';
import { catalogEventSchema } from '@gambo/core/markets';
import { ledgerEntrySchema, fifoCostBasis } from '@gambo/core/ledger';
import { walletActionChallengeSchema, transferCollateralData, validateWalletActionChallenge } from '@gambo/core/wallet-actions';
import { FUEL_USDC } from '@gambo/core/fuel';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { liveAiConfiguration, requestStructuredCopilot } from '../src/lib/server/interpretation/open-weights';
import { canonicalTeam, canonicalDictionarySummary, compareCanonicalMarket } from '../src/lib/server/reference/canonical-sports';
import { verifyWalletActionLogs } from '../src/lib/server/withdrawals/receipt';
import { walletActionDigest } from '../src/lib/server/withdrawals/sdk';
import { verifyIssuedAssessment } from '../src/lib/server/security/issued-assessment';
import { evaluateFinancialAssessment } from '../src/lib/server/security/financial-policy';
import { privySessionToken } from '../src/lib/server/auth/token';
import { verifyPrivySession } from '../src/lib/server/trading/session';
import { migrationManifest } from '../tools/lib/migrations.mjs';
const owner='0x1111111111111111111111111111111111111111',wallet='0x2222222222222222222222222222222222222222',treasury='0x3333333333333333333333333333333333333333';
const aiEnv={EXECUTION_ENV:'live',LLM_PRIMARY_BASE_URL:'https://primary.example.com/v1',LLM_PRIMARY_API_KEY:'fixture-only',LLM_FALLBACK_BASE_URL:'https://fallback.example.com/v1',LLM_FALLBACK_API_KEY:'fixture-only',AI_USE_CASE_APPROVAL_REF:'fixture',AI_ACCOUNT_APPROVAL_REF:'fixture',AI_SPEND_APPROVAL_REF:'fixture'};
test('open-weight failover reserves each bounded attempt, disables interactive thinking and enables only explicit deep scans',async()=>{
  const config=liveAiConfiguration(aiEnv);assert.equal(config.interactivePrimaryTimeoutMs,550);assert.ok(config.interactiveFallbackTimeoutMs<2500);
  for(const deepScan of [false,true]){
    const reserved:string[]=[],bodies:Record<string,unknown>[]=[];
    const result=await requestStructuredCopilot(config,{clauses:[]},aiEnv,async(url,options)=>{
      const body=JSON.parse(String(options?.body));bodies.push(body);assert.equal(body.thinking.type,deepScan?'enabled':'disabled');assert.equal(options?.redirect,'error');
      if(String(url).includes('primary'))throw new DOMException('fixture timeout','TimeoutError');
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({clauses:[],recommendedMode:'SINGLE',commentary:'Exact context only.'})}}]});
    },{deepScan,reserve:async(slot)=>{reserved.push(slot);return true;}});
    assert.deepEqual(reserved,['primary','fallback']);assert.equal(bodies.length,2);assert.equal(result.engine,'glm');
  }
  for(const base of ['http://localhost:8000','https://user:password@model.example.com/v1','https://model.example.com/v1?key=secret','https://127.0.0.1/v1'])assert.equal(liveAiConfiguration({...aiEnv,LLM_PRIMARY_BASE_URL:base,LLM_FALLBACK_API_KEY:undefined}).enabled,false);
  await assert.rejects(requestStructuredCopilot(config,{},aiEnv,async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{}'}}]}),{reserve:async()=>true}),/No confirmed/);
});
const polyRules='In the upcoming NBA game, scheduled for October 28 at 7:00PM ET:\nIf the Heat win, the market will resolve to "Heat".\nIf the Hawks win, the market will resolve to "Hawks".\nIf the game is postponed, this market will remain open until the game has been completed.\nIf the game is canceled entirely, with no make-up game, this market will resolve 50-50.\nThe result will be determined based on the final score including any overtime periods.';
const kalshiRules='If the game is postponed but begins within 48 hours of its originally scheduled start time, the market will remain open and resolve based on the official final result. If the game is cancelled or not started within 48 hours of its originally scheduled start, all markets will resolve to a fair price.';
function nbaFixture(){return catalogEventSchema.parse({id:'1232654',title:'Heat vs. Hawks',slug:'nba-mia-atl-2026-10-28',competition:'nba',sport:'basketball',startsAt:'2026-10-28T23:00:00Z',fixture:{away:'Heat',home:'Hawks',source:'gamma-ordering'},live:false,volume:0,
  markets:[{id:'6032746',eventId:'1232654',question:'Heat vs. Hawks',slug:'fixture',marketType:'moneyline',rules:polyRules,conditionId:null,groupTitle:null,line:null,clobStatus:'paused',comboStatus:'unknown',outcomes:[{index:0,label:'Heat',clobTokenId:null,comboPositionId:null,referencePrice:null},{index:1,label:'Hawks',clobTokenId:null,comboPositionId:null,referencePrice:null}]}]});}
test('canonical teams/dates normalize actual naming without fuzzy guesses; observed NBA settlement mismatch cannot seed a verified edge',()=>{
  assert.deepEqual(canonicalDictionarySummary().competitions,{nfl:32,cfb:762,nba:30});assert.equal(canonicalTeam('nfl','Broncos'),canonicalTeam('nfl','Denver Broncos'));
  assert.equal(canonicalTeam('nfl','New York'),null);assert.equal(canonicalTeam('cfb','Tigers'),null);assert.equal(canonicalTeam('nba','Broncos'),null);
  const event=nbaFixture(),market=event.markets[0]!,reference={ticker:'KXNBAGAME-26OCT28MIAATL-MIA',title:'Miami wins',rules_primary:'If Miami wins the Miami vs Atlanta Pro Basketball game originally scheduled for Oct 28, 2026, then the market resolves to Yes.',rules_secondary:kalshiRules};
  const mismatch=compareCanonicalMarket(event,market,0,reference);assert.ok(mismatch.canonicalKey);assert.equal(mismatch.termsVerified,false);assert.ok(mismatch.reasons.includes('SETTLEMENT_POSTPONE_MISMATCH'));assert.ok(mismatch.reasons.includes('SETTLEMENT_CANCELLATION_MISMATCH'));
  const samePolicy={...reference,rules_secondary:polyRules.slice(polyRules.indexOf('If the game is postponed'))};
  assert.equal(compareCanonicalMarket(event,market,0,samePolicy).termsVerified,true); // Deliberate identical-policy fixture; NOT the observed Kalshi contract.
  assert.equal(compareCanonicalMarket(event,{...market,rules:polyRules.replace('If the game is postponed','Unless a player withdraws, the market is void. If the game is postponed')},0,samePolicy).termsVerified,false);
  assert.equal(compareCanonicalMarket(event,market,0,{...samePolicy,rules_primary:reference.rules_primary.replace('Oct 28','Oct 29')}).canonicalKey,null);
  assert.equal(compareCanonicalMarket({...event,fixture:undefined},market,0,samePolicy).termsVerified,false);
});
test('session headers have no cookie/query downgrade and ES256 verifies audience, session, identity and chronology',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('ES256'),key=await exportSPKI(publicKey);
  const token=await new SignJWT({sid:'fixture-session'}).setProtectedHeader({alg:'ES256',typ:'JWT'}).setSubject('did:privy:fixture-owner').setIssuer('privy.io').setAudience('fixture-app').setIssuedAt().setExpirationTime('2m').sign(privateKey);
  assert.equal(privySessionToken(new Headers({'privy-id-token':token})),token);assert.equal(await verifyPrivySession(token,'fixture-app',key),'did:privy:fixture-owner');
  assert.throws(()=>privySessionToken(new Headers({authorization:'Basic x','privy-id-token':token})));assert.throws(()=>privySessionToken(new Headers({authorization:`Bearer ${token}`,'privy-id-token':'different'})));assert.throws(()=>privySessionToken(new Headers({cookie:`privy-token=${token}`})));
  await assert.rejects(verifyPrivySession(token,'other-app',key));
  const future=await new SignJWT({sid:'fixture-session'}).setProtectedHeader({alg:'ES256',typ:'JWT'}).setSubject('did:privy:fixture-owner').setIssuer('privy.io').setAudience('fixture-app').setIssuedAt(Math.floor(Date.now()/1000)+120).setExpirationTime('5m').sign(privateKey);
  await assert.rejects(verifyPrivySession(future,'fixture-app',key),/chronology/);
});
async function sqlDatabase(){const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');for(const m of await migrationManifest())await db.exec(m.sql);return db;}
test('production room SQL locks revisions, preserves pick authors/personal amounts and enforces scoped read-only realtime RLS',async()=>{
  const db=await sqlDatabase();try{
    const a=crypto.randomUUID(),b=crypto.randomUUID(),room=crypto.randomUUID(),publicA=crypto.randomUUID(),publicB=crypto.randomUUID();
    for(const [id,did]of[[a,'did:privy:room-a-fixture'],[b,'did:privy:room-b-fixture']])await db.query('insert into gambo_users(id,privy_did)values($1,$2)',[id,did]);
    const first={eventId:'101',marketId:'201',outcomeIndex:0},second={eventId:'102',marketId:'202',outcomeIndex:1},picks=[{leg:first,label:'Fixture A',addedBy:publicA}];
    const initial={input:{text:'Squad draft',budgetUnits:'25000000',mode:'single',legs:[first]},picks,source:'live'};
    const mutate=(owner:string,kind:string,revision:number,body:unknown)=>db.query<{ok:boolean}>('select gambo_squad_mutate($1,$2,$3,$4,$5::jsonb) ok',[owner,room,kind,revision,JSON.stringify(body)]);
    assert.equal((await mutate(a,'create',1,{title:'Fixture private room',displayName:'A',memberId:publicA,draft:initial})).rows[0]!.ok,true);
    await mutate(b,'join',1,{displayName:'B'});const member=(await db.query<{public_id:string}>('select public_id from squad_members where room_id=$1 and owner_id=$2',[room,b])).rows[0]!.public_id;
    const next={input:{text:'Squad draft',budgetUnits:'25000000',mode:'combo',legs:[first,second]},picks:[...picks,{leg:second,label:'Fixture B',addedBy:member}],source:'live'};
    await assert.rejects(mutate(b,'edit',1,{draft:{...initial,picks:[{...picks[0],label:'Steal A'}]}}),/author/);
    assert.equal((await mutate(b,'edit',1,{draft:next})).rows[0]!.ok,true);assert.equal((await mutate(a,'edit',1,{draft:initial})).rows[0]!.ok,false);
    await assert.rejects(mutate(b,'lock',2,{}),/creator/);await mutate(a,'lock',2,{});assert.equal((await mutate(b,'edit',2,{draft:next})).rows[0]!.ok,false);
    const personal=createDraft({...next.input,text:'Personal reviewed tail',budgetUnits:'30000001'},b);
    await db.query('select gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[b,personal.draftId,personal.id,JSON.stringify(personal.input)]);
    assert.equal((await db.query<{ok:boolean}>("select gambo_bind_squad($1,$2,$3,2,'ride',null) ok",[b,personal.id,room])).rows[0]!.ok,true);
    assert.equal((await db.query<{ok:boolean}>("select gambo_bind_squad($1,$2,$3,2,'ride',null) ok",[a,personal.id,room])).rows[0]!.ok,false);
    const walletId=crypto.randomUUID();await db.query("insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status)values($1,$2,137,$3,$4,'ready')",[walletId,b,owner,wallet]);
    const operation=async(revision:typeof personal)=>{const q=crypto.randomUUID(),op=crypto.randomUUID();
      await db.query("insert into gambo_buy_quotes(id,owner_id,wallet_id,draft_revision_id,payload,expires_at)values($1,$2,$3,$4,'{\"mode\":\"combo\"}',now()+interval '2 minutes')",[q,b,walletId,revision.id]);
      await db.query("insert into gambo_execution_quotes(id,owner_id,wallet_id,payload,expires_at,review_quote_id)values($1,$2,$3,$4::jsonb,now()+interval '2 minutes',$1)",[q,b,walletId,JSON.stringify({draftRevisionId:revision.id})]);
      await db.query("insert into gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at)values($1,$2,$3,$4,$5::jsonb,now()+interval '2 minutes')",[op,q,b,walletId,JSON.stringify({challenge:{review:{mode:'combo',order:{tokenId:'777'},labels:['Fixture A','Fixture B'],totalDebitUnits:'30000001'}}})]);return op;};
    const op=await operation(personal);assert.equal((await db.query<{ok:boolean}>('select gambo_claim_signature($1,$2) ok',[op,a])).rows[0]!.ok,false);
    assert.equal((await db.query<{ok:boolean}>('select gambo_claim_signature($1,$2) ok',[op,b])).rows[0]!.ok,true);
    const fills=[{id:'fixture-canonical-log',positionId:'777',quantityUnits:'5000000',principalUnits:'2500000',platformFeeUnits:'100',builderFeeUnits:'50',transactionHash:`0x${'b'.repeat(64)}`}];
    await db.query("update gambo_signing_challenges set state='filled',result=$1::jsonb where id=$2",[JSON.stringify({fills}),op]);
    assert.equal((await db.query('select * from squad_receipts where id=$1',[op])).rows.length,1); // Same confirmed-fill transaction, not delayed worker acknowledgement.
    assert.equal((await db.query<{ok:boolean}>('select gambo_publish_squad_receipt($1) ok',[op])).rows[0]!.ok,false);
    assert.equal((await db.query<{body:{stakeUnits:string}}> ('select body from squad_receipts where id=$1',[op])).rows[0]!.body.stakeUnits,'2500150');
    const another=createDraft({...personal.input,budgetUnits:'15000000'},b);await db.query('select gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[b,another.draftId,another.id,JSON.stringify(another.input)]);
    assert.equal((await db.query<{ok:boolean}>("select gambo_bind_squad($1,$2,$3,2,'ride',null) ok",[b,another.id,room])).rows[0]!.ok,true);
    const secondOp=await operation(another);assert.equal((await db.query<{ok:boolean}>('select gambo_claim_signature($1,$2) ok',[secondOp,b])).rows[0]!.ok,false);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:b,purpose:'squad-realtime',roomId:room})]);await db.exec('set role authenticated');
    assert.equal((await db.query('select public_id from squad_members')).rows.length,2);await assert.rejects(db.query('select owner_id from squad_members'),/permission denied/);await assert.rejects(db.query("update squad_draft_revisions set draft='{}'"),/permission denied/);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:b,purpose:'squad-realtime',roomId:publicB})]);await db.exec('set role authenticated');assert.equal((await db.query('select public_id from squad_members')).rows.length,0);
  }finally{await db.close();}
});
function fuelChallenge(ownerId:string,walletId:string,asset:typeof FUEL_USDC|typeof POLYGON_COLLATERAL=FUEL_USDC){
  const now=Date.now(),id=crypto.randomUUID(),terms={kind:'fuel_purchase',asset,recipient:treasury,amountUnits:'4990000',credits:20,platform:'ios',commerceAssessmentId:crypto.randomUUID()},calls=[{target:asset,value:'0',data:transferCollateralData(treasury,'4990000')}];
  return walletActionChallengeSchema.parse({review:{id,ownerId,walletId,ownerEoa:owner,depositWallet:wallet,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),nonce:'7',deadline:String(Math.floor((now+120000)/1000)),terms,calls,bankPayout:false,gasSponsored:true,sponsorshipApprovalId:'FIXTURE-NOT-PROVIDER-APPROVAL'},
    typedData:{domain:{name:'DepositWallet',version:'1',chainId:137,verifyingContract:wallet},primaryType:'Batch',types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}],Batch:[{name:'wallet',type:'address'},{name:'nonce',type:'uint256'},{name:'deadline',type:'uint256'},{name:'calls',type:'Call[]'}],Call:[{name:'target',type:'address'},{name:'value',type:'uint256'},{name:'data',type:'bytes'}]},message:{wallet,nonce:'7',deadline:String(Math.floor((now+120000)/1000)),calls}}});
}
test('gasless native/web Fuel is an exact separate DepositWallet batch, never an allowance, wager or duplicate debit',()=>{
  for(const asset of[FUEL_USDC,POLYGON_COLLATERAL]as const){const c=fuelChallenge(crypto.randomUUID(),crypto.randomUUID(),asset);
    assert.doesNotThrow(()=>validateWalletActionChallenge(c,c.review,owner));
    const log={address:asset,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:wallet,to:treasury}}).filter((topic):topic is `0x${string}`=>typeof topic==='string'),data:encodeAbiParameters([{type:'uint256'}],[4990000n]),logIndex:1};
    assert.doesNotThrow(()=>verifyWalletActionLogs(c,[log]));assert.throws(()=>verifyWalletActionLogs(c,[log,{...log,logIndex:2}]));assert.throws(()=>verifyWalletActionLogs(c,[{...log,address:'0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174'}]));
    assert.throws(()=>validateWalletActionChallenge({...c,typedData:{...c.typedData,message:{...c.typedData.message,calls:[]}}},c.review,owner));
  }
});
test('confirmed gasless receipt credits +20 once and app cannot issue billing acceptance; ledger is exact, immutable and not spendable cash',async()=>{
  const db=await sqlDatabase();try{
    const ownerId=crypto.randomUUID(),walletId=crypto.randomUUID(),did='did:privy:gasless-fixture',c=fuelChallenge(ownerId,walletId),terms=c.review.terms;
    if(terms.kind!=='fuel_purchase')throw new Error('fixture');
    await db.query('insert into gambo_users(id,privy_did)values($1,$2)',[ownerId,did]);await db.query("insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status)values($1,$2,137,$3,$4,'ready')",[walletId,ownerId,owner,wallet]);
    const link=crypto.randomUUID();await db.query("insert into gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at)values($1,$2,$3,$4,'{}','linked',now()+interval '2 minutes')",[link,ownerId,owner,crypto.randomUUID()]);await db.query('insert into gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id)values($1,$2,$3)',[ownerId,owner,link]);
    await db.query('insert into gambo_commerce_assessments values($1,$2,$3,$4,$5,$6::jsonb,now(),now()+interval \'2 minutes\')',[terms.commerceAssessmentId,ownerId,walletId,'ios',FUEL_USDC,JSON.stringify({recipient:treasury})]);
    await db.query('select gambo_store_wallet_action($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)',[c.review.id,ownerId,walletId,crypto.randomUUID(),JSON.stringify({action:'prepare',kind:'fuel_purchase',asset:FUEL_USDC,platform:'ios'}),JSON.stringify(c),walletActionDigest(c)]);
    assert.equal((await db.query<{ok:boolean}>('select gambo_claim_wallet_action($1,$2) ok',[c.review.id,ownerId])).rows[0]!.ok,true);
    const hash=`0x${'a'.repeat(64)}`,receipt=`137:${hash}:${walletId}`;
    for(let i=0;i<2;i++)await db.query("select gambo_finish_wallet_action($1,$2,'confirmed','FIXTURE-RELAYER',$3,$4)",[c.review.id,ownerId,hash,receipt]);
    assert.equal((await db.query<{fuel_balance:number}>('select fuel_balance from gambo_users where id=$1',[ownerId])).rows[0]!.fuel_balance,25);
    assert.equal((await db.query('select * from gambo_fuel_wallet_receipts')).rows.length,1);
    const value=ledgerEntrySchema.parse({eventKey:`FUEL:${c.review.id}`,ownerId,walletId,purpose:'FUEL_PURCHASE',sourceOperation:c.review.id,sourceItem:receipt,chainId:137,transactionHash:hash,verified:true,evidenceScope:'canonical-confirmed-original-journal',postings:[{account:'wallet',asset:'USDC:137',delta:'-4990000'},{account:'treasury',asset:'USDC:137',delta:'4990000'},{account:'fuel_balance',asset:'gambo:fuel:credits',delta:'20'},{account:'fuel_issuer',asset:'gambo:fuel:credits',delta:'-20'}]});
    for(let i=0;i<2;i++)await db.query('select gambo_append_ledger($1::jsonb)',[JSON.stringify(value)]);assert.equal((await db.query('select * from gambo_financial_ledger')).rows.length,1);
    await assert.rejects(db.query("update gambo_financial_ledger set purpose='BUY'"),/immutable/);
    await db.exec('set role service_role');await assert.rejects(db.query("insert into gambo_commerce_assessments values($1,$2,$3,'web',$4,'{}',now(),now())",[crypto.randomUUID(),ownerId,walletId,FUEL_USDC]),/permission denied/);await assert.rejects(db.query('update gambo_users set fuel_balance=100'),/permission denied/);
  }finally{await db.close();}
});
test('exact fiat caps and FIFO conserve units; incomplete external history never becomes a complete basis/P&L claim',()=>{
  assert.equal(fundingDollarCap({debitAsset:{kind:'fiat',currency:'USD',decimals:2},maxDebitUnits:'499'}),'4990000');
  assert.throws(()=>fundingDollarCap({debitAsset:{kind:'fiat',currency:'GBP',decimals:2},maxDebitUnits:'499'}),/FX/);
  const events=[{side:'BUY' as const,quantityUnits:'3',cashUnits:'10'},{side:'SELL' as const,quantityUnits:'1',cashUnits:'4'},{side:'SELL' as const,quantityUnits:'2',cashUnits:'9'}];
  assert.deepEqual(fifoCostBasis(events,true),{historyComplete:true,remainingUnits:'0',costBasisUnits:'0',realizedPnlUnits:'3'});assert.equal(fifoCostBasis(events,false).realizedPnlUnits,null);
  assert.equal(fifoCostBasis([{side:'SELL',quantityUnits:'1',cashUnits:'1'}],true).historyComplete,false);
});
test('signed issuer intake proves provenance/owner/expiry, not global-route US permission or client spending consent',async()=>{
  const now=Date.now(),id=crypto.randomUUID(),ownerId=crypto.randomUUID(),walletId=crypto.randomUUID(),{privateKey,publicKey}=await generateKeyPair('ES256');
  const data={ownerId,action:'open',decision:'allow',purposes:['buy'],route:'polymarket-global',country:'US',usState:'TX',providerEvidenceRef:'FIXTURE',operatorEvidenceRef:'FIXTURE',deploymentEvidenceRef:'FIXTURE',sanctionsEvidenceRef:'FIXTURE',checkedAt:now,expiresAt:now+60000,feePolicy:null,sponsorshipApprovalId:'FIXTURE',minimumConfirmations:128,walletBinding:{ownerDid:'did:privy:fixture-only',walletId,ownerEoa:owner,depositWallet:wallet,chainId:137}};
  const token=await new SignJWT({assessment:{kind:'financial',data}}).setProtectedHeader({alg:'ES256',typ:'gambo-assessment+jwt'}).setSubject(ownerId).setJti(id).setIssuer('fixture-independent-issuer').setAudience('gambo-policy-ingestion').setIssuedAt().setExpirationTime('2m').sign(privateKey);
  const env={GAMBO_POLICY_ISSUER_ID:'fixture-independent-issuer',GAMBO_POLICY_ISSUER_PUBLIC_KEY:await exportSPKI(publicKey)};
  assert.equal((await verifyIssuedAssessment(token,env)).id,id);await assert.rejects(verifyIssuedAssessment(token,{...env,GAMBO_POLICY_ISSUER_ID:'different'}));
  assert.throws(()=>evaluateFinancialAssessment(data,ownerId,'open',{EXECUTION_ENV:'live',ALLOWED_COUNTRIES:'US'}),/US customers/);
});
