import {apiOptions,apiRoute,apiSuccess,authenticatedContext,readApiJson,ApiError} from '@/lib/server/api-v1';
import {z} from '@gambo/core/validation';
import {readVisualSlip} from '@/lib/server/messaging/runtime';
import {liveSquadWrite,readLiveSquadRoom} from '@/lib/server/squads/live';
export const runtime='nodejs';export const dynamic='force-dynamic';
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
export function POST(request:Request){return apiRoute(request,async()=>{const {actor,db}=await authenticatedContext(request),body=await readApiJson(request,z.object({slipId:z.uuid(),displayName:z.string().min(1).max(24),shareOwnReceipts:z.literal(true)}).strict()),slip=await readVisualSlip(body.slipId,db);if(slip.realm!=='live'||!slip.input)throw new ApiError(409,'CHAT_CLARIFICATION_REQUIRED','Resolve the exact take before creating a personal Squad context.');
 const existing=await db.from('squad_rooms').select('id').eq('id',slip.id).maybeSingle();if(existing.error)throw new ApiError(503,'CHAT_ROOM_UNAVAILABLE','Refresh the original context.');
 if(existing.data)await liveSquadWrite(request,actor,db,slip.id,{action:'join',displayName:body.displayName});else await liveSquadWrite(request,actor,db,null,{id:slip.id,displayName:body.displayName,title:'Group chat take',input:slip.input});
 const context=await db.from('gambo_chat_slips').select('conversation_id').eq('id',slip.id).single();if(context.error)throw new ApiError(503,'CHAT_LINK_UNAVAILABLE','Original context link unavailable.');const link=await db.from('gambo_chat_links').upsert({conversation_id:context.data.conversation_id,room_id:slip.id,realm:'live',owner_scope:actor.id,share_own_receipts:true},{onConflict:'conversation_id,room_id,owner_scope'});if(link.error)throw new ApiError(503,'CHAT_LINK_UNAVAILABLE','Original context link unavailable.');return apiSuccess({room:await readLiveSquadRoom(request,slip.id,actor,db),financialAuthorization:false});});}
