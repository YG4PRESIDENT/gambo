import {apiOptions,apiRoute,apiSuccess} from '@/lib/server/api-v1';
import {readVisualSlip} from '@/lib/server/messaging/runtime';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function OPTIONS(request:Request){return apiOptions(request,['GET']);}
export function GET(request:Request,context:{params:Promise<{id:string}>}){return apiRoute(request,async()=>apiSuccess({slip:await readVisualSlip((await context.params).id)}));}
