import 'server-only';
import {verifyPrivySession} from '../trading/session';
import type {CanaryManifest} from '../../../../packages/core/src/live-canary';
export type CanaryAPI={request(path:string,body?:unknown):Promise<unknown>};
export function canaryApiOrigin(raw:string|undefined){
 let u:URL;try{u=new URL(raw??'');}catch{throw new Error('CANARY_LIVE_API_REQUIRED');}
 if(u.protocol!=='https:'||u.port&&u.port!=='443'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)||/(?:^|\.)(?:localhost|local|internal|invalid|example\.com)$/i.test(u.hostname)||/^\d+\./.test(u.hostname))throw new Error('CANARY_ACCEPTED_HTTPS_API_REQUIRED');
 return u.origin;
}
async function jsonBound(response:Response){if(!response.body)throw new Error('CANARY_API_RESPONSE_UNCONFIRMED');const reader=response.body.getReader();const parts:Uint8Array[]=[];let bytes=0;try{for(;;){const{done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2097152)throw new Error('CANARY_API_RESPONSE_BOUND');parts.push(value);}}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}try{return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;}catch{throw new Error('CANARY_API_RESPONSE_UNCONFIRMED');}}
export async function createCanaryAPI(env:NodeJS.ProcessEnv,manifest:CanaryManifest,transport:typeof fetch=fetch):Promise<CanaryAPI>{
 const origin=canaryApiOrigin(env.GAMBO_CANARY_API_ORIGIN),token=env.GAMBO_CANARY_OWNER_ACCESS_TOKEN,app=env.PRIVY_APP_ID,key=env.PRIVY_VERIFICATION_KEY;
 if(!token||!app||!key)throw new Error('CANARY_VERIFIED_OWNER_SESSION_REQUIRED');
 let did:string;try{did=await verifyPrivySession(token,app,key.replace(/\\n/g,'\n'));}catch{throw new Error('CANARY_VERIFIED_OWNER_SESSION_REQUIRED');}
 if(did!==manifest.ownerDid)throw new Error('CANARY_ORIGINAL_OWNER_REQUIRED');
 return {async request(path,body){
  if(!/^\/api\/(?:health\/readiness|v1\/(?:canary\/original|wallet(?:\/ensure-ready|\/actions)?|funding\/conversion|portfolio(?:\/history)?|drafts(?:\/[\da-f-]+)?|quotes|operations(?:\/[\da-f-]+)?|exits|withdrawals|ledger)|prepare-supertake|execute-supertake)(?:\?[^#]*)?$/.test(path))throw new Error('CANARY_API_PATH_DENIED');
  let response:Response;try{response=await transport(`${origin}${path}`,{method:body===undefined?'GET':'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});}catch{throw new Error('CANARY_ORIGINAL_NETWORK_OUTCOME_UNCONFIRMED');}
  const result=await jsonBound(response);
  if(!response.ok){const code=result&&typeof result==='object'&&'error' in result&&(result as {error:unknown}).error&&typeof (result as {error:unknown}).error==='object'?((result as {error:{code?:unknown}}).error.code):result&&typeof result==='object'&&'code'in result?(result as {code:unknown}).code:null;
   throw new Error(typeof code==='string'&&/^[A-Z][A-Z0-9_]{2,79}$/.test(code)?code:'CANARY_API_DENIED');}
  if(result&&typeof result==='object'&&'ok'in result){if((result as {ok:unknown}).ok!==true||!('data'in result))throw new Error('CANARY_API_RESPONSE_UNCONFIRMED');return (result as {data:unknown}).data;}
  return result;
 }};
}
