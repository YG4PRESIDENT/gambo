import 'server-only';
import { production } from '@polymarket/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decodeFunctionResult, encodeFunctionData, erc20Abi, erc1155Abi, type Hex } from 'viem';
import { z } from '../../../../packages/core/src/validation';
import { INVENTORY_CONTRACTS, finishInventoryRange, inventoryCoverage, inventoryFilters, inventoryLogSchema, inventoryStateSchema, inventoryTransfers, newInventory, stageInventory,
  type ChainBlock, type InventoryState, type InventoryTransfer } from '../../../../packages/core/src/canonical-inventory';

const config=z.object({chainId:z.literal(137),rpc:z.url(),contracts:z.object({collateralToken:z.string(),conditionalTokens:z.string(),positionManager:z.string()})}).parse(production);
const hash=z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform(v=>v.toLowerCase());
const q=z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/);
const blockSchema=z.object({number:q,hash,parentHash:hash});
const hex=(v:string|bigint)=>`0x${BigInt(v).toString(16)}`;
const MAX_LOGS=2048, RECEIPTS_PER_TICK=32, BALANCE_PAGE=32;
export type InventoryRPC=(method:string,params:unknown[])=>Promise<unknown>;
/** Read-only, pinned HTTPS transport. No env files, keys, SDK auth or chain mutations. */
export function canonicalInventoryRPC(transport:typeof fetch=fetch,signal?:AbortSignal):InventoryRPC {
  if(new URL(config.rpc).protocol!=='https:'||config.contracts.collateralToken.toLowerCase()!==INVENTORY_CONTRACTS[0].address||
    config.contracts.conditionalTokens.toLowerCase()!==INVENTORY_CONTRACTS[3].address||config.contracts.positionManager.toLowerCase()!==INVENTORY_CONTRACTS[4].address)throw new Error('Pinned inventory configuration changed.');
  let id=0;
  return async(method,params)=>{
    if(!['eth_chainId','eth_getBlockByNumber','eth_getLogs','eth_getTransactionReceipt','eth_call'].includes(method))throw new Error('Inventory RPC is read-only.');
    const requestId=++id;
    const response=await transport(config.rpc,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),signal:AbortSignal.any([AbortSignal.timeout(8000),...(signal?[signal]:[])])});
    if(!response.ok||!response.body)throw new Error('Inventory RPC response unavailable.');
    const reader=response.body.getReader(),decoder=new TextDecoder();let text='',bytes=0;
    try{while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;
      if(bytes>4*1024*1024){await reader.cancel();throw new Error('Inventory RPC response oversized.');}
      text+=decoder.decode(chunk.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
    const envelope=z.object({jsonrpc:z.literal('2.0'),id:z.number(),result:z.unknown().optional(),error:z.unknown().optional()}).parse(JSON.parse(text));
    if(envelope.id!==requestId||envelope.error!==undefined||!Object.hasOwn(envelope,'result'))throw new Error('Inventory RPC rejected range/read.');
    return envelope.result;
  };
}
async function block(rpc:InventoryRPC,number:string):Promise<ChainBlock>{
  const b=blockSchema.parse(await rpc('eth_getBlockByNumber',[number==='finalized'?number:hex(number),false]));
  if(number!=='finalized'&&BigInt(b.number)!==BigInt(number))throw new Error('Canonical block number mismatch.');
  return {number:BigInt(b.number).toString(),hash:b.hash,parentHash:b.parentHash};
}
async function same(rpc:InventoryRPC,b:ChainBlock){return (await block(rpc,b.number)).hash===b.hash;}
async function proveLog(rpc:InventoryRPC,raw:unknown,state:InventoryState,filter:ReturnType<typeof inventoryFilters>[number]) {
  const l=inventoryLogSchema.parse(raw),n=BigInt(l.blockNumber);
  if(n<BigInt(state.nextBlock)||n>BigInt(state.rangeEnd!)||l.address!==filter.address||
    filter.topics.some((t,i)=>t!==null&&l.topics[i]!==t?.toLowerCase()))throw new Error('Out-of-range/filter inventory log.');
  const receipt=z.object({transactionHash:hash,blockHash:hash,blockNumber:q,transactionIndex:q,status:z.literal('0x1'),logs:z.array(inventoryLogSchema).max(4096)}).parse(await rpc('eth_getTransactionReceipt',[l.transactionHash]));
  if(receipt.transactionHash!==l.transactionHash||receipt.blockHash!==l.blockHash||BigInt(receipt.blockNumber)!==n||BigInt(receipt.transactionIndex)!==BigInt(l.transactionIndex)||
    new Set(receipt.logs.map(v=>BigInt(v.logIndex).toString())).size!==receipt.logs.length||
    receipt.logs.some(v=>v.blockHash!==receipt.blockHash||v.transactionHash!==receipt.transactionHash||BigInt(v.blockNumber)!==n||BigInt(v.transactionIndex)!==BigInt(receipt.transactionIndex)))throw new Error('Receipt inventory provenance mismatch.');
  const matched=receipt.logs.find(v=>BigInt(v.logIndex)===BigInt(l.logIndex));
  if(!matched||JSON.stringify(matched)!==JSON.stringify(l)||(await block(rpc,n.toString())).hash!==l.blockHash)throw new Error('Canonical successful receipt log required.');
  return inventoryTransfers(l,state.wallet);
}
export type InventoryTick={state:InventoryState;transfers:InventoryTransfer[];range:ChainBlock|null;invalidated:boolean};
/** One filter/range (<=32 receipts), or <=32 balance calls per tick. On caps,
 * halve and retry the SAME uncommitted range on a later tick. Even empty queries
 * cover only their exact filter and range. Fourteen filters prove each range.
 * Genesis is the only implemented zero-opening proof; setup getCode is not one. */
