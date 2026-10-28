import { z } from '@gambo/core/validation';
import { apiRoute,apiOptions,apiSuccess } from '@/lib/server/api-v1';
import { boundedJson } from '@/lib/server/security/boundaries';
import { getMarketCatalog } from '@/lib/server/markets/catalog';
import { liveCopilot,liveAiConfiguration,reserveLiveAi } from '@/lib/server/interpretation/live-copilot';
import { nodeFinancialDatabase } from '@/lib/server/trading/runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function OPTIONS(request:Request){return apiOptions(request,['POST']);}
export function POST(request:Request){return apiRoute(request,async()=>{
  const input=z.object({text:z.string().trim().min(1).max(4000),quick:z.enum(['tnf','fade_favorite','safe_parlay']).optional(),passingConfirmed:z.boolean().optional()}).strict().parse(await boundedJson(request,8192));
  const catalog=await getMarketCatalog();
  return apiSuccess(await liveCopilot(input.text,catalog,{quick:input.quick,passingConfirmed:input.passingConfirmed,
    reserve:()=>reserveLiveAi(nodeFinancialDatabase(),liveAiConfiguration())}));
});}
