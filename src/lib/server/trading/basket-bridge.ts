import { assertBasketSigningIntegrity, validateReviewedBasket, basketStatusSchema, type BasketSigningChallenge } from '../../../../packages/core/src/basket-signing';
import { signingChallengeSchema } from '@gambo/core/signing';
import { executionFillSchema } from '@gambo/core/operations';
import { z } from '@gambo/core/validation';
import { executionReferences, assertRecordIntegrity, TradeError, type Actor, type ChallengeRecord, type WalletAccount } from './bridge';
import { verifyOwnerSignature, DefiniteSubmissionFailure } from './sdk-signing';
import { basketAuthorizationHash, type BasketAuthorizationTerms } from './baskets/authorization';

export type BasketParent={review:BasketSigningChallenge;records:ChallengeRecord[];claimed:boolean};
export interface BasketStore {
  load(id:string,owner:string):Promise<BasketParent|null>;
  evidence(id:string,owner:string):Promise<{terms:BasketAuthorizationTerms;authorizationHash:string}|null>;
  wallet(id:string,owner:string):Promise<WalletAccount|null>;
  put(value:BasketParent):Promise<BasketParent>;
  claim(id:string,owner:string,signatures:{challengeId:string;signature:string}[]):Promise<boolean>;
  beginDelivery(record:ChallengeRecord):Promise<boolean>;
  finish(record:ChallengeRecord,state:'submitted'|'unknown'|'failed',result:Record<string,unknown>):Promise<void>;
}
export function capturedBasket(terms:BasketAuthorizationTerms):BasketParent {
  const quote=terms.quote;
  if(quote.mode!=='basket'||!terms.weightsBps||!terms.budgetUnits)throw new Error('Captured Basket terms are unavailable');
  const records=terms.children.map(child=>{
    const q=child.execution, prepared=child.prepared;
    if(!prepared||prepared.route!=='clob'||prepared.orderType!=='FOK'||prepared.expiration!==0||prepared.postOnly
      ||q.plan.route!=='clob'||q.plan.kind!=='market'||q.plan.request.orderType!=='FOK'
      ||prepared.typedData.message.contents.tokenId!==q.plan.request.assetId
      ||prepared.typedData.message.contents.makerAmount!==q.principalUnits
      ||prepared.typedData.message.contents.takerAmount!==q.singleEvidence?.expectedTakerAmount)throw new Error('Original FOK envelope differs from child quote');
    const challenge=signingChallengeSchema.parse({id:q.id,expiresAt:q.expiresAt,typedData:prepared.typedData,review:{
      quoteId:q.id,draftRevisionId:q.draftRevisionId,mode:'single',ownerEoa:terms.ownerEoa,depositWallet:terms.depositWallet,
      labels:q.labels,budgetUnits:q.budgetUnits,platformFeeUnits:q.platformFeeUnits,builderFeeUnits:q.builderFeeUnits,
      totalDebitUnits:q.totalDebitUnits,expiresAt:q.expiresAt,exchange:prepared.typedData.domain.verifyingContract,order:prepared.typedData.message.contents,
    }});
    const record:ChallengeRecord={challenge,prepared,ownerId:quote.ownerId,walletId:quote.walletId,state:'awaiting_signature',result:null};
    assertRecordIntegrity(record);return record;
  });
  const review=assertBasketSigningIntegrity({id:quote.id,ownerId:quote.ownerId,walletId:quote.walletId,draftRevisionId:quote.draftRevisionId,
    ownerEoa:terms.ownerEoa,depositWallet:terms.depositWallet,quote,settlement:'independent',partialExecution:true,automaticUnwind:false,
    weightsBps:terms.weightsBps,budgetUnits:terms.budgetUnits,children:terms.children.map((c,i)=>({legKey:c.legKey,allInCapUnits:c.allInCapUnits,orderDigest:executionReferences(records[i]!).orderDigest,challenge:records[i]!.challenge}))});
  return {review,records,claimed:false};
}
export function assertBasketParent(parent:BasketParent):void {
  const review=assertBasketSigningIntegrity(parent.review);
  if(parent.records.length!==review.children.length)throw new Error('Original Basket child missing');
  parent.records.forEach((r,i)=>{
    assertRecordIntegrity(r);
    if(r.ownerId!==review.ownerId||r.walletId!==review.walletId||JSON.stringify(signingChallengeSchema.parse(r.challenge))!==JSON.stringify(review.children[i]!.challenge))throw new Error('Original Basket record changed');
    if(executionReferences(r).orderDigest!==review.children[i]!.orderDigest)throw new Error('Original Basket child order digest changed');
  });
}
export function basketParentStatus(parent:BasketParent){
  assertBasketParent(parent);
  let consumed=0n,locked=0n,released=0n,filled=0;
  const children=parent.records.map((r,i)=>{
    const cap=BigInt(r.challenge.review.totalDebitUnits),fills=z.array(executionFillSchema).max(1000).parse(r.result?.fills??[]);
    let spent=0n;
    for(const f of fills){
      if(f.positionId!==r.challenge.review.order.tokenId)throw new Error('Foreign Basket child fill');
      spent+=BigInt(f.principalUnits)+BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits);
    }
    if(spent>cap)throw new Error('Basket receipt debit exceeds child cap');
    consumed+=spent;if(fills.length)filled++;
    const terminal=['filled','failed','canceled','revoked'].includes(r.state);
    if(parent.claimed){if(terminal)released+=cap-spent;else locked+=cap-spent;}
    return {id:r.challenge.id,quoteId:r.challenge.review.quoteId,legKey:parent.review.children[i]!.legKey,state:r.state,
      maxDebitUnits:cap.toString(),consumedUnits:spent.toString(),references:executionReferences(r),fills};
  });
  const terminal=parent.records.every(r=>['filled','failed','canceled','revoked'].includes(r.state));
  return basketStatusSchema.parse({id:parent.review.id,quoteId:parent.review.quote.id,ownerId:parent.review.ownerId,walletId:parent.review.walletId,draftRevisionId:parent.review.draftRevisionId,
    mode:'basket',settlement:'independent',atomic:false,mayResubmit:false,claimed:parent.claimed,maxDebitUnits:parent.review.quote.cost.totalDebitUnits,
    state:terminal?(parent.records.every(r=>r.state==='filled')?'filled':filled?'partial':parent.records.every(r=>r.state==='canceled')?'canceled':'failed'):!parent.claimed?'awaiting_signature':filled?'partial_unknown':'unknown',
    complete:terminal,children,consumedUnits:consumed.toString(),lockedUnits:locked.toString(),releasedUnits:released.toString(),
    unreservedBudgetUnits:(BigInt(parent.review.budgetUnits)-BigInt(parent.review.quote.cost.totalDebitUnits)).toString()});
}
export function createBasketBridge(deps:{store:BasketStore;now?:()=>number;
  authorizeOpen(request:Request,actor:Actor):Promise<void>;
  beforeClaim(parent:BasketParent,wallet:WalletAccount):Promise<void>;
  submit(record:ChallengeRecord,signature:string,wallet:WalletAccount):Promise<{providerRef:string;providerStatus:string}>;
}){
  const now=deps.now??Date.now;
  return {
    async prepare(request:Request,actor:Actor,id:string){
      const old=await deps.store.load(id,actor.id);
      if(old){assertBasketParent(old);return old.review;}
      await deps.authorizeOpen(request,actor);
      const evidence=await deps.store.evidence(id,actor.id);
      if(!evidence||basketAuthorizationHash(evidence.terms)!==evidence.authorizationHash)throw new TradeError(409,'BASKET_REVIEW_REQUIRED','Exact original Basket evidence is required.');
      const candidate=capturedBasket(evidence.terms);
      if(candidate.review.ownerId!==actor.id)throw new TradeError(403,'BASKET_OWNER_MISMATCH','Your own Basket is required.');
      validateReviewedBasket(candidate.review,candidate.review.quote,candidate.review.ownerEoa,now());
      const stored=await deps.store.put(candidate);assertBasketParent(stored);return stored.review;
    },
    async execute(request:Request,actor:Actor,id:string,signatures:{challengeId:string;signature:string}[]){
      const parent=await deps.store.load(id,actor.id);
      if(!parent)throw new TradeError(404,'BASKET_NOT_FOUND','Original Basket not found.');
      assertBasketParent(parent);
      if(parent.claimed)return basketParentStatus(parent); // replay/status never mutates provider
      await deps.authorizeOpen(request,actor);
      const wallet=await deps.store.wallet(parent.review.walletId,actor.id);
      if(!wallet||wallet.ownerEoa.toLowerCase()!==parent.review.ownerEoa.toLowerCase()||wallet.depositWallet.toLowerCase()!==parent.review.depositWallet.toLowerCase())throw new Error('Original Basket wallet unavailable');
      validateReviewedBasket(parent.review,parent.review.quote,wallet.ownerEoa,now());
      if(signatures.length!==parent.records.length)throw new Error('Every child requires its own original order signature');
      for(const [i,r]of parent.records.entries()){
        const s=signatures[i]!;
        if(s.challengeId!==r.challenge.id||!(await verifyOwnerSignature(r.prepared.typedData,s.signature,wallet.ownerEoa)))throw new TradeError(403,'INVALID_BASKET_SIGNATURE','Every exact child order must be signed by its owner.');
      }
      await deps.beforeClaim(parent,wallet);
      if(!await deps.store.claim(id,actor.id,signatures)){
        const current=await deps.store.load(id,actor.id);
        if(current?.claimed)return basketParentStatus(current);
        throw new TradeError(409,'BASKET_CLAIM_CONFLICT','The draft, wallet, expiry or original child set changed. No replacement submission is permitted.');
      }
      // From this point, ALL children have immutable claims/reservations. A crash or
      // lost ack leaves original IDs for read-only recovery, never another POST.
      for(const [i,r]of parent.records.entries()){
        let state:'submitted'|'unknown'|'failed'='unknown',result:Record<string,unknown>={references:executionReferences(r)},attempted=false;
        try{
          await deps.authorizeOpen(request,actor);
          if(Date.parse(parent.review.quote.expiresAt)<=now())throw new Error('Review expired before original submission');
          attempted=await deps.store.beginDelivery(r);
          if(!attempted)break; // canceled/other original attempt; never POST another copy
          const ack=await deps.submit(r,signatures[i]!.signature,wallet);
          state='submitted';result={...ack,references:{...executionReferences(r),providerRef:ack.providerRef}};
        }catch(error){
          if(!attempted)break; // Provably unsent; bounded recovery releases this queued cap.
          if(error instanceof DefiniteSubmissionFailure){state='failed';result={...result,code:'VENUE_REJECTED',providerStatus:error.providerStatus,fills:[]};}
          else result={...result,code:'ORIGINAL_OUTCOME_UNCONFIRMED'};
        }
        await deps.store.finish(r,state,result);
        if(state==='unknown')break; // no further buying after interruption/unknown
      }
      const current=await deps.store.load(id,actor.id);if(!current)throw new Error('Original Basket status unavailable');return basketParentStatus(current);
    },
  };
}
