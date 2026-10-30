import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { z } from '@gambo/core/validation';
import { historyCandidate,historyStreamSchema,historyCoverage,historyStreams,coherentIndexedCoverage,type IndexedTarget } from '../../../../packages/core/src/wallet-history';
import { readHistoryPage,readGlobalHistoryStatus } from './history-sdk';
import { readCanonicalWalletInventory,canonicalInventoryRPC } from './chain-inventory';
import type { InventoryTransfer } from '../../../../packages/core/src/canonical-inventory';
import type { CanonicalHistoryEvent } from '../accounting/history-receipts';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { replayBasis, type BasisEvent } from '../../../../packages/core/src/cost-basis';
const claimSchema=z.object({stream:historyStreamSchema,cursor:z.string().nullable(),lease:z.uuid()});
/** One opaque page per tick. Pin an indexed canonical target BEFORE the six
 * cycles start. Missing global proof still permits discovery, never completion. */
export async function syncWalletHistory(db:SupabaseClient,ownerId:string,wallet:{id:string;depositWallet:string},transport?:typeof fetch,signal?:AbortSignal) {
  const inventory=await readCanonicalWalletInventory(db,ownerId,wallet.id);let target:IndexedTarget&{inventoryEpoch:number}|null=null,status:unknown=null;
  try{if(inventory.state){const t=inventory.state.target;
    const b=z.object({hash:z.string(),number:z.string(),timestamp:z.string()}).parse(await canonicalInventoryRPC(transport,signal)('eth_getBlockByNumber',[`0x${BigInt(t.number).toString(16)}`,false]));
    if(b.hash.toLowerCase()!==t.hash||BigInt(b.number)!==BigInt(t.number))throw new Error('History target changed.');
    target={number:t.number,hash:t.hash,timestamp:Number(BigInt(b.timestamp)),inventoryEpoch:inventory.state.epoch};
    const response=await readGlobalHistoryStatus(transport,signal),observedAt=Date.now();
    if(coherentIndexedCoverage(response,target,observedAt))status={response,observedAt};
  }}catch{/* Missing proof is partial; discovery is still useful. */}
  const claimed=await db.rpc('gambo_claim_complete_history_page',{p_owner:ownerId,p_wallet:wallet.id,p_target:target,p_status:status});
  if(claimed.error)throw new Error('History checkpoint unavailable.');if(!claimed.data)return;
  const claim=claimSchema.parse(claimed.data),page=await readHistoryPage(claim.stream,wallet.depositWallet,claim.cursor,transport,signal);
  const rows=page.items.map(raw=>{const value=historyCandidate(claim.stream,raw,wallet.depositWallet);return {...value,key:createHash('sha256').update(value.key).digest('hex')};});
  const saved=await db.rpc('gambo_apply_history_page',{p_owner:ownerId,p_wallet:wallet.id,p_stream:claim.stream,p_lease:claim.lease,
    p_cursor:claim.cursor,p_next:page.nextCursor,p_exhausted:page.exhausted,p_capped:page.capped,p_rows:rows});
  if(saved.error)throw new Error('History page not durably acknowledged.');
}
/** Current-epoch transfer observations complete the projection without assigning
 * zero basis to transfers. Exact gross-direction overlap removes transfers only
 * when the whole asset movement is explained by canonical events in that TX. */
