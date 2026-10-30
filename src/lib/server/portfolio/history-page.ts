import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {z} from '@gambo/core/validation';
import {ApiError} from '../api-v1';
import {readWalletHistoryDiagnostics} from './history-sync';
export const historyQuerySchema=z.object({cursor:z.string().max(400).optional(),transferCursor:z.string().max(400).optional(),inventoryEpoch:z.string().regex(/^(0|[1-9][0-9]{0,8})$/).optional(),refresh:z.literal('true').optional()}).strict().refine(q=>!q.transferCursor||q.inventoryEpoch!==undefined,'Transfer continuation requires its original inventory epoch.');
/** Two independently paginated views: economic history is unified/deduplicated;
 * canonical custody transfers also include funding/wrap/withdrawal and retain
 * unknown opening basis. Never add both views together as financial proceeds. */
export async function readOwnedHistoryPage(db:SupabaseClient,ownerId:string,walletId:string,query:z.infer<typeof historyQuerySchema>){
 const diagnostics=await readWalletHistoryDiagnostics(db,ownerId,walletId),epoch=diagnostics.inventoryEpoch;
 if(query.inventoryEpoch!==undefined&&Number(query.inventoryEpoch)!==epoch)throw new ApiError(409,'HISTORY_EPOCH_CHANGED','Canonical history changed. Refresh the read-only history; no financial operation was submitted.');
 let page=db.from('gambo_unified_history').select('event_id,transaction_hash,payload,original_event_key,provenance').eq('owner_id',ownerId).eq('wallet_id',walletId).order('event_id').limit(101);
 if(query.cursor)page=page.gt('event_id',query.cursor);
 let transfers=db.from('gambo_canonical_inventory_transfers').select('event_id,payload').eq('owner_id',ownerId).eq('wallet_id',walletId).eq('epoch',epoch).order('event_id').limit(101);
 if(query.transferCursor)transfers=transfers.gt('event_id',query.transferCursor);
 const [events,movements]=await Promise.all([page,transfers]);
 if(events.error||movements.error)throw new ApiError(503,'HISTORY_UNAVAILABLE','Owned canonical history is unavailable; this is not a zero balance.');
 const rows=(events.data??[]).slice(0,100),raw=(movements.data??[]).slice(0,100);
 return {ownerId,walletId,inventoryEpoch:epoch,events:rows,nextCursor:(events.data?.length??0)>100?rows.at(-1)?.event_id:null,
  canonicalTransfers:raw,nextTransferCursor:(movements.data?.length??0)>100?raw.at(-1)?.event_id:null,diagnostics,
  scope:'historical-economic-events-and-separate-custody-transfers-not-spend-authority',doNotSumEconomicEventsAndTransfers:true};
}
