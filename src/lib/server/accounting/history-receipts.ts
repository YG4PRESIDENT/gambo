import 'server-only';
import { decodeEventLog,erc1155Abi,erc20Abi,parseAbi } from 'viem';
import { unitsSchema } from '@gambo/core/money';
import { walletSetupRequirements } from '../accounts/wallet';

// First-party Exchange.sol / ITrading.sol. Counterparty OrderFilled logs whose
// maker is not this wallet are not a second execution of the wallet's order.
export const historyFillAbi=parseAbi(['event OrderFilled(bytes32 indexed orderHash,address indexed maker,address indexed taker,uint8 side,uint256 tokenId,uint256 makerAmountFilled,uint256 takerAmountFilled,uint256 fee,bytes32 builder,bytes32 metadata)']);
export type HistoryLog={address:string;topics:readonly `0x${string}`[];data:`0x${string}`;logIndex:number|null;removed?:boolean};
export type HistoryReceiptInput={wallet:string;transactionHash:string;blockNumber:string;blockHash:string;transactionIndex:number;logs:readonly HistoryLog[]};
export type CanonicalHistoryEvent={id:string;asset:string;contract:string;inventoryAsset:string;module?:string;side:'BUY'|'SELL'|'REDEEM';units:string;cashUnits:string;feeUnits:string;orderHash:string|null;
  transactionHash:string;blockNumber:string;blockHash:string;transactionIndex:number;logIndex:number;postings:{account:string;asset:string;delta:string}[]};
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export function historyEvent(input:HistoryReceiptInput,value:Omit<CanonicalHistoryEvent,'id'|'transactionHash'|'blockNumber'|'blockHash'|'transactionIndex'|'postings'>):CanonicalHistoryEvent {
  const c=walletSetupRequirements().contracts,delta=(value.side==='BUY'?1n:-1n)*BigInt(value.units),cash=(value.side==='BUY'?-1n:1n)*BigInt(value.cashUnits);
  for(const n of [value.units,value.cashUnits,value.feeUnits,input.blockNumber])unitsSchema.parse(n);
  return {...value,id:`137:${input.transactionHash.toLowerCase()}:${value.logIndex}:${value.orderHash??'redemption'}:${value.inventoryAsset}`,
    transactionHash:input.transactionHash.toLowerCase(),blockNumber:input.blockNumber,blockHash:input.blockHash.toLowerCase(),transactionIndex:input.transactionIndex,
    postings:[{account:'user_position_units',asset:value.asset,delta:delta.toString()},{account:'venue_positions',asset:value.asset,delta:(-delta).toString()},
      {account:'user_pusd_available',asset:`erc20:137:${c.collateralToken.toLowerCase()}`,delta:cash.toString()},
      {account:'venue_positions',asset:`erc20:137:${c.collateralToken.toLowerCase()}`,delta:(-cash).toString()}]};
}
/** All wallet maker fills in one successful canonical receipt. Aggregate exact
 * cash AND gross per-contract position movements must reconcile; no allocation
 * of unrelated transfers or inferred prices/fees. Unsupported mixtures fail
 * closed as a whole, rather than importing an arbitrary first OrderFilled. */
