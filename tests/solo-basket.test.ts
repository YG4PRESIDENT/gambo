import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {privateKeyToAccount,generatePrivateKey} from 'viem/accounts';
import {encodeAbiParameters,encodeEventTopics,erc20Abi,erc1155Abi} from 'viem';
import {walletSetupRequirements} from '../src/lib/server/accounts/wallet';
import type {SupabaseClient} from '@supabase/supabase-js';
import {createDraft} from '@gambo/core/bets';
import {catalogEventSchema} from '@gambo/core/markets';
import {requestReviewedSignature} from '@gambo/core/signing';
import {signReviewedBasket,validateReviewedBasket,basketStatusSchema,acknowledgeBasket} from '../packages/core/src/basket-signing';
import {createNodeQuotePorts} from '../src/lib/server/trading/node-quotes';
import {createSDKSession,submitSDKClob,materializeOrder} from '../src/lib/server/trading/sdk-signing';
import {deriveDepositWalletCandidates} from '../src/lib/server/accounts/sdk-setup';
import {createBasketBridge,basketParentStatus,type BasketStore,type BasketParent} from '../src/lib/server/trading/basket-bridge';
import {executionReferences,type ChallengeRecord} from '../src/lib/server/trading/bridge';
import {journalRecord} from '../src/lib/server/operations/journal';
import {reconcileObservation} from '../src/lib/server/operations/recovery';
import {decodeConfirmedBuyFills,orderFilledAbi} from '../src/lib/server/operations/order-receipts';
import type {FinancialAssessment} from '../src/lib/server/security/financial-policy';
import type {BasketReceipt} from '../src/lib/server/trading/baskets';
import type {QuoteCreationContext} from '../src/lib/server/trading/quote-contract';

