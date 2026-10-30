import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {POLYGON_USDCE} from '@gambo/core/collateral-offramp';
import {POLYGON_NATIVE_USDC} from '@gambo/core/collateral-wrap';
import {signReviewedBasket,validateReviewedBasket} from '../packages/core/src/basket-signing';
import {disposeFIFO} from '../packages/core/src/cost-basis';
import {basketParentStatus} from '../src/lib/server/trading/basket-bridge';
import {evaluateFinancialAssessment} from '../src/lib/server/security/financial-policy';
import {acceptanceFixture,closeAcceptanceDatabase,cash,ercAsset,type AcceptanceFixture} from './solo-acceptance-fixtures';

after(closeAcceptanceDatabase);

// Connected credential-independent engineering proofs only. Every provider,
// jurisdiction, deployment, finality and liquidity fact below is RECORDED.
// No legal/provider/customer approval or actual chain receipt is claimed.
for(const mode of ['single','combo','basket'] as const)for(const interrupted of [false,true]){
 test(`RECORDED Solo ${mode} ${interrupted?'dropped acknowledgement / server read recovery':'uninterrupted'}: funding -> source wrap -> owned exits -> USDC.e withdrawal`,async(t)=>{
  t.diagnostic('Recorded transports and canonical receipt fixtures in isolated SQL; not a live customer/provider financial acceptance.');
  const f=await acceptanceFixture(interrupted?POLYGON_NATIVE_USDC:POLYGON_USDCE);
  try{
   const fact=f.assessment('open');
   for(const usState of ['TX','OR','CA','FL','NY','NV'])assert.throws(()=>evaluateFinancialAssessment({...fact,country:'US',usState},f.actor.id,'open',{ALLOWED_COUNTRIES:'AR,US'}));
   for(const patch of [{providerEvidenceRef:''},{operatorEvidenceRef:''},{deploymentEvidenceRef:''},{sanctionsEvidenceRef:''},{expiresAt:Date.now()-1}])assert.throws(()=>evaluateFinancialAssessment({...fact,...patch},f.actor.id,'open',{ALLOWED_COUNTRIES:'AR'}));
   assert.throws(()=>evaluateFinancialAssessment(fact,f.actor.id,'open',{}),/not enabled/);
   const funded=await f.fundAndWrap(interrupted);
   assert.equal(await f.pending(),false);
   assert.equal(await balance(f,'user_pusd_available',cash),funded);
   assert.equal(await balance(f,'user_asset_available',ercAsset(f.source)),-funded);
   const before=f.moneyPosts().length,produced=await f.quote(mode);
   assert.equal(f.moneyPosts().length,before,'funding and quote creation never consent to purchases');
   assert.ok(BigInt(produced.quote.cost.totalDebitUnits)<=30000001n);
   let consumed=0n;
   if(produced.mode==='basket'){
    const review=await f.basket.prepare(f.request,f.actor,produced.quote.id);
    const changed=structuredClone(review);changed.children.reverse();assert.throws(()=>validateReviewedBasket(changed,produced.quote,f.signer.address));
    const signatures=await signReviewedBasket(review,produced.quote,f.signer.address,f.signBuy,()=>true);
    f.reject(f.tokens[1]!);if(interrupted)f.dropOrder(f.tokens[2]!);
    await f.basket.execute(f.request,f.actor,review.id,signatures);
    let parent=(await f.basketStore.load(review.id,f.actor.id))!;
    assert.deepEqual(parent.records.map(r=>r.state),['submitted','failed',interrupted?'unknown':'submitted']);
    for(const r of parent.records)assert.ok(await f.scalar('select attempted_at::text v from gambo_basket_deliveries where operation_id=$1',[r.challenge.id]));
    const n=f.moneyPosts().length;await f.basket.execute(f.request,f.actor,review.id,signatures);assert.equal(f.moneyPosts().length,n);
    await f.recover(parent.records[0]!.challenge.id);
    if(interrupted){
     const unknown=parent.records[2]!,cap=unknown.challenge.review.totalDebitUnits;
     assert.equal(basketParentStatus((await f.basketStore.load(review.id,f.actor.id))!).state,'partial_unknown');
     assert.equal(basketParentStatus((await f.basketStore.load(review.id,f.actor.id))!).lockedUnits,cap);
     await f.recover(unknown.challenge.id,false); // empty read is NOT rejection
     assert.equal(await f.scalar('select released v from gambo_operation_reservations where operation_id=$1',[unknown.challenge.id]),false);
     assert.equal(await f.scalar('select gambo_cancel_basket_unsent($1,$2) v',[review.id,f.actor.id]),0);
     assert.equal(await f.scalar('select gambo_revoke_basket($1,$2) v',[review.id,f.actor.id]),false);
     assert.equal(f.moneyPosts().length,n);
    }
    await f.recover(parent.records[2]!.challenge.id);
    parent=(await f.basketStore.load(review.id,f.actor.id))!;
    const status=basketParentStatus(parent);assert.equal(status.complete,true);assert.equal(status.lockedUnits,'0');assert.equal(status.state,'partial');
    consumed=BigInt(status.consumedUnits);assert.equal(consumed+BigInt(status.releasedUnits),BigInt(produced.quote.cost.totalDebitUnits));
    assert.equal(new Set(parent.records.map(r=>r.challenge.id)).size,3);
    assert.equal((await f.lotRows()).length,2);
   }else{
    const c=await f.bridge.prepare(f.request,{quoteId:produced.quote.id});
    const changed={...c,review:{...c.review,totalDebitUnits:String(BigInt(c.review.totalDebitUnits)+1n)}};
    assert.throws(()=>f.validateReviewedChallenge(changed,c.review,f.signer.address));
    assert.throws(()=>f.validateReviewedChallenge(c,c.review,f.signer.address,Date.parse(c.expiresAt)+1));
    await assert.rejects(f.bridge.execute(f.request,{challengeId:c.id,signature:f.walletSignature()}),/signature does not belong/);
    assert.equal(f.moneyPosts().length,before,'valid conversion signature cannot authorize a purchase');
    const signature=await f.signBuy(c);
    if(interrupted)f.dropNext();
    await Promise.all([f.bridge.execute(f.request,{challengeId:c.id,signature}),f.bridge.execute(f.request,{challengeId:c.id,signature})]);
    assert.equal(f.moneyPosts().length,before+1,'one exact original purchase POST');
    assert.equal((await f.getRecord(c.id)).state,interrupted?'unknown':'submitted');
    const sent=f.moneyPosts().at(-1)!.body,record=await f.getRecord(c.id),original=f.materializeOrder(record.prepared,signature);
    const order=(produced.mode==='combo'?sent.signed_order:sent.order) as Record<string,unknown>;
    for(const key of ['maker','signer','makerAmount','takerAmount','tokenId','builder','signature'] as const)assert.equal(order[key],original[key]);
    f.denyOpen();await assert.rejects(f.authorize());
    await f.bridge.execute(f.request,{challengeId:c.id,signature});assert.equal(f.moneyPosts().length,before+1);
    const fill=await f.recover(c.id);consumed=BigInt(fill.principalUnits)+BigInt(fill.platformFeeUnits)+BigInt(fill.builderFeeUnits);
   }
   assert.equal(await f.pending(),false);
   assert.equal(await balance(f,'user_pusd_available',cash),funded-consumed);
   let proceeds=0n;
   for(const initial of await f.lotRows()){
    const units=BigInt(initial.remaining_units),basis=BigInt(initial.remaining_basis_units);
    // CLOB SDK market sells support hundredth-share precision. Reject finer
    // requests instead of silently changing signed size; Combo RFQs preserve
    // the exact six-decimal units returned by their recorded quote.
    const size=mode==='combo'?units/3n+1n:(units/30000n)*10000n;
    assert.notEqual(units%1000000n,0n,'fractional units are preserved');
    if(mode!=='combo')await assert.rejects(f.sell(initial,size+1n),/SDK SELL.*changed|SDK SELL differs/);
    const exit=await f.sell(initial,size,interrupted);proceeds+=exit.net;
    const remaining=(await f.lotRows()).find(l=>l.id===initial.id)!;
    const expected=disposeFIFO([{id:initial.id,units:String(units),basisUnits:String(basis)}],String(size),String(exit.net));
    assert.equal(remaining.remaining_units,String(units-size));assert.equal(remaining.remaining_basis_units,expected.lots[0]!.basisUnits);
    assert.equal(expected.basisUnits,String(exit.basis));
    const disposal=(await f.db.query<{basis:string;net:string}>('select cost_basis_units::text basis,net_units::text net from gambo_lot_disposals where source_operation=$1',[exit.id])).rows[0]!;
    assert.equal(disposal.basis,expected.basisUnits);assert.equal(disposal.net,String(exit.net));
    if(mode==='combo'){
     // Independently reviewed exact remaining burn with canonical per-position
     // payout attribution. A dropped acknowledgement still observes only the
     // original batch, and no unrelated transfer can be counted as its payout.
     proceeds+=await f.redeem(remaining,interrupted);
     assert.equal(await f.pending(),false);
    }else proceeds+=(await f.sell(remaining,BigInt(remaining.remaining_units),interrupted)).net;
   }
   const finalCash=funded-consumed+proceeds;assert.equal(await balance(f,'user_pusd_available',cash),finalCash);
   const withdrawalLogs=await f.unwrap(finalCash,interrupted);
   assert.equal(withdrawalLogs[2]!.address,POLYGON_USDCE,'native funding never implies native output');
   await proveClosed(f,funded,finalCash);
  }finally{await f.db.exec('reset role');}
 });
}
test('RECORDED funded Basket first-child ack loss retains attempted hold; two proved-unsent children release without POST; original sale and USDC.e close',async()=>{
 const f=await acceptanceFixture(POLYGON_USDCE);
 try{
  const funded=await f.fundAndWrap(false),produced=await f.quote('basket');assert.equal(produced.mode,'basket');
  if(produced.mode!=='basket')throw Error('Basket required');
  const review=await f.basket.prepare(f.request,f.actor,produced.quote.id),signatures=await signReviewedBasket(review,produced.quote,f.signer.address,f.signBuy,()=>true);
  const before=f.moneyPosts().length;f.dropNext();await f.basket.execute(f.request,f.actor,review.id,signatures);
  const parent=(await f.basketStore.load(review.id,f.actor.id))!;
  assert.deepEqual(parent.records.map(r=>r.state),['unknown','submitting','submitting']);
  assert.equal(f.moneyPosts().length,before+1);
  for(let i=0;i<3;i++)assert.equal((await f.scalar<string|null>('select attempted_at::text v from gambo_basket_deliveries where operation_id=$1',[parent.records[i]!.challenge.id]))===null,i>0);
  const cap=parent.records[0]!.challenge.review.totalDebitUnits;
  await f.recover(parent.records[0]!.challenge.id,false);
  await f.db.exec('reset role;alter table gambo_basket_operations disable trigger gambo_basket_parent_immutable');
  await f.db.query("update gambo_basket_operations set claimed_at=clock_timestamp()-interval '3 minutes' where id=$1",[review.id]);
  await f.db.exec('alter table gambo_basket_operations enable trigger gambo_basket_parent_immutable;set role service_role');
  assert.equal(await f.scalar('select gambo_cancel_basket_unsent($1,$2) v',[review.id,f.actor.id]),2);
  const partial=(await f.basketStore.load(review.id,f.actor.id))!;assert.deepEqual(partial.records.map(r=>r.state),['unknown','canceled','canceled']);
  assert.equal(basketParentStatus(partial).lockedUnits,cap);
  for(const child of partial.records.slice(1))assert.equal(await f.scalar('select gambo_begin_basket_delivery($1,$2) v',[child.challenge.id,f.actor.id]),false);
  await f.basket.execute(f.request,f.actor,review.id,signatures);assert.equal(f.moneyPosts().length,before+1);
  const fill=await f.recover(parent.records[0]!.challenge.id),consumed=BigInt(fill.principalUnits)+BigInt(fill.platformFeeUnits)+BigInt(fill.builderFeeUnits);
  const lot=(await f.lotRows())[0]!,exit=await f.sell(lot,BigInt(lot.remaining_units),false),finalCash=funded-consumed+exit.net;
  await f.unwrap(finalCash,false);await proveClosed(f,funded,finalCash);
 }finally{await f.db.exec('reset role');}
});

