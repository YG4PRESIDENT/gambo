import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { executionEnvironment } from '@gambo/core/execution-env';
import { addressSchema, signatureSchema } from '@gambo/core/signing';
import { provisioningChallengeSchema, provisioningReviewSchema, provisioningViewSchema, setupAllowanceSchema, setupApprovalCalls, SETUP_ACKNOWLEDGEMENT, DUAL_V2_SETUP_ACKNOWLEDGEMENT, validateProvisioningChallenge, type SetupApprovalVersion, type ProvisioningView } from '@gambo/core/wallet-provisioning';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
import { assessWalletSetup } from './provision-policy';
import { deriveDepositWalletCandidates } from './sdk-setup';
import { encryptL2Credentials, decryptL2Credentials, encryptProvisionAuth, decryptProvisionAuth } from './credentials';
import * as sdk from './provision-sdk';
const prepare=z.object({action:z.literal('prepare'),ownerEoa:addressSchema,allowanceUnits:setupAllowanceSchema,idempotencyKey:z.uuid(),renewApprovals:z.boolean().optional()}).strict();
export const provisioningRequestSchema=z.union([prepare,
 z.object({action:z.literal('execute'),operationId:z.uuid(),confirmSetup:z.literal(true),acknowledgement:z.enum([SETUP_ACKNOWLEDGEMENT,DUAL_V2_SETUP_ACKNOWLEDGEMENT]),signature:signatureSchema.optional()}).strict(),
 z.object({action:z.enum(['status','reconcile']),operationId:z.uuid()}).strict(),
 z.object({action:z.literal('revoke'),operationId:z.uuid(),confirmRevokeUnused:z.literal(true)}).strict()]);