// Explicit recorded HTTP/chain event fixtures + ephemeral owner. No customer,
// provider acceptance, live financial call, shared keys or fabricated price source.
const builder=`0x${'b'.repeat(64)}`,condition=`0x${'a'.repeat(64)}`;
async function fixture(){
 const signer=privateKeyToAccount(generatePrivateKey()),actor={id:crypto.randomUUID(),did:`did:privy:fixture-${crypto.randomUUID()}`};
 const deposit=deriveDepositWalletCandidates(signer.address).candidates.beacon;
 const credentials={key:crypto.randomUUID(),secret:Buffer.from('recorded-fixture-only').toString('base64'),passphrase:'recorded-fixture'};
 const wallet={id:crypto.randomUUID(),ownerId:actor.id,ownerEoa:signer.address,depositWallet:deposit,credentials};
 const tokens=[0,1,2].map(i=>((1n<<40n)+123456n+BigInt(i)).toString());
 const posts:{token:string;body:Record<string,unknown>}[]=[];let lostToken='',rejectToken='';
 const transport:typeof fetch=async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url),reply=(x:unknown)=>Response.json(x);
  if(url.pathname==='/auth/api-keys')return reply({apiKeys:[credentials.key]});
  if(url.pathname==='/deployed')return reply({deployed:true});
  if(url.pathname.startsWith('/markets-by-token/'))return reply({condition_id:condition});
  if(url.pathname.startsWith('/clob-markets/'))return reply({fd:{r:0.02,e:1},mts:0.01,nr:false,t:tokens.map(t=>({t,o:'Recorded yes'}))});
  if(url.pathname.startsWith('/fees/builder-fees/'))return reply({builder_maker_fee_rate_bps:0,builder_taker_fee_rate_bps:100});
  if(url.pathname==='/book')return reply({market:condition,asset_id:url.searchParams.get('token_id'),timestamp:String(Date.now()-5),bids:[{price:'0.5',size:'100'}],asks:[{price:'0.5',size:'100'}],min_order_size:'5',tick_size:'0.01',neg_risk:false,hash:'e'.repeat(40)});
  if(url.pathname==='/order'){
   assert.ok(req.headers.get('POLY_SIGNATURE'));const body=await req.json(),token=body.order.tokenId;posts.push({token,body});
   if(token===lostToken)throw new TypeError('RECORDED lost original acknowledgement');
   if(token===rejectToken)return reply({success:false,errorMsg:"order couldn't be fully filled. FOK orders are fully filled or killed.",orderID:'',makingAmount:'',takingAmount:'',status:'unmatched',tradeIDs:[],transactionsHashes:[]});
   return reply({success:true,errorMsg:'',orderID:`0x${BigInt(token).toString(16).padStart(64,'0')}`,status:'matched',makingAmount:'1',takingAmount:'2',tradeIDs:[],transactionsHashes:[]});
  }
  throw new Error(`Unrecorded SDK request ${req.method} ${url.pathname}`);
 };
 const event=catalogEventSchema.parse({id:'101',title:'Recorded NFL fixture',slug:'recorded',competition:'nfl',sport:'american-football',startsAt:null,live:true,volume:0,
  markets:[0,1,2].map(i=>({id:String(1001+i),eventId:'101',question:`Recorded exact leg ${i}`,protocolVersion:'v1',slug:`fixture-${i}`,marketType:'moneyline',rules:'Recorded exact independent rules',conditionId:condition,groupTitle:null,line:null,clobStatus:'open',comboStatus:'disabled',outcomes:[{index:0,label:'Yes',clobTokenId:tokens[i],comboPositionId:null,referencePrice:null},{index:1,label:'No',clobTokenId:((1n<<40n)+223456n+BigInt(i)).toString(),comboPositionId:null,referencePrice:null}]}))});
 const fact=(action:FinancialAssessment['action']):FinancialAssessment=>({ownerId:actor.id,action,decision:'allow',route:'polymarket-global',country:'AR',usState:null,purposes:['buy','read_execution'],providerEvidenceRef:'RECORDED-NOT-PERMISSION',operatorEvidenceRef:'RECORDED',deploymentEvidenceRef:'RECORDED',sanctionsEvidenceRef:'RECORDED',checkedAt:Date.now(),expiresAt:Date.now()+60000,minimumConfirmations:128,sponsorshipApprovalId:'RECORDED',feePolicy:{sourceRef:'RECORDED',rounding:'aggregate-ceil-collateral',builderRounding:'floor-bps-of-collateral'}});
 const policy={async assess(_actor:unknown,action:FinancialAssessment['action']){return fact(action);},async assessOpen(){return {ownerId:actor.id,action:'open' as const,decision:'allow' as const,source:'server-policy-adapter' as const,checkedAt:Date.now(),expiresAt:Date.now()+60000};}};
 const receipts:BasketReceipt[]=[];
 const fakeDb={from(table:string){assert.equal(table,'gambo_basket_quote_evidence');return {async insert(row:{payload:BasketReceipt}){receipts.push(row.payload);return {error:null};}};}} as unknown as SupabaseClient;
 const session=(readOnly=true)=>createSDKSession(signer.address,deposit,credentials,credentials,{fetch:transport,readOnly});
 const ports=createNodeQuotePorts(fakeDb,{policy,session:()=>session(),loadEvent:async()=>event});
 const draft=createDraft({mode:'basket',text:'Recorded independent picks',budgetUnits:'30000001',legs:event.markets.map(m=>({eventId:'101',marketId:m.id,outcomeIndex:0})),weightsBps:[3334,3333,3333]},actor.id);
 const context:QuoteCreationContext={actor,wallet,draft,builderCode:builder,now:Date.now()};
 return {actor,wallet,signer,tokens,posts,receipts,context,session,ports,lose:(token:string)=>{lostToken=token;},reject:(token:string)=>{rejectToken=token;}};
}
function canonicalFills(record:ChallengeRecord){
 const r=record.challenge.review,o=r.order,hash=`0x${BigInt(o.tokenId).toString(16).padStart(64,'0')}`;
 const topics=encodeEventTopics({abi:orderFilledAbi,eventName:'OrderFilled',args:{orderHash:executionReferences(record).orderDigest as `0x${string}`,maker:r.depositWallet as `0x${string}`,taker:`0x${'1'.repeat(40)}`}}).map(t=>{if(typeof t!=='string')throw new Error('Exact topic required');return t;});
 const data=encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],[0,BigInt(o.tokenId),BigInt(o.makerAmount),BigInt(o.takerAmount),BigInt(o.makerAmount)/100n,builder as `0x${string}`,o.metadata as `0x${string}`]);
 const c=walletSetupRequirements().contracts,toTopics=(x:Parameters<typeof encodeEventTopics>[0])=>encodeEventTopics(x).map(t=>{if(typeof t!=='string')throw new Error('Exact topic required');return t;});
 const movements=[{address:c.collateralToken,topics:toTopics({abi:erc20Abi,eventName:'Transfer',args:{from:r.depositWallet as `0x${string}`,to:r.exchange as `0x${string}`}}),data:encodeAbiParameters([{type:'uint256'}],[BigInt(o.makerAmount)+BigInt(o.makerAmount)/100n]),logIndex:1},
  {address:c.conditionalTokens,topics:toTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:r.exchange as `0x${string}`,from:r.exchange as `0x${string}`,to:r.depositWallet as `0x${string}`}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(o.tokenId),BigInt(o.takerAmount)]),logIndex:2}];
 return decodeConfirmedBuyFills({review:r,orderDigest:executionReferences(record).orderDigest,transactionHash:hash,builderBps:100n,builderRounding:'floor-bps-of-collateral',logs:[...movements,{address:r.exchange,topics,data,logIndex:4}]});
}

