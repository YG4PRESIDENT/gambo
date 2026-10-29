import { apiOptions, apiRoute, apiSuccess, ApiError, authenticatedContext } from '@/lib/server/api-v1';
import { ledgerEntrySchema } from '@gambo/core/ledger';
export const runtime = 'nodejs';
export function OPTIONS(request:Request){return apiOptions(request,['GET']);}
export async function GET(request:Request){return apiRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),r=await db.from('gambo_financial_ledger').select('payload').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(201);
  if(r.error)throw new ApiError(503,'LEDGER_UNAVAILABLE','Original accounting observations are unavailable; this is not a zero balance.');
  const rows=r.data??[];return apiSuccess({entries:rows.slice(0,200).map((v)=>ledgerEntrySchema.parse(v.payload)),truncated:rows.length>200,
    scope:'confirmed-original-operations',completeWalletHistory:false,spendableBalanceAuthority:false,
    reason:'Opening balances and external transfers require complete canonical history. These entries are not inferred available cash or a complete FIFO/P&L claim.'});
});}
