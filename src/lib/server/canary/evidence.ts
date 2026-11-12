import 'server-only';
import {createPublicClient,decodeEventLog,erc1155Abi,erc20Abi,hashTypedData,http,parseAbi,toHex,type Hex} from 'viem';
import {polygon} from 'viem/chains';
import {production} from '@polymarket/client';
import {z} from '@gambo/core/validation';
import {parseUnits} from '@gambo/core/money';
import {signingChallengeSchema,EXCHANGES} from '@gambo/core/signing';
import {walletActionViewSchema} from '@gambo/core/wallet-actions';
import {provisioningChallengeSchema,provisioningViewSchema} from '@gambo/core/wallet-provisioning';
import {sellChallengeSchema} from '@gambo/core/sell-signing';
import {executionOperationSchema} from '@gambo/core/operations';
import {accountingJournalSchema} from '@gambo/core/ledger';
import {inventoryTransfers,INVENTORY_CONTRACTS} from '../../../../packages/core/src/canonical-inventory';
import {type CanaryRun,type CanaryStep} from '../../../../packages/core/src/live-canary';
import {walletSetupRequirements} from '../accounts/wallet';
import {verifySetupSignature,verifySetupApprovalReceipt} from '../accounts/provision-sdk';
import {verifySDKMoneyOutSignature} from '../withdrawals/sdk';
import {verifyWalletActionLogs} from '../withdrawals/receipt';
import {verifyOwnerSignature} from '../trading/sdk-signing';
import {verifySellSignature} from '../exits/sdk';
import {orderFilledAbi} from '../operations/order-receipts';
import {readHistoryPage,readGlobalHistoryStatus} from '../portfolio/history-sdk';
import {coherentIndexedCoverage} from '../../../../packages/core/src/wallet-history';
import {canaryBuyProof,canarySellProof,canaryWithdrawUnits,type CanaryProofPorts} from './runner';
import type {CanaryAPI} from './api';
const obj=(v:unknown)=>z.record(z.string(),z.unknown()).parse(v),same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const hash=z.string().regex(/^0x[\da-f]{64}$/);
// Topic names are decoded through the pinned transfer decoder, not accepted as
// provider-provided balance credit. Only known custody contracts are included.
function positionContract(exchange:string){const version=EXCHANGES[exchange.toLowerCase() as keyof typeof EXCHANGES];if(!version)throw new Error('CANARY_EXCHANGE_UNSUPPORTED');const c=walletSetupRequirements().contracts;return version==='3'?c.positionManager:c.conditionalTokens;}
function digest(data:z.infer<typeof signingChallengeSchema>['typedData']){return hashTypedData({domain:{...data.domain,verifyingContract:data.domain.verifyingContract as Hex},types:{Order:data.types.Order},primaryType:'Order',message:data.message.contents});}
export function createCanaryEvidence(api:CanaryAPI,options:{fetch?:typeof fetch;minimumConfirmations?:number}={}):CanaryProofPorts{
 const config=z.object({chainId:z.literal(137),rpc:z.url()}).parse(production);if(new URL(config.rpc).protocol!=='https:')throw new Error('CANARY_PINNED_RPC_REQUIRED');
 const minimum=z.number().int().min(128).max(1024).parse(options.minimumConfirmations??128);
 const chain=createPublicClient({chain:polygon,transport:http(config.rpc,{retryCount:0,timeout:8000,fetchOptions:{redirect:'error'},fetchFn:options.fetch})});
 async function canonical(tx:string){hash.parse(tx.toLowerCase());if(await chain.getChainId()!==137)throw new Error('CANARY_CHAIN_MISMATCH');const r=await chain.getTransactionReceipt({hash:tx as Hex});
  const [head,block,finalized]=await Promise.all([chain.getBlockNumber({cacheTime:0}),chain.getBlock({blockNumber:r.blockNumber}),chain.getBlock({blockTag:'finalized'})]);
  if(r.status!=='success'||!same(r.transactionHash,tx)||!block.hash||!same(block.hash,r.blockHash)||head<r.blockNumber||head-r.blockNumber+1n<BigInt(minimum)||finalized.number<r.blockNumber)throw new Error('CANARY_CANONICAL_FINALITY_UNCONFIRMED');return r;
 }
 async function balance(run:CanaryRun,exchange:string,id:string){const block=await chain.getBlock({blockTag:'finalized'});if(!block.hash||Date.now()-Number(block.timestamp)*1000>90000||Number(block.timestamp)*1000>Date.now()+5000)throw new Error('CANARY_FRESH_BALANCE_UNCONFIRMED');const n=await chain.readContract({address:positionContract(exchange),abi:erc1155Abi,functionName:'balanceOf',args:[run.manifest.depositWallet as Hex,BigInt(id)],blockNumber:block.number});if((await chain.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('CANARY_BALANCE_REORG');return n;}
 async function inventory(run:CanaryRun,raw:unknown){const op=executionOperationSchema.parse(raw),s=run.originals.find(s=>s.key==='BUY');if(!s)throw new Error('CANARY_BUY_REQUIRED');const c=signingChallengeSchema.parse(s.review);
  const quantity=op.fills.reduce((n,f)=>n+BigInt(f.quantityUnits),0n),cost=op.fills.reduce((n,f)=>n+BigInt(f.principalUnits)+BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits),0n);
  if(op.state!=='filled'||op.id!==s.operationId||op.ownerId!==run.manifest.ownerId||op.walletId!==run.boundWalletId||!op.fills.length||op.fills.some(f=>f.positionId!==c.review.order.tokenId)||cost>BigInt(run.manifest.budgetUnits))throw new Error('CANARY_CONFIRMED_BUY_REQUIRED');
  if(await balance(run,c.typedData.domain.verifyingContract,c.review.order.tokenId)!==quantity)throw new Error('CANARY_EXACT_OWNED_UNITS_UNCONFIRMED');
  let cursor:string|null=null,found=false;for(let i=0;i<5;i++){const page=await readHistoryPage('positions',run.manifest.depositWallet,cursor,options.fetch,AbortSignal.timeout(15000));for(const raw of page.items){const row=obj(raw);if(row.wallet&&typeof row.wallet==='string'&&same(row.wallet,run.manifest.depositWallet)&&row.assetId===c.review.order.tokenId&&typeof row.currentSize==='string'&&parseUnits(row.currentSize)===quantity)found=true;}if(found||page.exhausted)break;if(page.capped||!page.nextCursor)throw new Error('CANARY_DATA_V2_COVERAGE_BOUND');cursor=page.nextCursor;}
  if(!found)throw new Error('CANARY_DATA_V2_POSITION_NOT_YET_OBSERVED');
  const portfolio=obj(await api.request('/api/v1/portfolio?refresh=true')),history=obj(portfolio.history),lots=z.array(z.object({buy_operation:z.string(),quantity_units:z.string().optional(),remaining_units:z.string(),remaining_basis_units:z.string()})).parse(history.originalTrackedLots);
  const owned=lots.filter(l=>l.buy_operation===s.operationId);if(owned.reduce((n,l)=>n+BigInt(l.remaining_units),0n)!==quantity||owned.reduce((n,l)=>n+BigInt(l.remaining_basis_units),0n)!==cost)throw new Error('CANARY_FEE_INCLUSIVE_OPENING_BASIS_UNCONFIRMED');
  return {source:'actual-SDK-Data-API-v2-positions-plus-canonical-contract-balance-and-original-FIFO-lots',tokenId:c.review.order.tokenId,positionContract:positionContract(c.typedData.domain.verifyingContract),ownedUnits:quantity.toString(),feeInclusiveBasisUnits:cost.toString(),wholeWalletHistoryState:history.state??'partial',wholeWalletHistoryComplete:false,wholeWalletCertification:'not-within-this-canary-scope',checkedAt:new Date().toISOString()};
 }
 async function trade(run:CanaryRun,side:'BUY'|'SELL'){
  const buy=canaryBuyProof(run),sell=side==='SELL'?canarySellProof(run):null,c=side==='BUY'?buy.challenge:sell!.challenge,order=c.typedData.message.contents;
  const fills=side==='BUY'?buy.operation.fills:sell!.fills,txs=[...new Set(fills.map(f=>f.transactionHash.toLowerCase()))];if(txs.length>8)throw new Error('CANARY_RECEIPT_PROOF_BOUND');
  const out:Record<string,unknown>[]=[];
  for(const tx of txs){const r=await canonical(tx),relevant=fills.filter(f=>same(f.transactionHash,tx)),expectedHash=digest(c.typedData as z.infer<typeof signingChallengeSchema>['typedData']);let matched=0;
   for(const log of r.logs){if(!same(log.address,c.typedData.domain.verifyingContract))continue;let event;try{event=decodeEventLog({abi:orderFilledAbi,data:log.data,topics:log.topics as [Hex,...Hex[]]});}catch{continue;}if(!same(event.args.orderHash,expectedHash))continue;
    const f=relevant.find(f=>f.id===`137:${tx}:${log.logIndex}`);if(!f||!same(event.args.maker,run.manifest.depositWallet)||event.args.side!==(side==='BUY'?0:1)||event.args.tokenId.toString()!==order.tokenId||!same(event.args.builder,order.builder)||!same(event.args.metadata,order.metadata))throw new Error('CANARY_ORIGINAL_FILL_LOG_MISMATCH');
    const principal='principalUnits'in f?BigInt(f.principalUnits):BigInt(f.grossReceiveUnits),quantity=BigInt(f.quantityUnits),fee=BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits);
    if(event.args.makerAmountFilled!==(side==='BUY'?principal:quantity)||event.args.takerAmountFilled!==(side==='BUY'?quantity:principal)||event.args.fee!==fee||side==='SELL'&&principal-fee!==BigInt((f as {netReceiveUnits:string}).netReceiveUnits))throw new Error('CANARY_FILL_ECONOMICS_MISMATCH');matched++;
   }
   if(matched!==relevant.length)throw new Error('CANARY_CANONICAL_FILL_SET_INCOMPLETE');
   const gross=new Map<string,{incoming:bigint;outgoing:bigint}>();
   for(const log of r.logs){const contract=INVENTORY_CONTRACTS.find(c=>same(c.address,log.address));if(!contract)continue;
    let isTransfer=false;try{const event=decodeEventLog({abi:contract.kind==='erc20'?erc20Abi:erc1155Abi,data:log.data,topics:log.topics as [Hex,...Hex[]]});isTransfer=['Transfer','TransferSingle','TransferBatch'].includes(event.eventName);}catch{/* Non-transfer metadata is not custody evidence. */}
    if(!isTransfer)continue;
    const raw={address:log.address.toLowerCase(),blockNumber:toHex(r.blockNumber),blockHash:r.blockHash.toLowerCase(),transactionHash:tx,transactionIndex:toHex(r.transactionIndex),logIndex:toHex(log.logIndex),removed:false,data:log.data,topics:log.topics};
    for(const t of inventoryTransfers(raw,run.manifest.depositWallet)){const item=gross.get(t.asset)??{incoming:0n,outgoing:0n};if(same(t.to,run.manifest.depositWallet))item.incoming+=BigInt(t.units);if(same(t.from,run.manifest.depositWallet))item.outgoing+=BigInt(t.units);gross.set(t.asset,item);}
   }
   const cash=`erc20:137:${walletSetupRequirements().contracts.collateralToken.toLowerCase()}`,asset=`erc1155:137:${positionContract(c.typedData.domain.verifyingContract).toLowerCase()}:${order.tokenId}`;
   const quantity=relevant.reduce((n,f)=>n+BigInt(f.quantityUnits),0n),cashUnits=relevant.reduce((n,f)=>n+('principalUnits'in f?BigInt(f.principalUnits)+BigInt(f.platformFeeUnits)+BigInt(f.builderFeeUnits):BigInt(f.netReceiveUnits)),0n);
   for(const[key,item]of gross){const expectedIn=key===cash?(side==='SELL'?cashUnits:0n):key===asset?(side==='BUY'?quantity:0n):0n,expectedOut=key===cash?(side==='BUY'?cashUnits:0n):key===asset?(side==='SELL'?quantity:0n):0n;if(item.incoming!==expectedIn||item.outgoing!==expectedOut)throw new Error('CANARY_UNREVIEWED_CUSTODY_MOVEMENT');}
   if(!gross.has(cash)||!gross.has(asset))throw new Error('CANARY_CANONICAL_CUSTODY_EVIDENCE_MISSING');
   const sent=await chain.getTransaction({hash:r.transactionHash});if(same(sent.from,run.manifest.ownerEoa)||same(sent.from,run.manifest.depositWallet))throw new Error('CANARY_CUSTOMER_GAS_DEBIT_UNSUPPORTED');
   const anchor=await chain.getBlock({blockNumber:r.blockNumber});if(anchor.hash!==r.blockHash)throw new Error('CANARY_RECEIPT_REORG');
   if(side==='BUY'&&r.blockNumber>0n){const before=await chain.readContract({address:positionContract(c.typedData.domain.verifyingContract),abi:erc1155Abi,functionName:'balanceOf',args:[run.manifest.depositWallet as Hex,BigInt(order.tokenId)],blockNumber:r.blockNumber-1n});if(before!==0n&&tx===txs[0])throw new Error('CANARY_OPENING_POSITION_NOT_EMPTY');}
   out.push({stage:side,transactionHash:tx,blockNumber:r.blockNumber.toString(),blockHash:r.blockHash,blockTimestampMs:Number(anchor.timestamp)*1000});
  }return out;
 }
 async function walletReceipt(run:CanaryRun,key:'WRAP'|'WITHDRAW'){
  const s=run.originals.find(s=>s.key===key);if(!s?.result)throw new Error('CANARY_WALLET_CONFIRMATION_REQUIRED');const view=walletActionViewSchema.parse(s.result);if(view.state!=='confirmed'||!view.transactionHash||view.id!==s.operationId)throw new Error('CANARY_WALLET_CONFIRMATION_REQUIRED');const c=view.challenge;
  const r=await canonical(view.transactionHash);verifyWalletActionLogs(c,r.logs);const transaction=await chain.getTransaction({hash:r.transactionHash});
  if(same(transaction.from,run.manifest.ownerEoa)||same(transaction.from,run.manifest.depositWallet))throw new Error('CANARY_CUSTOMER_GAS_DEBIT_UNSUPPORTED');
  const nonce=await chain.readContract({address:c.review.depositWallet as Hex,abi:parseAbi(['function nonce() view returns (uint256)']),functionName:'nonce',blockNumber:r.blockNumber});if(nonce!==BigInt(c.review.nonce)+1n)throw new Error('CANARY_ORIGINAL_NONCE_UNCONFIRMED');
  const t=c.review.terms;if(t.kind!=='wrap_collateral_to_pusd'&&t.kind!=='unwrap_collateral_to_usdce')throw new Error('CANARY_EXACT_WALLET_PURPOSE_REQUIRED');
  const spender=t.kind==='wrap_collateral_to_pusd'?t.onramp:t.offramp,allowance=await chain.readContract({address:t.asset as Hex,abi:erc20Abi,functionName:'allowance',args:[c.review.depositWallet as Hex,spender],blockNumber:r.blockNumber});if(allowance!==0n)throw new Error('CANARY_ALLOWANCE_NOT_CLEARED');
  if((await chain.getBlock({blockNumber:r.blockNumber})).hash!==r.blockHash)throw new Error('CANARY_RECEIPT_REORG');return {stage:key,transactionHash:r.transactionHash.toLowerCase(),blockNumber:r.blockNumber.toString(),blockHash:r.blockHash};
 }
 return {
  async assertEmptyPosition(run,raw){const c=signingChallengeSchema.parse(raw);if(await balance(run,c.typedData.domain.verifyingContract,c.review.order.tokenId)!==0n)throw new Error('CANARY_SELECTED_POSITION_MUST_START_EMPTY');},
  inventory,
  async signatureValid(key:CanaryStep,raw,signature){try{if(key==='BUY'){const c=signingChallengeSchema.parse(raw);return verifyOwnerSignature(c.typedData,signature,c.review.ownerEoa);}if(key==='SELL'){const c=sellChallengeSchema.parse(raw);return verifySellSignature(c.typedData,signature,c.ownerEoa);}if(key==='WRAP'||key==='WITHDRAW'){const c=walletActionViewSchema.shape.challenge.parse(raw);return verifySDKMoneyOutSignature(c,signature);}return verifySetupSignature(provisioningChallengeSchema.parse(raw),signature);}catch{return false;}},
  async verify(run){const b=canaryBuyProof(run);if(!run.buyInventoryProof||await balance(run,b.challenge.typedData.domain.verifyingContract,b.challenge.review.order.tokenId)!==0n)throw new Error('CANARY_POSITION_NOT_FULLY_CLOSED');
   const expectedWithdrawal=canaryWithdrawUnits(run),withdraw=walletActionViewSchema.parse(run.originals.find(s=>s.key==='WITHDRAW')!.review).challenge.review.terms;
   if(withdraw.kind!=='unwrap_collateral_to_usdce'||withdraw.amountUnits!==expectedWithdrawal)throw new Error('CANARY_PROCEEDS_CHANGED');
   const setupReceipts:Record<string,unknown>[]=[];for(const s of run.originals.filter(s=>s.key==='DEPLOY'||s.key==='APPROVALS')){if(s.state!=='observed'||!s.result)throw new Error('CANARY_SETUP_CONFIRMATION_UNCONFIRMED');const view=provisioningViewSchema.parse(s.result),op=view.operation;if(!op||op.id!==s.operationId||op.state!=='verified')throw new Error('CANARY_SETUP_CONFIRMATION_UNCONFIRMED');if(op.transactionHash){const r=await canonical(op.transactionHash),tx=await chain.getTransaction({hash:r.transactionHash});if(same(tx.from,run.manifest.ownerEoa)||same(tx.from,run.manifest.depositWallet))throw new Error('CANARY_CUSTOMER_GAS_DEBIT_UNSUPPORTED');if(s.key==='APPROVALS')await verifySetupApprovalReceipt(op.challenge,op.transactionHash);setupReceipts.push({stage:s.key,transactionHash:r.transactionHash.toLowerCase(),blockNumber:r.blockNumber.toString(),blockHash:r.blockHash});}}
   const receipts=[...setupReceipts,await walletReceipt(run,'WRAP'),...await trade(run,'BUY'),...await trade(run,'SELL'),await walletReceipt(run,'WITHDRAW')];
   const sellAnchors=receipts.filter(r=>r.stage==='SELL') as {blockNumber:string;blockHash:string;blockTimestampMs:number}[],latest=sellAnchors.reduce((a,b)=>BigInt(a.blockNumber)>BigInt(b.blockNumber)?a:b);
   const status=await readGlobalHistoryStatus(options.fetch??fetch,AbortSignal.timeout(8000));if(!coherentIndexedCoverage(status,{number:latest.blockNumber,hash:latest.blockHash,timestamp:latest.blockTimestampMs/1000}))throw new Error('CANARY_DATA_V2_INDEXER_NOT_CAUGHT_UP');
   let closed=false,positionCursor:string|null=null;for(let i=0;i<5;i++){const page=await readHistoryPage('closed_positions',run.manifest.depositWallet,positionCursor,options.fetch,AbortSignal.timeout(15000));for(const raw of page.items){const p=obj(raw);if(typeof p.wallet==='string'&&same(p.wallet,run.manifest.depositWallet)&&p.assetId===b.challenge.review.order.tokenId&&typeof p.currentSize==='string'&&parseUnits(p.currentSize)===0n&&typeof p.lastEventAt==='number'&&p.lastEventAt>=latest.blockTimestampMs)closed=true;}if(closed||page.exhausted)break;if(page.capped||!page.nextCursor)throw new Error('CANARY_DATA_V2_COVERAGE_BOUND');positionCursor=page.nextCursor;}if(!closed)throw new Error('CANARY_DATA_V2_CLOSED_POSITION_NOT_YET_OBSERVED');
   const ids=new Set(run.originals.filter(s=>['WRAP','BUY','SELL','WITHDRAW'].includes(s.key)).map(s=>s.operationId)),rows:z.infer<typeof accountingJournalSchema>[]=[];let cursor:string|null=null;
   for(let i=0;i<5;i++){const page=obj(await api.request(`/api/v1/ledger${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`));rows.push(...z.array(accountingJournalSchema).parse(page.journal));const next=page.nextJournalCursor;if(next===null||next===undefined){cursor=null;break;}if(typeof next!=='string'||next===cursor)throw new Error('CANARY_LEDGER_CURSOR_INVALID');cursor=next;}
   if(cursor)throw new Error('CANARY_LEDGER_COVERAGE_BOUND');const scoped=rows.filter(r=>r.owner_id===run.manifest.ownerId&&r.wallet_id===run.boundWalletId&&ids.has(r.source_operation));
   for(const id of ids)if(!scoped.some(r=>r.source_operation===id&&r.phase==='CONFIRMED'&&r.postings.length))throw new Error('CANARY_ORIGINAL_ACCOUNTING_NOT_YET_CONFIRMED');
   const sums=new Map<string,bigint>();for(const row of scoped)for(const p of row.postings){const k=`${p.account}|${p.asset}`;sums.set(k,(sums.get(k)??0n)+BigInt(p.delta));}
   for(const[k,n]of sums)if(/^(user_pusd_available|user_pusd_reserved|user_asset_reserved|user_position_units|user_position_cost_basis)\|/.test(k)&&n!==0n)throw new Error('CANARY_LEDGER_OR_RESERVATION_DISCREPANCY');
   const opening=scoped.filter(r=>r.source_operation===run.originals.find(s=>s.key==='BUY')!.operationId&&r.phase==='CONFIRMED').flatMap(r=>r.postings).filter(p=>p.account==='user_position_cost_basis').reduce((n,p)=>n+BigInt(p.delta),0n);if(opening!==b.debit)throw new Error('CANARY_FEE_INCLUSIVE_BASIS_DISCREPANCY');
   return {proofScope:'live-canonical-operation-scope-not-global-financial-or-jurisdiction-clearance',chainId:137,protocolVersion:run.manifest.protocolVersion,capUnits:run.manifest.budgetUnits,buyDebitUnits:b.debit.toString(),boughtAndSoldUnits:b.units.toString(),withdrawalAsset:run.manifest.outputAsset,withdrawalUnits:expectedWithdrawal,receipts,dataApiV2:{...run.buyInventoryProof,closedPositionReobserved:true,indexedThroughFinalSell:true},balancedOriginalJournal:true,positionClosed:true,orphanReservations:false,wholeWalletHistoryComplete:false,checkedAt:new Date().toISOString()};
  }
 };
}