test('Solo Basket: actual migration claims, exact SDK envelopes, signatures, partial receipts, unknown locks and original-only recovery',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const name of(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(new URL(name,dir),'utf8'));
  const f=await fixture();
  await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)',[f.actor.id,f.actor.did]);
  await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')",[f.wallet.id,f.actor.id,f.wallet.ownerEoa.toLowerCase(),f.wallet.depositWallet.toLowerCase()]);
  const persist=async(context:QuoteCreationContext)=>{
   const produced=await f.ports.factories.basket!(context);assert.equal(produced.mode,'basket');if(produced.mode!=='basket')throw new Error('Basket required');
   const receipt=f.receipts.at(-1)!;
   await db.query('select public.gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[f.actor.id,context.draft.draftId,context.draft.id,JSON.stringify(context.draft.input)]);
   await db.query('insert into public.gambo_basket_quote_evidence(quote_id,owner_id,wallet_id,payload) values($1,$2,$3,$4)',[produced.quote.id,f.actor.id,f.wallet.id,JSON.stringify(receipt)]);
   await db.query('select public.gambo_persist_buy_quote($1,$2,$3)',[JSON.stringify(produced.quote),JSON.stringify(produced.executions),context.draft.draftId]);return produced;
  };
  const produced=await persist(f.context);assert.equal(f.posts.length,0);
  const store:BasketStore={
   async evidence(id,owner){return owner===f.actor.id?f.receipts.find(r=>r.terms.quote.id===id)??null:null;},
   async wallet(id,owner){return id===f.wallet.id&&owner===f.actor.id?f.wallet:null;},
   async load(id,owner){
    const {rows}=await db.query<{payload:BasketParent['review'];claimed_at:string|null}>('select payload,claimed_at from public.gambo_basket_operations where id=$1 and owner_id=$2',[id,owner]);if(!rows[0])return null;
    const records=await db.query<Record<string,unknown>>('select c.* from public.gambo_basket_children b join public.gambo_signing_challenges c on c.id=b.operation_id where b.parent_id=$1 order by b.ordinal',[id]);
    return {review:rows[0].payload,claimed:rows[0].claimed_at!==null,records:records.rows.map(journalRecord)};
   },
   async put(value){await db.query('select public.gambo_store_basket($1,$2,$3)',[value.review.ownerId,JSON.stringify(value.review),JSON.stringify(value.records)]);return (await this.load(value.review.id,value.review.ownerId))!;},
   async claim(id,owner,signatures){return (await db.query<{value:boolean}>('select public.gambo_claim_basket($1,$2,$3) value',[id,owner,JSON.stringify(signatures)])).rows[0]!.value;},
   async beginDelivery(r){return(await db.query<{value:boolean}>('select public.gambo_begin_basket_delivery($1,$2) value',[r.challenge.id,r.ownerId])).rows[0]!.value;},
   async finish(r,state,result){await db.query('select public.gambo_finish_signature($1,$2,$3,$4)',[r.challenge.id,r.ownerId,state,JSON.stringify(result)]);},
  };
  const bridge=createBasketBridge({store,authorizeOpen:async()=>{await f.ports.authorizeOpen(new Request('https://fixture.invalid'),f.actor);},
   beforeClaim:async parent=>{validateReviewedBasket(parent.review,parent.review.quote,f.signer.address);},
   submit:async(record,signature)=>{
    const signed=materializeOrder(record.prepared,signature);assert.equal(signed.salt,record.challenge.review.order.salt);
    return submitSDKClob(await f.session(false),record.prepared,signature);
   }});
  const request=new Request('https://fixture.invalid/api/v1/baskets'),review=await bridge.prepare(request,f.actor,produced.quote.id);
  assert.deepEqual(await bridge.prepare(request,f.actor,produced.quote.id),review,'prepare is original-ID idempotent');
  const signed=await signReviewedBasket(review,produced.quote,f.signer.address,c=>requestReviewedSignature(c,c.review,f.signer.address,async({params})=>f.signer.signTypedData(JSON.parse(params[1]))),()=>true);
  const swapped=structuredClone(review);swapped.children.reverse();assert.throws(()=>validateReviewedBasket(swapped,produced.quote,f.signer.address));
  await assert.rejects(bridge.execute(request,f.actor,review.id,[signed[1]!,signed[0]!,signed[2]!]));
  assert.equal((await db.query<{value:boolean}>('select public.gambo_claim_signature($1,$2) value',[review.children[0]!.challenge.id,f.actor.id])).rows[0]!.value,false,'no standalone BUY bypass');
  f.reject(f.tokens[1]!);f.lose(f.tokens[2]!);
  const results=await Promise.all([bridge.execute(request,f.actor,review.id,signed),bridge.execute(request,f.actor,review.id,signed)]);
  assert.equal(f.posts.length,3,'race claims each original at most once');assert.ok(results.every(r=>r.mayResubmit===false));
  assert.equal(new Set(f.posts.map(p=>p.token)).size,3);
  for(const post of f.posts){
    const child=f.receipts[0]!.terms.children.find(c=>c.prepared!.typedData.message.contents.tokenId===post.token)!;
    const index=f.receipts[0]!.terms.children.indexOf(child),original=materializeOrder(child.prepared!,signed[index]!.signature);
    const sent=post.body.order as Record<string,unknown>;
    for(const field of ['maker','signer','makerAmount','takerAmount','tokenId','builder','signature'] as const)assert.equal(sent[field],original[field]);
    assert.equal(String(sent.salt),original.salt);assert.equal(post.body.orderType,'FOK');
  }
  await bridge.execute(request,f.actor,review.id,signed);assert.equal(f.posts.length,3);
  let parent=(await store.load(review.id,f.actor.id))!;assert.deepEqual(parent.records.map(r=>r.state),['submitted','failed','unknown']);
  const reconcile=async(r:ChallengeRecord,filled:boolean)=>{
   const outcome=reconcileObservation(r,{ownerId:r.ownerId,walletId:r.walletId,references:{...executionReferences(r),providerRef:executionReferences(r).providerRef??executionReferences(r).orderDigest},status:filled?'filled':'unknown',fills:filled?canonicalFills(r):[]});
   await db.query('update public.gambo_signing_challenges set state=$2,result=$3 where id=$1',[r.challenge.id,outcome.state,JSON.stringify(outcome.result)]);
  };
  await reconcile(parent.records[0]!,true);
  parent=(await store.load(review.id,f.actor.id))!;let status=basketParentStatus(parent);
  assert.equal(status.state,'partial_unknown');assert.equal(status.lockedUnits,parent.records[2]!.challenge.review.totalDebitUnits);
  // Feed absence/empty recovery is not rejection and retains the original cap.
  assert.equal((await db.query<{value:boolean}>('select public.gambo_revoke_basket($1,$2) value',[review.id,f.actor.id])).rows[0]!.value,false);
  await reconcile(parent.records[2]!,false);assert.equal(basketParentStatus((await store.load(review.id,f.actor.id))!).lockedUnits,status.lockedUnits);
  await reconcile(parent.records[2]!,true);parent=(await store.load(review.id,f.actor.id))!;status=basketParentStatus(parent);
  assert.equal(status.state,'partial');assert.equal(status.complete,true);assert.equal(status.lockedUnits,'0');
  const pending={challengeId:review.id,quoteId:review.id,draftRevisionId:review.draftRevisionId};
  assert.equal(acknowledgeBasket(status,pending,f.actor.id).state,'partial');
  assert.throws(()=>acknowledgeBasket(status,pending,crypto.randomUUID()));
  assert.throws(()=>basketStatusSchema.parse({...status,state:'filled'}));
  assert.throws(()=>basketStatusSchema.parse({...status,lockedUnits:'1'}));
  const total=BigInt(produced.quote.cost.totalDebitUnits);assert.equal(BigInt(status.consumedUnits)+BigInt(status.releasedUnits),total);
  assert.equal((await db.query('select * from public.gambo_position_lots where owner_id=$1',[f.actor.id])).rows.length,2,'two exact owned FIFO lots, not an aggregate synthetic position');
  assert.equal((await db.query<{value:number}>('select count(*)::int value from public.ledger_entries where not public.gambo_balanced_postings(postings)')).rows[0]!.value,0);
  assert.equal((await db.query<{value:boolean}>('select public.gambo_wallet_has_pending($1,$2) value',[f.actor.id,f.wallet.id])).rows[0]!.value,false,'no orphan parent wallet lock');
  assert.equal((await db.query<{value:string}>('select public.gambo_draft_purchase_state($1,$2) value',[f.actor.id,f.context.draft.draftId])).rows[0]!.value,'placed');
  await assert.rejects(reconcile(parent.records[0]!,true),/not recoverable/); // terminal replay cannot account twice
  assert.equal((await db.query('select * from public.gambo_position_lots where owner_id=$1',[f.actor.id])).rows.length,2);
  assert.equal(await store.load(review.id,crypto.randomUUID()),null);
  await assert.rejects(db.query('select public.gambo_lease_basket_children($1,$2,6)',[review.id,f.actor.id]),/Invalid Basket recovery bound/);
  // New explicit draft: ack loss on child 2 leaves child 3 never POSTed and locked.
  const nextDraft=createDraft(f.context.draft.input,f.actor.id),next=await persist({...f.context,draft:nextDraft,now:Date.now()});
  f.reject('');f.lose(f.tokens[1]!);const nextReview=await bridge.prepare(request,f.actor,next.quote.id);
  const nextSignatures=await signReviewedBasket(nextReview,next.quote,f.signer.address,c=>requestReviewedSignature(c,c.review,f.signer.address,async({params})=>f.signer.signTypedData(JSON.parse(params[1]))),()=>true);
  const before=f.posts.length;await bridge.execute(request,f.actor,nextReview.id,nextSignatures);assert.equal(f.posts.length-before,2);
  const interrupted=(await store.load(nextReview.id,f.actor.id))!;assert.equal(interrupted.records[2]!.state,'submitting');
  const unsent=interrupted.records[2]!;
  assert.equal((await db.query<{attempted_at:string|null}>('select attempted_at from public.gambo_basket_deliveries where operation_id=$1',[unsent.challenge.id])).rows[0]!.attempted_at,null);
  await bridge.execute(request,f.actor,nextReview.id,nextSignatures);assert.equal(f.posts.length-before,2,'recovery/replay cannot submit child 3');
  // Advance only the fixture's immutable claim time, as an isolated SQL clock
  // fixture; ordinary/app roles cannot alter it. No production bypass is added.
  await db.exec('alter table public.gambo_basket_operations disable trigger gambo_basket_parent_immutable');
  await db.query("update public.gambo_basket_operations set claimed_at=clock_timestamp()-interval '3 minutes' where id=$1",[nextReview.id]);
  await db.exec('alter table public.gambo_basket_operations enable trigger gambo_basket_parent_immutable');
  assert.equal((await db.query<{value:number}>('select public.gambo_cancel_basket_unsent($1,$2) value',[nextReview.id,crypto.randomUUID()])).rows[0]!.value,0);
  assert.equal((await db.query<{value:number}>('select public.gambo_cancel_basket_unsent($1,$2) value',[nextReview.id,f.actor.id])).rows[0]!.value,1,'provably unattempted third child releases its unused cap');
  assert.equal((await store.load(nextReview.id,f.actor.id))!.records[2]!.state,'canceled');
  assert.equal((await db.query<{value:boolean}>('select public.gambo_begin_basket_delivery($1,$2) value',[unsent.challenge.id,f.actor.id])).rows[0]!.value,false);
  assert.ok(BigInt(basketParentStatus((await store.load(nextReview.id,f.actor.id))!).lockedUnits)>0n,'attempted unknown second child still retains its exact cap');
  assert.equal((await db.query<{value:boolean}>('select public.gambo_claim_basket($1,$2,$3) value',[nextReview.id,f.actor.id,JSON.stringify(nextSignatures)])).rows[0]!.value,false);
  await db.exec('set role anon');await assert.rejects(db.query('select * from public.gambo_basket_operations'),/permission denied/);
  await assert.rejects(db.query('select public.gambo_claim_basket($1,$2,$3)',[nextReview.id,f.actor.id,JSON.stringify(nextSignatures)]),/permission denied/);
 }finally{await db.close();}
});
