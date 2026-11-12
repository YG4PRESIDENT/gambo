import { z } from './validation';
import { encodeFunctionData, erc20Abi, erc1155Abi } from 'viem';
import { addressSchema, signatureSchema } from './signing';
import { positiveUnitsSchema } from './money';
import { walletBatchSchema, walletCallSchema } from './wallet-actions';
import { COLLATERAL_OFFRAMP, POLYGON_COLLATERAL } from './collateral-offramp';
export const SETUP_CONTRACTS = { factory:'0x00000000000Fb5C9ADea0298D729A0CB3823Cc07', ctf:'0x4D97DCd97eC945f40cF65F87097ACe5EA0476045',
  negRiskAdapter:'0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296',
  standardExchange:'0xE111180000d2663C0091e4f400237545B87B996B',negRiskExchange:'0xe2222d279d744050d28e00520010520000310F59',exchangeV3:'0xe3333700cA9d93003F00f0F71f8515005F6c00Aa',
  positionManager:'0x006F54F7f9A22e0000CC2AB60031000000ae9fEF',router:'0x12121212006e4CD160D18e3f00711DA5c3372600',offramp:COLLATERAL_OFFRAMP,collateral:POLYGON_COLLATERAL } as const;
export const provisioningStateSchema=z.enum(['UNPROVISIONED','DEPLOYED','APPROVED','READY']);
export type ProvisioningState=z.infer<typeof provisioningStateSchema>;
export const setupPhaseSchema=z.enum(['DEPLOY','APPROVALS','CREDENTIALS']);
export const setupAllowanceSchema=positiveUnitsSchema.refine((v)=>BigInt(v)<(1n<<256n)-1n,'Unlimited approval is forbidden.');
export const SETUP_ACKNOWLEDGEMENT='I authorize only this personal wallet setup step. Token approvals are capped; the displayed ERC1155 operators can transfer all of my positions in those contracts. No bet, transfer, redemption or wager is authorized.';
// Absence is the immutable historical approval set, never an alias for latest.
export const setupApprovalVersionSchema=z.literal('dual-v2');
export type SetupApprovalVersion=z.infer<typeof setupApprovalVersionSchema>;
export const DUAL_V2_SETUP_ACKNOWLEDGEMENT='I authorize this versioned dual-v2 personal wallet setup step, including finite pUSD approval to the legacy Neg Risk Adapter. Every displayed ERC1155 operator, including that adapter, can transfer ALL of my positions in its displayed token contract, not just this bet or allowance cap. No bet, transfer, redemption or wager is authorized by this setup.';
export function setupApprovalOperators(version?:SetupApprovalVersion){
 const operators:{token:`0x${string}`;operator:`0x${string}`}[]=[{token:SETUP_CONTRACTS.ctf,operator:SETUP_CONTRACTS.standardExchange},{token:SETUP_CONTRACTS.ctf,operator:SETUP_CONTRACTS.negRiskExchange},
  {token:SETUP_CONTRACTS.ctf,operator:SETUP_CONTRACTS.exchangeV3},{token:SETUP_CONTRACTS.positionManager,operator:SETUP_CONTRACTS.exchangeV3},{token:SETUP_CONTRACTS.positionManager,operator:SETUP_CONTRACTS.router}];
 if(version==='dual-v2')operators.push({token:SETUP_CONTRACTS.ctf,operator:SETUP_CONTRACTS.negRiskAdapter});
 return operators;
}
/** Deliberately NOT SDK blanket setup: no max-uint, perps, AutoRedeemer or arbitrary spender. */
export function setupApprovalCalls(raw:string,version?:SetupApprovalVersion){
 const units=BigInt(setupAllowanceSchema.parse(raw));
 const spenders:`0x${string}`[]=[SETUP_CONTRACTS.standardExchange,SETUP_CONTRACTS.negRiskExchange,SETUP_CONTRACTS.exchangeV3,SETUP_CONTRACTS.router,SETUP_CONTRACTS.offramp];
 if(version==='dual-v2')spenders.push(SETUP_CONTRACTS.negRiskAdapter);
 const erc20=spenders.map((spender)=>({target:POLYGON_COLLATERAL.toLowerCase(),value:'0',data:encodeFunctionData({abi:erc20Abi,functionName:'approve',args:[spender,units]})}));
 const operators=setupApprovalOperators(version);
 return [...erc20,...operators.map(({token,operator})=>({target:token.toLowerCase(),value:'0',data:encodeFunctionData({abi:erc1155Abi,functionName:'setApprovalForAll',args:[operator,true]})}))].map((call)=>walletCallSchema.parse(call));
}
export function clobCredentialTypedData(ownerEoa:string,nonce:number,timestamp:string){
 addressSchema.parse(ownerEoa);z.number().int().nonnegative().safe().parse(nonce);z.string().regex(/^\d+$/).parse(timestamp);
 return {domain:{name:'ClobAuthDomain',version:'1',chainId:137},primaryType:'ClobAuth',types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'}],ClobAuth:[{name:'address',type:'address'},{name:'timestamp',type:'string'},{name:'nonce',type:'uint256'},{name:'message',type:'string'}]},message:{address:ownerEoa,timestamp,nonce,message:'This message attests that I control the given wallet'}};
}
export const provisioningReviewSchema=z.object({id:z.uuid(),ownerId:z.uuid(),ownerDid:z.string().regex(/^did:privy:[^\s]+$/),walletId:z.uuid(),ownerEoa:addressSchema,depositWallet:addressSchema,chainId:z.literal(137),
 phase:setupPhaseSchema,allowanceUnits:setupAllowanceSchema,issuedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),sponsorshipApprovalId:z.string().min(1).max(200),assessmentId:z.uuid(),
 approvalVersion:setupApprovalVersionSchema.optional(),acknowledgement:z.enum([SETUP_ACKNOWLEDGEMENT,DUAL_V2_SETUP_ACKNOWLEDGEMENT]),calls:z.array(walletCallSchema).max(16),credentialNonce:z.number().int().nonnegative().safe().nullable(),credentialTimestamp:z.string().regex(/^\d+$/).nullable()}).strict().refine(r=>r.acknowledgement===(r.approvalVersion==='dual-v2'?DUAL_V2_SETUP_ACKNOWLEDGEMENT:SETUP_ACKNOWLEDGEMENT),'Acknowledgement must match the original approval version.');
