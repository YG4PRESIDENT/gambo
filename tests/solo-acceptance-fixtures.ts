import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {inventoryTransfers,type InventoryTransfer} from '../packages/core/src/canonical-inventory';
import {canonicalHistoryFill} from '../src/lib/server/accounting/history-receipts';
import {production} from '@polymarket/client';
import type {SupabaseClient} from '@supabase/supabase-js';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {encodeAbiParameters,encodeEventTopics,decodeEventLog,erc20Abi,erc1155Abi,parseAbi,toEventSelector} from 'viem';
import {createDraft,type DraftRevision} from '@gambo/core/bets';
import {validateReviewedBasket} from '../packages/core/src/basket-signing';
import {catalogEventSchema} from '@gambo/core/markets';
import {ownedPositionSchema} from '@gambo/core/portfolio';
import {requestReviewedSignature,validateReviewedChallenge} from '@gambo/core/signing';
import {requestSellSignature} from '@gambo/core/sell-signing';
import {requestWalletActionSignature,type WalletActionChallenge,type WalletActionReview,COLLATERAL_ONRAMP} from '@gambo/core/wallet-actions';
import {POLYGON_COLLATERAL,POLYGON_USDCE,COLLATERAL_OFFRAMP} from '@gambo/core/collateral-offramp';
import {POLYGON_NATIVE_USDC} from '@gambo/core/collateral-wrap';
import {storedFundingPlanSchema,moneyOperationSchema,type MoneyPlan,type MoneyOperation} from '@gambo/core/funding';
import {createFundingPlan,beginMoneyOperation,reconcileMoneyOperation,type MoneyStore,type MoneyPlanPorts} from '../src/lib/server/funding/service';
import {deriveDepositWalletCandidates} from '../src/lib/server/accounts/sdk-setup';
import {walletSetupRequirements} from '../src/lib/server/accounts/wallet';
import {createNodeQuotePorts} from '../src/lib/server/trading/node-quotes';
import {canonicalComboPositions} from '../src/lib/server/trading/combos/positions';
import {createSDKSession,submitSDKClob,submitOriginalComboEnvelope,comboAcceptancePayload,materializeOrder} from '../src/lib/server/trading/sdk-signing';
import {createTradeBridge,executionReferences,type TradeStore,type ChallengeRecord,type ExecutableQuote} from '../src/lib/server/trading/bridge';
import {createBasketBridge,type BasketStore,type BasketParent} from '../src/lib/server/trading/basket-bridge';
import type {BasketReceipt} from '../src/lib/server/trading/baskets';
import {journalRecord} from '../src/lib/server/operations/journal';
import {runExecutionRecovery} from '../src/lib/server/operations/recovery';
import {decodeConfirmedBuyFills,orderFilledAbi} from '../src/lib/server/operations/order-receipts';
import {createSDKSellQuote,submitClobSell,sellComboEnvelope,verifySellSignature} from '../src/lib/server/exits/sdk';
import {sellRecord,sellOrderDigest} from '../src/lib/server/exits/runtime';
import {decodeConfirmedSellFills,reconcileSellFills} from '../src/lib/server/exits/recovery';
import {prepareSDKMoneyOut,submitSDKMoneyOut,verifySDKMoneyOutSignature,walletActionDigest,walletSubmissionEnvelope} from '../src/lib/server/withdrawals/sdk';
import {verifyWalletActionLogs,type WalletReceiptAccounting} from '../src/lib/server/withdrawals/receipt';
import {reviewedRedemptionEvidence,observedRedemptionEvents,positionRedeemedAbi} from '../src/lib/server/accounting/history-redemptions';
import {evaluateFinancialAssessment,type FinancialAssessment} from '../src/lib/server/security/financial-policy';
import type {QuoteCreationContext} from '../src/lib/server/trading/quote-contract';

// RECORDED FIXTURE FACTS ONLY. Ephemeral keys, invented HTTP/chain observations,
// isolated SQL. None of these strings is legal/provider permission or a chain receipt.
export const label='RECORDED-TRANSPORT-NOT-CUSTOMER-OR-PROVIDER-ACCEPTANCE';
export const builder=`0x${'b'.repeat(64)}`;
const zero=`0x${'0'.repeat(40)}`;
const conditionFor=(token:string)=>`0x${(BigInt(token)>>8n).toString(16).padStart(64,'0')}`;
const addr=(a:string)=>a as `0x${string}`;
const bytes=(n:bigint)=>encodeAbiParameters([{type:'uint256'}],[n]);
export const ercAsset=(a:string)=>`erc20:137:${a.toLowerCase()}`;
export const cash=ercAsset(POLYGON_COLLATERAL);
export type Log={address:string;topics:readonly `0x${string}`[];data:`0x${string}`;logIndex:number};
const topics=(x:Parameters<typeof encodeEventTopics>[0])=>encodeEventTopics(x).map(t=>{if(typeof t!=='string')throw Error('Exact topic');return t;});
export const transfer=(asset:string,from:string,to:string,n:bigint):Log=>({address:asset,topics:topics({abi:erc20Abi,eventName:'Transfer',args:{from:addr(from),to:addr(to)}}),data:bytes(n),logIndex:0});
const approval=(asset:string,owner:string,spender:string,n:bigint):Log=>({address:asset,topics:topics({abi:erc20Abi,eventName:'Approval',args:{owner:addr(owner),spender:addr(spender)}}),data:bytes(n),logIndex:0});
const indexed=(logs:Log[])=>logs.map((l,logIndex)=>({...l,logIndex}));
export const hash=()=>`0x${crypto.randomUUID().replaceAll('-','').repeat(2)}`;

