import 'server-only';
import { createPublicClient, decodeEventLog, erc1155Abi, http, parseAbi } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import type { ExecutionFill } from '@gambo/core/operations';
import { EXCHANGES, type TradeReview } from '@gambo/core/signing';
import { walletSetupRequirements } from '../accounts/wallet';

// Public event interface: Polymarket/ctf-exchange-v2, pinned
// ccc0596074f4dfd62c944fbca4de252893b82b4b, ITrading.sol / Events.sol.
// Unknown/different event layouts never produce a synthetic fill.
export const orderFilledAbi=parseAbi(['event OrderFilled(bytes32 indexed orderHash,address indexed maker,address indexed taker,uint8 side,uint256 tokenId,uint256 makerAmountFilled,uint256 takerAmountFilled,uint256 fee,bytes32 builder,bytes32 metadata)']);
export type OrderReceiptLog={address:string;data:`0x${string}`;topics:readonly `0x${string}`[];logIndex:number|null;removed?:boolean};
/** Settlement identity comes from the ORIGINAL signed exchange, never Single/Combo mode
 * or mutable catalog metadata. Both ledgers can contain the same numeric ID. */
export function assertReceiptPositionTransfers(input:{exchange:string;wallet:string;tokenId:string;side:'BUY'|'SELL';quantity:bigint;logs:readonly OrderReceiptLog[]}):void {
  const version=EXCHANGES[input.exchange.toLowerCase() as keyof typeof EXCHANGES];
  if(!version)throw new Error('Unknown original settlement exchange');
  const c=walletSetupRequirements().contracts,expected=(version==='3'?c.positionManager:c.conditionalTokens).toLowerCase();
  let incoming=0n,outgoing=0n;
  for(const log of input.logs){
    const address=log.address.toLowerCase();
    if(![c.conditionalTokens.toLowerCase(),c.positionManager.toLowerCase()].includes(address))continue;
    let event;try{event=decodeEventLog({abi:erc1155Abi,data:log.data,topics:log.topics as [`0x${string}`,...`0x${string}`[]]});}catch{continue;}
    if(event.eventName!=='TransferSingle'&&event.eventName!=='TransferBatch')continue;
    const from=event.args.from.toLowerCase()===input.wallet.toLowerCase(),to=event.args.to.toLowerCase()===input.wallet.toLowerCase();
    if(!from&&!to)continue;
    const pairs=event.eventName==='TransferSingle'?[[event.args.id,event.args.value] as const]:event.args.ids.map((id,i)=>[id,event.args.values[i]!] as const);
    for(const[id,value]of pairs){
      if(id.toString()!==input.tokenId)continue;
      if(log.removed||log.logIndex===null||address!==expected)throw new Error('Original exchange/position contract mismatch');
      if(to)incoming+=value;if(from)outgoing+=value;
    }
  }
  if(input.quantity<=0n||(input.side==='BUY'?incoming!==input.quantity||outgoing!==0n:outgoing!==input.quantity||incoming!==0n))throw new Error('Original fill and position movements differ');
}
export function decodeConfirmedBuyFills(input:{review:TradeReview;orderDigest:string;transactionHash:string;logs:readonly OrderReceiptLog[];
  builderBps:bigint;builderRounding:'floor-bps-of-collateral'}):ExecutionFill[]{
  const {review}=input,order=review.order;
  if(input.builderBps<0n||input.builderBps>100n||input.builderRounding!=='floor-bps-of-collateral')throw new Error('Verified fee attribution required');
  if(new Set(input.logs.map((log)=>log.logIndex)).size!==input.logs.length)throw new Error('Duplicate receipt log identity');
  const fills:ExecutionFill[]=[];
  for(const log of input.logs){
    if(log.removed||log.logIndex===null)throw new Error('Noncanonical fill log');
    if(log.address.toLowerCase()!==review.exchange.toLowerCase())continue;
    let event;
    try{event=decodeEventLog({abi:orderFilledAbi,data:log.data,topics:log.topics as [`0x${string}`,...`0x${string}`[]]});}catch{continue;}
    const value=event.args;
    if(value.orderHash.toLowerCase()!==input.orderDigest.toLowerCase())continue;
    if(value.maker.toLowerCase()!==review.depositWallet.toLowerCase()||value.side!==0||value.tokenId.toString()!==order.tokenId
      ||value.builder.toLowerCase()!==order.builder.toLowerCase()||value.metadata.toLowerCase()!==order.metadata.toLowerCase()
      ||value.makerAmountFilled<=0n||value.takerAmountFilled<=0n
      ||value.takerAmountFilled<value.makerAmountFilled*BigInt(order.takerAmount)/BigInt(order.makerAmount))throw new Error('Receipt changed original BUY semantics');
    const builder=value.makerAmountFilled*input.builderBps/10000n;
    if(builder>value.fee)throw new Error('Receipt fee does not reconcile with verified attribution');
    fills.push({id:`137:${input.transactionHash.toLowerCase()}:${log.logIndex}`,positionId:order.tokenId,
      quantityUnits:value.takerAmountFilled.toString(),principalUnits:value.makerAmountFilled.toString(),
      platformFeeUnits:(value.fee-builder).toString(),builderFeeUnits:builder.toString(),transactionHash:input.transactionHash});
  }
  if(fills.length)assertReceiptPositionTransfers({exchange:review.exchange,wallet:review.depositWallet,tokenId:order.tokenId,side:'BUY',
    quantity:fills.reduce((sum,fill)=>sum+BigInt(fill.quantityUnits),0n),logs:input.logs});
  return fills;
}
export async function readCanonicalOrderReceipt(input:{transactionHash:string;minimumConfirmations:number;signal:AbortSignal}){
  if(!Number.isInteger(input.minimumConfirmations)||input.minimumConfirmations<1||input.minimumConfirmations>1024)throw new Error('Verified finality required');
  const rpc=(production as unknown as {rpc:string}).rpc;
  if(new URL(rpc).protocol!=='https:')throw new Error('Pinned HTTPS Polygon RPC required');
  const client=createPublicClient({chain:polygon,transport:http(rpc,{retryCount:0,timeout:2500,fetchOptions:{signal:input.signal}})});
  if(await client.getChainId()!==137)throw new Error('Receipt chain mismatch');
  const receipt=await client.getTransactionReceipt({hash:input.transactionHash as `0x${string}`});
  if(receipt.status!=='success'||receipt.transactionHash.toLowerCase()!==input.transactionHash.toLowerCase())return null;
  const [head,block]=await Promise.all([client.getBlockNumber({cacheTime:0}),client.getBlock({blockNumber:receipt.blockNumber})]);
  if(head<receipt.blockNumber||head-receipt.blockNumber+1n<BigInt(input.minimumConfirmations)||!block.hash
    ||block.hash.toLowerCase()!==receipt.blockHash.toLowerCase())return null;
  return receipt;
}
export async function readConfirmedBuyReceipt(input:{review:TradeReview;orderDigest:string;transactionHash:string;
  builderBps:bigint;minimumConfirmations:number;signal:AbortSignal}):Promise<ExecutionFill[]>{
  const receipt=await readCanonicalOrderReceipt(input);
  return receipt?decodeConfirmedBuyFills({...input,logs:receipt.logs,builderRounding:'floor-bps-of-collateral'}):[];
}
