import { executionEnvironment } from '@gambo/core/execution-env';
import { z } from '@gambo/core/validation';
import { apiRoute, apiOptions, apiSuccess, authenticatedContext, ApiError } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { fuelWrite, readFuelAccount, reconcileFuel } from '@/lib/server/fuel/runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function OPTIONS(request:Request){return apiOptions(request,['GET','POST']);}
function realm(){if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Live Fuel is unavailable in the Sandbox realm.');}
export function GET(request:Request){return apiRoute(request,async()=>{
  realm();const {actor,db}=await authenticatedContext(request),id=new URL(request.url).searchParams.get('purchaseId');
  return apiSuccess(id?await reconcileFuel(actor,db,z.uuid().parse(id)):await readFuelAccount(actor,db));
});}
export function POST(request:Request){return apiRoute(request,async()=>{
  realm();const {actor,db}=await authenticatedContext(request);return apiSuccess(await fuelWrite(actor,db,await boundedJson(request,8192)));
});}
