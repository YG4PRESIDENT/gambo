import {apiRoute} from '@/lib/server/api-v1';
import {readVisualSlip} from '@/lib/server/messaging/runtime';
import {slipSvg,slipPng} from '@/lib/server/messaging/slip-image';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function GET(request:Request,context:{params:Promise<{asset:string}>}){return apiRoute(request,async()=>{const {asset}=await context.params,match=/^([a-f0-9-]{36})\.(svg|png)$/.exec(asset);if(!match)return new Response('Not found',{status:404});const slip=await readVisualSlip(match[1]!);return match[2]==='svg'?new Response(slipSvg(slip),{headers:{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'public, max-age=30','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'",'X-Content-Type-Options':'nosniff'}}):slipPng(slip);});}