let database:Promise<PGlite>|undefined;
async function acceptanceDatabase(){
 if(!database)database=(async()=>{
  const db=new PGlite({initialMemory:128*1024*1024,postgresqlconf:['shared_buffers=8MB','work_mem=1MB','maintenance_work_mem=8MB','max_connections=8']});
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
  const dir=new URL('../supabase/migrations/',import.meta.url),migrations=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
  assert.ok(migrations.length>=32,'all immutable and pending migrations must compose');
  for(const name of migrations)await db.exec(await readFile(new URL(name,dir),'utf8'));
  return db;
 })();
 return database;
}
export async function closeAcceptanceDatabase(){if(database)await (await database).close();}
export async function acceptanceFixture(source:typeof POLYGON_USDCE|typeof POLYGON_NATIVE_USDC,canaryOptions:{budgetUnits?:string;wrapUnits?:string}={}){
 const db=await acceptanceDatabase();await db.exec('reset role');
 // Reuse one WASM instance (avoids Node 24 multi-instance JIT teardown bugs),
 // but erase every public table between scenarios. No persistent/local DB.
 const tables=await db.query<{tablename:string}>("select tablename from pg_tables where schemaname='public'");
 await db.exec(`truncate ${tables.rows.map(r=>`public.\"${r.tablename}\"`).join(',')} cascade`);
 const signer=privateKeyToAccount(generatePrivateKey()),actor={id:crypto.randomUUID(),did:`did:privy:recorded-${crypto.randomUUID()}`};
 const credentials={key:crypto.randomUUID(),secret:Buffer.from(label).toString('base64'),passphrase:label};
 const wallet={id:crypto.randomUUID(),ownerId:actor.id,ownerEoa:signer.address,depositWallet:deriveDepositWalletCandidates(signer.address).candidates.beacon,credentials};
 const legs=[BigInt(`0x01${'11'.repeat(16)}${'0'.repeat(28)}00`).toString(),BigInt(`0x01${'22'.repeat(16)}${'0'.repeat(28)}00`).toString()];
 const tokens=[...legs,BigInt(`0x01${'33'.repeat(16)}${'0'.repeat(28)}00`).toString()];
 const combo=canonicalComboPositions(legs),posts:{path:string;body:Record<string,unknown>}[]=[],reads:string[]=[];
 let nonce=7n,drop=false,dropToken='',rejectToken='',rpcBalance=0n,openAllowed=true,lastWalletSignature='';
 const transport:typeof fetch=async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url),path=url.pathname,reply=(v:unknown)=>Response.json(v);
  if(req.method==='GET')reads.push(path);
  if(path==='/auth/api-keys')return reply({apiKeys:[credentials.key]});
  if(path==='/deployed')return reply({deployed:true});
  if(path==='/v1/account/transactions/params')return reply({address:walletSetupRequirements().derivation.depositWalletFactory,nonce:String(nonce)});
  if(path==='/data/orders')return reply({data:[],next_cursor:'LTE=',limit:100,count:0});
  if(path==='/v2/positions'||path==='/v2/positions/combos')return reply({data:[],pagination:{limit:100,offset:0,next_cursor:null,has_more:false}});
  if(path.startsWith('/markets-by-token/'))return reply({condition_id:conditionFor(path.split('/').at(-1)!)});
  if(path.startsWith('/clob-markets/'))return reply({fd:{r:0.02,e:1},mts:0.01,nr:false,t:tokens.flatMap(t=>[{t,o:'Recorded Yes'},{t:String(BigInt(t)+1n),o:'Recorded No'}])});
  if(path.startsWith('/fees/builder-fees/'))return reply({builder_maker_fee_rate_bps:0,builder_taker_fee_rate_bps:100});
  if(path==='/book')return reply({market:conditionFor(url.searchParams.get('token_id')!),asset_id:url.searchParams.get('token_id'),timestamp:String(Date.now()-1),bids:[{price:'0.5',size:'100'}],asks:[{price:'0.5',size:'100'}],min_order_size:'0.01',tick_size:'0.01',neg_risk:false,hash:'e'.repeat(40)});
  if(path==='/v2/tokens')return reply({data:(url.searchParams.get('token_id')??'').split(',').filter(Boolean).map(id=>({token_id:id,condition_id:conditionFor(id),structural_condition_id:null,module:id===combo.positionIds[0]||id===combo.positionIds[1]?'combo':'binary',outcome_index:Number(BigInt(id)&1n),clob_index:0,outcome:'Recorded',opposite_token_id:null,resolved:false,final_price:null,title:label,market_slug:null,closed:false,neg_risk:false,neg_risk_market_id:null,question_index:null,event_id:101,event_slug:null}))});
  if(path==='/balance-allowance/update')return new Response(null,{status:200});
  if(path==='/balance-allowance')return reply({balance:'100000000',allowances:{[walletSetupRequirements().contracts.exchangeV3]:'100000000'}});
  if(path==='/v1/builder/rfq/requests'){
   const body=await req.json(),selling=body.direction==='SELL',rfqId=crypto.randomUUID(),size=BigInt(body.requested_size.value_e6),gross=size/2n;
   posts.push({path,body});
   return reply({rfq_id:rfqId,status:'AWAITING_REQUESTER_ACCEPTANCE',expires_at:Date.now()+40000,builder_code:builder,
    request:{rfq_id:rfqId,leg_position_ids:body.leg_position_ids,condition_id:combo.conditionId,yes_position_id:combo.positionIds[0],no_position_id:combo.positionIds[1],direction:body.direction,side:'YES',requested_size:body.requested_size},
    quote:{quote_id:crypto.randomUUID(),blended_price_e6:'500000',maker_amount_e6:selling?String(size):'18000001',taker_amount_e6:selling?String(gross):'36000002',total_required_e6:selling?String(size):'18200001',...(selling?{net_receive_e6:String(gross-gross/100n-100n)}:{})}});
  }
  if(path==='/order'||path==='/submit'||path.endsWith('/accept')){
   assert.ok(req.headers.get('POLY_SIGNATURE')||req.headers.get('POLY_BUILDER_SIGNATURE'));
   const body=await req.json();posts.push({path,body});
   if(drop||(path==='/order'&&body.order.tokenId===dropToken)){drop=false;dropToken='';throw new TypeError('RECORDED dropped original acknowledgement');}
   if(path==='/submit')return reply({state:'STATE_NEW',transactionID:crypto.randomUUID(),transactionHash:null});
   if(path.endsWith('/accept'))return reply({rfq_id:path.split('/')[5],status:'AWAITING_MAKER_CONFIRMATION'});
   if(body.order.tokenId===rejectToken)return reply({success:false,errorMsg:"order couldn't be fully filled. FOK orders are fully filled or killed.",orderID:'',makingAmount:'',takingAmount:'',status:'unmatched',tradeIDs:[],transactionsHashes:[]});
   return reply({success:true,errorMsg:'',orderID:hash(),status:'matched',makingAmount:'1',takingAmount:'2',tradeIDs:[],transactionsHashes:[]});
  }
  if(req.method==='POST'){
   const body=await req.json();if(body.method==='eth_call')return reply({jsonrpc:'2.0',id:body.id,result:`0x${rpcBalance.toString(16).padStart(64,'0')}`});
  }
  throw Error(`Unrecorded ${req.method} ${path}`);
 };
 const session=(prepare=true,sell=false,body?:string)=>createSDKSession(signer.address,wallet.depositWallet,credentials,credentials,{fetch:transport,readOnly:prepare,allowRfqRequest:prepare,allowSellPreparation:sell,walletSubmissionBody:body});
 const assessment=(action:FinancialAssessment['action']):FinancialAssessment=>({ownerId:actor.id,action,decision:openAllowed||action!=='open'?'allow':'deny',route:'polymarket-global',country:'AR',usState:null,purposes:['buy','sell','read_execution','read_money','redeem_positions'],providerEvidenceRef:label,operatorEvidenceRef:label,deploymentEvidenceRef:label,sanctionsEvidenceRef:label,checkedAt:Date.now(),expiresAt:Date.now()+60000,minimumConfirmations:128,sponsorshipApprovalId:label,feePolicy:{sourceRef:label,rounding:'aggregate-ceil-collateral',builderRounding:'floor-bps-of-collateral'}});
 const authorize=async()=>{evaluateFinancialAssessment(assessment('open'),actor.id,'open',{ALLOWED_COUNTRIES:'AR'});};
 const policy={async assess(_actor:unknown,action:FinancialAssessment['action']){return assessment(action);},async assessOpen(){await authorize();const f=assessment('open');return {ownerId:actor.id,action:'open' as const,decision:'allow' as const,source:'server-policy-adapter' as const,checkedAt:f.checkedAt,expiresAt:f.expiresAt};}};
 const receipts:BasketReceipt[]=[],executions=new Map<string,ExecutableQuote>();
 const quoteDb={from(table:string){return {async insert(row:{payload:BasketReceipt}){assert.ok(['gambo_basket_quote_evidence','gambo_combo_quote_evidence'].includes(table));if(table==='gambo_basket_quote_evidence')receipts.push(row.payload);return {error:null};}};}} as unknown as SupabaseClient;
 const event=catalogEventSchema.parse({id:'101',title:'RECORDED NFL fixture',slug:'recorded',competition:'nfl',sport:'american-football',startsAt:null,live:true,volume:0,markets:[0,1,2].map(i=>({id:String(1001+i),eventId:'101',question:`Recorded exact ${i}`,slug:`recorded-${i}`,marketType:'moneyline',rules:'Recorded independent rules',protocolVersion:'v2',conditionId:conditionFor(tokens[i]!),groupTitle:null,line:null,clobStatus:'open',comboStatus:i<2?'enabled':'disabled',outcomes:[{index:0,label:'Yes',clobTokenId:tokens[i]!,comboPositionId:legs[i]??null,referencePrice:null},{index:1,label:'No',clobTokenId:String(BigInt(tokens[i]!)+1n),comboPositionId:legs[i]?String(BigInt(legs[i]!)+1n):null,referencePrice:null}]}))});
 const ports=createNodeQuotePorts(quoteDb,{policy,session:()=>session(),loadEvent:async()=>event});
 await db.query('insert into gambo_users(id,privy_did) values($1,$2)',[actor.id,actor.did]);
 await db.query("insert into gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')",[wallet.id,actor.id,signer.address.toLowerCase(),wallet.depositWallet.toLowerCase()]);
 const link=crypto.randomUUID();
 await db.query("insert into gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at) values($1,$2,$3,$4,'{}','linked',clock_timestamp()+interval '5 minutes')",[link,actor.id,signer.address.toLowerCase(),crypto.randomUUID()]);
 await db.query('insert into gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id) values($1,$2,$3)',[actor.id,signer.address.toLowerCase(),link]);
 await db.exec('set role service_role');
 const scalar=async<T>(sql:string,args:unknown[]=[]) => (await db.query<{v:T}>(sql,args)).rows[0]!.v;
 const pending=()=>scalar<boolean>('select gambo_wallet_has_pending($1,$2) v',[actor.id,wallet.id]);
 const moneyPosts=()=>posts.filter(p=>p.path==='/order'||p.path==='/submit'||p.path.endsWith('/accept'));
 const custodyTransfers:InventoryTransfer[]=[],custody=new Map<string,bigint>(),canonicalReceipts=new Map<string,Log[]>();
 function recordReceipt(logs:Log[],transactionHash:string){
  canonicalReceipts.set(transactionHash.toLowerCase(),logs);
  const selectors=['Transfer(address,address,uint256)','TransferSingle(address,address,address,uint256,uint256)','TransferBatch(address,address,address,uint256[],uint256[])'].map(toEventSelector);
  for(const log of logs){
   if(!selectors.includes(log.topics[0]!))continue;
   const event=decodeEventLog({abi:[...erc20Abi,...erc1155Abi],topics:log.topics as [`0x${string}`,...`0x${string}`[]],data:log.data});
   const args=event.args as {from?:string;to?:string};
   if(![args.from,args.to].some(a=>a?.toLowerCase()===wallet.depositWallet.toLowerCase()))continue;
   for(const movement of inventoryTransfers({...log,removed:false,blockNumber:'0x7b',blockHash:`0x${'e'.repeat(64)}`,transactionHash,transactionIndex:'0x0',logIndex:`0x${log.logIndex.toString(16)}`},wallet.depositWallet)){
    assert.ok(!custodyTransfers.some(t=>t.id===movement.id),'no duplicate canonical custody event');
    custodyTransfers.push(movement);custody.set(movement.asset,(custody.get(movement.asset)??0n)+BigInt(movement.delta));
    assert.ok(custody.get(movement.asset)!>=0n,'recorded complete scope never spends absent custody');
   }
  }
 }
 function fillReceipt(log:Log,tx:string,units:bigint,cashUnits:bigint,buy:boolean){
  const c=walletSetupRequirements().contracts,positionContract=log.address.toLowerCase()===c.exchangeV3.toLowerCase()?c.positionManager:c.conditionalTokens;
  const event=decodeEventLog({abi:orderFilledAbi,eventName:'OrderFilled',topics:log.topics as [`0x${string}`,...`0x${string}`[]],data:log.data});
  const from=buy?log.address:wallet.depositWallet,to=buy?wallet.depositWallet:log.address;
  const position:Log={address:positionContract,topics:topics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:addr(log.address),from:addr(from),to:addr(to)}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[event.args.tokenId,units]),logIndex:2};
  const payment=transfer(POLYGON_COLLATERAL,buy?wallet.depositWallet:log.address,buy?log.address:wallet.depositWallet,cashUnits);payment.logIndex=1;
  const logs=[payment,position,log],canonical=canonicalHistoryFill({wallet:wallet.depositWallet,transactionHash:tx,blockNumber:'123',blockHash:`0x${'e'.repeat(64)}`,transactionIndex:0,logs});
  assert.equal(canonical.cashUnits,String(cashUnits));assert.equal(canonical.units,String(units));
  assert.throws(()=>canonicalHistoryFill({wallet:wallet.depositWallet,transactionHash:tx,blockNumber:'123',blockHash:`0x${'e'.repeat(64)}`,transactionIndex:0,logs:[position,log]}),/deltas differ/);
  recordReceipt(logs,tx);return logs;
 }
 const getRecord=async(id:string)=>journalRecord((await db.query<Record<string,unknown>>('select * from gambo_signing_challenges where id=$1 and owner_id=$2',[id,actor.id])).rows[0]!);
 const tradeStore:TradeStore={async loadQuote(id,owner){return owner===actor.id?executions.get(id)??null:null;},async loadWallet(id,owner){return owner===actor.id&&id===wallet.id?wallet:null;},async put(r){await db.query('insert into gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5,$6)',[r.challenge.id,r.challenge.review.quoteId,actor.id,wallet.id,JSON.stringify(r),r.challenge.expiresAt]);return r;},async get(id,owner){return owner===actor.id?getRecord(id):null;},claim:(id,owner)=>scalar('select gambo_claim_signature($1,$2) v',[id,owner]),async finish(id,owner,state,result){await db.query('select gambo_finish_signature($1,$2,$3,$4::jsonb)',[id,owner,state,JSON.stringify(result)]);}};
 const bridge=createTradeBridge({authenticate:async()=>actor,eligibility:authorize,store:tradeStore,builderCode:builder,session:()=>session(false),submit:async(s,r,sig)=>{if(r.prepared.route==='clob')return submitSDKClob(s,r.prepared,sig);const envelope=comboAcceptancePayload(r.prepared,sig);await submitOriginalComboEnvelope(s,envelope.path,envelope.body);return {providerRef:r.prepared.rfqId!,providerStatus:'AWAITING_MAKER_CONFIRMATION'};}});
 const basketStore:BasketStore={async evidence(id,owner){return owner===actor.id?receipts.find(r=>r.terms.quote.id===id)??null:null;},async wallet(id,owner){return owner===actor.id&&id===wallet.id?wallet:null;},async load(id,owner){const row=(await db.query<{payload:BasketParent['review'];claimed_at:string|null}>('select payload,claimed_at from gambo_basket_operations where id=$1 and owner_id=$2',[id,owner])).rows[0];if(!row)return null;const children=await db.query<Record<string,unknown>>('select c.* from gambo_basket_children b join gambo_signing_challenges c on c.id=b.operation_id where b.parent_id=$1 order by b.ordinal',[id]);return {review:row.payload,claimed:row.claimed_at!==null,records:children.rows.map(journalRecord)};},async put(v){await db.query('select gambo_store_basket($1,$2,$3)',[actor.id,JSON.stringify(v.review),JSON.stringify(v.records)]);return (await this.load(v.review.id,actor.id))!;},claim:(id,owner,sigs)=>scalar('select gambo_claim_basket($1,$2,$3) v',[id,owner,JSON.stringify(sigs)]),beginDelivery:r=>scalar('select gambo_begin_basket_delivery($1,$2) v',[r.challenge.id,r.ownerId]),async finish(r,state,result){await tradeStore.finish(r.challenge.id,r.ownerId,state,result);}};
 const basket=createBasketBridge({store:basketStore,authorizeOpen:authorize,beforeClaim:async parent=>{validateReviewedBasket(parent.review,parent.review.quote,signer.address);},submit:async(r,sig)=>submitSDKClob(await session(false),r.prepared,sig)});
 const request=new Request('https://recorded.invalid/financial-acceptance');
 async function quote(mode:'single'|'combo'|'basket',suppliedDraft?:DraftRevision){
  const draft=suppliedDraft??createDraft({mode,text:label,budgetUnits:canaryOptions.budgetUnits??'30000001',legs:event.markets.slice(0,mode==='single'?1:mode==='combo'?2:3).map(m=>({eventId:event.id,marketId:m.id,outcomeIndex:0})),...(mode==='basket'?{weightsBps:[3334,3333,3333]}:{})},actor.id);
  const context:QuoteCreationContext={actor,wallet,draft,builderCode:builder,now:Date.now()};
  const result=await ports.factories[mode]!(context);
  await db.query('select gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[actor.id,draft.draftId,draft.id,JSON.stringify(draft.input)]);
  const xs=result.mode==='basket'?result.executions:[result.execution];for(const x of xs)executions.set(x.id,x);
  if(result.mode==='basket')await db.query('insert into gambo_basket_quote_evidence(quote_id,owner_id,wallet_id,payload) values($1,$2,$3,$4)',[result.quote.id,actor.id,wallet.id,JSON.stringify(receipts.at(-1))]);
  await db.query('select gambo_persist_buy_quote($1,$2,$3)',[JSON.stringify(result.quote),JSON.stringify(xs),draft.draftId]);return result;
 }
 const signBuy=(c:ChallengeRecord['challenge'])=>requestReviewedSignature(c,c.review,signer.address,async({params})=>signer.signTypedData(JSON.parse(params[1])));
 async function recover(id:string,confirmed=true){
  const r=await getRecord(id),o=r.challenge.review.order,tx=hash(),refs=executionReferences(r);
  const fee=r.challenge.review.mode==='combo'?BigInt(r.challenge.review.platformFeeUnits)+BigInt(r.challenge.review.builderFeeUnits):BigInt(o.makerAmount)/100n;
  const log:Log={address:r.challenge.review.exchange,topics:topics({abi:orderFilledAbi,eventName:'OrderFilled',args:{orderHash:addr(refs.orderDigest),maker:addr(wallet.depositWallet),taker:addr(r.challenge.review.exchange)}}),data:encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],[0,BigInt(o.tokenId),BigInt(o.makerAmount),BigInt(o.takerAmount),fee,addr(builder),addr(o.metadata)]),logIndex:4};
  const receipt=confirmed?fillReceipt(log,tx,BigInt(o.takerAmount),BigInt(o.makerAmount)+fee,true):[];
  const fills=confirmed?decodeConfirmedBuyFills({review:r.challenge.review,orderDigest:refs.orderDigest,transactionHash:tx,logs:receipt,builderBps:100n,builderRounding:'floor-bps-of-collateral'}):[];
  assert.equal(fills.length,confirmed?1:0);
  assert.throws(()=>decodeConfirmedBuyFills({review:r.challenge.review,orderDigest:refs.orderDigest,transactionHash:tx,logs:[log,log],builderBps:100n,builderRounding:'floor-bps-of-collateral'}),/Duplicate/);
  const before=moneyPosts().length;
  await ageJournal('gambo_signing_challenges','gambo_signing_payload_guard',id);
  const result=await runExecutionRecovery({enabled:true,limit:1,store:{async claimBatch(){const row=(await db.query<{id:string;recovery_lease:string;recovery_attempts:number}>('select * from gambo_lease_execution_recovery(1)')).rows[0]!;assert.equal(row.id,id);return [{record:await getRecord(id),token:row.recovery_lease,attempt:row.recovery_attempts}];},async finish(lease,state,outcome){assert.equal(await scalar('select gambo_reconcile_execution($1,$2,$3,$4,$5) v',[id,actor.id,lease.token,state,JSON.stringify(outcome)]),true);}},authorizeRead:async()=>{evaluateFinancialAssessment(assessment('read'),actor.id,'read',{});},provider:{async lookup(input){return {ownerId:input.ownerId,walletId:input.walletId,references:{...input.references,providerRef:input.references.providerRef??input.references.orderDigest},status:confirmed?'filled':'unknown',fills};}}});
  assert.equal(result.inspected,1);assert.equal(moneyPosts().length,before);assert.equal((await getRecord(id)).state,confirmed?'filled':r.state==='submitted'?'submitted':'unknown');
  return fills[0]!;
 }
 async function walletAction(terms:WalletActionReview['terms'],logsFor:(c:WalletActionChallenge)=>Log[],evidenceFor:(c:WalletActionChallenge)=>Partial<WalletReceiptAccounting>,lost=false,positions?:ReturnType<typeof ownedPositionSchema.parse>[]){
  const c=await prepareSDKMoneyOut({client:(await session(false)).client,wallet,id:crypto.randomUUID(),terms,sponsorshipApprovalId:label,positions});
  const logs=logsFor(c);verifyWalletActionLogs(c,logs);
  assert.throws(()=>verifyWalletActionLogs(c,logs.filter((_,i)=>i!==1)));
  const sig=await requestWalletActionSignature(c,c.review,signer.address,async({params})=>signer.signTypedData(JSON.parse(params[1])));
  assert.equal(await verifySDKMoneyOutSignature(c,sig),true);lastWalletSignature=sig;
  await db.query('select gambo_store_wallet_action($1,$2,$3,$4,$5,$6,$7)',[c.review.id,actor.id,wallet.id,crypto.randomUUID(),'{}',JSON.stringify(c),walletActionDigest(c)]);
  assert.equal(await scalar('select gambo_claim_wallet_action($1,$2) v',[c.review.id,actor.id]),true);
  const before=moneyPosts().length;drop=lost;const body=JSON.stringify(walletSubmissionEnvelope(c,sig));
  let state='submitted';try{await submitSDKMoneyOut((await session(false,false,body)).client,c,sig);}catch(e){if(!lost)throw e;state='unknown';}
  await db.query('select gambo_finish_wallet_action_accounted($1,$2,$3,null,null,null,null)',[c.review.id,actor.id,state]);
  assert.equal(moneyPosts().length,before+1);assert.deepEqual(moneyPosts().at(-1)!.body,JSON.parse(body));
  assert.equal(await scalar('select gambo_claim_wallet_action($1,$2) v',[c.review.id,actor.id]),false);
  const tx=hash(),receipt=`137:${tx}:${wallet.id}`,proof:WalletReceiptAccounting={receiptKey:receipt,transactionHash:tx,receivedUnits:'0',blockNumber:'123',blockHash:hash(),...evidenceFor(c)};
  await db.query('select gambo_finish_wallet_action_accounted($1,$2,\'confirmed\',$3,$4,$5,$6)',[c.review.id,actor.id,crypto.randomUUID(),tx,receipt,JSON.stringify(proof)]);
  assert.equal(moneyPosts().length,before+1);recordReceipt(logs,tx);nonce++;return {challenge:c,proof,logs};
 }
 async function fundAndWrap(lost:boolean){
  const n=canaryOptions.wrapUnits??'60000001',asset={kind:'crypto' as const,chainId:137 as const,contract:source,symbol:source===POLYGON_USDCE?'USDC.e':'USDC',decimals:6};
  const plan=storedFundingPlanSchema.parse({id:crypto.randomUUID(),ownerId:actor.id,walletId:wallet.id,personalWallet:wallet.depositWallet,kind:'funding',destinationId:null,issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),debitAsset:asset,maxDebitUnits:n,routeApprovalId:label,legs:[{id:crypto.randomUUID(),kind:'delivery',provider:label,providerRouteId:label,inputAsset:asset,outputAsset:asset,inputUnits:n,minimumReceiveUnits:n,minimumInputUnits:'1',destination:{kind:'wallet',address:wallet.depositWallet},fees:[],requirements:[]}]});
  const store:MoneyStore={async getPlan(id,owner){const row=(await db.query<{payload:MoneyPlan}>('select payload from gambo_money_plans where id=$1 and owner_id=$2',[id,owner])).rows[0];return row?.payload??null;},async putPlan(p){await db.query('insert into gambo_money_plans(id,owner_id,wallet_id,kind,expires_at,payload) values($1,$2,$3,$4,$5,$6)',[p.id,p.ownerId,p.walletId,p.kind,p.expiresAt,JSON.stringify(p)]);return p;},async getOperation(id,owner){return (await db.query<{payload:MoneyOperation}>('select payload from gambo_money_operations where id=$1 and owner_id=$2',[id,owner])).rows[0]?.payload??null;},async begin(p,now){return moneyOperationSchema.parse(await scalar('select gambo_begin_money_operation($1,$2,$3) v',[p.id,p.ownerId,now]));},async save(op,version,key){return moneyOperationSchema.parse(await scalar('select gambo_save_money_operation($1,$2,$3,$4,$5) v',[op.id,op.ownerId,version,JSON.stringify(op),key??null]));}};
  // Independent acceptance ports are RECORDED prerequisites, not issued permissions.
  const p:MoneyPlanPorts={store,authorize:async()=>{},wallet:async()=>({id:wallet.id,ownerId:actor.id,address:wallet.depositWallet,spendableAsset:asset}),assertMoneyOutReady:async()=>{},issue:async()=>plan,assertAcceptedRoute:async()=>{}};
  await createFundingPlan(actor,{amountUnits:n},p);
  // Production service-only function may lock this owned immutable plan; it
  // does NOT grant plan UPDATE or elevate the fixture to the database owner.
  const op=await beginMoneyOperation(actor,plan.id,p),leg=plan.legs[0]!;
  assert.equal((await beginMoneyOperation(actor,plan.id,p)).id,op.id);
  await assert.rejects(db.query('update gambo_money_plans set id=id where id=$1',[plan.id]),/permission denied/);
  await assert.rejects(db.query('select gambo_begin_money_operation($1,$2,clock_timestamp())',[plan.id,crypto.randomUUID()]),/Plan not found/);
  await reconcileMoneyOperation(store,{inspect:async()=>null},actor,op.id,leg.id);
  const fundingLog=transfer(source,signer.address,wallet.depositWallet,BigInt(n)),decoded=decodeEventLog({abi:erc20Abi,eventName:'Transfer',topics:fundingLog.topics as [`0x${string}`,...`0x${string}`[]],data:fundingLog.data});
  const observation={planId:plan.id,legId:leg.id,state:'confirmed',providerRef:label,receiptId:`137:${hash()}:0`,receivedUnits:String(decoded.args.value),asset,destination:{kind:'wallet',address:decoded.args.to}};
  await assert.rejects(reconcileMoneyOperation(store,{inspect:async()=>({...observation,asset:{...asset,contract:POLYGON_COLLATERAL}})},actor,op.id,leg.id),/does not match/);
  const confirmed=await reconcileMoneyOperation(store,{inspect:async()=>observation},actor,op.id,leg.id);assert.equal(confirmed.legs[0]!.receivedUnits,n);
  recordReceipt([fundingLog],observation.receiptId.split(':')[1]!);
  assert.equal(custody.get(ercAsset(source)),BigInt(n));
  assert.equal((await db.query('select * from gambo_signing_challenges')).rows.length,0);assert.equal(moneyPosts().length,0,'funding does not purchase');
  const terms:WalletActionReview['terms']={kind:'wrap_collateral_to_pusd',asset:source,outputAsset:POLYGON_COLLATERAL,onramp:COLLATERAL_ONRAMP,recipient:wallet.depositWallet,amountUnits:n,vault:signer.address,deployment:{onrampCodeHash:hash(),sourceCodeHash:hash(),collateralCodeHash:hash(),collateralImplementation:'0xCe84E053301A82937F90ee2C2c1889cAb1db25dE',collateralImplementationCodeHash:hash()}};
  const logs=indexed([approval(source,wallet.depositWallet,COLLATERAL_ONRAMP,BigInt(n)),transfer(source,wallet.depositWallet,POLYGON_COLLATERAL,BigInt(n)),transfer(POLYGON_COLLATERAL,zero,wallet.depositWallet,BigInt(n)),transfer(source,POLYGON_COLLATERAL,terms.vault,BigInt(n)),{address:POLYGON_COLLATERAL,topics:topics({abi:parseAbi(['event Wrapped(address indexed caller,address indexed asset,address indexed to,uint256 amount)']),eventName:'Wrapped',args:{caller:COLLATERAL_ONRAMP,asset:source,to:wallet.depositWallet}}),data:bytes(BigInt(n)),logIndex:0},approval(source,wallet.depositWallet,COLLATERAL_ONRAMP,0n)]);
  await walletAction(terms,()=>logs,c=>({conversion:{sourceAsset:source,outputAsset:POLYGON_COLLATERAL,sourceDebitUnits:n,deliveredUnits:n,clearedAllowance:'0',consumedNonce:String(BigInt(c.review.nonce)+1n)}}),lost);
  return BigInt(n);
 }
 // Only an isolated clock fixture: preserve payload, state, original identities
 // and reservations; exercise the real bounded lease/confirmation RPCs next.
 async function ageJournal(table:'gambo_sell_operations'|'gambo_signing_challenges',trigger:string,id:string){
  await db.exec(`reset role;alter table ${table} disable trigger ${trigger}`);
  await db.query(`update ${table} set updated_at=clock_timestamp()-interval '2 minutes',next_reconcile_at=clock_timestamp()-interval '1 minute' where id=$1`,[id]);
  await db.exec(`alter table ${table} enable trigger ${trigger};set role service_role`);
 }
 async function lotRows(){return (await db.query<{id:string;asset:string;quantity_units:string;cost_basis_units:string;remaining_units:string;remaining_basis_units:string}>('select id,asset,quantity_units::text,cost_basis_units::text,remaining_units::text,remaining_basis_units::text from gambo_position_lots order by sequence')).rows;}
 async function sell(lot:Awaited<ReturnType<typeof lotRows>>[number],size:bigint,lost=false){
  const [,kind,token]=lot.asset.split(':').slice(1),asset=kind==='combo'?{kind:'combo' as const,positionId:token!}:{kind:'clob' as const,tokenId:token!,conditionId:conditionFor(token!)};
  const now=new Date().toISOString(),position=ownedPositionSchema.parse({key:`${kind}:${token}`,ownerId:actor.id,walletId:wallet.id,depositWallet:wallet.depositWallet,asset,label,mode:kind==='combo'?'combo':null,draftRevisionId:null,ownedUnits:lot.remaining_units,reservedUnits:'0',availableUnits:lot.remaining_units,costBasisUnits:lot.remaining_basis_units,costBasisMethod:'fifo_confirmed_fills',indicativeValueUnits:null,observedAt:now,resolution:{state:'unknown',observedAt:now,sourceRef:null}});
  const sale=await createSDKSellQuote({session:await session(true,true),position,sizeUnits:String(size),ownerEoa:signer.address,builderCode:builder,assessment:assessment('close'),...(kind==='combo'?{comboLegs:legs}:{})}).catch(e=>{throw new Error(`Recorded SELL size=${size} held=${lot.remaining_units} asset=${lot.asset}: ${e.message}`,{cause:e});});
  const c={id:crypto.randomUUID(),ownerId:actor.id,walletId:wallet.id,purpose:'sell_owned_position' as const,ownerEoa:signer.address,quote:sale.quote,typedData:sale.prepared.typedData};
  const sig=await requestSellSignature(c,c.quote,signer.address,async({params})=>signer.signTypedData(JSON.parse(params[1])));assert.equal(await verifySellSignature(c.typedData,sig,signer.address),true);
  await db.query('insert into gambo_sell_quotes(id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5)',[sale.quote.id,actor.id,wallet.id,JSON.stringify({...sale,ownerEoa:signer.address}),sale.quote.expiresAt]);
  await db.query('insert into gambo_sell_operations(id,quote_id,owner_id,wallet_id,payload,signing_digest,expires_at) values($1,$2,$3,$4,$5,$6,$7)',[c.id,sale.quote.id,actor.id,wallet.id,JSON.stringify({challenge:c,prepared:sale.prepared}),sellOrderDigest(sale.prepared),sale.quote.expiresAt]);
  assert.equal(await scalar('select gambo_claim_sell($1,$2) v',[c.id,actor.id]),true);
  drop=lost;let state='submitted';try{const s=await session(false);if(kind==='combo'){const e=sellComboEnvelope(sale.prepared,sig);await submitOriginalComboEnvelope(s,e.path,e.body);}else await submitClobSell(s,sale.prepared,sig);}catch(e){if(!lost)throw e;state='unknown';}
  await db.query('select gambo_finish_sell($1,$2,$3,$4)',[c.id,actor.id,state,'{}']);
  assert.equal(await scalar('select gambo_claim_sell($1,$2) v',[c.id,actor.id]),false);
  const r=sellRecord((await db.query('select * from gambo_sell_operations where id=$1',[c.id])).rows[0]),o=sale.prepared.typedData.message.contents,tx=hash(),gross=BigInt(o.takerAmount),fee=BigInt(sale.quote.venueFeeUnits)+gross/100n;
  const log:Log={address:sale.prepared.typedData.domain.verifyingContract,topics:topics({abi:orderFilledAbi,eventName:'OrderFilled',args:{orderHash:addr(r.signing_digest),maker:addr(wallet.depositWallet),taker:addr(sale.prepared.typedData.domain.verifyingContract)}}),data:encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],[1,BigInt(o.tokenId),size,gross,fee,addr(builder),addr(o.metadata)]),logIndex:4};
  const receipt=fillReceipt(log,tx,size,gross-fee,false);
  const fills=decodeConfirmedSellFills(r,tx,receipt),outcome=reconcileSellFills(r,fills);assert.equal(outcome.state,'filled');
  await ageJournal('gambo_sell_operations','gambo_sell_operation_immutable',c.id);
  const leased=(await db.query<{id:string;recovery_lease:string}>('select * from gambo_lease_sell_recovery(1)')).rows[0]!;assert.equal(leased.id,c.id);
  assert.equal(await scalar('select gambo_reconcile_sell($1,$2,$3,$4,$5) v',[c.id,actor.id,leased.recovery_lease,outcome.state,JSON.stringify(outcome.result)]),true);
  return {basis:BigInt(lot.remaining_basis_units)*size/BigInt(lot.remaining_units),net:BigInt(fills[0]!.netReceiveUnits),id:c.id};
 }
 async function redeem(lot:Awaited<ReturnType<typeof lotRows>>[number],lost:boolean){
  const token=lot.asset.split(':').at(-1)!,now=new Date().toISOString(),n=BigInt(lot.remaining_units);rpcBalance=n;
  const position=ownedPositionSchema.parse({key:`combo:${token}`,ownerId:actor.id,walletId:wallet.id,depositWallet:wallet.depositWallet,asset:{kind:'combo',positionId:token},label,mode:'combo',draftRevisionId:null,ownedUnits:String(n),reservedUnits:'0',availableUnits:String(n),costBasisUnits:null,costBasisMethod:'unknown',indicativeValueUnits:null,observedAt:now,resolution:{state:'resolved',observedAt:now,sourceRef:label}});
  const c=walletSetupRequirements().contracts,module=(production as unknown as {contracts:{combinatorialModule:string}}).contracts.combinatorialModule,payout=n/3n+1n;
  const movement=(from:string,to:string):Log=>({address:c.positionManager,topics:topics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:addr(c.router),from:addr(from),to:addr(to)}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(token),n]),logIndex:0});
  const logs=indexed([movement(wallet.depositWallet,module),movement(module,zero),transfer(POLYGON_COLLATERAL,zero,wallet.depositWallet,payout),{address:module,topics:topics({abi:positionRedeemedAbi,eventName:'PositionRedeemed',args:{initiator:addr(c.router),positionId:BigInt(token),recipient:addr(wallet.depositWallet)}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[n,payout]),logIndex:0}]);
  const observed=observedRedemptionEvents({wallet:wallet.depositWallet,transactionHash:hash(),blockNumber:'124',blockHash:hash(),transactionIndex:1,logs});
  assert.equal(observed.length,1);assert.equal(observed[0]!.cashUnits,String(payout));
  const result=await walletAction({kind:'redeem_positions',target:{kind:'combo',positionId:token},positionKeys:[position.key],balances:[{positionKey:position.key,units:String(n)}],balanceObservedAt:now},()=>logs,challenge=>reviewedRedemptionEvidence(challenge,logs),lost,[position]);
  assert.equal(result.proof.positionPayouts![0]!.payoutUnits,String(payout));
  const unrelated=transfer(POLYGON_COLLATERAL,signer.address,wallet.depositWallet,999999n);unrelated.logIndex=9;
  assert.equal(reviewedRedemptionEvidence(result.challenge,[...logs,unrelated]).receivedUnits,String(payout));
  assert.throws(()=>reviewedRedemptionEvidence(result.challenge,logs.filter(l=>l.logIndex!==3)),/missing/);
  return payout;
 }
 async function unwrap(amount:bigint,lost:boolean){
  const terms:WalletActionReview['terms']={kind:'unwrap_collateral_to_usdce',asset:POLYGON_COLLATERAL,outputAsset:POLYGON_USDCE,offramp:COLLATERAL_OFFRAMP,recipient:signer.address,amountUnits:String(amount),vault:`0x${'6'.repeat(40)}`,deployment:{offrampCodeHash:hash(),collateralImplementation:'0xCe84E053301A82937F90ee2C2c1889cAb1db25dE',collateralImplementationCodeHash:hash(),outputCodeHash:hash()}};
  const logs=indexed([approval(POLYGON_COLLATERAL,wallet.depositWallet,COLLATERAL_OFFRAMP,amount),transfer(POLYGON_COLLATERAL,wallet.depositWallet,POLYGON_COLLATERAL,amount),transfer(POLYGON_USDCE,terms.vault,signer.address,amount),transfer(POLYGON_COLLATERAL,POLYGON_COLLATERAL,zero,amount),{address:POLYGON_COLLATERAL,topics:topics({abi:parseAbi(['event Unwrapped(address indexed caller,address indexed asset,address indexed to,uint256 amount)']),eventName:'Unwrapped',args:{caller:COLLATERAL_OFFRAMP,asset:POLYGON_USDCE,to:signer.address}}),data:bytes(amount),logIndex:0},approval(POLYGON_COLLATERAL,wallet.depositWallet,COLLATERAL_OFFRAMP,0n)]);
  await walletAction(terms,()=>logs,()=>({}),lost);return logs;
 }
 return {db,actor,wallet,signer,source,tokens,event,posts,reads,custody,custodyTransfers,canonicalReceipts,assessment,authorize,scalar,pending,moneyPosts,quote,bridge,basket,basketStore,getRecord,signBuy,recover,fundAndWrap,lotRows,sell,redeem,unwrap,request,walletSignature:()=>lastWalletSignature,dropNext:()=>{drop=true;},dropOrder:(token:string)=>{dropToken=token;},reject:(token:string)=>{rejectToken=token;},denyOpen:()=>{openAllowed=false;},validateReviewedChallenge,materializeOrder};
}
export type AcceptanceFixture=Awaited<ReturnType<typeof acceptanceFixture>>;
