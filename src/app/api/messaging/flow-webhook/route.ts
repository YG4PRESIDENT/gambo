import {apiRoute,apiSuccess} from '@/lib/server/api-v1';
import {acceptFlowWebhook} from '@/lib/server/messaging/runtime';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function POST(request:Request){return apiRoute(request,async()=>apiSuccess(await acceptFlowWebhook(request),202));}
