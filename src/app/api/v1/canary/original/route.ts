import {authenticatedContext,apiRoute,apiSuccess,apiOptions,ApiError} from '@/lib/server/api-v1';
import {readOriginalCanary} from '@/lib/server/canary/original';
import {executionEnvironment} from '@gambo/core/execution-env';
export const runtime='nodejs';
export async function GET(request:Request):Promise<Response>{return apiRoute(request,async()=>{
 if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Use the separate Sandbox realm.');
 const entries=[...new URL(request.url).searchParams.entries()];if(entries.length!==2||new Set(entries.map(([k])=>k)).size!==2)throw new ApiError(400,'CANARY_ORIGINAL_QUERY_INVALID','Read one exact original preparation identity.');
 const {actor,db}=await authenticatedContext(request);return apiSuccess(await readOriginalCanary(db,actor,Object.fromEntries(entries)));
});}
export function OPTIONS(request:Request):Response{return apiOptions(request,['GET']);}
