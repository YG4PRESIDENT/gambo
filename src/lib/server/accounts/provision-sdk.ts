import 'server-only';
import { createPublicClient, production, SignerType, WalletType, RequestRejectedError, type ServiceClient } from '@polymarket/client';
import { deployDepositWallet, fetchTransaction, isWalletDeployed, prepareGaslessTransaction, updateBalanceAllowance } from '@polymarket/client/actions';
import { builderApiKey } from '@polymarket/client/node';
import { ApiKeyCredsSchema, AssetType } from '@polymarket/bindings/clob';
import { RelayerExecuteResponseSchema } from '@polymarket/bindings/relayer';
import { createPublicClient as createChainClient, http, keccak256, erc20Abi, erc1155Abi, verifyTypedData, decodeFunctionData, decodeEventLog, parseAbi, BaseError, ExecutionRevertedError, type TypedData } from 'viem';
import { polygon } from 'viem/chains';
import { z } from '@gambo/core/validation';
import { SETUP_CONTRACTS, setupApprovalCalls, validateProvisioningChallenge, clobCredentialTypedData, type ProvisioningChallenge, type ProvisioningReview, type SetupApprovalVersion } from '@gambo/core/wallet-provisioning';
import { walletBatchSchema } from '@gambo/core/wallet-actions';
import { deriveDepositWalletCandidates, prepareSDKL2CredentialAuth } from './sdk-setup';
import { nodeBuilderCredentials } from '../trading/node-quotes';
import { createSDKSession, type VenueCredentials } from '../trading/sdk-signing';
import { walletSetupRequirements } from './wallet';
const config=z.object({chainId:z.literal(137),rpc:z.url()}).parse(production);
const chain=()=>{if(new URL(config.rpc).protocol!=='https:')throw new Error('Pinned HTTPS Polygon RPC required.');return createChainClient({chain:polygon,transport:http(config.rpc,{retryCount:0,timeout:8000})});};
const json=(value:unknown)=>JSON.parse(JSON.stringify(value,(_k,v)=>typeof v==='bigint'?v.toString():v));
export type SetupAccount={id:string;ownerEoa:string;depositWallet:string};
export type SetupChainProof={chainId:137;wallet:string;finalized:true;blockNumber:string;blockHash:string;deployed:true;codeHash:string;approvalsVerified?:true;allowanceUnits?:string};
export function setupEnvelope(challenge:ProvisioningChallenge,signature:string){
 const r=challenge.review,b=walletBatchSchema.parse(challenge.typedData);
 return {depositWalletParams:{calls:b.message.calls.map(({data,target,value})=>({data,target,value})),deadline:b.message.deadline,depositWallet:r.depositWallet},from:r.ownerEoa,metadata:`Gambo setup approvals ${r.id}`,nonce:b.message.nonce,signature,to:SETUP_CONTRACTS.factory,type:'WALLET' as const};
}
/** Authenticated builder transport, one ORIGINAL mutation only. No SDK retry,
 * automatic corrected nonce, resigning, unbounded setupTradingApprovals or EOA tx. */
function client(allowed?:{origin:string;path:string;body?:string}){
 let attempted=false;
 return createPublicClient({apiKey:builderApiKey(nodeBuilderCredentials()),fetch:async(input,init)=>{
  const request=new Request(input,init),url=new URL(request.url);
  if(!['GET','HEAD'].includes(request.method)){
   if(!allowed||attempted||request.method!=='POST'||url.origin!==allowed.origin||url.pathname!==allowed.path||url.search||(allowed.body!==undefined&&await request.clone().text()!==allowed.body))throw new Error('Only the original claimed setup request may be submitted once.');
   attempted=true;
  }
  return fetch(new Request(request,{redirect:'error',signal:AbortSignal.timeout(15000)}));
 }});
}
/** Inspected pinned SDK structural boundary for deployment/Batch preparation ONLY.
 * These actions need builder-auth relayer + an owned identity, not L2 credentials.
 * Do not invent credential strings or instantiate an auto-provisioning secure client. */
