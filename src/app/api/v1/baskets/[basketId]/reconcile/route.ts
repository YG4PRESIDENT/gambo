import { z } from '@gambo/core/validation';
import { apiOptions, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { basketRoute } from '@/lib/server/trading/basket-http';
import { recoverBasketOriginals } from '@/lib/server/trading/basket-runtime';
export const runtime='nodejs';
export function POST(request:Request,context:{params:Promise<{basketId:string}>}){return basketRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),{basketId}=await context.params;
  await readApiJson(request,z.object({}).strict());
  return apiSuccess(await recoverBasketOriginals(db,actor.id,z.uuid().parse(basketId)));
});}
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