export type ProvisioningReview=z.infer<typeof provisioningReviewSchema>;
export const provisioningChallengeSchema=z.object({review:provisioningReviewSchema,typedData:z.unknown().optional(),deploymentEnvelope:z.object({from:addressSchema,to:addressSchema,type:z.literal('WALLET-CREATE'),metadata:z.literal('Deploy Deposit Wallet')}).strict().optional()}).strict();
export type ProvisioningChallenge=z.infer<typeof provisioningChallengeSchema>;
function canonical(value:unknown):string { const normalize=(v:unknown):unknown=>Array.isArray(v)?v.map(normalize):v!==null&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,normalize(x)])):v;return JSON.stringify(normalize(value)); }
export function validateProvisioningChallenge(raw:unknown,approved:ProvisioningReview,ownerEoa:string,now=Date.now()){
 const challenge=provisioningChallengeSchema.parse(raw),r=challenge.review;
 if(JSON.stringify(r)!==JSON.stringify(provisioningReviewSchema.parse(approved))||r.ownerEoa.toLowerCase()!==ownerEoa.toLowerCase()||Date.parse(r.issuedAt)>now||Date.parse(r.expiresAt)<=now||Date.parse(r.expiresAt)>now+300000)throw new Error('Original wallet setup review, owner or expiry changed.');
 if(r.phase==='DEPLOY'){
  const p=challenge.deploymentEnvelope;if(challenge.typedData||r.calls.length||!p||p.from.toLowerCase()!==r.ownerEoa.toLowerCase()||p.to.toLowerCase()!==SETUP_CONTRACTS.factory.toLowerCase())throw new Error('Deployment cannot spend or sign arbitrary data.');
 }else if(r.phase==='APPROVALS'){
  const batch=walletBatchSchema.parse(challenge.typedData),expected=setupApprovalCalls(r.allowanceUnits,r.approvalVersion);
  if(challenge.deploymentEnvelope||JSON.stringify(r.calls)!==JSON.stringify(expected)||JSON.stringify(batch.message.calls)!==JSON.stringify(expected)||batch.domain.verifyingContract.toLowerCase()!==r.depositWallet.toLowerCase()||batch.message.wallet.toLowerCase()!==r.depositWallet.toLowerCase()||BigInt(batch.message.deadline)*1000n<=BigInt(now)||BigInt(batch.message.deadline)*1000n>BigInt(now+660000))throw new Error('Only exact reviewed bounded setup approvals are allowed.');
 }else{
  if(challenge.deploymentEnvelope||r.calls.length||r.credentialNonce===null||!r.credentialTimestamp||canonical(challenge.typedData)!==canonical(clobCredentialTypedData(r.ownerEoa,r.credentialNonce,r.credentialTimestamp)))throw new Error('Only the original credential-purpose auth message is allowed.');
 }
 return challenge;
}
export async function requestProvisioningSignature(raw:ProvisioningChallenge,review:ProvisioningReview,ownerEoa:string,request:(input:{method:'eth_signTypedData_v4';params:[string,string]})=>Promise<unknown>){
 const value=validateProvisioningChallenge(raw,review,ownerEoa);if(value.review.phase==='DEPLOY')throw new Error('Deployment uses explicit authenticated review, not arbitrary wallet signing.');
 return signatureSchema.parse(await request({method:'eth_signTypedData_v4',params:[ownerEoa,JSON.stringify(value.typedData)]}));
}
export const provisioningViewSchema=z.object({walletId:z.uuid(),state:provisioningStateSchema,allowanceUnits:setupAllowanceSchema,operation:z.object({id:z.uuid(),state:z.enum(['awaiting_authorization','submitting','submitted','unknown','verified','revoked']),challenge:provisioningChallengeSchema,providerRef:z.string().nullable(),transactionHash:z.string().nullable(),mayResubmit:z.literal(false)}).strict().nullable(),setupVerifiedAt:z.string().nullable(),financialAuthorization:z.literal(false)}).strict();
export type ProvisioningView=z.infer<typeof provisioningViewSchema>;
