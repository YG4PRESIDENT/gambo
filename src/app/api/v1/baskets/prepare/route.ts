import { z } from '@gambo/core/validation';
import { apiOptions, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { basketRoute } from '@/lib/server/trading/basket-http';
import { nodeBasketBridge } from '@/lib/server/trading/basket-runtime';
export const runtime='nodejs';
export function POST(request:Request){return basketRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request);
  const {quoteId}=await readApiJson(request,z.object({quoteId:z.uuid()}).strict());
  return apiSuccess({challenge:await nodeBasketBridge(db).prepare(request,actor,quoteId)});
});}
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
