import 'server-only';
import {z} from '@gambo/core/validation';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Actor} from '../trading/bridge';
import {ApiError} from '../api-v1';
import {createWalletProvisioning} from '../accounts/provisioning';
import {readPersonalWallet} from '../accounts/wallet';
import {walletActionRecord,walletActionView} from '../withdrawals/journal';
import {journalRecord,operationView} from '../operations/journal';
import {sellRecord,sellOperationView} from '../exits/runtime';
export const originalCanaryQuery=z.object({kind:z.enum(['owner','setup','wallet','buy','sell']),key:z.uuid()}).strict();
/** Read existing owner journals only. No quote, nonce, credential, signature,
 * approval, provider mutation, money POST or renewed OPEN policy is requested. */
export async function readOriginalCanary(db:SupabaseClient,actor:Actor,raw:unknown){
 const q=originalCanaryQuery.parse(raw);if(q.kind==='owner'){if(q.key!==actor.id)throw new ApiError(403,'CANARY_ORIGINAL_OWNER_REQUIRED','Recover the original mapped owner. No account was created.');return {user:{id:actor.id,privyDid:actor.did},existing:true};}
 const table=q.kind==='setup'?'gambo_wallet_provision_steps':q.kind==='wallet'?'gambo_wallet_actions':q.kind==='buy'?'gambo_signing_challenges':'gambo_sell_operations',column=q.kind==='setup'||q.kind==='wallet'?'idempotency_key':'quote_id';
 const result=await db.from(table).select('*').eq('owner_id',actor.id).eq(column,q.key).maybeSingle();if(result.error)throw new ApiError(503,'CANARY_ORIGINAL_READ_UNAVAILABLE','Original preparation is unconfirmed. Do not prepare, sign or submit a replacement.');
 if(!result.data){if(q.kind==='setup'){const w=await readPersonalWallet(actor,db);if(w.ready){const ready=w.wallets.filter(v=>v.provisioningStatus==='ready');if(ready.length===1)return {found:true,readyWallet:ready[0]};}}return {found:false,mayResubmit:false};}
 const row=result.data;
 if(q.kind==='setup'){const view=await createWalletProvisioning(actor,db).act({action:'status',operationId:row.id});return {found:true,review:view,result:view,attempted:view.operation?.state!=='awaiting_authorization'};}
 if(q.kind==='wallet'){const view=walletActionView(walletActionRecord(row));return {found:true,review:view,result:view,attempted:view.state!=='awaiting_signature'};}
 if(q.kind==='buy'){const record=journalRecord(row);return {found:true,review:record.challenge,result:operationView(record),attempted:record.state!=='awaiting_signature'};}
 const view=sellOperationView(sellRecord(row));return {found:true,review:view,result:view,attempted:view.state!=='awaiting_signature'};
}
