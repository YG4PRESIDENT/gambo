import 'server-only';
import {decodeEventLog,erc1155Abi,erc20Abi,parseAbi} from 'viem';
import {production} from '@polymarket/client';
import {z} from '@gambo/core/validation';
import {unitsSchema} from '@gambo/core/money';
import type {WalletActionChallenge} from '@gambo/core/wallet-actions';
import {historyEvent,type HistoryLog,type HistoryReceiptInput} from './history-receipts';
import {walletSetupRequirements} from '../accounts/wallet';

// First-party BaseModule.sol and CombinatorialModule.sol, not Router's
// context-only RouterPositionRedeemed (which carries no payout amount).
export const positionRedeemedAbi=parseAbi(['event PositionRedeemed(address indexed initiator,uint256 indexed positionId,address indexed recipient,uint256 amount,uint256 payout)']);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const zero=(a:string)=>/^0x0{40}$/i.test(a);
function redemptionModules(){const pinned=(expected:string)=>z.string().transform(v=>v.toLowerCase()).refine(v=>v===expected.toLowerCase(),'Pinned redemption module changed.');return z.object({contracts:z.object({binaryModule:pinned('0x1000008dD9001B968442c1000017eaE6E0dA00Ba'),negRiskModule:pinned('0x200000900045e3B6259600682756002200028933'),combinatorialModule:pinned('0x30000034706C7d8e12009DAB006Be20000c031A8')})}).parse(production).contracts;}
/** Observation only: no challenge, reviewed action, signer or order is created.
 * Module events supply per-position amounts; unrelated/legacy proceeds remain
 * unallocated. The wallet -> exact module -> burn path and collateral mint must
 * reconcile independently of customer intent. */