async function balance(f:AcceptanceFixture,account:string,asset:string){return BigInt(await f.scalar<string>("select coalesce(sum((p->>'delta')::numeric),0)::text v from ledger_entries l cross join lateral jsonb_array_elements(l.postings) p where l.owner_id=$1 and l.wallet_id=$2 and p->>'account'=$3 and p->>'asset'=$4",[f.actor.id,f.wallet.id,account,asset]));}
async function proveClosed(f:AcceptanceFixture,funded:bigint,withdrawn:bigint){
 assert.equal(await f.pending(),false);
 assert.ok(f.custodyTransfers.length>=8,'actual canonical transfer decoder spans the connected loop');
 assert.equal(new Set(f.custodyTransfers.map(t=>t.id)).size,f.custodyTransfers.length);
 for(const [asset,units] of f.custody)assert.equal(units,0n,`zero final recorded custody discrepancy: ${asset}`);
 assert.equal(await f.scalar('select count(*)::int v from gambo_operation_reservations where not released'),0,'no orphan locks');
 assert.equal(await f.scalar('select count(*)::int v from gambo_position_lots where remaining_units<>0 or remaining_basis_units<>0'),0);
 assert.equal(await balance(f,'user_pusd_available',cash),0n);
 assert.equal(await balance(f,'user_pusd_reserved',cash),0n);
 assert.equal(await balance(f,'user_asset_reserved',ercAsset(f.source)),0n);
 // Funding service intentionally does NOT credit the operation ledger. Treat the
 // exact proved incoming funding receipt as the opening movement, never invent
 // a production ledger entry or infer a complete external-wallet history.
 assert.equal(funded+await balance(f,'user_asset_available',ercAsset(f.source)),0n);
 assert.equal(await balance(f,'external_recipient',ercAsset(POLYGON_USDCE)),withdrawn);
 assert.equal(await balance(f,'burn',cash),withdrawn);
 assert.equal(await balance(f,'user_position_cost_basis',cash),0n);
 assert.equal(await f.scalar('select count(*)::int v from ledger_entries where not gambo_balanced_postings(postings)'),0);
 assert.equal(await f.scalar("select count(*)::int v from (select p->>'asset' asset,sum((p->>'delta')::numeric) n from ledger_entries cross join lateral jsonb_array_elements(postings) p group by 1 having sum((p->>'delta')::numeric)<>0) q"),0,'per-asset double entry');
 assert.equal(await f.scalar("select count(*)::int v from ledger_entries l cross join lateral jsonb_array_elements(l.postings) p where l.source_kind='BUY' and p->>'account' in ('user_asset_available','user_asset_reserved')"),0,'only pUSD can fund purchases');
 assert.equal(await f.scalar('select count(*)::int v from (select source_operation,source_item,count(*) from ledger_entries where phase=\'CONFIRMED\' and jsonb_array_length(postings)>0 group by 1,2 having count(*)>1) q'),0,'no duplicate economic posts');
 const totals=await f.db.query<{basis:string;disposed:string}>('select cost_basis_units::text basis,(select coalesce(sum(d.cost_basis_units),0)::text from gambo_lot_disposals d where d.lot_id=l.id) disposed from gambo_position_lots l');
 for(const l of totals.rows)assert.equal(l.basis,l.disposed,'partial + final integer basis residual conserved');
 const invariants=await f.scalar<{balanced:boolean;reservationViolations:number;lotViolations:number}>('select gambo_accounting_invariants() v');assert.equal(invariants.balanced,true);assert.equal(invariants.reservationViolations,0);assert.equal(invariants.lotViolations,0);
 // Unknown external provenance remains NULL, even in an otherwise closed proof.
 assert.equal(disposeFIFO([{id:'unproven-external',units:'3',basisUnits:null}],'1','2').basisUnits,null);
 await f.db.exec('reset role;set role authenticated');await assert.rejects(f.db.exec('select * from ledger_entries'),/permission denied/);
}
