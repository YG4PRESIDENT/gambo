import {apiOptions,apiRoute,apiSuccess,ApiError} from '@/lib/server/api-v1';
import {boundedJson} from '@/lib/server/security/boundaries';
import {localCanaryAction} from '@/lib/server/canary/local';
export const runtime='nodejs';
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
/** Local-only explicit operator trigger. Financial stages additionally require a
 * genuine ES256 Privy session and the exact original purpose signature. A local
 * practice identity never authorizes a live owner/action. No automatic stage chain. */
export function POST(request:Request){return apiRoute(request,async()=>{
 try{return apiSuccess(await localCanaryAction(request,await boundedJson(request,8192)));}
 catch(error){if(error instanceof ApiError)throw error;const code=error instanceof Error&&/^[A-Z][A-Z0-9_]{2,100}$/.test(error.message)?error.message:'CANARY_UNCONFIRMED';throw new ApiError(409,code,'Canary evidence or original action is unconfirmed. No replacement signature or submission is authorized.');}
});}
