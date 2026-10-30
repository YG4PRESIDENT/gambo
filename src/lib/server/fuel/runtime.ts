import 'server-only';
import { createPublicClient, decodeEventLog, erc20Abi, http } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { FUEL_PACK_CREDITS, FUEL_PACK_UNITS, FUEL_USDC, fuelReviewSchema, fuelTransferData, type FuelReview } from '@gambo/core/fuel';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import { liveAiConfiguration } from '../interpretation/live-copilot';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((v) => v.toLowerCase() as `0x${string}`);
const storedSchema = z.object({ id: z.uuid(), owner_id: z.uuid(), review: fuelReviewSchema, state: z.enum(['prepared','wallet_pending','confirmed','failed','revoked']), transaction_hash: hash.nullable() });
export function fuelCheckoutConfiguration(env: Readonly<Record<string,string|undefined>> = process.env) {
  const merchant = z.string().regex(/^0x[0-9a-fA-F]{40}$/).refine((v) => !/^0x0{40}$/i.test(v)).safeParse(env.GAMBO_TREASURY_ADDRESS);
  return { enabled: executionEnvironment(env) === 'live' && env.GAMBO_FUEL_ENABLED === 'true' && merchant.success && liveAiConfiguration(env).enabled,
    merchant: merchant.success ? merchant.data : null, nativeApproved: false, applePayApproved: false, acceptanceScope: 'per-owner-platform-commerce-evidence',
    assets: [FUEL_USDC, '0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB'], credits: FUEL_PACK_CREDITS, gaslessDepositWallet: true };
}
function client() {
  const { rpc } = z.object({ chainId: z.literal(137), rpc: z.url() }).parse(production);
  if (new URL(rpc).protocol !== 'https:') throw new Error('Pinned Polygon HTTPS RPC required.');
  return createPublicClient({ chain: polygon, transport: http(rpc, { retryCount: 0, timeout: 8000 }) });
}
async function record(db: SupabaseClient, owner: string, id: string) {
  const r = await db.from('gambo_fuel_purchases').select('*').eq('id', z.uuid().parse(id)).eq('owner_id', owner).maybeSingle();
  if (r.error || !r.data) throw new ApiError(404,'FUEL_PURCHASE_NOT_FOUND','Original Fuel purchase is unavailable.');
  const row = storedSchema.parse(r.data);
  if (row.review.ownerId !== owner || row.id !== row.review.id) throw new ApiError(503,'FUEL_IDENTITY_MISMATCH','Original Fuel identity requires review.');
  return row;
}
const view = (r: z.infer<typeof storedSchema>) => ({ review: r.review, state: r.state, transactionHash: r.transaction_hash, mayResubmit: false as const });
export async function readFuelAccount(actor: Actor, db: SupabaseClient) {
  const [user, pending, receipts, actions, walletPending, walletReceipts] = await Promise.all([
    db.from('gambo_users').select('fuel_balance').eq('id',actor.id).single(),
    db.from('gambo_fuel_purchases').select('*').eq('owner_id',actor.id).in('state',['prepared','wallet_pending']).limit(1),
    db.from('gambo_fuel_receipts').select('purchase_id,transaction_hash,created_at').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(20),
    db.from('gambo_fuel_actions').select('id,result').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(20),
    db.from('gambo_wallet_actions').select('id').eq('owner_id',actor.id).eq('payload->review->terms->>kind','fuel_purchase').in('state',['awaiting_signature','submitting','submitted','unknown']).limit(1),
    db.from('gambo_fuel_wallet_receipts').select('operation_id,transaction_hash,created_at').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(20),
  ]);
  if ([user,pending,receipts,actions,walletPending,walletReceipts].some((r)=>r.error)) throw new ApiError(503,'FUEL_STORAGE_UNAVAILABLE','Fuel storage is unavailable.');
  return { balance: z.number().int().nonnegative().parse(user.data!.fuel_balance), purchase: pending.data?.[0] ? view(storedSchema.parse(pending.data[0])) : null,
    walletPurchaseId: walletPending.data?.[0]?.id ?? null, receipts: [...(receipts.data??[]),...(walletReceipts.data??[]).map((r)=>({purchase_id:r.operation_id,transaction_hash:r.transaction_hash,created_at:r.created_at}))],
    actions: actions.data?.map((v)=>v.result)??[], checkout:fuelCheckoutConfiguration() };
}
/** Historical EOA reviews stay recoverable under their ORIGINAL nonce/receipt. No new EOA checkout. */
export async function prepareFuel(): Promise<never> { throw new ApiError(409,'FUEL_WALLET_REVIEW_REQUIRED','Review the separate gasless Deposit Wallet Fuel action. No EOA payment is authorized.'); }
export async function verifiedFuelEvidence(review: FuelReview, transactionHash: `0x${string}`, chain = client()) {
  if (await chain.getChainId()!==137) throw new Error('Fuel chain mismatch');
  const [tx,receipt,finalized]=await Promise.all([chain.getTransaction({hash:transactionHash}),chain.getTransactionReceipt({hash:transactionHash}),chain.getBlock({blockTag:'finalized'})]);
  if (!same(tx.hash,transactionHash)||!same(tx.from,review.ownerEoa)||!tx.to||!same(tx.to,FUEL_USDC)||tx.value!==0n
    ||tx.input.toLowerCase()!==fuelTransferData(review.merchant)||BigInt(tx.nonce)!==BigInt(review.nonce)||tx.chainId!==137
    ||!tx.maxFeePerGas||tx.maxFeePerGas>BigInt(review.maxFeePerGas)||typeof tx.maxPriorityFeePerGas!=='bigint'||tx.maxPriorityFeePerGas>BigInt(review.maxPriorityFeePerGas)||tx.gas>BigInt(review.gasLimit)
    ||receipt.status!=='success'||!same(receipt.transactionHash,transactionHash)||receipt.gasUsed>BigInt(review.gasLimit)
    ||receipt.blockNumber<BigInt(review.startBlock)||!finalized.hash||finalized.number<receipt.blockNumber) throw new Error('Exact finalized Fuel payment not proved');
  const canonical=await chain.getBlock({blockNumber:receipt.blockNumber});
  if (!canonical.hash||canonical.hash!==receipt.blockHash||tx.blockHash!==receipt.blockHash) throw new Error('Fuel receipt is not canonical');
  const debits: Array<{to:string;value:bigint;index:number}> = [];
  for (const log of receipt.logs) if (same(log.address,FUEL_USDC)) {
    let event;try {event=decodeEventLog({abi:erc20Abi,data:log.data,topics:log.topics,strict:true});} catch {continue;}
    if(event.eventName==='Transfer'&&same(event.args.from,review.ownerEoa)) debits.push({to:event.args.to,value:event.args.value,index:log.logIndex});
  }
  if (debits.length!==1||!same(debits[0]!.to,review.merchant)||debits[0]!.value!==BigInt(FUEL_PACK_UNITS)) throw new Error('Exact sole USDC debit not proved');
  const rechecked=await chain.getBlock({blockNumber:receipt.blockNumber});if(rechecked.hash!==receipt.blockHash)throw new Error('Canonical block changed');
  return {chainId:137,transactionHash:transactionHash.toLowerCase(),payer:review.ownerEoa,merchant:review.merchant,amountUnits:FUEL_PACK_UNITS,
    logIndex:debits[0]!.index,blockNumber:String(receipt.blockNumber),blockHash:receipt.blockHash,finalized:true};
}
export async function reconcileFuel(actor: Pick<Actor,'id'>,db:SupabaseClient,id:string) {
  let r=await record(db,actor.id,id);
  if(r.state==='wallet_pending'&&r.transaction_hash){try {
    const evidence=await verifiedFuelEvidence(r.review,r.transaction_hash),saved=await db.rpc('gambo_confirm_fuel',{p_owner:actor.id,p_id:id,p_evidence:evidence});
    if(saved.error||saved.data!==true)throw new Error('Original Fuel credit unconfirmed');r=await record(db,actor.id,id);
  }catch{/* Unknown/reorg/lookup absence never permits another payment. */}}
  return {purchase:view(r)};
}
export async function fuelWrite(actor:Actor,db:SupabaseClient,raw:unknown){
  const input=z.discriminatedUnion('action',[
    z.object({action:z.literal('prepare'),id:z.uuid(),platform:z.literal('web')}).strict(),
    z.object({action:z.enum(['claim','revoke','status']),id:z.uuid()}).strict(),
    z.object({action:z.literal('attach'),id:z.uuid(),transactionHash:hash}).strict(),
  ]).parse(raw);
  if(input.action==='prepare'||input.action==='claim')return prepareFuel();
  await record(db,actor.id,input.id);
  if(input.action==='revoke'){
    const result=await db.rpc('gambo_revoke_fuel',{p_owner:actor.id,p_id:input.id});if(result.error||result.data!==true)throw new ApiError(409,'FUEL_REVOCATION_UNCONFIRMED','Only an unclaimed review can be revoked.');
  }
  if(input.action==='attach'){
    const result=await db.rpc('gambo_attach_fuel_hash',{p_owner:actor.id,p_id:input.id,p_hash:input.transactionHash});if(result.error||result.data!==true)throw new ApiError(409,'FUEL_ORIGINAL_HASH_REQUIRED','Keep the original hash. No replacement payment is authorized.');
  }
  return reconcileFuel(actor,db,input.id);
}
export async function recoverFuelPurchases(db:SupabaseClient){
  const rows=await db.from('gambo_fuel_purchases').select('id,owner_id').eq('state','wallet_pending').not('transaction_hash','is',null).order('created_at').limit(5);
  if(rows.error)throw new Error('Fuel recovery unavailable');for(const row of rows.data??[])await reconcileFuel({id:row.owner_id},db,row.id);return rows.data?.length??0;
}
