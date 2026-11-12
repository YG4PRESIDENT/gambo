import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir,readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { generatePrivateKey,privateKeyToAccount } from 'viem/accounts';
import { encodeAbiParameters,encodeEventTopics,erc1155Abi } from 'viem';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createDraft } from '@gambo/core/bets';
import { catalogEventSchema } from '@gambo/core/markets';
import { requestReviewedSignature,orderTypedDataSchema } from '@gambo/core/signing';
import { ownedPositionSchema } from '@gambo/core/portfolio';
import { requestSellSignature } from '@gambo/core/sell-signing';
import { walletSetupRequirements } from '../src/lib/server/accounts/wallet';
import { deriveDepositWalletCandidates } from '../src/lib/server/accounts/sdk-setup';
import { createSDKSession,prepareSDKOrder,submitSDKClob,submitOriginalComboEnvelope,comboAcceptancePayload } from '../src/lib/server/trading/sdk-signing';
import { createNodeQuotePorts } from '../src/lib/server/trading/node-quotes';
import { canonicalComboPositions } from '../src/lib/server/trading/combos/positions';
import { evaluateFinancialAssessment,jurisdictionConfiguration,type FinancialAssessment } from '../src/lib/server/security/financial-policy';
import { createTradeBridge,executionReferences,type ChallengeRecord,type TradeStore } from '../src/lib/server/trading/bridge';
import { journalRecord } from '../src/lib/server/operations/journal';
import { createNodeExecutionObserver } from '../src/lib/server/operations/node-provider';
import { reconcileObservation } from '../src/lib/server/operations/recovery';
import { decodeConfirmedBuyFills,orderFilledAbi } from '../src/lib/server/operations/order-receipts';
import { runNodeFinancialRecovery } from '../src/lib/server/operations/worker';
import { createSDKSellQuote,materializeSell,sellComboEnvelope,submitClobSell } from '../src/lib/server/exits/sdk';
import { sellRecord,sellOrderDigest } from '../src/lib/server/exits/runtime';
import { decodeConfirmedSellFills,reconcileSellFills } from '../src/lib/server/exits/recovery';
import type { QuoteCreationContext } from '../src/lib/server/trading/quote-contract';

