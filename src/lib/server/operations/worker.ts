import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { createFinancialPolicy } from '../security/financial-policy';
import { createRuntimeWalletActions } from '../withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '../withdrawals/policy';
import { createNodeExecutionObserver } from './node-provider';
import { recoveryStore } from './journal';
import { runNodeSellRecovery } from '../exits/recovery';
import { runExecutionRecovery } from './recovery';
import { recoverUnsentBasketChildren } from '../trading/basket-runtime';

/** A real finite Node scheduler job with PostgreSQL SKIP LOCKED leases, bounded
 * retries/backoff and exact original operations. Defaults OFF. Nothing in this
 * module can prepare/sign/execute a purchase, SELL or wallet batch.
 */
export async function runNodeFinancialRecovery(db:SupabaseClient,options:{enabled?:boolean;limit?:number}={}){
  const enabled=options.enabled??process.env.GAMBO_RECONCILIATION_ENABLED==='true';
  if(!enabled)return {enabled:false,buyInspected:0,sellInspected:0,walletInspected:0};
  const limit=z.number().int().min(1).max(5).parse(options.limit??5),policy=createFinancialPolicy(db);
  const basketUnsentReleased=await recoverUnsentBasketChildren(db,limit);
  const buys=await runExecutionRecovery({enabled:true,limit,store:recoveryStore(db),provider:createNodeExecutionObserver(db,{policy}),
    async authorizeRead(record){const fact=await policy.assess({id:record.ownerId},'read');if(fact.walletBinding?.walletId!==record.walletId)throw new Error('Original READ wallet assessment changed.');}});
  const sells=await runNodeSellRecovery(db,limit);
  const {data,error}=await db.rpc('gambo_lease_wallet_recovery',{p_limit:limit});
  if(error)throw new Error('Wallet recovery leases unavailable');
  const leases=z.array(z.object({operation_id:z.uuid(),owner_id:z.uuid(),lease:z.uuid(),attempts:z.number().int().min(1).max(8)})).max(limit).parse(data??[]);
  for(const lease of leases){
    try{
      const {data:user,error:ownerError}=await db.from('gambo_users').select('privy_did').eq('id',lease.owner_id).maybeSingle();
      if(ownerError||!user)throw new Error('Original owner unavailable');
      const auth={actor:{id:lease.owner_id,did:z.string().startsWith('did:privy:').parse(user.privy_did)},db};
      // Recovery uses only the original operation ID. Reconcile never prepares,
      // signs, claims submission or rebroadcasts, including no-reference unknowns.
      const runtime=createRuntimeWalletActions(new Request('https://worker.gambo.invalid/reconciliation'),auth,{policy:createNodeMoneyOutPolicy(db)});
      await runtime.act({action:'reconcile',operationId:lease.operation_id});
    }catch{
      // Keep original state/identity. No timeout/404/expired policy means failure.
    }
    const finished=await db.rpc('gambo_finish_wallet_recovery',{p_id:lease.operation_id,p_owner:lease.owner_id,p_lease:lease.lease});
    if(finished.error||finished.data!==true)throw new Error('Recovery lease finish unconfirmed');
  }
  return {enabled:true,buyInspected:buys.inspected,sellInspected:sells,walletInspected:leases.length,basketUnsentReleased};
}