export async function advanceCanonicalInventory(input:InventoryState|null,binding:{ownerId:string;walletId:string;wallet:string},rpc:InventoryRPC):Promise<InventoryTick>{
  if(BigInt(q.parse(await rpc('eth_chainId',[])))!==137n)throw new Error('Inventory chain mismatch.');
  if(input&&(input.ownerId!==binding.ownerId||input.walletId!==binding.walletId||input.wallet!==binding.wallet.toLowerCase()||input.chainId!==137||input.version!==1))throw new Error('Inventory wallet binding mismatch.');
  const finalized=await block(rpc,'finalized');
  let state:InventoryState=input?structuredClone(input):newInventory(binding.ownerId,binding.walletId,binding.wallet,await block(rpc,'0'),finalized);
  let invalidated=false;
  const out=(transfers:InventoryTransfer[]=[],range:ChainBlock|null=null):InventoryTick=>({state,transfers,range,invalidated});
  // A changed target/anchor invalidates the entire observational epoch. Old
  // evidence remains in SQL; no financial journal, nonce or lease is reset.
  if(!await same(rpc,state.start)||!await same(rpc,state.target)||(state.last&&!await same(rpc,state.last))||BigInt(finalized.number)<BigInt(state.target.number)){
    const epoch=state.epoch+1;
    state=newInventory(binding.ownerId,binding.walletId,binding.wallet,await block(rpc,state.start.number),finalized);state.epoch=epoch;
    state.error='canonical_reorg_replay';invalidated=true;return out();
  }
  if(state.phase==='complete'){
    if(BigInt(finalized.number)===BigInt(state.target.number))return out();
    state.target=finalized;state.phase='scan';state.balanceReconciled=false;state.reconcileAfter=null;
    for(const a of Object.values(state.assets))a.observedUnits=null;
  }
  state.error=null;
  if(state.phase==='scan'){
    if(state.rangeEnd===null)state.rangeEnd=(BigInt(state.nextBlock)+BigInt(state.span)-1n>BigInt(state.target.number)?BigInt(state.target.number):BigInt(state.nextBlock)+BigInt(state.span)-1n).toString();
    const filters=inventoryFilters(state.wallet),filter=filters[state.filter];
    if(!filter)throw new Error('Invalid inventory filter checkpoint.');
    let rows:unknown[];
    try{
      const result=await rpc('eth_getLogs',[{...filter,fromBlock:hex(state.nextBlock),toBlock:hex(state.rangeEnd)}]);
      rows=z.array(z.unknown()).max(MAX_LOGS-1).parse(result);
    }catch{
      const width=BigInt(state.rangeEnd)-BigInt(state.nextBlock)+1n;
      state.span=Number(width>1n?(width/2n):1n);state.filter=0;state.filterCursor=0;state.rangeEnd=null;state.staged=[];
      state.error=width>1n?'range_rejected_retry_smaller':'single_block_range_unavailable';return out();
    }
    // Work on a copy: malformed/conflicting evidence never partially advances.
    try{
      const ordered=rows.map(raw=>inventoryLogSchema.parse(raw)).sort((a,b)=>{
        for(const key of ['blockNumber','transactionIndex','logIndex'] as const){const x=BigInt(a[key]),y=BigInt(b[key]);if(x!==y)return x<y?-1:1;}return 0;
      });
      if(state.filterCursor>ordered.length)throw new Error('Original canonical log page changed.');
      const page=ordered.slice(state.filterCursor,state.filterCursor+RECEIPTS_PER_TICK);
      for(const raw of page)stageInventory(state,await proveLog(rpc,raw,state,filter));
      if(!await same(rpc,state.target))throw new Error('Target changed during scan.');
      if(state.filterCursor+page.length<rows.length){state.filterCursor+=page.length;return out();}
      state.filterCursor=0;state.filter++;
      if(state.filter===filters.length){
        const end=await block(rpc,state.rangeEnd);
        if(state.last&&BigInt(end.number)===BigInt(state.last.number)+1n&&end.parentHash!==state.last.hash)throw new Error('Canonical parent changed.');
        const transfers=finishInventoryRange(state,end);state.span=Math.min(100000,state.span*2);
        return out(transfers,end);
      }
      return out();
    }catch{
      state=input?structuredClone(input):newInventory(binding.ownerId,binding.walletId,binding.wallet,state.start,state.target);
      state.error='malformed_or_noncanonical_transfer_evidence';return out();
    }
  }
  const assets=Object.keys(state.assets).sort().filter(k=>state.reconcileAfter===null||k>state.reconcileAfter).slice(0,BALANCE_PAGE);
  try{
    for(const key of assets){
      const a=state.assets[key]!;
      const call=a.tokenId===null?encodeFunctionData({abi:erc20Abi,functionName:'balanceOf',args:[state.wallet as Hex]}):
        encodeFunctionData({abi:erc1155Abi,functionName:'balanceOf',args:[state.wallet as Hex,BigInt(a.tokenId)]});
      const raw=z.string().regex(/^0x[0-9a-fA-F]{64}$/).parse(await rpc('eth_call',[{to:a.contract,data:call},{blockHash:state.target.hash,requireCanonical:true}]));
      const units=a.tokenId===null?decodeFunctionResult({abi:erc20Abi,functionName:'balanceOf',data:raw as Hex}):decodeFunctionResult({abi:erc1155Abi,functionName:'balanceOf',data:raw as Hex});
      a.observedUnits=units.toString();state.reconcileAfter=key;
    }
    if(!await same(rpc,state.target))throw new Error('Reconciliation block changed.');
    if(assets.length<BALANCE_PAGE||!Object.keys(state.assets).some(k=>k>state.reconcileAfter!)){
      state.balanceReconciled=state.verifiedStart&&Object.values(state.assets).every(a=>a.observedUnits!==null&&a.observedUnits===a.expectedUnits);
      state.phase=state.balanceReconciled?'complete':'reconcile';
      if(!state.balanceReconciled){state.error=state.verifiedStart?'balance_not_reconciled':'unproved_history_start';state.reconcileAfter=null;}
    }
    return out();
  }catch{
    state=input?structuredClone(input):state;state.error='canonical_balances_unavailable';state.balanceReconciled=false;return out();
  }
}
/** Worker hook ONLY imports proven chain observations. It cannot prepare, sign,
 * submit or rebroadcast an operation. Lease expiry retries reads, never money. */