// Real pinned SDK HTTP schemas, EIP-712 crypto and PostgreSQL; provider eligibility,
// HTTP data, balances/finality are explicit FIXTURES. No live account or funds.
const builderCode=`0x${'b'.repeat(64)}`,conditionId=`0x${'a'.repeat(64)}`,tx=`0x${'c'.repeat(64)}`;
function fact(ownerId:string,action:FinancialAssessment['action']='open'):FinancialAssessment{
  const now=Date.now();return {ownerId,action,decision:'allow',route:'polymarket-global',country:'AR',usState:null,
    purposes:['buy','sell','read_execution','read_money','transfer_collateral_to_owner','redeem_positions'],
    providerEvidenceRef:'EXPLICIT-TEST-PROVIDER-NOT-ACCEPTANCE',operatorEvidenceRef:'TEST-ONLY',deploymentEvidenceRef:'TEST-ONLY',sanctionsEvidenceRef:'TEST-ONLY',
    checkedAt:now,expiresAt:now+60000,feePolicy:{sourceRef:'EXPLICIT-TEST-FEE-POLICY',rounding:'aggregate-ceil-collateral',builderRounding:'floor-bps-of-collateral'},
    sponsorshipApprovalId:'EXPLICIT-TEST-SPONSOR',minimumConfirmations:128};
}
async function fixture(){
  const signer=privateKeyToAccount(generatePrivateKey()),ownerId=crypto.randomUUID(),walletId=crypto.randomUUID();
  const deposit=deriveDepositWalletCandidates(signer.address).candidates.beacon;
  const credentials={key:crypto.randomUUID(),secret:Buffer.from('fixture-only-account-secret').toString('base64'),passphrase:'fixture-only'};
  const builder={key:crypto.randomUUID(),secret:Buffer.from('fixture-only-builder-secret').toString('base64'),passphrase:'fixture-only'};
  const wallet={id:walletId,ownerId,ownerEoa:signer.address,depositWallet:deposit,credentials};
  const positions=[BigInt(`0x01${'11'.repeat(16)}${'0'.repeat(28)}00`).toString(),BigInt(`0x01${'22'.repeat(16)}${'0'.repeat(28)}00`).toString()];
  const combo=canonicalComboPositions(positions),posts:{path:string;body:Record<string,unknown>}[]=[],evidence:unknown[]=[];
  let omitFees=false,wrongCombo=false,lost=false;
  const transport:typeof fetch=async(input,init)=>{
    const request=new Request(input,init),url=new URL(request.url),reply=(data:unknown)=>Response.json(data);
    if(url.pathname==='/auth/api-keys')return reply({apiKeys:[credentials.key]});
    if(url.pathname==='/deployed'){assert.equal(url.searchParams.get('type'),'WALLET');assert.equal(url.searchParams.get('address')?.toLowerCase(),deposit.toLowerCase());return reply({deployed:true});}
    if(url.pathname.startsWith('/markets-by-token/'))return reply({condition_id:conditionId});
    if(url.pathname.startsWith('/clob-markets/'))return reply({...(omitFees?{}:{fd:{r:0.02,e:1}}),mts:0.01,nr:false,t:positions.flatMap(t=>[{t,o:'Yes'},{t:String(BigInt(t)+1n),o:'No'}])});
    if(url.pathname.startsWith('/fees/builder-fees/'))return reply({builder_maker_fee_rate_bps:0,builder_taker_fee_rate_bps:100});
    if(url.pathname==='/book')return reply({market:conditionId,asset_id:url.searchParams.get('token_id'),timestamp:String(Date.now()-10),
      bids:[{price:'0.5',size:'100'}],asks:[{price:'0.5',size:'100'}],min_order_size:'5',tick_size:'0.01',neg_risk:false,hash:'e'.repeat(40)});
    if(url.pathname==='/v2/tokens')return reply({data:(url.searchParams.get('token_id')??'').split(',').filter(Boolean).map(id=>({token_id:id,condition_id:conditionId,structural_condition_id:null,module:id===combo.positionIds[0]||id===combo.positionIds[1]?'combo':'binary',outcome_index:0,clob_index:0,outcome:'Yes',opposite_token_id:null,resolved:false,final_price:null,title:'Recorded only',market_slug:null,closed:false,neg_risk:false,neg_risk_market_id:null,question_index:null,event_id:101,event_slug:null}))});
    if(url.pathname==='/balance-allowance/update')return new Response(null,{status:200});
    if(url.pathname==='/balance-allowance')return reply({balance:'100000000',allowances:{[walletSetupRequirements().contracts.exchangeV3]:'100000000'}});
    if(url.pathname==='/v1/builder/rfq/requests'){
      assert.ok(request.headers.get('POLY_SIGNATURE'));assert.ok(request.headers.get('POLY_BUILDER_SIGNATURE'));
      const body=await request.json();posts.push({path:url.pathname,body});
      const selling=body.direction==='SELL',rfqId=crypto.randomUUID();
      return reply({rfq_id:rfqId,status:'AWAITING_REQUESTER_ACCEPTANCE',expires_at:Date.now()+40000,builder_code:builderCode,
        request:{rfq_id:rfqId,leg_position_ids:body.leg_position_ids,condition_id:combo.conditionId,yes_position_id:wrongCombo?'1':combo.positionIds[0],no_position_id:combo.positionIds[1],
          direction:body.direction,side:'YES',requested_size:body.requested_size},quote:{quote_id:crypto.randomUUID(),blended_price_e6:'500000',
          maker_amount_e6:selling?body.requested_size.value_e6:'18000000',taker_amount_e6:selling?'10000000':'36000000',
          total_required_e6:selling?body.requested_size.value_e6:'18200000',...(selling?{net_receive_e6:'9800000'}:{})}});
    }
    if(url.pathname.endsWith('/accept')){
      assert.ok(request.headers.get('POLY_SIGNATURE'));assert.ok(request.headers.get('POLY_BUILDER_SIGNATURE'));
      posts.push({path:url.pathname,body:await request.json()});if(lost)throw new TypeError('Fixture lost acknowledgement');
      return reply({rfq_id:decodeURIComponent(url.pathname.split('/')[5]!),status:'AWAITING_MAKER_CONFIRMATION'});
    }
    if(url.pathname==='/order'){
      assert.ok(request.headers.get('POLY_SIGNATURE'));posts.push({path:url.pathname,body:await request.json()});
      if(lost)throw new TypeError('Fixture lost order acknowledgement');
      return reply({success:true,errorMsg:'',orderID:`0x${'d'.repeat(64)}`,status:'matched',makingAmount:'10',takingAmount:'20',tradeIDs:[],transactionsHashes:[]});
    }
    throw new Error(`Unexpected fixture SDK path ${request.method} ${url.pathname}`);
  };
  const session=(prepare=true,sell=false)=>createSDKSession(signer.address,deposit,credentials,builder,{fetch:transport,readOnly:prepare,allowRfqRequest:prepare,allowSellPreparation:sell});
  const actor={id:ownerId,did:'did:privy:explicit-test-only'};
  const policy={async assess(_actor:unknown,action:FinancialAssessment['action']){return fact(ownerId,action);},
    async assessOpen(){const proof=fact(ownerId);return {ownerId,action:'open' as const,decision:'allow' as const,checkedAt:proof.checkedAt,expiresAt:proof.expiresAt,source:'server-policy-adapter' as const};}};
  const db={from(table:string){assert.equal(table,'gambo_combo_quote_evidence');return {async insert(row:unknown){evidence.push(row);return {error:null};}};}} as unknown as SupabaseClient;
  const event=catalogEventSchema.parse({id:'101',title:'Explicit NFL fixture',slug:'fixture',competition:'nfl',sport:'american-football',startsAt:null,live:true,volume:0,
    markets:[0,1].map((index)=>({id:String(1001+index),eventId:'101',question:`Exact fixture ${index}`,slug:`fixture-${index}`,marketType:'moneyline',rules:'Original exact rules',protocolVersion:'v2',conditionId,groupTitle:null,line:null,
      clobStatus:'open',comboStatus:'enabled',outcomes:[{index:0,label:'Yes',clobTokenId:positions[index],comboPositionId:positions[index],referencePrice:'0.01'},
        {index:1,label:'No',clobTokenId:String(BigInt(positions[index]!)+1n),comboPositionId:(BigInt(positions[index]!)+1n).toString(),referencePrice:'0.99'}]}))});
  function context(mode:'single'|'combo'):QuoteCreationContext{
    const draft=createDraft({mode,text:'Explicit fixture only',budgetUnits:'20000001',legs:event.markets.slice(0,mode==='single'?1:2).map((market)=>({eventId:event.id,marketId:market.id,outcomeIndex:0}))},ownerId);
    return {actor,wallet,draft,builderCode,now:Date.now()};
  }
  const ports=createNodeQuotePorts(db,{policy,session:()=>session(),loadEvent:async(id)=>id===event.id?event:null});
  return {signer,actor,wallet,session,transport,posts,evidence,context,ports,combo,positions,policy,
    omit:()=>{omitFees=true;},wrong:()=>{wrongCombo=true;},lose:()=>{lost=true;}};
}