export function projectCanonicalHistory(events:readonly CanonicalHistoryEvent[],transfers:readonly InventoryTransfer[]) {
  const key=(tx:string,asset:string)=>`${tx}:${asset}`;
  const explained=new Map<string,{incoming:bigint;outgoing:bigint}>(),actual=new Map<string,{incoming:bigint;outgoing:bigint}>();
  for(const e of events){const k=key(e.transactionHash,e.inventoryAsset),v=explained.get(k)??{incoming:0n,outgoing:0n};if(e.side==='BUY')v.incoming+=BigInt(e.units);else v.outgoing+=BigInt(e.units);explained.set(k,v);}
  for(const t of transfers){if(t.tokenId===null||t.delta==='0')continue;const k=key(t.transactionHash,t.asset),v=actual.get(k)??{incoming:0n,outgoing:0n};if(BigInt(t.delta)>0n)v.incoming+=BigInt(t.delta);else v.outgoing-=BigInt(t.delta);actual.set(k,v);}
  const matched=new Set([...explained].filter(([k,e])=>{const a=actual.get(k);return a&&a.incoming===e.incoming&&a.outgoing===e.outgoing;}).map(([k])=>k));
  const basis:BasisEvent[]=events.filter(e=>matched.has(key(e.transactionHash,e.inventoryAsset))).map(e=>({...e,asset:e.inventoryAsset}));
  for(const t of transfers){if(t.tokenId===null||t.delta==='0'||matched.has(key(t.transactionHash,t.asset)))continue;
    basis.push({id:t.id,asset:t.asset,blockNumber:t.blockNumber,transactionIndex:Number(t.transactionIndex),logIndex:Number(t.logIndex),side:BigInt(t.delta)>0n?'TRANSFER_IN':'TRANSFER_OUT',units:(BigInt(t.delta)<0n?-BigInt(t.delta):BigInt(t.delta)).toString(),cashUnits:null});}
  return {...replayBasis(basis),unexplainedCanonicalEvents:events.filter(e=>!matched.has(key(e.transactionHash,e.inventoryAsset))).length};
}
export function indexedCyclesComplete(streams:readonly {stream:string;epoch:number;exhausted:boolean;capped:boolean;conflict:boolean}[],cycles:readonly {stream:string;epoch:number;target:unknown;status:unknown;started_at:string;completed_at:string|null}[],inventoryEpoch:number,expectedTarget?:{number:string;hash:string}) {
  let target:string|null=null;
  return streams.length===6&&historyStreams.every(stream=>{
    const s=streams.find(s=>s.stream===stream);if(!s?.exhausted||s.capped||s.conflict)return false;
    const c=cycles.find(c=>c.stream===stream&&c.epoch===s.epoch),t=z.object({number:z.string(),hash:z.string(),timestamp:z.number(),inventoryEpoch:z.number()}).safeParse(c?.target);
    const proof=z.object({response:z.unknown(),observedAt:z.number()}).safeParse(c?.status);
    if(!c?.completed_at||!t.success||!proof.success||(expectedTarget&&(t.data.number!==expectedTarget.number||t.data.hash!==expectedTarget.hash))||t.data.inventoryEpoch!==inventoryEpoch||Date.parse(c.started_at)>Date.parse(c.completed_at)||proof.data.observedAt>Date.parse(c.started_at)||!coherentIndexedCoverage(proof.data.response,t.data,proof.data.observedAt))return false;
    const identity=JSON.stringify(t.data);if(target!==null&&identity!==target)return false;target=identity;return true;
  });
}
export async function readWalletHistoryDiagnostics(db:SupabaseClient,ownerId:string,walletId:string) {
  const inventory=await readCanonicalWalletInventory(db,ownerId,walletId),epoch=inventory.state?.epoch??-1;
  const [streams,receipts,unified,transfers,cycles,originalLots,transferReceipts]=await Promise.all([
    db.from('gambo_history_streams').select('stream,pages,epoch,exhausted,capped,conflict,watermark,updated_at').eq('owner_id',ownerId).eq('wallet_id',walletId),
    db.from('gambo_history_receipts').select('transaction_hash,status,reason',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).range(0,999),
    db.from('gambo_unified_history').select('*',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).order('event_id').range(0,999),
    db.from('gambo_canonical_inventory_transfers').select('payload',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).eq('epoch',epoch).order('event_id').range(0,999),
    db.from('gambo_history_cycles').select('stream,epoch,target,status,started_at,completed_at',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).order('started_at',{ascending:false}).range(0,999),
    db.from('gambo_position_lots').select('asset,remaining_units,remaining_basis_units,buy_operation',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).gt('remaining_units','0').range(0,999),
    db.from('gambo_history_transfer_receipts').select('transaction_hash,block_hash,postings',{count:'exact'}).eq('owner_id',ownerId).eq('wallet_id',walletId).eq('epoch',epoch).range(0,999)]);
  if([streams,receipts,unified,transfers,cycles,originalLots,transferReceipts].some(r=>r.error))throw new Error('History diagnostics unavailable.');
  const truncated=[receipts,unified,transfers,cycles,originalLots,transferReceipts].some(r=>(r.count??Infinity)>(r.data?.length??0));
  const raw=(transfers.data??[]).map(r=>r.payload as InventoryTransfer),canonicalHashes=new Set(raw.map(t=>`${t.transactionHash}:${t.blockHash}`));
  const events=(unified.data??[]).filter(r=>r.provenance==='canonical_receipt').map(r=>r.payload as CanonicalHistoryEvent)
    .filter(e=>canonicalHashes.has(`${e.transactionHash}:${e.blockHash}`)&&e.inventoryAsset);
  const replay=projectCanonicalHistory(events,raw);
  const trackedAttribution=[...replay.lots].map(([asset,lots])=>({asset,trackedUnits:lots.reduce((s,l)=>s+BigInt(l.units),0n).toString(),
    knownRemainingBasisUnits:lots.reduce((s,l)=>s+BigInt(l.basisUnits??'0'),0n).toString(),
    trackedBasisUnits:lots.some(l=>l.basisUnits===null)?null:lots.reduce((s,l)=>s+BigInt(l.basisUnits!),0n).toString(),scope:'canonical-current-epoch-FIFO'}));
  const feeds=(streams.data??[]).map(r=>({exhausted:r.exhausted===true,capped:r.capped===true,conflict:r.conflict===true}));
  const unresolved=(receipts.data??[]).filter(r=>!['canonical','canonical_transfer','linked_original'].includes(r.status)).length;
  const indexerCaughtUp=!truncated&&indexedCyclesComplete(streams.data??[],cycles.data??[],epoch,inventory.state?.target);
  const basisComplete=inventory.coverage.inventoryComplete&&!truncated&&!(unified.data??[]).some(r=>r.provenance==='original_ledger_unordered')&&replay.unexplainedCanonicalEvents===0&&
    Object.entries(inventory.assets).filter(([,a])=>a.tokenId!==null).every(([key,a])=>{
      const lots=replay.lots.get(key)??[];return lots.every(l=>l.basisUnits!==null)&&lots.reduce((s,l)=>s+BigInt(l.units),0n).toString()===a.observedUnits;
    })&&replay.exits.every(e=>e.unattributedUnits==='0'&&e.basisUnits!==null);
  const accountedCash=new Map<string,bigint>(),pusd=`erc20:137:${POLYGON_COLLATERAL.toLowerCase()}`;
  for(const event of events)accountedCash.set(pusd,(accountedCash.get(pusd)??0n)+(event.side==='BUY'?-BigInt(event.cashUnits):BigInt(event.cashUnits)));
  for(const receipt of transferReceipts.data??[]){if(!canonicalHashes.has(`${receipt.transaction_hash}:${receipt.block_hash}`))continue;for(const p of receipt.postings as {account:string;asset:string;delta:string}[])if(p.account==='user_asset_available')accountedCash.set(p.asset,(accountedCash.get(p.asset)??0n)+BigInt(p.delta));}
  const cashFlowReconciliation=Object.entries(inventory.assets).filter(([,asset])=>asset.tokenId===null).map(([asset,holding])=>({asset,accountedUnits:(accountedCash.get(asset)??0n).toString(),observedUnits:holding.observedUnits,
    discrepancyUnits:holding.observedUnits===null?null:(BigInt(holding.observedUnits)-(accountedCash.get(asset)??0n)).toString()}));
  const cashFlowReconciled=inventory.coverage.inventoryComplete&&!truncated&&unresolved===0&&cashFlowReconciliation.every(r=>r.discrepancyUnits==='0');
  const coverage=historyCoverage({...inventory.coverage,feeds,unresolvedEvents:unresolved+(truncated?1:0)+(cashFlowReconciled?0:1),indexerCaughtUp});
  return {...coverage,cashFlowReconciled,cashFlowReconciliation,cashFlowScope:'canonical-current-epoch-wallet-custody-not-spend-authority',chainInventory:inventory.coverage,discoveryComplete:coverage.discoveryExhausted&&indexerCaughtUp,indexerCaughtUp,basisComplete,
    financialBasisComplete:basisComplete,indexedAsOf:indexerCaughtUp?inventory.state?.target??null:null,streams:streams.data??[],indexedCycles:cycles.data??[],unresolvedEvents:unresolved,
    receiptDiagnosticsTruncated:truncated,receiptReasons:[...new Set((receipts.data??[]).map(r=>r.reason).filter(Boolean))],basisMethod:'FIFO',
    basisUnits:basisComplete?trackedAttribution.reduce((s,a)=>s+BigInt(a.trackedBasisUnits??'0'),0n).toString():null,
    trackedAttribution,trackedExits:replay.exits,attributionTruncated:truncated,unexplainedCanonicalEvents:replay.unexplainedCanonicalEvents,
    originalTrackedLots:originalLots.data??[],originalUnordered:(unified.data??[]).filter(r=>r.provenance==='original_ledger_unordered'),
    canonicalInventory:inventory.coverage,canonicalAssets:inventory.assets,inventoryEpoch:epoch,blocker:coverage.state==='complete'&&basisComplete?null:'Discovery, chain inventory and financial basis are independent proofs. Unallocated legacy proceeds and transfer opening basis stay unknown.'};
}
