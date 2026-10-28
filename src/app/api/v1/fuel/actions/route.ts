import { executionEnvironment } from '@gambo/core/execution-env';
import { apiRoute,apiOptions,apiSuccess,authenticatedContext,ApiError } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { liveFuelAnalysis } from '@/lib/server/fuel/analysis';
export const runtime='nodejs';
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
export function POST(request:Request){return apiRoute(request,async()=>{if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Use the separate Sandbox realm.');const {actor,db}=await authenticatedContext(request);return apiSuccess(await liveFuelAnalysis(actor,db,await boundedJson(request,8192)));});}