export function observedRedemptionEvents(input:HistoryReceiptInput) {
 const c=walletSetupRequirements().contracts;
 const modules=redemptionModules();
 const moduleFor=(id:bigint)=>[modules.binaryModule,modules.negRiskModule,modules.combinatorialModule][Number(id>>248n)-1];
 if(new Set(input.logs.map(l=>l.logIndex)).size!==input.logs.length)throw new Error('Duplicate redemption log.');
 const payouts:{id:bigint;amount:bigint;payout:bigint;module:string;logIndex:number}[]=[],moved=new Map<string,bigint>(),burned=new Map<string,bigint>();let minted=0n;
 for(const l of input.logs){
  if(l.removed||l.logIndex===null)throw new Error('Noncanonical redemption log.');
  const topics=l.topics as [`0x${string}`,...`0x${string}`[]];
  if(Object.values(modules).some(m=>same(m,l.address))){let e;try{e=decodeEventLog({abi:positionRedeemedAbi,data:l.data,topics});}catch{continue;}
   if(!same(e.args.recipient,input.wallet))continue;
   const module=moduleFor(e.args.positionId);
   if(!module||!same(module,l.address)||!same(e.args.initiator,c.router)||e.args.amount<=0n)throw new Error('Unsupported observed module redemption.');
   payouts.push({id:e.args.positionId,amount:e.args.amount,payout:e.args.payout,module,logIndex:l.logIndex});
  }
  if(same(l.address,c.collateralToken)){let e;try{e=decodeEventLog({abi:erc20Abi,data:l.data,topics});}catch{continue;}
   if(e.eventName==='Transfer'){if(same(e.args.from,input.wallet))throw new Error('Unexpected collateral debit.');if(zero(e.args.from)&&same(e.args.to,input.wallet))minted+=e.args.value;}}
  if(same(l.address,c.positionManager)){let e;try{e=decodeEventLog({abi:erc1155Abi,data:l.data,topics});}catch{continue;}
   if(e.eventName!=='TransferSingle'&&e.eventName!=='TransferBatch')continue;
   const pairs=e.eventName==='TransferSingle'?[[e.args.id,e.args.value] as const]:e.args.ids.map((id,i)=>[id,e.args.values[i]!] as const);
   for(const[id,value]of pairs){const module=moduleFor(id),key=id.toString();
    if(same(e.args.from,input.wallet)){if(!module||!same(e.args.to,module))throw new Error('Unrelated position movement.');moved.set(key,(moved.get(key)??0n)+value);}
    if(module&&same(e.args.from,module)&&zero(e.args.to))burned.set(key,(burned.get(key)??0n)+value);
   }
  }
 }
 const amounts=new Map<string,bigint>();for(const p of payouts)amounts.set(p.id.toString(),(amounts.get(p.id.toString())??0n)+p.amount);
 if(!payouts.length||minted!==payouts.reduce((s,p)=>s+p.payout,0n)||[...new Set([...moved.keys(),...amounts.keys()])].some(id=>moved.get(id)!==amounts.get(id)||burned.get(id)!==amounts.get(id)))throw new Error('Exact observed burn/module/mint evidence missing.');
 return payouts.map(p=>historyEvent(input,{asset:`polymarket:137:${p.id>>248n===3n?'combo':'clob'}:${p.id}`,contract:c.positionManager.toLowerCase(),
  inventoryAsset:`erc1155:137:${c.positionManager.toLowerCase()}:${p.id}`,module:p.module.toLowerCase(),side:'REDEEM',units:p.amount.toString(),cashUnits:p.payout.toString(),feeUnits:'0',orderHash:null,logIndex:p.logIndex}));
}
export function reviewedRedemptionEvidence(challenge:WalletActionChallenge,logs:readonly HistoryLog[]) {
 const {review}=challenge;if(review.terms.kind!=='redeem_positions')throw new Error('Exact reviewed redemption required.');
 const {contracts:c}=walletSetupRequirements();
 const modules=redemptionModules();
 const moduleFor=(id:bigint)=>{const m=id>>248n;return m===1n?modules.binaryModule:m===2n?modules.negRiskModule:m===3n?modules.combinatorialModule:null;};
 const expected=new Map(review.terms.balances.map(b=>{const id=BigInt(b.positionKey.split(':')[1]!);const module=moduleFor(id);if(!module)throw new Error('Legacy redemption allocation is not supported by V2 evidence.');return [id.toString(),{...b,module}];}));
 if(expected.size!==review.terms.balances.length)throw new Error('Duplicate reviewed burn.');
 const moved=new Map<string,bigint>(),burned=new Map<string,bigint>(),payouts=new Map<string,{positionKey:string;burnedUnits:string;payoutUnits:string;evidenceId:string}>();
 let minted=0n;
 if(new Set(logs.map(l=>l.logIndex)).size!==logs.length)throw new Error('Duplicate redemption log.');
 for(const l of logs){
  if(l.removed||l.logIndex===null)throw new Error('Noncanonical redemption log.');
  const topics=l.topics as [`0x${string}`,...`0x${string}`[]];
  if(Object.values(modules).some(m=>same(m,l.address))){let e;try{e=decodeEventLog({abi:positionRedeemedAbi,data:l.data,topics});}catch{continue;}
   const id=e.args.positionId.toString(),b=expected.get(id);if(!same(e.args.recipient,review.depositWallet))continue;
   if(!b||!same(b.module,l.address)||!same(e.args.initiator,c.router)||!review.calls.some(call=>same(call.target,c.router))||e.args.amount.toString()!==b.units||payouts.has(id))throw new Error('Unreviewed or duplicate position payout.');
   unitsSchema.parse(e.args.payout.toString());payouts.set(id,{positionKey:b.positionKey,burnedUnits:b.units,payoutUnits:e.args.payout.toString(),evidenceId:`${l.address.toLowerCase()}:${l.logIndex}`});
  }
  if(same(l.address,c.collateralToken)){let e;try{e=decodeEventLog({abi:erc20Abi,data:l.data,topics});}catch{continue;}
   if(e.eventName==='Transfer'){if(same(e.args.from,review.depositWallet))throw new Error('Redemption cannot debit collateral.');if(zero(e.args.from)&&same(e.args.to,review.depositWallet))minted+=e.args.value;}
  }
  if(same(l.address,c.conditionalTokens)){let e;try{e=decodeEventLog({abi:erc1155Abi,data:l.data,topics});}catch{continue;}if((e.eventName==='TransferSingle'||e.eventName==='TransferBatch')&&same(e.args.from,review.depositWallet))throw new Error('Unreviewed legacy redemption position movement.');}
  if(same(l.address,c.positionManager)){let e;try{e=decodeEventLog({abi:erc1155Abi,data:l.data,topics});}catch{continue;}
   if(e.eventName!=='TransferSingle'&&e.eventName!=='TransferBatch')continue;
   const pairs=e.eventName==='TransferSingle'?[[e.args.id,e.args.value] as const]:e.args.ids.map((id,i)=>[id,e.args.values[i]!] as const);
   for(const[id,value]of pairs){const key=id.toString(),b=expected.get(key);
    if(same(e.args.from,review.depositWallet)){if(!b||!same(e.args.to,b.module))throw new Error('Unreviewed redemption position movement.');moved.set(key,(moved.get(key)??0n)+value);}
    if(b&&same(e.args.from,b.module)&&zero(e.args.to))burned.set(key,(burned.get(key)??0n)+value);
   }
  }
 }
 for(const[id,b]of expected)if(moved.get(id)!==BigInt(b.units)||burned.get(id)!==BigInt(b.units)||!payouts.has(id))throw new Error('Exact reviewed module burn/payout is missing.');
 const positionPayouts=[...payouts.values()],received=positionPayouts.reduce((s,p)=>s+BigInt(p.payoutUnits),0n);
 if(received!==minted)throw new Error('Canonical collateral mint does not reconcile exact position payouts.');
 unitsSchema.parse(received.toString());return {receivedUnits:received.toString(),positionPayouts};
}
