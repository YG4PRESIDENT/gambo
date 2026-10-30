import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {z} from '@gambo/core/validation';
import {createRuntimeWalletActions} from '../withdrawals/runtime';
import {createNodeMoneyOutPolicy} from '../withdrawals/policy';

/** Confirmed conversion is immutable; only the provider's collateral cache is
 * refreshed here. No preparation, signature, nonce or /submit is available. */
export async function recoverConversionRefresh(db:SupabaseClient,limit=5){
 z.number().int().min(1).max(5).parse(limit);
 const rows=await db.from('gambo_conversion_refresh').select('operation_id,owner_id').is('refreshed_at',null).limit(limit);
 if(rows.error)throw new Error('Original conversion cache refresh queue unavailable.');
 let inspected=0;
 for(const row of rows.data??[]){
  const owner=await db.from('gambo_users').select('privy_did').eq('id',row.owner_id).maybeSingle();
  if(owner.error||!owner.data)continue;
  const actor={id:z.uuid().parse(row.owner_id),did:z.string().startsWith('did:privy:').parse(owner.data.privy_did)};
  const actions=createRuntimeWalletActions(new Request('https://worker.gambo.invalid/original-conversion-cache'),{actor,db},{policy:createNodeMoneyOutPolicy(db)});
  await actions.act({action:'reconcile',operationId:row.operation_id});inspected++;
 }return inspected;
}