test('jurisdiction env filters narrow actual permissions; US states/foreign hosting cannot enable the global route',()=>{
  const owner=crypto.randomUUID(),base=fact(owner),env={ALLOWED_COUNTRIES:' AR,US ',BLOCKED_US_STATES:'NY,NV'};
  assert.equal(jurisdictionConfiguration(env).allowedCountries.has('AR'),true);
  assert.equal(evaluateFinancialAssessment(base,owner,'open',env).country,'AR');
  for(const usState of ['TX','OR','CA','FL'])assert.throws(()=>evaluateFinancialAssessment({...base,country:'US',usState},owner,'open',env),/global execution route/);
  for(const usState of ['NY','NV',null])assert.throws(()=>evaluateFinancialAssessment({...base,country:'US',usState},owner,'open',env),/jurisdiction/);
  assert.throws(()=>evaluateFinancialAssessment(base,owner,'open',{}),/not enabled/);
  assert.throws(()=>evaluateFinancialAssessment({...base,decision:'deny'},owner,'open',env),/not permitted/);
  assert.throws(()=>jurisdictionConfiguration({ALLOWED_COUNTRIES:'*'}),/invalid/);
  assert.equal(evaluateFinancialAssessment({...base,action:'close',country:'US',usState:'NY'},owner,'close',{}).action,'close');
  assert.equal(evaluateFinancialAssessment({...base,action:'read'},owner,'read',{}).action,'read');
});