const stepSchema=z.object({id:z.uuid(),owner_id:z.uuid(),wallet_id:z.uuid(),state:z.enum(['awaiting_authorization','submitting','submitted','unknown','verified','revoked']),payload:provisioningChallengeSchema,provider_ref:z.string().nullable(),transaction_hash:z.string().nullable(),auth_ciphertext:z.string().nullable()});
type Step=z.infer<typeof stepSchema>;
export function createWalletProvisioning(actor:Actor,db:SupabaseClient,options:{driver?:typeof sdk;assess?:typeof assessWalletSetup;now?:()=>number}={}){
 const driver=options.driver??sdk,assess=options.assess??assessWalletSetup,clock=options.now??Date.now;
 const failed=()=>new ApiError(503,'WALLET_PROVISION_STORAGE_UNAVAILABLE','Keep the original setup identity. No replacement wallet, signature or request may be created automatically.');
 async function account(id:string){const r=await db.from('gambo_wallets').select('id,owner_eoa,deposit_address,venue_credentials_ciphertext').eq('id',id).eq('owner_id',actor.id).eq('chain_id',137).eq('signature_type',3).single();if(r.error||!r.data)throw failed();
  const link=await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id',actor.id).eq('owner_eoa',r.data.owner_eoa).maybeSingle();if(link.error||!link.data)throw new ApiError(403,'WALLET_OWNERSHIP_REQUIRED','Recover the original verified personal signing wallet.');
  return {id:r.data.id,ownerEoa:r.data.owner_eoa,depositWallet:r.data.deposit_address,ciphertext:r.data.venue_credentials_ciphertext as string|null};}
 async function step(id:string){const r=await db.from('gambo_wallet_provision_steps').select('*').eq('id',id).eq('owner_id',actor.id).maybeSingle();if(r.error)throw failed();if(!r.data)throw new ApiError(404,'WALLET_SETUP_NOT_FOUND','Original setup step not found.');const s=stepSchema.parse(r.data);
  if(s.payload.review.ownerId!==actor.id||s.payload.review.ownerDid!==actor.did||s.payload.review.id!==s.id||s.payload.review.walletId!==s.wallet_id)throw new ApiError(403,'WALLET_OWNER_MISMATCH','Original provisioning identity changed.');return s;}
 async function view(walletId:string,operation:Step|null):Promise<ProvisioningView>{
  const r=await db.from('gambo_wallet_provisioning').select('state,verified_at,owner_did,allowance_units').eq('wallet_id',walletId).eq('owner_id',actor.id).single();if(r.error||!r.data||r.data.owner_did!==actor.did)throw failed();
  return provisioningViewSchema.parse({walletId,state:r.data.state,allowanceUnits:r.data.allowance_units,operation:operation?{id:operation.id,state:operation.state,challenge:operation.payload,providerRef:operation.provider_ref,transactionHash:operation.transaction_hash,mayResubmit:false}:null,setupVerifiedAt:r.data.verified_at,financialAuthorization:false});
 }
 async function recorded(s:Step,state:'submitted'|'unknown',provider:string|null,hash:string|null){const r=await db.rpc('gambo_record_provision_submission',{p_id:s.id,p_owner:actor.id,p_provider:provider,p_hash:hash,p_unknown:state==='unknown'});if(r.error||r.data!==true)throw failed();}
 async function complete(s:Step,evidence:unknown){const r=await db.rpc('gambo_complete_provision_step',{p_id:s.id,p_owner:actor.id,p_evidence:evidence});if(r.error||r.data!==true)throw failed();}
 async function credentials(s:Step,a:Awaited<ReturnType<typeof account>>,signature:string,deriveOnly:boolean){
  const binding={ownerId:actor.id,walletId:a.id};let ciphertext=a.ciphertext;
  if(!ciphertext){const value=await driver.setupCredentials(s.payload,signature,deriveOnly),encrypted=encryptL2Credentials(value,binding);
   const r=await db.rpc('gambo_store_provision_credentials',{p_id:s.id,p_owner:actor.id,p_ciphertext:encrypted});if(r.error||typeof r.data!=='string')throw failed();ciphertext=r.data;}
  const value=decryptL2Credentials(ciphertext,binding),cache=await driver.refreshSetupBalanceAllowance(a,value),proof=await driver.probeSetupApprovals(a,s.payload.review.allowanceUnits,s.payload.review.approvalVersion);
  if(!proof)throw new ApiError(409,'WALLET_SETUP_APPROVALS_UNCONFIRMED','Original bounded allowances/operators are not currently verified. No new approval or credential attempt was made.');
  await complete(s,{...proof,...cache});
 }
 async function reconcile(s:Step){
  if(!['submitting','submitted','unknown'].includes(s.state))return view(s.wallet_id,s);
  const a=await account(s.wallet_id);
  if(s.payload.review.phase==='CREDENTIALS'){
   if(!s.auth_ciphertext)throw failed();const signature=decryptProvisionAuth(s.auth_ciphertext,{ownerId:actor.id,walletId:a.id},s.id);
   await credentials(s,a,signature,true); // Only the original GET derivation/cache read, never another key POST/signature.
  }else if(s.payload.review.phase==='DEPLOY'){
   const proof=await driver.probeSetupDeployment(a);if(proof)await complete(s,proof); // Deterministic account creation has no transferable monetary authorization.
  }else if(s.provider_ref){
   const status=await driver.readSetupStatus(s.provider_ref);
   if(status.transactionId!==s.provider_ref||(s.transaction_hash&&status.transactionHash&&s.transaction_hash.toLowerCase()!==status.transactionHash.toLowerCase()))throw new ApiError(409,'WALLET_SETUP_PROVIDER_CHANGED','Only the original provisioning provider/transaction may be reconciled.');
   await recorded(s,['STATE_NEW','STATE_EXECUTED','STATE_MINED','STATE_CONFIRMED'].includes(status.state)?'submitted':'unknown',s.provider_ref,status.transactionHash);
   if(status.state==='STATE_CONFIRMED'&&status.transactionHash){
    const receipt=await driver.verifySetupApprovalReceipt(s.payload,status.transactionHash),proof=await driver.probeSetupApprovals(a,s.payload.review.allowanceUnits,s.payload.review.approvalVersion);if(proof)await complete(s,{...proof,...receipt});
   }
  }
  // A lost approval acknowledgement with no original provider reference stays
  // unknown. Matching current allowances cannot prove its signed nonce consumed.
  return view(s.wallet_id,await step(s.id));
 }
 return {async act(raw:unknown):Promise<ProvisioningView>{
  if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Use the isolated Sandbox wallet.');
  const input=provisioningRequestSchema.parse(raw);
  if(input.action!=='prepare'){
   let s=await step(input.operationId);
   if(input.action==='status')return view(s.wallet_id,s);
   if(input.action==='revoke'){const r=await db.rpc('gambo_revoke_provision_step',{p_id:s.id,p_owner:actor.id});if(r.error||r.data!==true)throw new ApiError(409,'WALLET_SETUP_ALREADY_CLAIMED','Original setup may exist. Revocation is not on-chain signature invalidation.');return view(s.wallet_id,await step(s.id));}
   if(input.action==='reconcile')return reconcile(s);
   if(input.action!=='execute')throw new ApiError(400,'WALLET_SETUP_ACTION_INVALID','Choose one exact setup action.');
   if(s.state!=='awaiting_authorization')return view(s.wallet_id,s); // no replacement/replay, including rejected/unknown signing RPCs
   const a=await account(s.wallet_id),r=s.payload.review;
   if(a.ownerEoa.toLowerCase()!==r.ownerEoa.toLowerCase()||a.depositWallet.toLowerCase()!==r.depositWallet.toLowerCase())throw new ApiError(403,'WALLET_OWNER_MISMATCH','Recover the exact original personal wallet.');
   validateProvisioningChallenge(s.payload,r,a.ownerEoa,clock());
   if(input.acknowledgement!==r.acknowledgement)throw new ApiError(409,'WALLET_SETUP_ACKNOWLEDGEMENT_CHANGED','Acknowledge the exact original versioned setup terms.');
   const policy=await assess(db,actor,a,r.phase,r.allowanceUnits,r.approvalVersion);
   if(policy.sponsorshipApprovalId!==r.sponsorshipApprovalId)throw new ApiError(409,'SPONSORSHIP_TERMS_CHANGED','Review current independent sponsorship before a new setup action.');
   const signature='signature' in input?input.signature:undefined;
   if(r.phase!=='DEPLOY'&&(!signature||!await driver.verifySetupSignature(s.payload,signature)))throw new ApiError(403,'WALLET_SETUP_SIGNATURE_INVALID','The exact personal setup-purpose signature is required.');
   const existingDeployment=r.phase==='DEPLOY'?await driver.probeSetupDeployment(a):null;
   const authCipher=r.phase==='CREDENTIALS'?encryptProvisionAuth(signature!,{ownerId:actor.id,walletId:a.id},s.id):null;
   const claim=await db.rpc('gambo_claim_provision_step',{p_id:s.id,p_owner:actor.id,p_auth_ciphertext:authCipher});if(claim.error)throw failed();if(claim.data!==true)return view(a.id,await step(s.id));
   s=await step(s.id);
   try{
    if(r.phase==='CREDENTIALS'){await credentials(s,a,signature!,false);return view(a.id,await step(s.id));}
    if(r.phase==='DEPLOY'&&existingDeployment){await complete(s,existingDeployment);return view(a.id,await step(s.id));}
    const result=await driver.submitSetup(a,s.payload,signature);await recorded(s,'submitted',String(result.transactionId),result.transactionHash??null);
   }catch{await recorded(s,'unknown',s.provider_ref,s.transaction_hash);}
   return view(a.id,await step(s.id));
  }
  const ownerEoa=input.ownerEoa.toLowerCase(),prior=await db.from('gambo_wallet_provision_steps').select('id,payload').eq('owner_id',actor.id).eq('idempotency_key',input.idempotencyKey).maybeSingle();
  if(prior.error)throw failed();if(prior.data){const r=provisioningChallengeSchema.parse(prior.data.payload).review;if(r.ownerEoa.toLowerCase()!==ownerEoa||r.allowanceUnits!==input.allowanceUnits)throw new ApiError(409,'WALLET_SETUP_IDEMPOTENCY_CONFLICT','Original owner or allowance differs.');const s=await step(prior.data.id);return view(s.wallet_id,s);}
  const existing=await db.from('gambo_wallets').select('id,deposit_address').eq('owner_id',actor.id).eq('owner_eoa',ownerEoa).eq('chain_id',137).maybeSingle();if(existing.error)throw failed();
  const deposit=existing.data?.deposit_address??await driver.resolveSetupAddress(ownerEoa);
  if(!Object.values(deriveDepositWalletCandidates(ownerEoa).candidates).some((v)=>v.toLowerCase()===deposit.toLowerCase()))throw new ApiError(409,'WALLET_DERIVATION_CHANGED','Existing wallet must be recovered, not replaced.');
  const started=await db.rpc('gambo_begin_wallet_provision',{p_owner:actor.id,p_did:actor.did,p_eoa:ownerEoa,p_wallet:existing.data?.id??randomUUID(),p_deposit:deposit.toLowerCase(),p_cap:input.allowanceUnits,p_renew:input.renewApprovals===true});if(started.error||typeof started.data!=='string')throw failed();
  const a=await account(started.data),current=await view(a.id,null);if(current.state==='READY')return current;
  const phase=current.state==='UNPROVISIONED'?'DEPLOY':current.state==='DEPLOYED'?'APPROVALS':'CREDENTIALS';
  const active=await db.from('gambo_wallet_provision_steps').select('id').eq('wallet_id',a.id).eq('owner_id',actor.id).eq('phase',phase).not('state','in','(revoked,verified)').maybeSingle();if(active.error)throw failed();if(active.data)return view(a.id,await step(active.data.id));
  let approvalVersion:SetupApprovalVersion|undefined='dual-v2';
  if(phase==='CREDENTIALS'){
   // Verify the approval set actually reviewed, never global-latest operators.
   const previous=await db.from('gambo_wallet_provision_steps').select('payload').eq('wallet_id',a.id).eq('owner_id',actor.id).eq('phase','APPROVALS').eq('state','verified').order('created_at',{ascending:false}).limit(1).maybeSingle();
   if(previous.error||!previous.data)throw failed();
   approvalVersion=provisioningChallengeSchema.parse(previous.data.payload).review.approvalVersion;
  }
  const policy=await assess(db,actor,a,phase,input.allowanceUnits,approvalVersion),now=clock(),id=randomUUID();
  const review=provisioningReviewSchema.parse({id,ownerId:actor.id,ownerDid:actor.did,walletId:a.id,ownerEoa:a.ownerEoa,depositWallet:a.depositWallet,chainId:137,phase,allowanceUnits:input.allowanceUnits,
   issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+120000).toISOString(),sponsorshipApprovalId:policy.sponsorshipApprovalId,assessmentId:policy.id,...(approvalVersion?{approvalVersion}:{}),acknowledgement:approvalVersion==='dual-v2'?DUAL_V2_SETUP_ACKNOWLEDGEMENT:SETUP_ACKNOWLEDGEMENT,calls:phase==='APPROVALS'?setupApprovalCalls(input.allowanceUnits,approvalVersion):[],credentialNonce:phase==='CREDENTIALS'?0:null,credentialTimestamp:null});
  const challenge=await driver.prepareSetupChallenge(a,review);validateProvisioningChallenge(challenge,challenge.review,a.ownerEoa,now);
  const saved=await db.rpc('gambo_store_provision_step',{p_owner:actor.id,p_id:id,p_key:input.idempotencyKey,p_payload:challenge});if(saved.error||!saved.data)throw failed();const stored=stepSchema.parse(saved.data);return view(a.id,await step(stored.id));
 }};
}
/** Bounded durable recovery reads ORIGINAL steps only. No prepare, deployment,
 * approval signing/submission, new auth nonce or credential-creation POST. */
export async function recoverWalletProvisioning(db:SupabaseClient){
 const r=await db.rpc('gambo_lease_provision_recovery',{p_limit:5});if(r.error)throw new Error('Setup recovery leases unavailable.');
 const jobs=z.array(z.object({operation_id:z.uuid(),owner_id:z.uuid(),lease:z.uuid()})).max(5).parse(r.data??[]);
 for(const job of jobs){try{const user=await db.from('gambo_users').select('privy_did').eq('id',job.owner_id).single();if(user.error||!user.data)throw new Error('Original setup owner unavailable.');
  await createWalletProvisioning({id:job.owner_id,did:user.data.privy_did},db).act({action:'reconcile',operationId:job.operation_id});
 }catch{/* Original unknown stays blocked; never replay a setup/signature or money action. */}
 const done=await db.rpc('gambo_finish_provision_recovery',{p_id:job.operation_id,p_owner:job.owner_id,p_lease:job.lease});if(done.error||done.data!==true)throw new Error('Original setup recovery finish unconfirmed.');}
 return jobs.length;
}
