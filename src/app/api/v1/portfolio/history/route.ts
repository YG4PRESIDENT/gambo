import {apiOptions,apiRoute,apiSuccess,authenticatedContext,ApiError} from '@/lib/server/api-v1';
import {loadPersonalWallet} from '@/lib/server/portfolio/service';
import {historyQuerySchema,readOwnedHistoryPage} from '@/lib/server/portfolio/history-page';
import {refreshNodePortfolio} from '@/lib/server/portfolio/node-portfolio';
export const runtime='nodejs';
export function OPTIONS(request:Request){return apiOptions(request,['GET']);}
/** Cached historical reads need no renewed OPEN/signing authority. Refresh uses
 * its separate READ policy. Neither route signs, submits or asserts spendability. */
export async function GET(request:Request){return apiRoute(request,async()=>{
 const {actor,db}=await authenticatedContext(request);
 const query=historyQuerySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
 const wallet=await loadPersonalWallet(db,actor.id);
 if(!wallet)throw new ApiError(409,'WALLET_REQUIRED','A linked personal wallet is required.');
 if(query.refresh)await refreshNodePortfolio(db,actor,request.signal);
 const response=apiSuccess(await readOwnedHistoryPage(db,actor.id,wallet.id,query));
 response.headers.set('Cache-Control','private, no-store');return response;
});}