test('real SDK Single/Combo factories bind actual fee fields, original derived positions, builder code and expiry without accepting',async()=>{
  const f=await fixture(),single=await f.ports.factories.single(f.context('single'));
  assert.equal(single.mode,'single');if(single.mode!=='single')throw new Error('Expected Single');
  assert.ok(BigInt(single.quote.cost.builderFeeUnits)>0n);assert.ok(BigInt(single.quote.cost.totalDebitUnits)<=20000001n);
  assert.ok(Date.parse(single.quote.expiresAt)>Date.now());assert.equal(f.posts.length,0);
  const combo=await f.ports.factories.combo!(f.context('combo'));
  assert.equal(combo.mode,'combo');if(combo.mode!=='combo'||combo.execution.plan.route!=='combo')throw new Error('Expected actual Combo');
  assert.equal(combo.execution.plan.quote.positionId,f.combo.positionIds[0]);assert.equal(combo.quote.cost.builderFeeUnits,'180000');
  assert.equal(combo.quote.cost.platformFeeUnits,'20000');assert.equal(f.evidence.length,1);assert.equal(f.posts.filter((post)=>post.path.endsWith('/accept')).length,0);
  f.omit();await assert.rejects(f.ports.factories.single(f.context('single')));
  const bad=await fixture();bad.wrong();await assert.rejects(bad.ports.factories.combo!(bad.context('combo')),/Combo|RFQ|position|request/i);
});

test('SDK original BUY and SELL RFQ signatures use endpoint-specific HMAC auth and no nonce regeneration or repeat POST',async()=>{
  const f=await fixture(),produced=await f.ports.factories.combo!(f.context('combo'));
  if(produced.mode!=='combo')throw new Error('Expected Combo');
  const prepared=await prepareSDKOrder(await f.session(),produced.execution.plan);
  const signature=await f.signer.signTypedData(prepared.typedData as never);
  const envelope=comboAcceptancePayload(prepared,signature),sdk=await f.session(false);
  await submitOriginalComboEnvelope(sdk,envelope.path,envelope.body);
  const posted=f.posts.find((post)=>post.path.endsWith('/accept'))!;
  assert.equal(JSON.stringify(posted.body),envelope.body);
  await assert.rejects(submitOriginalComboEnvelope(sdk,envelope.path,envelope.body));
  assert.equal(f.posts.filter((post)=>post.path.endsWith('/accept')).length,1);
});

