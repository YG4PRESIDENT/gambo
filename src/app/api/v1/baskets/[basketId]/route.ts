import { z } from '@gambo/core/validation';
import { ApiError, apiOptions, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { basketRoute } from '@/lib/server/trading/basket-http';
import { nodeBasketBridge, readBasketStatus } from '@/lib/server/trading/basket-runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{basketId:string}>};
export function GET(request:Request,context:Context){return basketRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),{basketId}=await context.params;
  return apiSuccess({operation:await readBasketStatus(db,actor.id,z.uuid().parse(basketId))});
});}
export function POST(request:Request,context:Context){return basketRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),{basketId}=await context.params;
  const {signatures}=await readApiJson(request,z.object({signatures:z.array(z.object({challengeId:z.uuid(),signature:z.string().regex(/^0x[\da-fA-F]{130}$/)}).strict()).min(2).max(10)}).strict());
  return apiSuccess({operation:await nodeBasketBridge(db).execute(request,actor,z.uuid().parse(basketId),signatures)});
});}
export function DELETE(request:Request,context:Context){return basketRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),{basketId}=await context.params;
  const id=z.uuid().parse(basketId);
  await readBasketStatus(db,actor.id,id);
  const {data,error}=await db.rpc('gambo_revoke_basket',{p_id:id,p_owner:actor.id});
  if(error||data!==true)throw new ApiError(409,'BASKET_REVOCATION_UNCONFIRMED','Original Basket may already be claimed. Reconcile it; no venue cancellation occurred.');
  return apiSuccess({operation:await readBasketStatus(db,actor.id,id)});
});}
export function OPTIONS(request:Request){return apiOptions(request,['GET','POST','DELETE']);}
