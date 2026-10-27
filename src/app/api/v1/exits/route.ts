import { z } from '@gambo/core/validation';
import { apiOptions,apiRoute,apiSuccess,authenticatedContext } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { createNodeExitRuntime } from '@/lib/server/exits/runtime';
import { createRuntimeWalletActions } from '@/lib/server/withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '@/lib/server/withdrawals/policy';

export const runtime='nodejs';
export function OPTIONS(request:Request):Response{return apiOptions(request,['GET','POST']);}
export function GET(request:Request):Promise<Response>{
  return apiRoute(request,async()=>{
    const auth=await authenticatedContext(request);
    const {operationId}=z.object({operationId:z.uuid()}).strict().parse(Object.fromEntries(new URL(request.url).searchParams));
    return apiSuccess(await createNodeExitRuntime(request,auth).read(operationId));
  });
}
export function POST(request:Request):Promise<Response>{
  return apiRoute(request,async()=>{
    const auth=await authenticatedContext(request),body=await boundedJson(request,4096);
    if(z.object({action:z.literal('inspect_collateral_return')}).strict().safeParse(body).success){
      // This may consume/create positions: inspection remains separate from SELL
      // and cannot silently sign router calldata or loop until the wallet is cash.
      return apiSuccess(await createRuntimeWalletActions(request,auth,{policy:createNodeMoneyOutPolicy(auth.db)}).act(body));
    }
    return apiSuccess(await createNodeExitRuntime(request,auth).act(body));
  });
}