async function sellFixture(f:Awaited<ReturnType<typeof fixture>>,kind:'clob'|'combo'){
  const observedAt=new Date().toISOString(),asset=kind==='clob'?{kind:'clob' as const,tokenId:f.positions[0]!,conditionId}:{kind:'combo' as const,positionId:f.combo.positionIds[0]};
  const position=ownedPositionSchema.parse({key:kind==='clob'?`clob:${f.positions[0]}`:`combo:${f.combo.positionIds[0]}`,ownerId:f.actor.id,walletId:f.wallet.id,depositWallet:f.wallet.depositWallet,
    asset,label:'Explicit owned-unit fixture, not a provider balance',mode:kind==='combo'?'combo':null,draftRevisionId:null,ownedUnits:'20000000',reservedUnits:'0',availableUnits:'20000000',
    costBasisUnits:null,costBasisMethod:'unknown',indicativeValueUnits:null,observedAt,resolution:{state:'unknown',observedAt,sourceRef:null}});
  const result=await createSDKSellQuote({session:await f.session(true,true),position,sizeUnits:'20000000',ownerEoa:f.wallet.ownerEoa,builderCode,
    assessment:fact(f.actor.id,'close'),comboLegs:kind==='combo'?f.positions:undefined});
  const challenge={id:crypto.randomUUID(),ownerId:f.actor.id,walletId:f.wallet.id,purpose:'sell_owned_position' as const,ownerEoa:f.wallet.ownerEoa,quote:result.quote,typedData:result.prepared.typedData};
  return {position,...result,challenge};
}
test('SDK cash-out has separate side-1 consent, exact units, disclosed CLOB caps / actual RFQ net and never uses BUY signing',async()=>{
  for(const kind of ['clob','combo'] as const){
    const f=await fixture(),sale=await sellFixture(f,kind);
    assert.equal(sale.prepared.typedData.message.contents.side,1);assert.equal(sale.quote.maxDebitUnits,'0');
    assert.equal(orderTypedDataSchema.safeParse(sale.prepared.typedData).success,false);
    const signature=await requestSellSignature(sale.challenge,sale.quote,f.signer.address,async({params})=>f.signer.signTypedData(JSON.parse(params[1])));
    const signed=materializeSell(sale.prepared,signature);assert.equal(signed.side,'SELL');assert.equal(signed.makerAmount,'20000000');
    assert.equal(signed.builder,builderCode);
    await assert.rejects(requestSellSignature({...sale.challenge,purpose:'buy'},sale.quote,f.signer.address,async()=>signature));
    if(kind==='clob'){
      assert.equal(sale.quote.feeTerms,'caps');await submitClobSell(await f.session(false),sale.prepared,signature);
      assert.equal(f.posts.filter((post)=>post.path==='/order').length,1);
    }else{
      assert.equal(sale.quote.feeTerms,'exact');assert.equal(sale.quote.netReceiveUnits,'9800000');
      const envelope=sellComboEnvelope(sale.prepared,signature);await submitOriginalComboEnvelope(await f.session(false),envelope.path,envelope.body);
      assert.equal((JSON.parse(envelope.body).signed_order as {side:number}).side,1);
    }
  }
});