export function canonicalHistoryFills(input:HistoryReceiptInput):CanonicalHistoryEvent[] {
  const {contracts:c}=walletSetupRequirements(),exchanges=[c.standardExchange,c.negRiskExchange,c.exchangeV3];
  const fills:{args:{orderHash:`0x${string}`;maker:`0x${string}`;taker:`0x${string}`;side:number;tokenId:bigint;makerAmountFilled:bigint;takerAmountFilled:bigint;fee:bigint;builder:`0x${string}`;metadata:`0x${string}`};logIndex:number;exchange:string}[]=[];
  let cash=0n;const movements=new Map<string,{incoming:bigint;outgoing:bigint}>(),cashPeers:string[]=[],feeReceivers=new Set<string>();
  const feeAbi=parseAbi(['event FeeCharged(address indexed receiver,uint256 amount)']);
  if(new Set(input.logs.map(l=>l.logIndex)).size!==input.logs.length)throw new Error('Duplicate canonical log.');
  for(const l of input.logs){if(l.removed||l.logIndex===null||!Number.isSafeInteger(l.logIndex)||l.logIndex<0)throw new Error('Noncanonical receipt.');
    if(!exchanges.some(a=>same(a,l.address)))continue;try{const e=decodeEventLog({abi:feeAbi,data:l.data,topics:l.topics as [`0x${string}`,...`0x${string}`[]]});feeReceivers.add(e.args.receiver.toLowerCase());}catch{/* not a fee event */}}
  for(const l of input.logs){
    const topics=l.topics as [`0x${string}`,...`0x${string}`[]];
    if(exchanges.some(a=>same(a,l.address))){try{const e=decodeEventLog({abi:historyFillAbi,data:l.data,topics});if(same(e.args.maker,input.wallet))fills.push({args:e.args,logIndex:l.logIndex!,exchange:l.address});}catch{/* another exchange event */}}
    if(same(l.address,c.collateralToken)){try{const e=decodeEventLog({abi:erc20Abi,data:l.data,topics});if(e.eventName==='Transfer'){
      if(same(e.args.to,input.wallet)){cash+=e.args.value;cashPeers.push(e.args.from);}if(same(e.args.from,input.wallet)){cash-=e.args.value;cashPeers.push(e.args.to);}}}catch{/* other ERC20 event */}}
    if([c.conditionalTokens,c.positionManager].some(a=>same(a,l.address))){let e;try{e=decodeEventLog({abi:erc1155Abi,data:l.data,topics});}catch{continue;}
      if(e.eventName!=='TransferSingle'&&e.eventName!=='TransferBatch')continue;
      const pairs=e.eventName==='TransferSingle'?[[e.args.id,e.args.value] as const]:e.args.ids.map((id,i)=>[id,e.args.values[i]!] as const);
      for(const[id,value]of pairs){const key=`${l.address.toLowerCase()}:${id}`,m=movements.get(key)??{incoming:0n,outgoing:0n};
        if(same(e.args.to,input.wallet))m.incoming+=value;if(same(e.args.from,input.wallet))m.outgoing+=value;movements.set(key,m);}
    }
  }
  if(cashPeers.some(peer=>!exchanges.some(e=>same(e,peer))&&!feeReceivers.has(peer.toLowerCase())))throw new Error('Unrelated collateral movement remains unattributed.');
  if(!fills.length)throw new Error('Exact original wallet fills required.');
  const expected=new Map<string,{incoming:bigint;outgoing:bigint}>();let expectedCash=0n;
  const events=fills.sort((a,b)=>a.logIndex-b.logIndex).map(f=>{
    const a=f.args;if(a.side!==0&&a.side!==1)throw new Error('Unsupported original fill side.');
    const buy=a.side===0,units=buy?a.takerAmountFilled:a.makerAmountFilled,principal=buy?a.makerAmountFilled:a.takerAmountFilled;
    if(units<=0n||(!buy&&a.fee>principal))throw new Error('Invalid canonical economics.');
    const candidates=[...movements.keys()].filter(k=>k.endsWith(`:${a.tokenId}`));
    if(candidates.length!==1)throw new Error('Ambiguous position contract.');
    const contract=candidates[0]!.split(':')[0]!,isV2=same(contract,c.positionManager),module=a.tokenId>>248n;
    if(isV2&&![1n,2n,3n].includes(module))throw new Error('Unsupported position module.');
    // V3 and legacy contracts are not interchangeable, even at the same token ID.
    if(same(f.exchange,c.exchangeV3)!==isV2)throw new Error('Exchange/position contract mismatch.');
    const key=`${contract}:${a.tokenId}`,m=expected.get(key)??{incoming:0n,outgoing:0n};if(buy)m.incoming+=units;else m.outgoing+=units;expected.set(key,m);
    const cashUnits=buy?principal+a.fee:principal-a.fee;expectedCash+=buy?-cashUnits:cashUnits;
    return historyEvent(input,{asset:`polymarket:137:${isV2&&module===3n?'combo':'clob'}:${a.tokenId}`,contract,inventoryAsset:`erc1155:137:${contract}:${a.tokenId}`,
      side:buy?'BUY':'SELL',units:units.toString(),cashUnits:cashUnits.toString(),feeUnits:a.fee.toString(),orderHash:a.orderHash.toLowerCase(),logIndex:f.logIndex});
  });
  if(cash!==expectedCash||[...movements].some(([k,m])=>m.incoming!==(expected.get(k)?.incoming??0n)||m.outgoing!==(expected.get(k)?.outgoing??0n)))throw new Error('Original fills and canonical wallet deltas differ.');
  return events;
}
/** Compatibility API: explicitly rejects multi-fill rather than dropping logs. */
export function canonicalHistoryFill(input:HistoryReceiptInput):CanonicalHistoryEvent {
  const events=canonicalHistoryFills(input);if(events.length!==1)throw new Error('Single-event API requires exactly one fill.');return events[0]!;
}
