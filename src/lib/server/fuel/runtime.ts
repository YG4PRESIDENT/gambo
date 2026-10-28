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
const storedSchema = z.object({ id: z.uuid(), owner_id: z.uuid(), review: fuelReviewSchema,
  state: z.enum(['prepared','wallet_pending','confirmed','failed','revoked']), transaction_hash: hash.nullable() });
export function fuelCheckoutConfiguration(env: Readonly<Record<string,string|undefined>> = process.env) {
  const merchant = z.string().regex(/^0x[0-9a-fA-F]{40}$/).refine((v) => !/^0x0{40}$/i.test(v)).safeParse(env.FUEL_MERCHANT_ADDRESS);
  return { enabled: executionEnvironment(env) === 'live' && env.GAMBO_FUEL_ENABLED === 'true' && merchant.success && !!env.FUEL_WEB_CHECKOUT_APPROVAL_REF && liveAiConfiguration(env).enabled,
    merchant: merchant.success ? merchant.data : null, approvalRef: env.FUEL_WEB_CHECKOUT_APPROVAL_REF,
    nativeApproved: false as const, applePayApproved: false as const, asset: FUEL_USDC, credits: FUEL_PACK_CREDITS };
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
  const [user, pending, receipts, actions] = await Promise.all([
    db.from('gambo_users').select('fuel_balance').eq('id',actor.id).single(),
    db.from('gambo_fuel_purchases').select('*').eq('owner_id',actor.id).in('state',['prepared','wallet_pending']).limit(1),
    db.from('gambo_fuel_receipts').select('purchase_id,transaction_hash,created_at').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(20),
    db.from('gambo_fuel_actions').select('id,result').eq('owner_id',actor.id).order('created_at',{ascending:false}).limit(20),
  ]);
  if (user.error || pending.error || receipts.error || actions.error) throw new ApiError(503,'FUEL_STORAGE_UNAVAILABLE','Fuel storage is unavailable.');
  return { balance: z.number().int().nonnegative().parse(user.data.fuel_balance), purchase: pending.data?.[0] ? view(storedSchema.parse(pending.data[0])) : null,
    receipts: receipts.data, actions: actions.data?.map((v)=>v.result) ?? [], checkout: { ...fuelCheckoutConfiguration(), merchant: fuelCheckoutConfiguration().merchant } };
}
export async function prepareFuel(actor: Actor, db: SupabaseClient, raw: unknown) {
  const input = z.object({ id: z.uuid(), platform: z.literal('web') }).strict().parse(raw), config = fuelCheckoutConfiguration();
  if (!config.enabled || !config.merchant || !config.approvalRef) throw new ApiError(503,'FUEL_CHECKOUT_NOT_READY','Approved web USDC checkout is not configured. Native/store and Apple Pay billing are separate.');
  const existing = await db.from('gambo_fuel_purchases').select('*').eq('owner_id',actor.id).eq('id',input.id).maybeSingle();
  if (existing.error) throw new ApiError(503,'FUEL_STORAGE_UNAVAILABLE','Read the original purchase before continuing.');
  if (existing.data) return { purchase: view(storedSchema.parse(existing.data)) };
  const links = await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id',actor.id).single();
  if (links.error || !links.data) throw new ApiError(409,'FUEL_OWNER_REQUIRED','Verify the existing personal wallet before paying for Fuel.');
  const owner = z.string().regex(/^0x[0-9a-f]{40}$/).parse(links.data.owner_eoa) as `0x${string}`, chain = client();
  if (await chain.getChainId() !== 137) throw new Error('Fuel chain mismatch');
  const block = await chain.getBlock(), age = Date.now()-Number(block.timestamp)*1000;
  if (!block.hash || age < -5000 || age > 30000 || block.baseFeePerGas === null) throw new ApiError(503,'FUEL_CHAIN_UNAVAILABLE','Fresh Polygon fee evidence is unavailable.');
  const [balance, cash, decimals, nonce, pending, gas, canonical] = await Promise.all([
    chain.readContract({address:FUEL_USDC,abi:erc20Abi,functionName:'balanceOf',args:[owner],blockNumber:block.number}), chain.getBalance({address:owner,blockNumber:block.number}),
    chain.readContract({address:FUEL_USDC,abi:erc20Abi,functionName:'decimals',blockNumber:block.number}),
    chain.getTransactionCount({address:owner,blockTag:'latest'}),chain.getTransactionCount({address:owner,blockTag:'pending'}),
    chain.estimateContractGas({address:FUEL_USDC,abi:erc20Abi,functionName:'transfer',args:[config.merchant as `0x${string}`,BigInt(FUEL_PACK_UNITS)],account:owner}),chain.getBlock({blockNumber:block.number}),
  ]);
  const priority=2000000000n, maxFee=block.baseFeePerGas*2n+priority, gasLimit=gas*12n/10n+1000n;
  if (nonce!==pending) throw new ApiError(409,'FUEL_WALLET_PENDING','Reconcile the existing wallet transaction first.');
  if (decimals!==6 || balance<BigInt(FUEL_PACK_UNITS) || cash<gasLimit*maxFee) throw new ApiError(409,'FUEL_USDC_REQUIRED','Fuel requires 4.99 native USDC and bounded Polygon gas in your personal EOA, not wagering collateral. No funding callback authorizes this purchase.');
  if (canonical.hash!==block.hash) throw new ApiError(503,'FUEL_CHAIN_UNAVAILABLE','The original block changed.');
  const review=fuelReviewSchema.parse({id:input.id,ownerId:actor.id,ownerDid:actor.did,ownerEoa:owner,merchant:config.merchant,chainId:137,asset:FUEL_USDC,
    amountUnits:FUEL_PACK_UNITS,credits:FUEL_PACK_CREDITS,nonce:String(nonce),gasLimit:String(gasLimit),maxFeePerGas:String(maxFee),maxPriorityFeePerGas:String(priority),
    startBlock:String(block.number),issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+120000).toISOString(),checkoutApprovalRef:config.approvalRef});
  const stored=await db.rpc('gambo_prepare_fuel',{p_owner:actor.id,p_review:review});
  if (stored.error) throw new ApiError(409,'FUEL_PURCHASE_CONFLICT','Read your original pending Fuel purchase. No replacement payment is authorized.');
  return {purchase:view(storedSchema.parse(stored.data))};
}
/** Independently checks original transaction and canonical FINALIZED receipt. No inferred credit. */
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
  if(r.state==='wallet_pending'&&r.transaction_hash){
    try {
      const evidence=await verifiedFuelEvidence(r.review,r.transaction_hash);
      const saved=await db.rpc('gambo_confirm_fuel',{p_owner:actor.id,p_id:id,p_evidence:evidence});
      if(saved.error||saved.data!==true)throw new Error('Original Fuel credit unconfirmed');
      r=await record(db,actor.id,id);
    }catch{/* Pending/unknown/reorg/reverted/lookup absence NEVER permit another payment or balance credit. */}
  }
  return {purchase:view(r)};
}
export async function fuelWrite(actor:Actor,db:SupabaseClient,raw:unknown){
  const input=z.discriminatedUnion('action',[
    z.object({action:z.literal('prepare'),id:z.uuid(),platform:z.literal('web')}).strict(),
    z.object({action:z.enum(['claim','revoke','status']),id:z.uuid()}).strict(),
    z.object({action:z.literal('attach'),id:z.uuid(),transactionHash:hash}).strict(),
  ]).parse(raw);
  if(input.action==='prepare')return prepareFuel(actor,db,{id:input.id,platform:input.platform});
  const original=await record(db,actor.id,input.id);
  if(input.action==='claim'){
    const config=fuelCheckoutConfiguration();
    if(!config.enabled||!config.merchant||!same(config.merchant,original.review.merchant)||config.approvalRef!==original.review.checkoutApprovalRef)throw new ApiError(503,'FUEL_CHECKOUT_NOT_READY','Fuel checkout changed or is disabled. Original status remains readable.');
    const result=await db.rpc('gambo_claim_fuel',{p_owner:actor.id,p_id:input.id});
    if(result.error||result.data!==true)throw new ApiError(409,'FUEL_ALREADY_CLAIMED','Original payment attempt cannot be repeated. Read its status.');
    return {purchase:{...view(original),state:'wallet_pending' as const},firstClaim:true};
  }
  if(input.action==='revoke'){
    const result=await db.rpc('gambo_revoke_fuel',{p_owner:actor.id,p_id:input.id});
    if(result.error||result.data!==true)throw new ApiError(409,'FUEL_REVOCATION_UNCONFIRMED','Only an unclaimed review can be revoked.');
  }
  if(input.action==='attach'){
    const result=await db.rpc('gambo_attach_fuel_hash',{p_owner:actor.id,p_id:input.id,p_hash:input.transactionHash});
    if(result.error||result.data!==true)throw new ApiError(409,'FUEL_ORIGINAL_HASH_REQUIRED','Keep the original wallet transaction hash. No replacement payment is authorized.');
  }
  return reconcileFuel(actor,db,input.id);
}
export async function recoverFuelPurchases(db:SupabaseClient){
  const rows=await db.from('gambo_fuel_purchases').select('id,owner_id').eq('state','wallet_pending').not('transaction_hash','is',null).order('created_at').limit(5);
  if(rows.error)throw new Error('Fuel recovery unavailable');
  for(const row of rows.data??[])await reconcileFuel({id:row.owner_id},db,row.id);
  return rows.data?.length??0;
}
