import 'server-only';
import {randomUUID} from 'node:crypto';
import {z} from '@gambo/core/validation';
import {createDraft,buyQuoteSchema,assertQuoteMatchesDraft,type BuyQuote} from '@gambo/core/bets';
import {signingChallengeSchema,validateReviewedChallenge} from '@gambo/core/signing';
import {provisioningViewSchema,validateProvisioningChallenge} from '@gambo/core/wallet-provisioning';
import {walletActionViewSchema,validateWalletActionChallenge} from '@gambo/core/wallet-actions';
import {sellChallengeSchema,validateSellChallenge,sellFillSchema} from '@gambo/core/sell-signing';
import {executionOperationSchema} from '@gambo/core/operations';
import {exitQuoteSchema} from '@gambo/core/exits';
import {CANARY_ACK,assertCanaryActionStage,type CanaryAction,type CanaryOriginal,type CanaryRun,type CanaryStep} from '../../../../packages/core/src/live-canary';
import {canaryHash,type CanaryJournal} from './journal';
import type {CanaryAPI} from './api';
const object=(v:unknown)=>z.record(z.string(),z.unknown()).parse(v);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export type CanaryProofPorts={
 assertEmptyPosition(run:CanaryRun,challenge:unknown):Promise<void>;
 inventory(run:CanaryRun,operation:unknown):Promise<Record<string,unknown>>;
 verify(run:CanaryRun):Promise<Record<string,unknown>>;
 signatureValid(key:CanaryStep,review:unknown,signature:string):Promise<boolean>;
};
export type CanaryInput={stage:'2'|'3';action:CanaryAction;approveReview?:string;acknowledgement?:string;signature?:string};
function original(run:CanaryRun,key:CanaryStep){const s=run.originals.find(s=>s.key===key);if(!s)throw new Error('CANARY_ORIGINAL_REQUIRED');return s;}
function challengeOf(s:CanaryOriginal){return s.key==='BUY'?s.review:['DEPLOY','APPROVALS','CREDENTIALS'].includes(s.key)?object(s.review.operation).challenge:s.review.challenge;}
function checkedOwner(run:CanaryRun,owner:string,wallet:string,deposit?:string,eoa?:string){if(owner!==run.manifest.ownerId||run.boundWalletId&&wallet!==run.boundWalletId||deposit&&!same(deposit,run.manifest.depositWallet)||eoa&&!same(eoa,run.manifest.ownerEoa))throw new Error('CANARY_ORIGINAL_OWNER_WALLET_CHANGED');run.boundWalletId=wallet;}
function quote(run:CanaryRun):BuyQuote{if(!run.quote||!run.draft)throw new Error('CANARY_ORIGINAL_QUOTE_REQUIRED');return assertQuoteMatchesDraft(run.quote,run.draft,{ownerId:run.manifest.ownerId,walletId:run.boundWalletId!,now:Date.parse(buyQuoteSchema.parse(run.quote).issuedAt)});}
function buyProof(run:CanaryRun){const b=original(run,'BUY');if(!b.result)throw new Error('CANARY_CONFIRMED_BUY_REQUIRED');const op=executionOperationSchema.parse(b.result);if(op.state!=='filled'||!op.fills.length)throw new Error('CANARY_CONFIRMED_BUY_REQUIRED');const c=signingChallengeSchema.parse(b.review);const units=op.fills.reduce((n,f)=>n+BigInt(f.quantityUnits),0n),debit=op.fills.reduce((n,f)=>n+BigInt(f.principalUnits)+BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits),0n);if(op.ownerId!==run.manifest.ownerId||op.walletId!==run.boundWalletId||op.id!==b.operationId||op.fills.some(f=>f.positionId!==c.review.order.tokenId)||debit>BigInt(run.manifest.budgetUnits))throw new Error('CANARY_BUY_PROOF_MISMATCH');return {units,debit,challenge:c,operation:op};}
function sellProof(run:CanaryRun){const s=original(run,'SELL'),r=object(s.result),c=sellChallengeSchema.parse(s.review.challenge),fills=z.array(sellFillSchema).parse(r.fills);if(r.state!=='filled'||!fills.length||r.id!==s.operationId||r.ownerId!==run.manifest.ownerId||r.walletId!==run.boundWalletId||fills.some(f=>f.positionId!==buyProof(run).challenge.review.order.tokenId)||fills.reduce((n,f)=>n+BigInt(f.quantityUnits),0n)!==buyProof(run).units)throw new Error('CANARY_FULL_SIZE_SELL_UNCONFIRMED');if(BigInt(c.quote.sizeUnits)!==buyProof(run).units)throw new Error('CANARY_SELL_SIZE_CHANGED');return {net:fills.reduce((n,f)=>n+BigInt(f.netReceiveUnits),0n),fills,challenge:c};}
function withdrawUnits(run:CanaryRun){const n=BigInt(run.manifest.wrapUnits)-buyProof(run).debit+sellProof(run).net;if(n<=0n)throw new Error('CANARY_NO_PROVED_WITHDRAWABLE_PROCEEDS');return n.toString();}
export function createCanaryRunner(journal:CanaryJournal,api:CanaryAPI,proofs:CanaryProofPorts){
 async function admitted(run:CanaryRun,observation=false){if(!observation){const readiness=object(await api.request('/api/health/readiness')),db=object(readiness.database);if(readiness.executionEnv!=='live'||readiness.ready!==true||db.scope!=='deployed'||object(db.migrations).verified!==true)throw new Error('CANARY_ACCEPTED_LIVE_INFRASTRUCTURE_REQUIRED');}const who=object(await api.request(`/api/v1/canary/original?kind=owner&key=${run.manifest.ownerId}`)),user=object(who.user);if(user.id!==run.manifest.ownerId||user.privyDid!==run.manifest.ownerDid)throw new Error('CANARY_ORIGINAL_OWNER_REQUIRED');}
 async function storeOriginal(run:CanaryRun,key:CanaryStep,id:string,review:unknown,recovered?:{attempted:boolean;result:Record<string,unknown>}){if(run.originals.some(s=>s.key===key))throw new Error('CANARY_ORIGINAL_REPLACEMENT_DENIED');const value=object(review);run.originals.push({key,operationId:id,review:value,reviewHash:canaryHash(value),state:recovered?.attempted?'unknown':'prepared',submissionAttempted:recovered?.attempted??false,result:recovered?.result??null,createdAt:new Date().toISOString()});run.pendingPreparation=null;run.pendingOriginal=null;await journal.save(run);}
 async function armPreparation(run:CanaryRun,kind:NonNullable<CanaryRun['pendingOriginal']>['kind'],key:string){run.pendingOriginal={kind,key};await journal.save(run);}
 async function verifyReadyWallet(run:CanaryRun,id:string){const raw=object(await api.request('/api/v1/wallet')),wallets=z.array(z.object({id:z.uuid(),ownerEoa:z.string(),depositWallet:z.string(),provisioningStatus:z.string()})).parse(object(raw.wallet).wallets),w=wallets.find(w=>w.id===id);if(!w||w.provisioningStatus!=='ready')throw new Error('CANARY_ORIGINAL_READY_WALLET_UNCONFIRMED');checkedOwner(run,run.manifest.ownerId,w.id,w.depositWallet,w.ownerEoa);}
 async function readOriginal(run:CanaryRun,s:CanaryOriginal){let result:unknown;
  if(['DEPLOY','APPROVALS','CREDENTIALS'].includes(s.key))result=await api.request('/api/v1/wallet/ensure-ready',{action:'reconcile',operationId:s.operationId});
  else if(s.key==='BUY')result=object(await api.request(`/api/v1/operations/${s.operationId}`)).operation;
  else if(s.key==='SELL')result=await api.request(`/api/v1/exits?operationId=${s.operationId}`);
  else result=await api.request(s.key==='WRAP'?'/api/v1/funding/conversion':'/api/v1/wallet/actions',{action:'reconcile',operationId:s.operationId});
  const r=object(result);if(s.key!=='BUY'&&canaryHash(r.challenge??(r.operation as {challenge?:unknown}|undefined)?.challenge)!==canaryHash(challengeOf(s)))throw new Error('CANARY_ORIGINAL_CHALLENGE_CHANGED');if(['DEPLOY','APPROVALS','CREDENTIALS'].includes(s.key)){
   const view=provisioningViewSchema.parse(result);if(view.walletId!==run.boundWalletId||view.operation?.id!==s.operationId)throw new Error('CANARY_ORIGINAL_SETUP_CHANGED');checkedOwner(run,view.operation.challenge.review.ownerId,view.walletId,view.operation.challenge.review.depositWallet,view.operation.challenge.review.ownerEoa);s.state=view.operation.state==='verified'?'observed':!s.submissionAttempted&&view.operation.state==='awaiting_authorization'?'prepared':'unknown';if(view.state==='READY')run.walletReady=true;
  }else{
   if(r.id!==s.operationId||r.ownerId!==run.manifest.ownerId||r.walletId!==run.boundWalletId)throw new Error('CANARY_ORIGINAL_STATUS_CHANGED');s.state=r.state===(s.key==='BUY'||s.key==='SELL'?'filled':'confirmed')?'observed':s.submissionAttempted?'unknown':'prepared';
  }
  s.result=r;if(s.key==='BUY'&&s.state==='observed')run.buyInventoryProof=await proofs.inventory(run,r);await journal.save(run);return r;
 }
 async function prepare(run:CanaryRun,action:CanaryAction){
  if(run.pendingPreparation)throw new Error('CANARY_PREPARATION_OUTCOME_UNCONFIRMED');
  if(run.originals.some(s=>s.submissionAttempted&&s.state!=='observed'))throw new Error('CANARY_RECONCILE_ORIGINAL_FIRST');
  if(action==='prepare-setup'||action==='prepare-renewal'){
   const prior=run.originals.filter(s=>['DEPLOY','APPROVALS','CREDENTIALS'].includes(s.key));if(prior.some(s=>s.state!=='observed'))throw new Error('CANARY_ORIGINAL_SETUP_REQUIRED');
   run.pendingPreparation=action;await journal.save(run);
   const key=randomUUID();await armPreparation(run,'setup',key);const raw=await api.request('/api/v1/wallet/ensure-ready',{action:'prepare',ownerEoa:run.manifest.ownerEoa,allowanceUnits:run.manifest.allowanceUnits,idempotencyKey:key,...(action==='prepare-renewal'?{renewApprovals:true}:{})}),view=provisioningViewSchema.parse(raw);
   if(view.state==='READY'&&!view.operation){if(run.boundWalletId&&run.boundWalletId!==view.walletId)throw new Error('CANARY_WALLET_REPLACEMENT_DENIED');await verifyReadyWallet(run,view.walletId);run.boundWalletId=view.walletId;run.walletReady=true;run.pendingPreparation=null;run.pendingOriginal=null;await journal.save(run);return raw;}
   const op=view.operation;if(!op)throw new Error('CANARY_ORIGINAL_SETUP_REQUIRED');const c=validateProvisioningChallenge(op.challenge,op.challenge.review,run.manifest.ownerEoa);checkedOwner(run,c.review.ownerId,view.walletId,c.review.depositWallet,c.review.ownerEoa);if(c.review.allowanceUnits!==run.manifest.allowanceUnits)throw new Error('CANARY_SETUP_CAP_CHANGED');await storeOriginal(run,c.review.phase,op.id,view);return view;
  }
  if(!run.walletReady||!run.boundWalletId)throw new Error('CANARY_READY_PERSONAL_WALLET_REQUIRED');
  const key=action==='prepare-wrap'?'WRAP':action==='prepare-buy'?'BUY':action==='prepare-sell'?'SELL':'WITHDRAW';if(run.originals.some(s=>s.key===key))return original(run,key).review;
  if(key==='BUY'&&(original(run,'WRAP').result?.state!=='confirmed'))throw new Error('CANARY_CONFIRMED_SEPARATE_WRAP_REQUIRED');
  if(key==='SELL'){buyProof(run);if(!run.buyInventoryProof)throw new Error('CANARY_DATA_V2_AND_BASIS_PROOF_REQUIRED');}
  if(key==='WITHDRAW')sellProof(run);
  run.pendingPreparation=action;await journal.save(run);
  if(key==='BUY'){
   if(!run.draft){run.draft=createDraft({text:run.manifest.take,budgetUnits:run.manifest.budgetUnits,mode:'single',legs:[run.manifest.leg]},run.manifest.ownerId);await journal.save(run);}await api.request('/api/v1/drafts',{revision:run.draft});
   const q=run.quote?buyQuoteSchema.parse(run.quote):buyQuoteSchema.parse(object(await api.request('/api/v1/quotes',{draftId:run.draft.draftId,draftRevisionId:run.draft.id})).quote);assertQuoteMatchesDraft(q,run.draft,{ownerId:run.manifest.ownerId,walletId:run.boundWalletId});if(q.mode!=='single')throw new Error('CANARY_SINGLE_ONLY');run.quote=object(q);await journal.save(run);
   await armPreparation(run,'buy',q.id);const c=signingChallengeSchema.parse(await api.request('/api/prepare-supertake',{quoteId:q.id}));validateReviewedChallenge(c,c.review,run.manifest.ownerEoa);checkedOwner(run,q.ownerId,q.walletId,c.review.depositWallet,c.review.ownerEoa);if(c.review.quoteId!==q.id||c.review.totalDebitUnits!==q.cost.totalDebitUnits||c.review.budgetUnits!==run.manifest.budgetUnits||c.review.draftRevisionId!==run.draft.id||c.typedData.domain.version!==(run.manifest.protocolVersion==='v2'?'3':'2'))throw new Error('CANARY_REVIEWED_BUY_CHANGED');await proofs.assertEmptyPosition(run,c);await storeOriginal(run,'BUY',c.id,c);return c;
  }
  if(key==='SELL'){
   const b=buyProof(run),positionKey=`clob:${b.challenge.review.order.tokenId}`,q=exitQuoteSchema.parse(object(await api.request('/api/v1/exits',{action:'quote',positionKey,sizeUnits:b.units.toString()})).quote);
   if(q.ownerId!==run.manifest.ownerId||q.walletId!==run.boundWalletId||q.positionKey!==positionKey||q.sizeUnits!==b.units.toString())throw new Error('CANARY_EXACT_FULL_SIZE_SELL_REQUIRED');
   await armPreparation(run,'sell',q.id);const raw=object(await api.request('/api/v1/exits',{action:'prepare',quoteId:q.id})),c=sellChallengeSchema.parse(raw.challenge);validateSellChallenge(c,q,run.manifest.ownerEoa);checkedOwner(run,c.ownerId,c.walletId,c.quote.depositWallet,c.ownerEoa);if(c.typedData.domain.verifyingContract.toLowerCase()!==b.challenge.typedData.domain.verifyingContract.toLowerCase())throw new Error('CANARY_SELL_PROTOCOL_CHANGED');await storeOriginal(run,'SELL',c.id,raw);return raw;
  }
  const idempotencyKey=randomUUID();await armPreparation(run,'wallet',idempotencyKey);const raw=await api.request(key==='WRAP'?'/api/v1/funding/conversion':'/api/v1/wallet/actions',key==='WRAP'?{action:'prepare',kind:'wrap_collateral_to_pusd',sourceAsset:run.manifest.sourceAsset,amountUnits:run.manifest.wrapUnits,idempotencyKey}:{action:'prepare',kind:'unwrap_collateral_to_usdce',recipientAddress:run.manifest.withdrawalRecipient,amountUnits:withdrawUnits(run),idempotencyKey});
  const view=walletActionViewSchema.parse(raw),c=validateWalletActionChallenge(view.challenge,view.challenge.review,run.manifest.ownerEoa);checkedOwner(run,c.review.ownerId,c.review.walletId,c.review.depositWallet,c.review.ownerEoa);
  const t=c.review.terms;if(key==='WRAP'?(t.kind!=='wrap_collateral_to_pusd'||!same(t.asset,run.manifest.sourceAsset)||t.amountUnits!==run.manifest.wrapUnits||!same(t.recipient,run.manifest.depositWallet)):(t.kind!=='unwrap_collateral_to_usdce'||t.amountUnits!==withdrawUnits(run)||!same(t.recipient,run.manifest.withdrawalRecipient)||!same(t.outputAsset,run.manifest.outputAsset)))throw new Error('CANARY_EXACT_WALLET_ACTION_REQUIRED');await storeOriginal(run,key,view.id,view);return view;
 }
 async function recoverPreparation(run:CanaryRun){
  if(!run.pendingPreparation)return {state:'NO_UNCONFIRMED_PREPARATION',originals:run.originals.map(s=>({key:s.key,operationId:s.operationId,reviewHash:s.reviewHash})),automaticSigning:false};
  const ref=run.pendingOriginal;if(!ref){run.pendingPreparation=null;await journal.save(run);return {state:'NO_SIGNING_OPERATION_PREPARATION_ATTEMPTED',next:'A fresh explicit review may be requested. No signing or financial POST was attempted.'};}
  const packet=object(await api.request(`/api/v1/canary/original?kind=${ref.kind}&key=${ref.key}`));if(packet.found!==true)return {state:'ORIGINAL_PREPARATION_NOT_YET_OBSERVED',mayResubmit:false};
  if(packet.readyWallet){const w=z.object({id:z.uuid(),ownerEoa:z.string(),depositWallet:z.string()}).parse(packet.readyWallet);checkedOwner(run,run.manifest.ownerId,w.id,w.depositWallet,w.ownerEoa);run.walletReady=true;run.pendingPreparation=null;run.pendingOriginal=null;await journal.save(run);return {state:'ORIGINAL_READY_WALLET_OBSERVED'};}
  const raw=object(packet.review),attempted=z.boolean().parse(packet.attempted);let key:CanaryStep,id:string;
  if(ref.kind==='setup'){const v=provisioningViewSchema.parse(raw),op=v.operation;if(!op)throw new Error('CANARY_ORIGINAL_SETUP_REQUIRED');const c=op.challenge;checkedOwner(run,c.review.ownerId,v.walletId,c.review.depositWallet,c.review.ownerEoa);if(c.review.allowanceUnits!==run.manifest.allowanceUnits)throw new Error('CANARY_SETUP_CAP_CHANGED');key=c.review.phase;id=op.id;}
  else if(ref.kind==='buy'){const c=signingChallengeSchema.parse(raw),q=quote(run),op=executionOperationSchema.parse(packet.result);checkedOwner(run,q.ownerId,q.walletId,c.review.depositWallet,c.review.ownerEoa);if(op.id!==c.id||op.ownerId!==q.ownerId||op.walletId!==q.walletId||c.review.quoteId!==ref.key||q.id!==ref.key||c.review.totalDebitUnits!==q.cost.totalDebitUnits||c.review.budgetUnits!==run.manifest.budgetUnits||c.review.draftRevisionId!==run.draft?.id||c.typedData.domain.version!==(run.manifest.protocolVersion==='v2'?'3':'2'))throw new Error('CANARY_REVIEWED_BUY_CHANGED');key='BUY';id=c.id;}
  else if(ref.kind==='sell'){const c=sellChallengeSchema.parse(raw.challenge),b=buyProof(run);checkedOwner(run,c.ownerId,c.walletId,c.quote.depositWallet,c.ownerEoa);if(c.quote.id!==ref.key||c.quote.sizeUnits!==b.units.toString()||c.quote.positionKey!==`clob:${b.challenge.review.order.tokenId}`||!same(c.typedData.domain.verifyingContract,b.challenge.typedData.domain.verifyingContract))throw new Error('CANARY_SELL_SIZE_CHANGED');key='SELL';id=c.id;}
  else{const v=walletActionViewSchema.parse(raw),c=v.challenge,t=c.review.terms;checkedOwner(run,c.review.ownerId,c.review.walletId,c.review.depositWallet,c.review.ownerEoa);key=run.pendingPreparation==='prepare-wrap'?'WRAP':'WITHDRAW';if(key==='WRAP'?(t.kind!=='wrap_collateral_to_pusd'||!same(t.asset,run.manifest.sourceAsset)||t.amountUnits!==run.manifest.wrapUnits||!same(t.recipient,run.manifest.depositWallet)):(t.kind!=='unwrap_collateral_to_usdce'||t.amountUnits!==withdrawUnits(run)||!same(t.recipient,run.manifest.withdrawalRecipient)||!same(t.outputAsset,run.manifest.outputAsset)))throw new Error('CANARY_EXACT_WALLET_ACTION_REQUIRED');id=v.id;}
  await storeOriginal(run,key,id,raw,{attempted,result:object(packet.result)});
  return {state:'ORIGINAL_PREPARATION_RECOVERED_NO_SIGNING_OR_SUBMISSION',review:attempted?undefined:raw,originals:run.originals.map(s=>({key:s.key,operationId:s.operationId,reviewHash:s.reviewHash})),mayResubmit:false};
 }
 return {async act(input:CanaryInput){assertCanaryActionStage(input.stage,input.action);return journal.withLock(input.action==='status'||input.action==='verify'||input.action.startsWith('reconcile-'),async()=>{
  const run=await journal.load();await admitted(run,input.action==='status'||input.action==='verify'||input.action.startsWith('reconcile-'));
  if(input.action==='status')return {runId:run.manifest.runId,stage:input.stage,state:run.verifiedAt?'VERIFIED':'AWAITING_SEPARATE_OWNER_ACTION',pendingPreparation:run.pendingPreparation,pendingOriginal:run.pendingOriginal,originals:run.originals.map(s=>({key:s.key,operationId:s.operationId,state:s.state,submissionAttempted:s.submissionAttempted,reviewHash:s.reviewHash})),walletReady:run.walletReady,capUnits:run.manifest.budgetUnits,automaticSigning:false,automaticFinancialRetry:false};
  if(input.action==='reconcile-preparation')return recoverPreparation(run);
  if(input.action.startsWith('prepare-')){const value=await prepare(run,input.action);return {state:'REVIEW_REQUIRED',review:value,originals:run.originals.map(s=>({key:s.key,operationId:s.operationId,reviewHash:s.reviewHash})),warning:'ERC20 caps do not limit ERC1155 operators: named operators can transfer all positions in those contracts. Review the exact original artifact, then authorize only that action.'};}
  if(input.action==='verify'){
   for(const key of ['WRAP','BUY','SELL','WITHDRAW'] as const)if(original(run,key).state!=='observed')throw new Error('CANARY_ORIGINAL_CONFIRMATIONS_REQUIRED');buyProof(run);sellProof(run);
   const verified=await proofs.verify(run);run.verifiedAt=new Date().toISOString();await journal.save(run);return {state:'VERIFIED',runId:run.manifest.runId,verified};
  }
  const suffix=input.action.split('-')[1],key:CanaryStep=suffix==='wrap'?'WRAP':suffix==='buy'?'BUY':suffix==='sell'?'SELL':suffix==='withdrawal'?'WITHDRAW':run.originals.filter(s=>['DEPLOY','APPROVALS','CREDENTIALS'].includes(s.key)).at(-1)?.key??'DEPLOY',s=original(run,key);
  if(input.action.startsWith('reconcile-'))return {state:'ORIGINAL_OBSERVATION_ONLY',operation:await readOriginal(run,s)};
  if(!input.action.startsWith('submit-')||input.acknowledgement!==CANARY_ACK||input.approveReview!==s.reviewHash)throw new Error('CANARY_EXACT_REVIEW_ACKNOWLEDGEMENT_REQUIRED');
  if(s.submissionAttempted||s.state!=='prepared')throw new Error('CANARY_ORIGINAL_ALREADY_ATTEMPTED');if(run.pendingPreparation||run.originals.some(o=>o.key!==key&&o.submissionAttempted&&o.state!=='observed'))throw new Error('CANARY_RECONCILE_ORIGINAL_FIRST');
  if(key!=='DEPLOY'&&(!input.signature||!await proofs.signatureValid(key,challengeOf(s),input.signature)))throw new Error('CANARY_ORIGINAL_OWNER_SIGNATURE_REQUIRED');
  if(key==='BUY'){const c=signingChallengeSchema.parse(s.review);validateReviewedChallenge(c,c.review,run.manifest.ownerEoa);assertQuoteMatchesDraft(quote(run),run.draft!,{ownerId:run.manifest.ownerId,walletId:run.boundWalletId!});await proofs.assertEmptyPosition(run,c);}
  else if(key==='SELL'){const c=sellChallengeSchema.parse(s.review.challenge);validateSellChallenge(c,c.quote,run.manifest.ownerEoa);}
  else if(key==='WRAP'||key==='WITHDRAW'){const c=walletActionViewSchema.parse(s.review).challenge;validateWalletActionChallenge(c,c.review,run.manifest.ownerEoa);}
  else {const c=provisioningViewSchema.parse(s.review).operation!.challenge;validateProvisioningChallenge(c,c.review,run.manifest.ownerEoa);}
  // A permanent original marker and durable state precede the sole financial POST.
  await journal.claimSubmission(key,s.operationId,s.reviewHash);s.submissionAttempted=true;s.state='attempting';await journal.save(run);
  try{
   if(['DEPLOY','APPROVALS','CREDENTIALS'].includes(key))await api.request('/api/v1/wallet/ensure-ready',{action:'execute',operationId:s.operationId,confirmSetup:true,acknowledgement:provisioningViewSchema.parse(s.review).operation!.challenge.review.acknowledgement,...(input.signature?{signature:input.signature}:{})});
   else if(key==='BUY')await api.request('/api/execute-supertake',{challengeId:s.operationId,signature:input.signature});
   else await api.request(key==='SELL'?'/api/v1/exits':key==='WRAP'?'/api/v1/funding/conversion':'/api/v1/wallet/actions',{action:'execute',operationId:s.operationId,signature:input.signature});
   // Acknowledgement is NOT a fill, available balance, setup READY or money-out proof.
   s.state='unknown';await journal.save(run);return {state:'ORIGINAL_SUBMITTED_NOT_CONFIRMED',operationId:s.operationId,next:'Use only the matching reconcile action. Never sign/submit the original again.'};
  }catch{s.state='unknown';await journal.save(run);return {state:'UNKNOWN_DO_NOT_RETRY',operationId:s.operationId,next:'Read/reconcile the original operation only. A network error is not rejection.'};}
 });}};
}
export {buyProof as canaryBuyProof,sellProof as canarySellProof,withdrawUnits as canaryWithdrawUnits};