function receiptLog(record:ChallengeRecord,side:0|1,making:bigint,taking:bigint,fee:bigint,digest=executionReferences(record).orderDigest){
  const topics=encodeEventTopics({abi:orderFilledAbi,eventName:'OrderFilled',args:{orderHash:digest as `0x${string}`,maker:record.challenge.review.depositWallet as `0x${string}`,taker:`0x${'1'.repeat(40)}`}})
    .map((value)=>{if(typeof value!=='string')throw new Error('Exact receipt topic');return value;});
  return {address:record.challenge.review.exchange,topics,logIndex:4,data:encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],
    [side,BigInt(record.challenge.review.order.tokenId),making,taking,fee,builderCode as `0x${string}`,record.challenge.review.order.metadata as `0x${string}`])};
}
function receiptMovement(record:ChallengeRecord,side:0|1,units:bigint){
  const r=record.challenge.review,c=walletSetupRequirements().contracts;
  const from=(side===0?r.exchange:r.depositWallet) as `0x${string}`,to=(side===0?r.depositWallet:r.exchange) as `0x${string}`;
  return {address:r.exchange.toLowerCase()===c.exchangeV3.toLowerCase()?c.positionManager:c.conditionalTokens,logIndex:5,
    topics:encodeEventTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:r.exchange as `0x${string}`,from,to}}).map(t=>{if(typeof t!=='string')throw Error('Exact transfer topic');return t;}),
    data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(r.order.tokenId),units])};
}
async function buyRecord(f:Awaited<ReturnType<typeof fixture>>){
  const context=f.context('single'),produced=await f.ports.factories.single(context);if(produced.mode!=='single')throw new Error('Expected Single');
  const quote=produced.execution,prepared=await prepareSDKOrder(await f.session(),quote.plan);
  const review={quoteId:quote.id,draftRevisionId:quote.draftRevisionId,mode:'single' as const,ownerEoa:f.wallet.ownerEoa,depositWallet:f.wallet.depositWallet,
    labels:quote.labels,budgetUnits:quote.budgetUnits,platformFeeUnits:quote.platformFeeUnits,builderFeeUnits:quote.builderFeeUnits,totalDebitUnits:quote.totalDebitUnits,
    expiresAt:quote.expiresAt,exchange:prepared.typedData.domain.verifyingContract,order:prepared.typedData.message.contents};
  const record:ChallengeRecord={challenge:{id:crypto.randomUUID(),expiresAt:quote.expiresAt,review,typedData:prepared.typedData},prepared,ownerId:f.actor.id,walletId:f.wallet.id,state:'unknown',result:null};
  return {context,produced,record};
}
test('Data API v2 candidates resolve a lost original BUY only through exact owned receipt evidence, not price/size hints',async()=>{
  const f=await fixture(),{record,produced}=await buyRecord(f),order=record.challenge.review.order;
  const making=BigInt(order.makerAmount),taking=BigInt(order.takerAmount),builder=making/100n;
  const log=receiptLog(record,0,making,taking,builder);
  const fills=decodeConfirmedBuyFills({review:record.challenge.review,orderDigest:executionReferences(record).orderDigest,transactionHash:tx,logs:[log,receiptMovement(record,0,taking)],builderBps:100n,builderRounding:'floor-bps-of-collateral'});
  assert.equal(fills.length,1);assert.throws(()=>decodeConfirmedBuyFills({review:record.challenge.review,orderDigest:executionReferences(record).orderDigest,transactionHash:tx,logs:[log,log],builderBps:100n,builderRounding:'floor-bps-of-collateral'}),/Duplicate/);
  const db={from(){return {select(){return this;},eq(){return this;},async maybeSingle(){return {error:null,data:{owner_id:f.actor.id,wallet_id:f.wallet.id,payload:produced.execution}};}};}} as unknown as SupabaseClient;
  let receiptReads=0;
  const transport:typeof fetch=async(input,init)=>{
    const request=new Request(input,init),url=new URL(request.url);assert.equal(request.method,'GET');assert.equal(url.pathname,'/v2/trades');assert.equal(url.searchParams.get('user')?.toLowerCase(),f.wallet.depositWallet.toLowerCase());
    return Response.json({data:[{proxy_wallet:f.wallet.depositWallet,side:'BUY',token_id:order.tokenId,condition_id:conditionId,size:'999999',price:'0.01',timestamp:Math.floor(Date.now()/1000),
      title:'',slug:'',icon:'',event_slug:'',outcome:'',outcome_index:999,name:'',pseudonym:'',bio:'',profile_image:'',profile_image_optimized:'',transaction_hash:tx}],pagination:{limit:100,offset:0,has_more:false,next_cursor:null}});
  };
  const observer=createNodeExecutionObserver(db,{policy:f.policy,fetch:transport,receipt:async()=>{receiptReads++;return fills;}});
  const input={ownerId:record.ownerId,walletId:record.walletId,references:executionReferences(record),review:record.challenge.review,reviewedOrder:order,previousFills:[]};
  const observed=await observer.lookup(input,AbortSignal.timeout(8000));
  assert.equal(reconcileObservation(record,observed).state,'filled');assert.equal(receiptReads,1);assert.equal(observed.fills[0]!.quantityUnits,order.takerAmount);
  const noReceipt=createNodeExecutionObserver(db,{policy:f.policy,fetch:transport,receipt:async()=>[]});
  assert.equal((await noReceipt.lookup(input,AbortSignal.timeout(8000))).status,'unknown');
  assert.deepEqual(await runNodeFinancialRecovery({} as SupabaseClient,{enabled:false}),{enabled:false,buyInspected:0,sellInspected:0,walletInspected:0});
});

