import { decodeEventLog, encodeAbiParameters, encodeEventTopics, erc20Abi, erc1155Abi, type Hex } from 'viem';
import { z } from './validation';

/** Pinned Polygon assets, not interchangeable currencies or spending authority. */
export const INVENTORY_CONTRACTS = [
  { address:'0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb', kind:'erc20', label:'pUSD' },
  { address:'0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', kind:'erc20', label:'native USDC' },
  { address:'0x2791bca1f2de4661ed88a30c99a7a9449aa84174', kind:'erc20', label:'USDC.e' },
  { address:'0x4d97dcd97ec945f40cf65f87097ace5ea0476045', kind:'erc1155', label:'CTF' },
  { address:'0x006f54f7f9a22e0000cc2ab60031000000ae9fef', kind:'erc1155', label:'PositionManager' },
] as const;
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform(v=>v.toLowerCase());
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform(v=>v.toLowerCase());
const quantity = z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/);
const data = z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/).transform(v=>v.toLowerCase());
export const inventoryLogSchema = z.object({address,blockNumber:quantity,blockHash:hash,transactionHash:hash,
  transactionIndex:quantity,logIndex:quantity,removed:z.literal(false),topics:z.array(hash).min(1).max(4),data});
export type InventoryLog = z.infer<typeof inventoryLogSchema>;
export type ChainBlock = { number:string; hash:string; parentHash:string };
export type InventoryTransfer = { id:string; asset:string; contract:string; tokenId:string|null; units:string; delta:string;
  from:string; to:string; blockNumber:string; blockHash:string; transactionHash:string; transactionIndex:string; logIndex:string; item:number;
  attribution:'unknown'; basisUnits:null; proceedsUnits:null };
export type InventoryAsset = { contract:string; tokenId:string|null; netUnits:string; expectedUnits:string|null; observedUnits:string|null };
export type InventoryState = { version:1; chainId:137; ownerId:string; walletId:string; wallet:string; epoch:number; start:ChainBlock; target:ChainBlock;
  verifiedStart:boolean; nextBlock:string; last:ChainBlock|null; rangeEnd:string|null; filter:number; filterCursor:number; span:number;
  staged:InventoryTransfer[]; assets:Record<string,InventoryAsset>; phase:'scan'|'reconcile'|'complete'; reconcileAfter:string|null;
  balanceReconciled:boolean; error:string|null };
const decimal=z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
const signed=z.string().regex(/^-?(0|[1-9][0-9]{0,77})$/);
const blockIdentity=z.object({number:decimal,hash,parentHash:hash});
const transferSchema=z.object({id:z.string().regex(/^137:0x[0-9a-f]{64}:0x[0-9a-f]{64}:[0-9]+:[0-9]+$/),asset:z.string(),contract:address,
  tokenId:decimal.nullable(),units:decimal,delta:signed,from:address,to:address,blockNumber:decimal,blockHash:hash,transactionHash:hash,
  transactionIndex:decimal,logIndex:decimal,item:z.number().int().min(0).max(511),attribution:z.literal('unknown'),basisUnits:z.null(),proceedsUnits:z.null()});
export const inventoryStateSchema=z.object({version:z.literal(1),chainId:z.literal(137),ownerId:z.uuid(),walletId:z.uuid(),wallet:address,
  epoch:z.number().int().nonnegative(),start:blockIdentity,target:blockIdentity,verifiedStart:z.boolean(),nextBlock:decimal,last:blockIdentity.nullable(),
  rangeEnd:decimal.nullable(),filter:z.number().int().min(0).max(13),filterCursor:z.number().int().min(0).max(2047).default(0),span:z.number().int().min(1).max(100000),staged:z.array(transferSchema).max(229376),
  assets:z.record(z.string(),z.object({contract:address,tokenId:decimal.nullable(),netUnits:signed,expectedUnits:decimal.nullable(),observedUnits:decimal.nullable()})),
  phase:z.enum(['scan','reconcile','complete']),reconcileAfter:z.string().nullable(),balanceReconciled:z.boolean(),error:z.string().nullable()});
export const inventoryAssetKey=(contract:string,id:string|null)=>`${id===null?'erc20':'erc1155'}:137:${contract.toLowerCase()}${id===null?'':`:${id}`}`;
export function newInventory(ownerId:string,walletId:string,wallet:string,start:ChainBlock,target:ChainBlock):InventoryState {
  const verifiedStart=start.number==='0';
  const assets:Record<string,InventoryAsset>={};
  for(const c of INVENTORY_CONTRACTS)if(c.kind==='erc20')assets[inventoryAssetKey(c.address,null)]={contract:c.address,tokenId:null,netUnits:'0',expectedUnits:verifiedStart?'0':null,observedUnits:null};
  return {version:1,chainId:137,ownerId,walletId,wallet:address.parse(wallet),epoch:0,start,target,verifiedStart,nextBlock:start.number,last:null,
    rangeEnd:null,filter:0,filterCursor:0,span:100000,staged:[],assets,phase:'scan',reconcileAfter:null,balanceReconciled:false,error:null};
}
export function inventoryFilters(wallet:string) {
  const w=address.parse(wallet) as Hex;
  return INVENTORY_CONTRACTS.flatMap(c=> (c.kind==='erc20'?['Transfer']:['TransferSingle','TransferBatch']).flatMap(event=>['from','to'].map(direction=>({
    address:c.address,topics:encodeEventTopics({abi:c.kind==='erc20'?erc20Abi:erc1155Abi,eventName:event,args:{[direction]:w}} as Parameters<typeof encodeEventTopics>[0]) as (Hex|null)[],
  }))));
}
/** Strict ABI decoding and canonical re-encoding rejects truncated/trailing data.
 * Batch identity includes array index (duplicate IDs are legal, not duplicate logs). */