export async function syncCanonicalWalletInventory(db:SupabaseClient,ownerId:string,wallet:{id:string;depositWallet:string},transport?:typeof fetch,signal?:AbortSignal){
  const claimed=await db.rpc('gambo_claim_canonical_inventory',{p_owner:ownerId,p_wallet:wallet.id});
  if(claimed.error)throw new Error('Canonical inventory claim unavailable.');
  if(!claimed.data)return;
  const claim=z.object({lease:z.uuid(),revision:z.number().int(),state:z.unknown().nullable()}).parse(claimed.data);
  const result=await advanceCanonicalInventory(claim.state===null?null:inventoryStateSchema.parse(claim.state),{ownerId,walletId:wallet.id,wallet:wallet.depositWallet},canonicalInventoryRPC(transport,signal));
  const saved=await db.rpc('gambo_apply_canonical_inventory',{p_owner:ownerId,p_wallet:wallet.id,p_lease:claim.lease,p_revision:claim.revision,
    p_state:result.state,p_transfers:result.transfers,p_range:result.range,p_invalidated:result.invalidated});
  if(saved.error)throw new Error('Canonical inventory not durably acknowledged.');
  return inventoryCoverage(result.state);
}
export async function readCanonicalWalletInventory(db:SupabaseClient,ownerId:string,walletId:string){
  const result=await db.rpc('gambo_read_canonical_inventory',{p_owner:ownerId,p_wallet:walletId});
  if(result.error)throw new Error('Canonical inventory diagnostics unavailable.');
  const state=result.data===null?null:inventoryStateSchema.parse(result.data);
  return {coverage:inventoryCoverage(state),state,assets:state?.assets??{}};
}