test('all SQL journals arbitrate BUY/SELL/money debits, forbid policy self-approval and retain original unknown identity',async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
    const dir=new URL('../supabase/migrations/',import.meta.url);
    for(const name of (await readdir(dir)).filter((name)=>name.endsWith('.sql')).sort())await db.exec(await readFile(new URL(name,dir),'utf8'));
    const f=await fixture(),input=await buyRecord(f),{context,produced}=input,sale=await sellFixture(f,'clob');
    let record=input.record;
    await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)',[f.actor.id,f.actor.did]);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')",[f.wallet.id,f.actor.id,f.wallet.ownerEoa.toLowerCase(),f.wallet.depositWallet.toLowerCase()]);
    await db.query('select public.gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[f.actor.id,context.draft.draftId,context.draft.id,JSON.stringify(context.draft.input)]);
    if(produced.mode!=='single')throw new Error('Expected Single');
    await db.query('select public.gambo_persist_buy_quote($1::jsonb,$2::jsonb,$3)',[JSON.stringify(produced.quote),JSON.stringify([produced.execution]),context.draft.draftId]);
    const store:TradeStore={
      async loadQuote(id,owner){return id===produced.quote.id&&owner===f.actor.id?produced.execution:null;},
      async loadWallet(id,owner){return id===f.wallet.id&&owner===f.actor.id?f.wallet:null;},
      async put(value){await db.query('insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5,$6)',
        [value.challenge.id,value.challenge.review.quoteId,value.ownerId,value.walletId,JSON.stringify(value),value.challenge.expiresAt]);return value;},
      async get(id,owner){const row=await db.query<Record<string,unknown>>('select * from public.gambo_signing_challenges where id=$1 and owner_id=$2',[id,owner]);return row.rows[0]?journalRecord(row.rows[0]):null;},
      async claim(id,owner){return (await db.query<{value:boolean}>('select public.gambo_claim_signature($1,$2) as value',[id,owner])).rows[0]!.value;},
      async finish(id,owner,state,result){await db.query('select public.gambo_finish_signature($1,$2,$3,$4::jsonb)',[id,owner,state,JSON.stringify(result)]);},
    };
    const bridge=createTradeBridge({authenticate:async()=>f.actor,eligibility:async()=>{},store,builderCode,session:()=>f.session(false),submit:(sdk,record,signature)=>submitSDKClob(sdk,record.prepared,signature)});
    const request=new Request('https://example.invalid/api/execute-supertake'),challenge=await bridge.prepare(request,{quoteId:produced.quote.id});
    const signature=await requestReviewedSignature(challenge,challenge.review,f.signer.address,async({params})=>f.signer.signTypedData(JSON.parse(params[1])));
    record=(await store.get(challenge.id,f.actor.id))!;
    await db.query('insert into public.gambo_sell_quotes(id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5)',[sale.quote.id,f.actor.id,f.wallet.id,JSON.stringify({quote:sale.quote,prepared:sale.prepared,ownerEoa:f.wallet.ownerEoa}),sale.quote.expiresAt]);
    const sellPayload={challenge:sale.challenge,prepared:sale.prepared};
    await db.query('insert into public.gambo_sell_operations(id,quote_id,owner_id,wallet_id,payload,signing_digest,expires_at) values($1,$2,$3,$4,$5,$6,$7)',[sale.challenge.id,sale.quote.id,f.actor.id,f.wallet.id,JSON.stringify(sellPayload),sellOrderDigest(sale.prepared),sale.quote.expiresAt]);
    await db.exec('set role service_role');
    f.lose();
    const attempts=await Promise.all([bridge.execute(request,{challengeId:challenge.id,signature}),bridge.execute(request,{challengeId:challenge.id,signature})]);
    assert.ok(attempts.every((result)=>['submitting','unknown'].includes(String(result.state))));
    assert.equal(f.posts.filter((post)=>post.path==='/order').length,1,'SDK transport loss/HTTP retries cannot rebroadcast the original purchase');
    await bridge.execute(request,{challengeId:challenge.id,signature});assert.equal(f.posts.filter((post)=>post.path==='/order').length,1);
    assert.equal((await store.get(challenge.id,f.actor.id))!.state,'unknown');
    assert.equal((await db.query<{value:boolean}>('select public.gambo_claim_sell($1,$2) as value',[sale.challenge.id,f.actor.id])).rows[0]!.value,false);
    // Explicit authoritative final-observer fixture, NEVER a timeout classification.
    await db.query("update public.gambo_signing_challenges set state='failed',result='{\"fills\":[]}' where id=$1",[record.challenge.id]);
    assert.equal((await db.query<{value:boolean}>('select public.gambo_claim_sell($1,$2) as value',[sale.challenge.id,f.actor.id])).rows[0]!.value,true);
    await db.query('select public.gambo_finish_sell($1,$2,$3,$4::jsonb)',[sale.challenge.id,f.actor.id,'unknown','{}']);
    assert.equal((await db.query<{value:boolean}>('select public.gambo_wallet_has_pending($1,$2) as value',[f.actor.id,f.wallet.id])).rows[0]!.value,true);
    assert.equal((await db.query<{value:boolean}>('select public.gambo_revoke_sell($1,$2) as value',[sale.challenge.id,f.actor.id])).rows[0]!.value,false);
    await assert.rejects(db.query("update public.gambo_sell_operations set state='awaiting_signature' where id=$1",[sale.challenge.id]),/transition/);
    await assert.rejects(db.query('insert into public.gambo_financial_assessments(owner_id,action,payload,checked_at,expires_at) values($1,$2,$3,now(),now()+interval \'1 minute\')',[f.actor.id,'open',JSON.stringify(fact(f.actor.id))]),/permission denied/);
    for(const role of ['anon','authenticated']){
      await db.exec(`reset role;set role ${role}`);
      await assert.rejects(db.query('select * from public.gambo_sell_operations'),/permission denied/);
      await assert.rejects(db.query('select public.gambo_claim_sell($1,$2)',[sale.challenge.id,f.actor.id]),/permission denied/);
      await assert.rejects(db.query('select public.gambo_lease_wallet_recovery(5)'),/permission denied/);
    }
  }finally{await db.close();}
});