export function inventoryTransfers(raw:unknown,wallet:string):InventoryTransfer[] {
  const l=inventoryLogSchema.parse(raw),c=INVENTORY_CONTRACTS.find(c=>c.address===l.address);
  if(!c)throw new Error('Unpinned inventory contract.');
  const decoded=decodeEventLog({abi:c.kind==='erc20'?erc20Abi:erc1155Abi,topics:l.topics as [Hex,...Hex[]],data:l.data as Hex,strict:true});
  if(!['Transfer','TransferSingle','TransferBatch'].includes(decoded.eventName))throw new Error('Not a transfer.');
  const a=decoded.args as unknown as {from:string;to:string;operator?:string;value?:bigint;id?:bigint;ids?:readonly bigint[];values?:readonly bigint[]};
  const from=a.from.toLowerCase(),to=a.to.toLowerCase(),owner=address.parse(wallet);
  if(from!==owner&&to!==owner)throw new Error('Foreign inventory transfer.');
  const ids=decoded.eventName==='TransferBatch'?a.ids!:decoded.eventName==='TransferSingle'?[a.id!]:[null];
  const values=decoded.eventName==='TransferBatch'?a.values!:[a.value!];
  if(ids.length!==values.length||ids.length>512)throw new Error('Invalid or oversized transfer batch.');
  const types=decoded.eventName==='TransferBatch'?[{type:'uint256[]'},{type:'uint256[]'}]:decoded.eventName==='TransferSingle'?[{type:'uint256'},{type:'uint256'}]:[{type:'uint256'}];
  const encoded=encodeAbiParameters(types,decoded.eventName==='TransferBatch'?[ids,values]:decoded.eventName==='TransferSingle'?[ids[0],values[0]]:[values[0]]);
  const topics=encodeEventTopics({abi:c.kind==='erc20'?erc20Abi:erc1155Abi,eventName:decoded.eventName,args:a} as Parameters<typeof encodeEventTopics>[0]);
  if(encoded!==l.data||JSON.stringify(topics.map(t=>typeof t==='string'?t.toLowerCase():t))!==JSON.stringify(l.topics))throw new Error('Noncanonical transfer encoding.');
  return ids.map((id,item)=>({id:`137:${l.blockHash}:${l.transactionHash}:${BigInt(l.logIndex)}:${item}`,asset:inventoryAssetKey(c.address,id===null?null:id.toString()),
    contract:c.address,tokenId:id===null?null:id.toString(),units:values[item]!.toString(),delta:((to===owner?values[item]!:0n)-(from===owner?values[item]!:0n)).toString(),
    from,to,blockNumber:BigInt(l.blockNumber).toString(),blockHash:l.blockHash,transactionHash:l.transactionHash,transactionIndex:BigInt(l.transactionIndex).toString(),logIndex:BigInt(l.logIndex).toString(),item,
    attribution:'unknown',basisUnits:null,proceedsUnits:null}));
}
export function stageInventory(state:InventoryState,transfers:InventoryTransfer[]) {
  const seen=new Map(state.staged.map(t=>[t.id,t]));
  for(const t of transfers){const prior=seen.get(t.id);if(prior&&Object.keys(t).some(k=>prior[k as keyof InventoryTransfer]!==t[k as keyof InventoryTransfer]))throw new Error('Conflicting inventory log.');seen.set(t.id,t);}
  state.staged=[...seen.values()];
}
export function finishInventoryRange(state:InventoryState,end:ChainBlock) {
  const cmp=(a:string,b:string)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0;
  const rows=[...state.staged].sort((a,b)=>cmp(a.blockNumber,b.blockNumber)||cmp(a.transactionIndex,b.transactionIndex)||cmp(a.logIndex,b.logIndex)||a.item-b.item);
  for(const t of rows){
    const a=state.assets[t.asset]??={contract:t.contract,tokenId:t.tokenId,netUnits:'0',expectedUnits:state.verifiedStart?'0':null,observedUnits:null};
    a.netUnits=(BigInt(a.netUnits)+BigInt(t.delta)).toString();
    a.expectedUnits=state.verifiedStart?a.netUnits:null;a.observedUnits=null;
    if(state.verifiedStart&&BigInt(a.netUnits)<0n)throw new Error('Negative canonical inventory; missing transfer evidence.');
  }
  state.last=end;state.nextBlock=(BigInt(end.number)+1n).toString();state.rangeEnd=null;state.filter=0;state.filterCursor=0;state.staged=[];
  if(BigInt(state.nextBlock)>BigInt(state.target.number))state.phase='reconcile';
  return rows;
}
export function inventoryCoverage(state:InventoryState|null) {
  const contiguousTransfers=!!state&&BigInt(state.nextBlock)>BigInt(state.target.number)&&state.filter===0;
  return {state:state?.phase==='complete'&&state.verifiedStart&&state.balanceReconciled&&!state.error?'complete' as const:'partial' as const,
    canonicalBlock:state?.target.number??null,canonicalHash:state?.target.hash??null,finality:'finalized' as const,
    verifiedStart:state?.verifiedStart??false,contiguousTransfers,balanceReconciled:state?.balanceReconciled??false,
    inventoryComplete:!!state&&state.phase==='complete'&&state.verifiedStart&&state.balanceReconciled&&!state.error,
    indexerCaughtUp:false as const,basisComplete:false as const,spendableBalanceAuthority:false as const,error:state?.error??null};
}
