import 'server-only';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {z} from '@gambo/core/validation';
import {chatChannelSchema,type ChatChannel} from '@gambo/core/chat';
const id=z.string().regex(/^[a-z]+_[a-zA-Z0-9_-]{1,160}$/);
export const flowEventSchema=z.object({id,app:id,type:z.literal('message.received'),created_at:z.iso.datetime(),livemode:z.boolean(),
 conversation:z.object({id,channel:chatChannelSchema,type:z.enum(['direct','group']).default('direct'),simulated:z.boolean().optional()}),
 data:z.object({message:z.object({id,content:z.object({kind:z.literal('basic'),text:z.string().min(1).max(4000)})})})});
/** Flow's actual protocol signs t.<unix>.<RAW body>, using the literal whsec_ secret. */
export function verifyFlowSignature(raw:Uint8Array,header:string|null,secret:string|undefined,now=Date.now()){
 if(!secret||secret.length<24||!header||raw.byteLength>65536)return false;
 if(header.length>1024)return false;const parts=header.split(',').map((v)=>v.trim()),timestamps=parts.filter((v)=>v.startsWith('t=')),signatures=parts.filter((v)=>v.startsWith('v1='));
 if(timestamps.length!==1||signatures.length<1||signatures.length>4||parts.length!==timestamps.length+signatures.length||!/^t=\d{10,12}$/.test(timestamps[0]!))return false;
 const timestamp=timestamps[0]!.slice(2);if(Math.abs(now-Number(timestamp)*1000)>300000)return false;
 const expected=createHmac('sha256',secret).update(`t.${timestamp}.`).update(raw).digest();let matched=false;
 for(const signature of signatures){if(!/^v1=[a-f0-9]{64}$/.test(signature))return false;matched=timingSafeEqual(expected,Buffer.from(signature.slice(3),'hex'))||matched;}return matched;
}
export type FlowSend={kind:'basic'|'reaction'|'typing'|'effect';body:Record<string,unknown>};
export class FlowMessagingAdapter{
 constructor(private key:string,private transport:typeof fetch=fetch){}
 async send(conversation:string,message:FlowSend,idempotencyKey:string){
  if(!/^conv_[a-zA-Z0-9_-]{1,160}$/.test(conversation)||!idempotencyKey||idempotencyKey.length>240)throw new Error('Exact Flow conversation/idempotency identity required.');
  // No retries, redirects, signup, endpoint discovery or silent unsupported-kind conversion.
  const r=await this.transport(`https://api.flow.engineer/v0/conversations/${conversation}/${message.kind}`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Authorization:`Bearer ${this.key}`,'Flow-Version':'2026-11-01','Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify(message.body)});
  if(!r.ok){await r.body?.cancel();throw new Error(`Flow send unconfirmed (${r.status}); retain original message identity.`);}
  const reader=r.body?.getReader();if(!reader)throw new Error('Flow response unavailable.');let text='',size=0;const decoder=new TextDecoder();try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768)throw new Error('Flow response bound exceeded.');text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  const value=z.object({id:z.string().max(200)}).passthrough().parse(JSON.parse(text));return value.id;
 }
}
export function flowReceiptMessage(channel:ChatChannel,text:string,confetti:boolean):FlowSend{return channel==='imessage'&&confetti?{kind:'effect',body:{text,effect:'confetti'}}:{kind:'basic',body:{text}};}
export const flowGroupSupport=(channel:ChatChannel)=>channel==='imessage'?'Flow dedicated iMessage group line required. Group tapbacks/typing/read receipts are currently unsupported; this local typing/tapback animation is a simulation.':'Local group simulation. Current Flow contract documents real groups only on dedicated iMessage; direct-chat REST adapter is supported.';
