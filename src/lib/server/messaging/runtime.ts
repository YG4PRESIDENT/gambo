import 'server-only';
import {randomUUID,createHash} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {z} from '@gambo/core/validation';
import {draftInputSchema} from '@gambo/core/bets';
import {parseUnits} from '@gambo/core/money';
import {executionEnvironment} from '@gambo/core/execution-env';
import {chatChannelSchema,visualSlipSchema,chatAmount,type VisualSlip,type ChatTranscript} from '@gambo/core/chat';
import {ApiError} from '../api-v1';
import {nodeFinancialDatabase} from '../trading/runtime';
import {sandboxActor,assertSandboxRequest} from '../sandbox/access';
import {copilotTake} from '../sandbox/copilot';
import {pricedSandboxLegs} from '../sandbox/catalog';
import {sandboxPrice} from '@gambo/core/sandbox';
import {readSquadRoom,squadWrite} from '../sandbox/rooms';
import {createCatalogProvider} from '../markets/catalog';
import {liveCopilot,reserveLiveAi,liveAiConfiguration} from '../interpretation/live-copilot';
import {FlowMessagingAdapter,flowReceiptMessage,flowGroupSupport,flowEventSchema,verifyFlowSignature} from './flow';
const catalog=createCatalogProvider({maxPages:1,ttlMs:30000});
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
export const normalizeChatTake=(text:string)=>text.replace(/^\s*@gambo\b[:,]?\s*/i,'').replace(/([A-Za-z)])\s*\+\s*(?=[A-Za-z@])/g,'$1, ').trim();
const db=()=>nodeFinancialDatabase();
const unavailable=()=>new ApiError(503,'CHAT_STORAGE_UNAVAILABLE','Original chat context was retained; do not create another send.');
async function enqueue(database:SupabaseClient,conversation:string,key:string,kind:string,payload:unknown,direction='out',local=false){
 const r=await database.from('gambo_chat_messages').upsert({conversation_id:conversation,dedupe_key:key,direction,kind,payload,state:direction==='in'?'received':local?'simulated':'queued'},{onConflict:'dedupe_key',ignoreDuplicates:true});if(r.error)throw unavailable();
}
export async function readVisualSlip(id:string,database=db()){const r=await database.from('gambo_chat_slips').select('payload').eq('id',z.uuid().parse(id)).maybeSingle();if(r.error)throw unavailable();if(!r.data)throw new ApiError(404,'CHAT_SLIP_NOT_FOUND','This shared context is unavailable.');return visualSlipSchema.parse(r.data.payload);}
async function storedSlip(database:SupabaseClient,conversation:string,key:string,value:VisualSlip){
 const r=await database.from('gambo_chat_slips').insert({id:value.id,conversation_id:conversation,event_key:key,realm:value.realm,room_id:value.roomId,payload:value});if(r.error)throw unavailable();
 await enqueue(database,conversation,`${key}:card`,'card',{slipId:value.id,roomId:value.roomId??value.id,text:value.questions.length?value.questions.join(' '):'Review this exact context. Tail/Fade never authorize spending.'},'out',value.realm==='sandbox');
}
async function localConversation(request:Request,raw:unknown){
 assertSandboxRequest(request);const owner=await sandboxActor(request),body=z.object({channel:chatChannelSchema,conversationId:z.uuid().optional(),roomId:z.uuid().optional()}).parse(raw),database=db();
 if(body.roomId){const room=await readSquadRoom(request,body.roomId,owner);if(!room.me)throw new ApiError(403,'CHAT_ROOM_MEMBERSHIP_REQUIRED','Join the room before previewing its chat.');}
 if(body.conversationId){const r=await database.from('gambo_chat_conversations').select('*').eq('id',body.conversationId).eq('realm','sandbox').eq('delivery_mode','local').single();if(r.error||!r.data||r.data.owner_scope!==owner)throw new ApiError(403,'CHAT_OWNER_REQUIRED','This simulator belongs to another practice account.');if(r.data.channel!==body.channel)throw new ApiError(409,'CHAT_CHANNEL_CHANGED','Start a separate channel preview.');return {conversation:r.data,owner,database};}
 const id=randomUUID(),row={id,external_key:`local:${id}`,channel:body.channel,realm:'sandbox',delivery_mode:'local',owner_scope:owner,conversation_type:'group'};const r=await database.from('gambo_chat_conversations').insert(row);if(r.error)throw unavailable();
 if(body.roomId)await linkLocalChat(database,id,body.roomId,owner);
 return {conversation:row,owner,database};
}
export async function linkLocalChat(database:SupabaseClient,conversation:string,room:string,owner:string){const r=await database.from('gambo_chat_links').upsert({conversation_id:conversation,room_id:room,realm:'sandbox',owner_scope:owner,share_own_receipts:true},{onConflict:'conversation_id,room_id,owner_scope'});if(r.error)throw unavailable();}
export async function simulateChat(request:Request,raw:unknown):Promise<ChatTranscript>{
 const body=z.object({channel:chatChannelSchema,conversationId:z.uuid().optional(),roomId:z.uuid().optional(),text:z.string().min(1).max(4000),eventId:z.uuid()}).strict().parse(raw);
 const originalOwner=await sandboxActor(request),originalDb=db(),key=`local:${originalOwner}:${body.eventId}`;
 const previous=await originalDb.from('gambo_chat_messages').select('payload,conversation_id').eq('dedupe_key',`${key}:in`).maybeSingle();if(previous.error)throw unavailable();
 if(previous.data){if(previous.data.payload.text!==body.text||(previous.data.payload.roomId??null)!==(body.roomId??null)||(body.conversationId&&body.conversationId!==previous.data.conversation_id))throw new ApiError(409,'CHAT_EVENT_CHANGED','Original chat message changed.');const transcript=await readLocalTranscript(request,previous.data.conversation_id);if(transcript.channel!==body.channel)throw new ApiError(409,'CHAT_EVENT_CHANGED','Original channel changed.');return transcript;}
 const {conversation,owner,database}=await localConversation(request,body);
 await enqueue(database,conversation.id,`${key}:in`,'basic',{text:body.text,roomId:body.roomId??null},'in',true);
 await enqueue(database,conversation.id,`${key}:reaction`,'reaction',{emoji:'👍'},'out',true);await enqueue(database,conversation.id,`${key}:typing`,'typing',{},'out',true);
 const result=await copilotTake(normalizeChatTake(body.text),'practice');const questions=[...result.questions];if(!result.mentionedAmount)questions.push('Specify one exact dollar stake.');
 let input:VisualSlip['input']=null,payout:string|null=null,legs:VisualSlip['legs']=result.selections.map((s)=>({label:s.label,pricePpm:null})),roomId:string|null=null;
 if(!questions.length&&result.selections.length){input=draftInputSchema.parse({text:normalizeChatTake(body.text),mode:result.selections.length===1?'single':'combo',budgetUnits:parseUnits(result.mentionedAmount!).toString(),legs:result.selections.map((s)=>s.leg)});
  const priced=await pricedSandboxLegs(input,'practice'),preview=sandboxPrice(input,priced);payout=preview.payoutUnits;legs=priced.map((p)=>({label:p.label,pricePpm:p.pricePpm}));
  // A locked room is NEVER unlocked or changed by a chat. New messages create
  // a new context room; author-only co-draft remains in the ordinary room API.
  roomId=randomUUID();await squadWrite(request,['rooms'],{id:roomId,displayName:'Chat author',title:`${body.channel} · Gambo take`,input,source:'practice'});await linkLocalChat(database,conversation.id,roomId,owner);
 }
 const slip=visualSlipSchema.parse({id:randomUUID(),roomId,realm:'sandbox',input,legs,stakeUnits:result.mentionedAmount?parseUnits(result.mentionedAmount).toString():null,payoutUnits:payout,pricingSource:payout?'sandbox-model':'unavailable',questions,benchmark:'Kalshi informational · rules differ · no verified fixture/book for practice markets',authorization:'none'});
 await storedSlip(database,conversation.id,key,slip);return readLocalTranscript(request,conversation.id);
}
export async function readLocalTranscript(request:Request,id:string):Promise<ChatTranscript>{
 assertSandboxRequest(request);const owner=await sandboxActor(request),database=db(),r=await database.from('gambo_chat_conversations').select('*').eq('id',z.uuid().parse(id)).eq('realm','sandbox').eq('delivery_mode','local').single();
 if(r.error||!r.data)throw new ApiError(404,'CHAT_NOT_FOUND','Local chat unavailable.');
 const links=await database.from('gambo_chat_links').select('room_id').eq('conversation_id',id).eq('owner_scope',owner).eq('realm','sandbox').limit(24);
 if(r.data.owner_scope!==owner&&!links.data?.length)throw new ApiError(403,'CHAT_OWNER_REQUIRED','Join and opt in with your own practice identity.');
 await deliverChatMessages(database,true);
 const [messages,slips]=await Promise.all([database.from('gambo_chat_messages').select('id,direction,kind,payload,state,created_at').eq('conversation_id',id).order('created_at',{ascending:false}).limit(200),database.from('gambo_chat_slips').select('payload').eq('conversation_id',id).order('created_at',{ascending:false}).limit(40)]);
 if(messages.error||slips.error)throw unavailable();const cards=(slips.data??[]).reverse().map((s)=>visualSlipSchema.parse(s.payload));
 return {id,viewer:owner,channel:r.data.channel,deliveryMode:'local',roomId:cards.at(-1)?.roomId??links.data?.at(-1)?.room_id??null,messages:(messages.data??[]).reverse(),slips:cards,groupSupport:flowGroupSupport(r.data.channel)};
}
export async function acceptFlowWebhook(request:Request){
 if(request.headers.get('content-encoding'))throw new ApiError(415,'FLOW_BODY_ENCODING','Use the exact uncompressed webhook body.');
 const reader=request.body?.getReader();if(!reader)throw new ApiError(400,'FLOW_BODY_REQUIRED','Webhook body required.');const chunks:Uint8Array[]=[];let n=0;try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>65536)throw new ApiError(413,'FLOW_BODY_BOUND','Webhook exceeds the delivery bound.');chunks.push(value);}}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
 const bytes=Buffer.concat(chunks);if(!verifyFlowSignature(bytes,request.headers.get('flow-signature'),process.env.FLOW_MESSAGING_WEBHOOK_SECRET))throw new ApiError(401,'FLOW_SIGNATURE_INVALID','Valid fresh Flow-Signature required.');
 let raw:unknown;try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new ApiError(400,'FLOW_JSON_INVALID','Invalid webhook JSON.');}
 if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'FLOW_LIVE_REALM_REQUIRED','Use the separate authenticated local simulator in Sandbox.');
 const statusEvent=z.object({type:z.enum(['message.sent','message.delivered','message.read','message.failed']),app:z.string().max(200),conversation:z.object({id:z.string().max(200)}),data:z.object({message:z.object({id:z.string().max(200)})})}).safeParse(raw);
 if(statusEvent.success){const e=statusEvent.data,database=db(),convo=await database.from('gambo_chat_conversations').select('id').eq('external_key',`${e.app}:${e.conversation.id}`).maybeSingle();if(convo.data){const next=e.type.slice('message.'.length),allowed=next==='sent'?['unverified','accepted']:next==='delivered'?['unverified','accepted','sent']:next==='read'?['unverified','accepted','sent','delivered']:['unverified','accepted'];const r=await database.from('gambo_chat_messages').update({delivery_status:next,...(next==='failed'?{state:'failed'}:{})}).eq('conversation_id',convo.data.id).eq('provider_ref',e.data.message.id).in('delivery_status',allowed);if(r.error)throw unavailable();}return {accepted:true,deliveryEvidence:true};}
 if(!raw||typeof raw!=='object'||!('type'in raw)||raw.type!=='message.received')return {accepted:true,ignored:true};
 const event=flowEventSchema.safeParse(raw);if(!event.success)return {accepted:true,ignored:true,reason:'Only bounded text messages are handled.'};const e=event.data;
 if(!/@gambo\b/i.test(e.data.message.content.text))return {accepted:true,ignored:true};
 if(e.conversation.type==='group'&&e.conversation.channel!=='imessage')return {accepted:true,ignored:true,reason:'Current Flow contract supports real groups only on dedicated iMessage.'};
 const database=db(),mode=process.env.FLOW_MESSAGING_KEY&&process.env.FLOW_MESSAGING_SEND_ENABLED==='true'?'flow':'local';
 const r=await database.rpc('gambo_chat_accept',{p_conversation:{id:randomUUID(),externalKey:`${e.app}:${e.conversation.id}`,channel:e.conversation.channel,providerConversation:e.conversation.id,conversationType:e.conversation.type,deliveryMode:mode},p_event:{key:`${e.app}:${e.id}`,fingerprint:hash(JSON.stringify({id:e.id,app:e.app,conversation:e.conversation,message:e.data.message,livemode:e.livemode})),text:e.data.message.content.text,messageId:e.data.message.id}});
 if(r.error)throw new ApiError(409,'FLOW_EVENT_UNCONFIRMED','Original webhook must be reconciled.');return {accepted:true,duplicate:r.data===false,financialAuthorization:false};
}
export async function processChatInbox(database:SupabaseClient){
 const rows=await database.from('gambo_chat_inbox').select('*').eq('state','pending').order('created_at').limit(3);if(rows.error)throw unavailable();
 for(const item of rows.data??[]){const claimed=await database.rpc('gambo_chat_claim_inbox',{p_key:item.event_key});if(claimed.error||claimed.data!==true)continue;
  try{const inventory=await catalog.getCatalog(),text=normalizeChatTake(item.text),config=liveAiConfiguration(),result=await liveCopilot(text,inventory,{...(process.env.FLOW_MESSAGING_AI_ENABLED==='true'?{reserve:()=>reserveLiveAi(database,config)}:{})});
   const questions=[...result.questions];if(!result.mentionedAmount)questions.push('Choose your own exact dollar stake in Gambo.');
   const input=!questions.length&&result.selections.length?draftInputSchema.parse({text,mode:result.selections.length===1?'single':'combo',budgetUnits:parseUnits(result.mentionedAmount!).toString(),legs:result.selections.map((s)=>s.leg)}):null;
   const legs=result.selections.map((s)=>{const market=inventory.events.find((e)=>e.id===s.leg.eventId)?.markets.find((m)=>m.id===s.leg.marketId),price=market?.outcomes.find((o)=>o.index===s.leg.outcomeIndex)?.referencePrice;return {label:s.label,pricePpm:price?parseUnits(price).toString():null};});
   const slip=visualSlipSchema.parse({id:randomUUID(),roomId:null,realm:'live',input,legs,stakeUnits:result.mentionedAmount?parseUnits(result.mentionedAmount).toString():null,payoutUnits:null,pricingSource:'indicative-public',questions,benchmark:'Kalshi informational · rules differ · fresh exact benchmark required in app',authorization:'none'});
   await storedSlip(database,item.conversation_id,item.event_key,slip);await database.from('gambo_chat_inbox').update({state:'done'}).eq('event_key',item.event_key);
  }catch{await database.from('gambo_chat_inbox').update({state:'unknown'}).eq('event_key',item.event_key);}
 }
 return rows.data?.length??0;
}
export async function deliverChatMessages(database:SupabaseClient,localOnly=false){
 const rows=await database.from('gambo_chat_messages').select('id,conversation_id,kind,payload,dedupe_key').eq('state','queued').order('created_at').limit(24);if(rows.error)throw unavailable();
 for(const row of rows.data??[]){const c=await database.from('gambo_chat_conversations').select('*').eq('id',row.conversation_id).single();if(c.error||!c.data)continue;if(localOnly&&c.data.delivery_mode!=='local')continue;
  const claim=await database.rpc('gambo_chat_claim_send',{p_id:row.id});if(claim.error||claim.data!==true)continue;
  if(c.data.delivery_mode==='local'){await database.from('gambo_chat_messages').update({state:'simulated'}).eq('id',row.id);continue;}
  try{if(!process.env.FLOW_MESSAGING_KEY||process.env.FLOW_MESSAGING_SEND_ENABLED!=='true')throw new Error('Delivery not enabled.');const adapter=new FlowMessagingAdapter(process.env.FLOW_MESSAGING_KEY),payload=row.payload;
   let message;
   if(row.kind==='typing')message={kind:'typing' as const,body:{}};
   else if(row.kind==='reaction')message={kind:'reaction' as const,body:{message_id:payload.message_id,emoji:'👍'}};
   else {let text=String(payload.text??'Gambo context update.').slice(0,300);if(payload.stakeUnits)text+=` · ${chatAmount(payload.stakeUnits)}`;if(payload.payoutUnits)text+=` · ${payload.receiptKind==='buy'?'potential':'proceeds'} ${chatAmount(payload.payoutUnits)}`;
    if(row.kind==='card'){const origin=process.env.GAMBO_VERIFIED_LINK_ORIGIN;if(!origin||new URL(origin).protocol!=='https:')throw new Error('Verified public link origin required.');const slip=await readVisualSlip(payload.slipId,database);const link=`${new URL(origin).origin}/squad/${slip.roomId??slip.id}`;message={kind:'basic' as const,body:{text:`${text}\n🔥 Tail ${link}?action=tail\n💀 Fade ${link}?action=fade\nContext only. Personal review/signature required.`,media:{type:'image',url:`${new URL(origin).origin}/api/og/slip/${slip.id}.png`}}};}
    else message=flowReceiptMessage(c.data.channel,text,payload.effect==='confetti');
   }
   const ref=await adapter.send(c.data.provider_conversation,message,hash(row.dedupe_key));await database.from('gambo_chat_messages').update({state:'sent',delivery_status:'accepted',provider_ref:ref}).eq('id',row.id);
  }catch{await database.from('gambo_chat_messages').update({state:'unknown'}).eq('id',row.id);}
 }
 return rows.data?.length??0;
}
export async function runMessagingRecovery(database:SupabaseClient){if(executionEnvironment(process.env)==='sandbox')return {inbox:0,outbound:await deliverChatMessages(database,true)};const collected=await database.rpc('gambo_chat_collect_receipts');if(collected.error)throw unavailable();const inbox=await processChatInbox(database),outbound=await deliverChatMessages(database);return {inbox,outbound};}
