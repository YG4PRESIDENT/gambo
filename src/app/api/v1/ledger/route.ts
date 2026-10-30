import { apiOptions, apiRoute, apiSuccess, ApiError, authenticatedContext } from '@/lib/server/api-v1';
import { ledgerEntrySchema, accountingJournalSchema } from '@gambo/core/ledger';
export const runtime = 'nodejs';
export function OPTIONS(request:Request){return apiOptions(request,['GET']);}
export async function GET(request:Request){return apiRoute(request,async()=>{
  const {actor,db}=await authenticatedContext(request),r=await db.from('gambo_financial_ledger').select('payload').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(201);
  if(r.error)throw new ApiError(503,'LEDGER_UNAVAILABLE','Original accounting observations are unavailable; this is not a zero balance.');
  const cursor=new URL(request.url).searchParams.get('cursor');
  if(cursor&&cursor.length>1500)throw new ApiError(400,'CURSOR_INVALID','Invalid accounting cursor.');
  let query=db.from('ledger_entries').select('*').eq('owner_id',actor.id).order('event_key').limit(101);if(cursor)query=query.gt('event_key',cursor);
  const journal=await query;if(journal.error)throw new ApiError(503,'LEDGER_UNAVAILABLE','Original atomic journal unavailable.');
  const page=(journal.data??[]).slice(0,100).map((v)=>accountingJournalSchema.parse(v));
  const rows=r.data??[];return apiSuccess({entries:rows.slice(0,200).map((v)=>ledgerEntrySchema.parse(v.payload)),truncated:rows.length>200,
    journal:page,nextJournalCursor:(journal.data?.length??0)>100?page.at(-1)?.event_key:null,operationAccounting:'atomic-balanced-state-transitions-and-confirmed-fills',
    scope:'confirmed-original-operations',completeWalletHistory:false,spendableBalanceAuthority:false,
    reason:'Opening balances and external transfers require complete canonical history. These entries are not inferred available cash or a complete FIFO/P&L claim.'});
});}