function setupContext(account:SetupAccount,publicClient:ReturnType<typeof client>){
 const p=publicClient as unknown as {environment:unknown;relayer:ServiceClient;supportsGasless:boolean};
 if(!p.supportsGasless)throw new Error('Accepted builder sponsorship transport is required.');
 const expected=walletSetupRequirements();if(expected.derivation.depositWalletFactory.toLowerCase()!==SETUP_CONTRACTS.factory.toLowerCase())throw new Error('Pinned setup factory changed.');
 return {environment:p.environment,relayer:p.relayer,supportsGasless:p.supportsGasless,account:{signer:account.ownerEoa,wallet:account.depositWallet,walletType:WalletType.DEPOSIT_WALLET,signerType:SignerType.OWNER}} as unknown as Parameters<typeof deployDepositWallet>[0];
}
async function finalizedScope(){
 const rpc=chain();if(await rpc.getChainId()!==137)throw new Error('Setup chain changed.');
 const block=await rpc.getBlock({blockTag:'finalized'});const age=Date.now()-Number(block.timestamp)*1000;
 if(!block.hash||age< -5000||age>120000)throw new Error('Fresh canonical finalized setup scope required.');return {rpc,block};
}
export async function resolveSetupAddress(ownerEoa:string){
 const {rpc,block}=await finalizedScope(),derived=deriveDepositWalletCandidates(ownerEoa);
 const factoryCode=await rpc.getCode({address:SETUP_CONTRACTS.factory,blockNumber:block.number});
 let result:{data?:`0x${string}`};try{result=await rpc.call({to:SETUP_CONTRACTS.factory,data:'0x49493a4d',blockNumber:block.number});}catch(error){
  // Pinned SDK UUPS parity: only an actual EVM revert selects legacy derivation.
  // Timeout/403/malformed RPC evidence never supplies a guessed factory mode.
  if(!(error instanceof BaseError)||!error.walk((cause)=>cause instanceof ExecutionRevertedError))throw error;
  result={data:`0x${'0'.repeat(64)}`};
 }
 if(!factoryCode||factoryCode==='0x'||!result.data||!/^0x[0-9a-fA-F]{64}$/.test(result.data))throw new Error('Actual factory derivation cannot be verified.');
 const beacon=`0x${result.data.slice(-40)}`;
 if(!/^0x0{40}$/i.test(beacon)&&beacon.toLowerCase()!==walletSetupRequirements().derivation.depositWalletBeacon.toLowerCase())throw new Error('Factory beacon changed; no replacement wallet derived.');
 if((await rpc.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Setup derivation block changed.');
 return (/^0x0{40}$/i.test(beacon)?derived.candidates.uups:derived.candidates.beacon).toLowerCase();
}
export async function probeSetupDeployment(account:SetupAccount):Promise<SetupChainProof|null>{
 const {rpc,block}=await finalizedScope();
 const candidates=deriveDepositWalletCandidates(account.ownerEoa).candidates;
 if(!Object.values(candidates).some((v)=>v.toLowerCase()===account.depositWallet.toLowerCase()))throw new Error('Original deterministic owner wallet changed.');
 const code=await rpc.getCode({address:account.depositWallet as `0x${string}`,blockNumber:block.number});
 const deployed=await isWalletDeployed(createPublicClient(),{wallet:account.depositWallet,type:WalletType.DEPOSIT_WALLET},{retries:0,timeout:8000});
 if(!code||code==='0x'||!deployed)return null;
 if((await rpc.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Deployment proof block changed.');
 return {chainId:137,wallet:account.depositWallet.toLowerCase(),finalized:true,blockNumber:block.number.toString(),blockHash:block.hash,deployed:true,codeHash:keccak256(code)};
}
export async function probeSetupApprovals(account:SetupAccount,cap:string,version?:SetupApprovalVersion):Promise<SetupChainProof|null>{
 const proof=await probeSetupDeployment(account);if(!proof)return null;const rpc=chain(),blockNumber=BigInt(proof.blockNumber);
 const calls=setupApprovalCalls(cap,version);
 // Decode our LOCAL call descriptors, not arbitrary response/server/client calldata.
 for(const call of calls){
  if(call.target===SETUP_CONTRACTS.collateral.toLowerCase()){
   const parsed=decodeFunctionData({abi:erc20Abi,data:call.data as `0x${string}`});if(parsed.functionName!=='approve')throw new Error('Unexpected setup ERC20 purpose.');
   const allowance=await rpc.readContract({address:SETUP_CONTRACTS.collateral,abi:erc20Abi,functionName:'allowance',args:[account.depositWallet as `0x${string}`,parsed.args[0]],blockNumber});
   if(allowance!==BigInt(cap))return null; // An old unlimited allowance is not bounded readiness.
  }else{
   const parsed=decodeFunctionData({abi:erc1155Abi,data:call.data as `0x${string}`});if(parsed.functionName!=='setApprovalForAll')throw new Error('Unexpected setup operator purpose.');
   if(!await rpc.readContract({address:call.target as `0x${string}`,abi:erc1155Abi,functionName:'isApprovedForAll',args:[account.depositWallet as `0x${string}`,parsed.args[0]],blockNumber}))return null;
  }
 }
 if((await rpc.getBlock({blockNumber})).hash!==proof.blockHash)throw new Error('Approval proof block changed.');
 return {...proof,approvalsVerified:true,allowanceUnits:cap};
}
export async function prepareSetupChallenge(account:SetupAccount,review:ProvisioningReview):Promise<ProvisioningChallenge>{
 if(review.phase==='DEPLOY')return {review,deploymentEnvelope:{from:review.ownerEoa,to:SETUP_CONTRACTS.factory,type:'WALLET-CREATE',metadata:'Deploy Deposit Wallet'}};
 if(review.phase==='CREDENTIALS'){
  const auth=await prepareSDKL2CredentialAuth(account.ownerEoa,account.depositWallet,review.credentialNonce!);
  // Bind the SDK's original timestamp, never restore a workflow with a fresh one.
  return {review:{...review,credentialTimestamp:auth.timestamp},typedData:auth.typedData};
 }
 if(!await probeSetupDeployment(account))throw new Error('Verified personal deployment required before approvals.');
 return prepareSetupApprovalBatch(account,review);
}
/** SDK preparation only: stops at the first signature request, before all submission/retry loops. */
export async function prepareSetupApprovalBatch(account:SetupAccount,review:ProvisioningReview):Promise<ProvisioningChallenge>{
 if(review.phase!=='APPROVALS')throw new Error('Only bounded approval preparation is supported.');
 const workflow=await prepareGaslessTransaction(setupContext(account,client()),{metadata:`Gambo setup approvals ${review.id}`,calls:review.calls.map((c)=>({to:c.target,value:0n,data:c.data as `0x${string}`}))});
 try{let step=await workflow.next();if(!step.done&&step.value.kind==='requestAddress')step=await workflow.next(account.ownerEoa as never);if(step.done||step.value.kind!=='signGaslessTypedData')throw new Error('Only a personal DepositWallet Batch can approve setup.');
  const challenge={review,typedData:walletBatchSchema.parse(json(step.value.payload))};validateProvisioningChallenge(challenge,review,account.ownerEoa);return challenge;
 }finally{await workflow.return(undefined as never);}
}
export async function verifySetupSignature(challenge:ProvisioningChallenge,signature:string){
 if(challenge.review.phase==='DEPLOY')return false;
 try{validateProvisioningChallenge(challenge,challenge.review,challenge.review.ownerEoa);
  const data=challenge.review.phase==='APPROVALS'?walletBatchSchema.parse(challenge.typedData):clobCredentialTypedData(challenge.review.ownerEoa,challenge.review.credentialNonce!,challenge.review.credentialTimestamp!);
  return await verifyTypedData<TypedData,string>({domain:{name:data.domain.name,version:data.domain.version,chainId:137,...('verifyingContract' in data.domain?{verifyingContract:data.domain.verifyingContract as `0x${string}`}:{})},types:data.types as TypedData,primaryType:data.primaryType,message:data.message,address:challenge.review.ownerEoa as `0x${string}`,signature:signature as `0x${string}`});}catch{return false;}
}
export async function submitSetup(account:SetupAccount,challenge:ProvisioningChallenge,signature?:string){
 if(challenge.review.phase==='DEPLOY'){
  const envelope=challenge.deploymentEnvelope!;return deployDepositWallet(setupContext(account,client({origin:'https://relayer-v2.polymarket.com',path:'/submit',body:JSON.stringify({from:envelope.from,metadata:envelope.metadata,to:envelope.to,type:envelope.type})})));
 }
 if(challenge.review.phase!=='APPROVALS'||!signature)throw new Error('Original signed approval Batch required.');
 const envelope=setupEnvelope(challenge,signature),c=client({origin:'https://relayer-v2.polymarket.com',path:'/submit',body:JSON.stringify(envelope)}) as unknown as {relayer:ServiceClient};
 return c.relayer.post('/submit',{json:envelope,schema:RelayerExecuteResponseSchema,timeout:15000});
}
export async function verifySetupApprovalReceipt(challenge:ProvisioningChallenge,hash:string){
 if(challenge.review.phase!=='APPROVALS')throw new Error('Original approval phase required.');const rpc=chain();
 const receipt=await rpc.getTransactionReceipt({hash:hash as `0x${string}`}),finalized=await rpc.getBlock({blockTag:'finalized'});
 const receiptBlock=await rpc.getBlock({blockNumber:receipt.blockNumber});
 if(receiptBlock.timestamp<BigInt(Math.floor(Date.parse(challenge.review.issuedAt)/1000))||receipt.status!=='success'||receipt.transactionHash.toLowerCase()!==hash.toLowerCase()||finalized.number<receipt.blockNumber||(await rpc.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash)throw new Error('Canonical finalized original approval receipt required.');
 const batch=walletBatchSchema.parse(challenge.typedData);
 const nonce=await rpc.readContract({address:challenge.review.depositWallet as `0x${string}`,abi:parseAbi(['function nonce() view returns (uint256)']),functionName:'nonce',blockNumber:receipt.blockNumber});
 if(nonce!==BigInt(batch.message.nonce)+1n||new Set(receipt.logs.map((l)=>l.logIndex)).size!==receipt.logs.length)throw new Error('Original setup nonce consumption/unique logs unconfirmed.');
 const expected=new Map(challenge.review.calls.map((call)=>[`${call.target.toLowerCase()}:${call.data.toLowerCase()}`,1]));
 for(const log of receipt.logs){
  if(log.removed||log.logIndex===null)throw new Error('Noncanonical approval log.');
  if(log.address.toLowerCase()===SETUP_CONTRACTS.collateral.toLowerCase()){
   let e;try{e=decodeEventLog({abi:erc20Abi,data:log.data,topics:log.topics});}catch{continue;}
   if(e.eventName==='Transfer'&&e.args.from.toLowerCase()===challenge.review.depositWallet.toLowerCase())throw new Error('Setup cannot debit collateral.');
   if(e.eventName==='Approval'&&e.args.owner.toLowerCase()===challenge.review.depositWallet.toLowerCase()){
    const {encodeFunctionData}=await import('viem');const data=encodeFunctionData({abi:erc20Abi,functionName:'approve',args:[e.args.spender,e.args.value]});const key=`${log.address.toLowerCase()}:${data.toLowerCase()}`;
    if(expected.get(key)!==1)throw new Error('Unreviewed/duplicate approval receipt.');expected.delete(key);
   }
  }else if([SETUP_CONTRACTS.ctf.toLowerCase(),SETUP_CONTRACTS.positionManager.toLowerCase()].includes(log.address.toLowerCase())){
   let e;try{e=decodeEventLog({abi:erc1155Abi,data:log.data,topics:log.topics});}catch{continue;}
   if((e.eventName==='TransferSingle'||e.eventName==='TransferBatch')&&e.args.from.toLowerCase()===challenge.review.depositWallet.toLowerCase())throw new Error('Setup cannot move owned positions.');
   if(e.eventName==='ApprovalForAll'&&e.args.account.toLowerCase()===challenge.review.depositWallet.toLowerCase()){
    const {encodeFunctionData}=await import('viem');const data=encodeFunctionData({abi:erc1155Abi,functionName:'setApprovalForAll',args:[e.args.operator,e.args.approved]});const key=`${log.address.toLowerCase()}:${data.toLowerCase()}`;
    if(expected.get(key)!==1)throw new Error('Unreviewed/duplicate position operator receipt.');expected.delete(key);
   }
  }
 }
 if(expected.size)throw new Error('All exact original setup approvals must be confirmed.');
 return {nonceConsumed:true as const,transactionHash:receipt.transactionHash.toLowerCase(),receiptBlockHash:receipt.blockHash,receiptBlockNumber:receipt.blockNumber.toString()};
}
export async function readSetupStatus(providerRef:string){return fetchTransaction(client(),{transactionId:providerRef},{retries:0,timeout:8000});}
/** One original credential POST, or GET-only derivation in recovery. Never rotate/re-sign. */
export async function setupCredentials(challenge:ProvisioningChallenge,signature:string,deriveOnly=false):Promise<VenueCredentials>{
 const r=challenge.review;if(r.phase!=='CREDENTIALS'||r.credentialNonce===null||!r.credentialTimestamp)throw new Error('Original credential-purpose review required.');
 const p=client(deriveOnly?undefined:{origin:'https://clob.polymarket.com',path:'/auth/api-key'}) as unknown as {clob:ServiceClient};
 const headers={POLY_ADDRESS:r.ownerEoa,POLY_SIGNATURE:signature,POLY_TIMESTAMP:r.credentialTimestamp,POLY_NONCE:String(r.credentialNonce)};
 if(!deriveOnly)try{return await p.clob.post('/auth/api-key',{headers,schema:ApiKeyCredsSchema,timeout:8000});}catch(error){if(!(error instanceof RequestRejectedError)||error.status!==400)throw error;}
 return p.clob.get('/auth/derive-api-key',{headers,schema:ApiKeyCredsSchema,retries:0,timeout:8000});
}
export async function refreshSetupBalanceAllowance(account:SetupAccount,credentials:VenueCredentials){
 const session=await createSDKSession(account.ownerEoa,account.depositWallet,credentials,nodeBuilderCredentials(),{readOnly:true});
 // Pinned 0.14.0 exposes the cache refresh as this low-level action.
 // The action performs /balance-allowance/update then /balance-allowance.
 await updateBalanceAllowance(session.client,{assetType:AssetType.COLLATERAL});
 return {l2Authenticated:true as const,balanceAllowanceRefreshed:true as const};
}