test('SELL receipt recovery is side-specific, bounded and does not treat an acknowledgement as credited proceeds',async()=>{
  const f=await fixture(),sale=await sellFixture(f,'clob'),{record:buy}=await buyRecord(f);
  const record=sellRecord({id:sale.challenge.id,quote_id:sale.quote.id,owner_id:f.actor.id,wallet_id:f.wallet.id,
    payload:{challenge:sale.challenge,prepared:sale.prepared},signing_digest:sellOrderDigest(sale.prepared),state:'unknown',result:{}});
  const fakeForTopics={...buy,challenge:{...buy.challenge,review:{...buy.challenge.review,exchange:sale.prepared.typedData.domain.verifyingContract,
    depositWallet:sale.quote.depositWallet,order:{...buy.challenge.review.order,tokenId:sale.prepared.typedData.message.contents.tokenId}}}};
  const logs=[receiptLog(fakeForTopics,1,20000000n,10000000n,200000n,record.signing_digest),receiptMovement(fakeForTopics,1,20000000n)];
  const fills=decodeConfirmedSellFills(record,tx,logs);assert.equal(fills.length,1);assert.equal(fills[0]!.netReceiveUnits,'9800000');
  const outcome=reconcileSellFills(record,fills);assert.equal(outcome.state,'filled');assert.equal(outcome.result.balanceCredited,false);assert.equal(outcome.result.mayResubmit,false);
  assert.throws(()=>reconcileSellFills(record,[{...fills[0]!,quantityUnits:'20000001'}]),/size|proceeds|fees/);
  assert.equal(reconcileSellFills(record,[]).state,'unknown');
  assert.throws(()=>decodeConfirmedSellFills(record,tx,[receiptLog(fakeForTopics,0,20000000n,10000000n,200000n,record.signing_digest)]),/SELL semantics/);
});
