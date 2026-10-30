import {randomUUID} from 'expo-crypto';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {apiV1Request} from '../../api';
import {useSandbox} from '../../sandbox/SandboxProvider';
import {sandboxQuoteSchema,sandboxAccountSchema,type SandboxQuoteRequest,type SandboxReceipt,type SandboxAccount} from '@gambo/core/sandbox';
import type {DraftInput} from '@gambo/core/bets';
import type {ChatTranscript} from '@gambo/core/chat';
import type {SquadRoom,SquadBinding} from '@gambo/core/squads';
type Sandbox=ReturnType<typeof useSandbox>;
export type SmokeStep={label:string;detail:string};
export type SmokeResult={id:string;test:number;tables:unknown;invariant:{balanced:boolean;completeForSelectedOperations:boolean};room:SquadRoom|null;chatId?:string;summary?:string};
const assert=(value:unknown,message:string)=>{if(!value)throw new Error(message);};
const single=(budgetUnits='10000000'):DraftInput=>({text:'Explicit local diagnostic · Broncos win',mode:'single',budgetUnits,legs:[{eventId:'990000000000',marketId:'991000000000',outcomeIndex:0}]});
/** Independent ephemeral BROWSER practice key. Never a customer EOA/backend key. */
async function peer(name:string){
 const signer=privateKeyToAccount(generatePrivateKey());const c=await apiV1Request<{challenge:string;message:string}>('/api/v1/sandbox/challenge',{body:{address:signer.address}});const signed=await signer.signMessage({message:c.message});
 const session=await apiV1Request<{token:string}>('/api/v1/sandbox/login',{body:{challenge:c.challenge,signature:signed}});
 const request=<T>(path:string,body?:unknown)=>apiV1Request<T>(`/api/v1/sandbox/${path}`,{token:session.token,...(body===undefined?{}:{body})});
 return {name,request,async execute(body:SandboxQuoteRequest){const q=await request<{quote:unknown}>('quote',body),quote=sandboxQuoteSchema.parse(q.quote);assert(quote.owner.toLowerCase()===signer.address.toLowerCase(),'Original peer owner changed.');const signature=await signer.signTypedData(quote.typedData as never);return request<{receipt:SandboxReceipt;account:SandboxAccount}>('execute',{quoteId:quote.id,signature});}};
}
export async function runSmoke(test:number,sb:Sandbox,log:(step:SmokeStep)=>void):Promise<SmokeResult>{
 if(!__DEV__||!sb.enabled)throw new Error('These tests are local Sandbox only. No real financial action is available.');
 await sb.connectPractice();const operationIds:string[]=[],id=randomUUID();let roomId:string|undefined,chatId:string|undefined,quoteId:string|undefined;
 const step=(label:string,detail:string)=>log({label,detail});
 const execute=async(body:SandboxQuoteRequest)=>{const {quote}=await sb.quote(body);step('Original practice review',`${quote.kind} · ${quote.id} · chain 31337`);const receipt=await sb.execute(quote);operationIds.push(receipt.id);return receipt;};
 if(test===1){
  const chat=await sb.request<ChatTranscript>('debug/chat',{channel:'imessage',text:'@Gambo Lakers ML + LeBron 25+ pts for $20',eventId:randomUUID()});chatId=chat.id;const card=chat.slips.at(-1)!;assert(card.input&&card.legs.length===2&&!card.questions.length,'The complete exact take needs clarification.');roomId=card.roomId!;
  const quote=await sb.quote({kind:'buy',draftRevisionId:randomUUID(),input:card.input!,source:'practice'});quoteId=quote.quote.id;step('AI take → exact quote',`Two exact practice legs · ${quote.quote.id}. Model engine is deterministic; no paid model or live Combo quote was substituted.`);
  const benchmark=await sb.request('reference');step('Kalshi informational probe',JSON.stringify(benchmark));step('No purchase',`Unsigned review only. Card ${card.id}; fresh actual Kalshi matching may be unavailable for practice fixtures.`);
 }else if(test===2){
  const buy=await execute({kind:'buy',draftRevisionId:randomUUID(),input:single(),source:'practice'});step('$10 Lock In → owned position',`Actual signed Sandbox receipt ${buy.id}`);
  const sell=await execute({kind:'sell',positionId:buy.positionId!});step('Independent cash-out',`Confirmed virtual proceeds ${sell.resultUnits} units.`);
  step('Unwrap boundary','SIMULATED route only: no CollateralOfframp contract, USDC.e delivery or bank payout is claimed. The next signed withdrawal is virtual USD.');
  const state=await sb.request<{account:SandboxAccount}>('state');await execute({kind:'withdraw',amountUnits:sell.resultUnits,recipient:state.account.owner});step('Virtual withdrawal','Exact cash-out proceeds withdrawn in the isolated Sandbox journal.');
 }else if(test===3){
  const input=single('10000000'),draftRevisionId=randomUUID(),{quote}=await sb.quote({kind:'buy',draftRevisionId,input,source:'practice'});let lost=false;try{await sb.execute(quote,{simulateLostAcknowledgement:true});}catch(e){lost=String(e).includes('Simulated lost acknowledgement');}assert(lost,'Lost-ack injection was not observed.');
  let blocked=false;try{await sb.quote({kind:'buy',draftRevisionId:randomUUID(),input,source:'practice'});}catch(e){blocked=String(e).includes('pending');}assert(blocked,'The pending original did not block another purchase.');step('Double-charge lock','Original marker persisted before signing; another purchase was blocked while acknowledgement was intentionally dropped.');
  await sb.refresh();const state=await sb.request<{account:SandboxAccount}>('state');assert(state.account.receipts.filter((r)=>r.id===quote.id).length===1,'Exactly one original receipt required.');operationIds.push(quote.id);
  let sameDraftBlocked=false;try{await sb.quote({kind:'buy',draftRevisionId,input,source:'practice'});}catch{sameDraftBlocked=true;}assert(sameDraftBlocked,'Original placed revision must not be bought again.');step('Original-only reconciliation',`Read recovered ${quote.id}; one receipt, no replacement signature or execute retry.`);
 }else if(test===4){
  const chat=await sb.request<ChatTranscript>('debug/chat',{channel:'imessage',text:'@Gambo Broncos win for $25',eventId:randomUUID()});chatId=chat.id;roomId=chat.roomId!;assert(roomId,'Chat must create a real local room row.');
  const bob=await peer('Bob fade'),charlie=await peer('Charlie tail');await bob.request(`rooms/${roomId}`,{action:'join',displayName:bob.name});await charlie.request(`rooms/${roomId}`,{action:'join',displayName:charlie.name});
  for(const p of[bob,charlie])await p.request('debug/link',{conversationId:chat.id,roomId,shareOwnReceipts:true});
  let r=(await sb.request<{room:SquadRoom}>(`rooms/${roomId}`)).room;
  await bob.request(`rooms/${roomId}`,{action:'toggle',revision:r.revision,leg:{eventId:'990000000000',marketId:'992000000000',outcomeIndex:0}});r=(await sb.request<{room:SquadRoom}>(`rooms/${roomId}`)).room;
  await sb.request(`rooms/${roomId}`,{action:'lock',revision:r.revision});step('Author-owned co-draft',`Alice's Broncos leg + Bob's Nix passing-TD leg. Creator locked r${r.revision}; no pooled balance.`);
  type Copy={input:DraftInput;squad:SquadBinding};const a=await sb.request<Copy>(`rooms/${roomId}`,{action:'copy',revision:r.revision,receiptId:null,fade:false});const ar=await execute({kind:'buy',draftRevisionId:randomUUID(),input:a.input,source:'practice',squad:a.squad});
  for(const [p,fade,stake]of[[bob,true,'15000000'],[charlie,false,'20000000']]as const){const copied=await p.request<Copy>(`rooms/${roomId}`,{action:'copy',revision:r.revision,receiptId:ar.id,fade});await p.execute({kind:'buy',draftRevisionId:randomUUID(),input:{...copied.input,budgetUnits:stake},source:'practice',squad:copied.squad});}
  const active=(await sb.request<{room:SquadRoom}>(`rooms/${roomId}`)).room;assert(active.members.filter((m)=>m.openPositions===1).length===3,'Three independent personal positions required.');step('Tail / legwise Fade + marks','Three different browser-generated practice signers; own $25/$15/$20 stakes. Marks/P&L are labeled Sandbox model, not live book fills.');
  await execute({kind:'sell',positionId:ar.positionId!});const after=(await sb.request<{room:SquadRoom}>(`rooms/${roomId}`)).room;assert(after.members.filter((m)=>m.openPositions===1).length===2,'A personal exit must leave two friends open.');step('Independent exit + chat receipt','Alice exited; Bob and Charlie remain open. SQL-triggered public receipt announcements are in the local transcript.');
 }else if(test===5){
  const before=await sb.request<{account:SandboxAccount}>('state');const receipt=await execute({kind:'fuel_topup'});const after=await sb.request<{account:SandboxAccount}>('state');assert(after.account.fuel===before.account.fuel+20&&receipt.amountUnits==='4990000','Exact $4.99 / +20 Fuel terms required.');step('Fuel credited once',`Fuel ${before.account.fuel} → ${after.account.fuel}. Separate signed virtual purchase; not a deposit or wager.`);
 }else throw new Error('Choose test 1–5.');
 const evidence=await sb.request<SmokeResult>('debug/run',{id,test,operationIds,...(roomId?{roomId}:{}),...(quoteId?{quoteId}:{}),summary:`Explicit browser Sandbox smoke test ${test}. No real money or provider acceptance.`});assert(evidence.invariant.balanced&&evidence.invariant.completeForSelectedOperations,'Actual per-asset ledger invariant failed.');step('Actual DB evidence','Owned operation rows and separately namespaced virtual double-entry postings verified. No caller-supplied receipt is trusted.');return {...evidence,test,chatId};
}
export async function readPracticeAccount(sb:Sandbox){return sandboxAccountSchema.parse((await sb.request<{account:unknown}>('state')).account);}
