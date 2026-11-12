import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchTokenReferences } from '@polymarket/client/actions';
import { production } from '@polymarket/client';
import { createPublicClient, erc1155Abi, http } from 'viem';
import { polygon } from 'viem/chains';
import { z } from '@gambo/core/validation';
import { tradingIdMatchesProtocol } from '@gambo/core/markets';
import { portfolioSnapshotSchema, type OwnedPosition, type PortfolioSnapshot, type PortfolioView } from '@gambo/core/portfolio';
import { ApiError } from '../api-v1';
import { walletSetupRequirements } from '../accounts/wallet';
import { createFinancialPolicy } from '../security/financial-policy';
import type { Actor } from '../trading/bridge';
import { readWalletHistoryDiagnostics } from './history-sync';
import { syncCanonicalWalletInventory,readCanonicalWalletInventory } from './chain-inventory';
import { loadPersonalWallet, readPortfolio } from './service';

type InventoryPosition={key:string;contract:string;tokenId:string;ownedUnits:string;costBasisUnits:string|null};
/** Current included holdings do NOT wait for genesis scan completion. All known
 * contracts/tokens accumulate in the inventory journal; bounded UI views disclose
 * omissions, and cannot mark a truncated/metadata-incomplete view complete. */
export async function refreshNodePortfolio(db: SupabaseClient, actor: Actor, signal?: AbortSignal): Promise<PortfolioView&{inventoryPositions?:InventoryPosition[];inventoryTruncated?:boolean;history?:unknown}> {
  const cached = await readPortfolio(db, actor.id);
  if (cached.state === 'setup_required') return cached;
  try {
    const fact = await createFinancialPolicy(db).assess(actor, 'read');
    if (!fact.purposes.includes('read_money')) throw new ApiError(403, 'PORTFOLIO_READ_NOT_PERMITTED', 'A separate money-read assessment is required.');
    const personal = await loadPersonalWallet(db, actor.id);
    if (!personal) return cached;
    if (fact.walletBinding?.walletId !== personal.id) throw new Error('Portfolio READ assessment belongs to another wallet.');
    const signer = await db.from('gambo_wallets').select('owner_eoa').eq('id', personal.id).eq('owner_id', actor.id).single();
    if (signer.error || !signer.data?.owner_eoa) throw new Error('Verified original signer link required.');
    const link = await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id', actor.id).eq('owner_eoa', signer.data.owner_eoa).maybeSingle();
    if (link.error || !link.data) throw new Error('Verified original signer link required.');
    const wallet = { ...personal, ownerEoa: signer.data.owner_eoa as string };
    const abort = AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]);
    const transport: typeof fetch = (input, init) => {const request = new Request(input, init);return fetch(request, { signal: AbortSignal.any([request.signal, abort]) });};
    // Enrollment is independent of discovery caps. Failure never replaces the
    // included historical snapshot with an invented zero-wallet observation.
    // Scanner work follows included balance reads below: a slow genesis range
    // must not consume the request deadline before a tracked position appears.
    const advanceInventory=async()=>{try{await syncCanonicalWalletInventory(db,actor.id,wallet,transport,AbortSignal.any([abort,AbortSignal.timeout(2000)]));}catch{/* enrolled worker retains/continues partial checkpoint */}};
    // Data discovery is worker-driven once enrolled; it is not a prerequisite
    // for showing existing tracked candidates at a canonical block.
    const inventory=await readCanonicalWalletInventory(db,actor.id,wallet.id);
    const enrolled=await db.rpc('gambo_enroll_canonical_history',{p_owner:actor.id,p_wallet:wallet.id});if(enrolled.error)throw new Error('History enrollment unavailable.');
    const [lots,discoveries]=await Promise.all([
      db.from('gambo_position_lots').select('asset,buy_operation',{count:'exact'}).eq('owner_id',actor.id).eq('wallet_id',wallet.id).gt('remaining_units','0').range(0,999),
      db.from('gambo_history_discoveries').select('asset',{count:'exact'}).eq('owner_id',actor.id).eq('wallet_id',wallet.id).not('asset','is',null).range(0,999)]);
    if(lots.error||discoveries.error)throw new Error('Tracked inventory unavailable.');
    const c=walletSetupRequirements().contracts,candidates=new Map<string,{contract:string;tokenId:string;kind:'clob'|'combo'}>();
    const add=(contract:string,id:string,kind:'clob'|'combo')=>candidates.set(`${contract.toLowerCase()}:${id}`,{contract:contract.toLowerCase(),tokenId:id,kind});
    const addKey=(asset:string)=>{const match=/^(?:polymarket:137:)?(clob|combo):([1-9][0-9]*)$/.exec(asset);if(!match)return;
      const id=match[2]!;
      if(tradingIdMatchesProtocol(id,'v2'))add(c.positionManager,id,BigInt(id)>>248n===3n?'combo':'clob');
      else if(tradingIdMatchesProtocol(id,'v1'))add(c.conditionalTokens,id,'clob');};
    // Prioritize current original tracked exposure and cached included holdings.
    for(const l of lots.data??[])addKey(l.asset);
    for(const p of cached.snapshot?.positions??[])addKey(p.key);
    // Canonical contract identity wins even when a legacy CTF ID has a V2-looking prefix.
    for(const a of Object.values(inventory.assets))if(a.tokenId!==null)add(a.contract,a.tokenId,
      a.contract.toLowerCase()===c.positionManager.toLowerCase()&&tradingIdMatchesProtocol(a.tokenId,'v2')&&BigInt(a.tokenId)>>248n===3n?'combo':'clob');
    for(const d of discoveries.data??[])if(d.asset)addKey(d.asset);
    const selected=[...candidates.values()].slice(0,500);
    const truncated=candidates.size>selected.length||(lots.count??Infinity)>(lots.data?.length??0)||(discoveries.count??Infinity)>(discoveries.data?.length??0);
    const config=z.object({chainId:z.literal(137),rpc:z.url()}).parse(production);if(new URL(config.rpc).protocol!=='https:')throw new Error('Pinned HTTPS RPC required.');
    const chain=createPublicClient({chain:polygon,transport:http(config.rpc,{retryCount:0,timeout:5000,fetchOptions:{signal:abort}})});
    if(await chain.getChainId()!==137)throw new Error('Portfolio chain mismatch.');
    const block=inventory.coverage.inventoryComplete&&inventory.state?await chain.getBlock({blockNumber:BigInt(inventory.state.target.number)}):await chain.getBlock({blockTag:'finalized'});
    if(!block.hash||(inventory.coverage.inventoryComplete&&block.hash!==inventory.state?.target.hash))throw new Error('Canonical block required.');
    const balances=new Map<string,bigint>();
    for(const contract of [c.conditionalTokens,c.positionManager]){
      const rows=selected.filter(a=>a.contract===contract.toLowerCase());
      for(let i=0;i<rows.length;i+=32){const page=rows.slice(i,i+32),values=await chain.readContract({address:contract as `0x${string}`,abi:erc1155Abi,functionName:'balanceOfBatch',
        args:[page.map(()=>wallet.depositWallet as `0x${string}`),page.map(a=>BigInt(a.tokenId))],blockNumber:block.number});
        if(values.length!==page.length)throw new Error('Incomplete included balances.');page.forEach((a,j)=>balances.set(`${a.contract}:${a.tokenId}`,values[j]!));}
    }
    if((await chain.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Portfolio block changed.');
    const diagnostics=await readWalletHistoryDiagnostics(db,actor.id,wallet.id),publicClient=(await import('@polymarket/client')).createPublicClient({fetch:transport});
    const references:Awaited<ReturnType<typeof fetchTokenReferences>>=[];
    const ids=[...new Set(selected.map(a=>a.tokenId))];
    for(let i=0;i<ids.length;i+=32){try{references.push(...await fetchTokenReferences(publicClient,{assetIds:ids.slice(i,i+32)},{retries:0,timeout:5000,signal:abort}));}catch{/* optional metadata cannot erase holdings */}}
    const observedAt=new Date(Number(block.timestamp)*1000).toISOString(),positions:OwnedPosition[]=[],inventoryPositions:InventoryPosition[]=[];let metadataMissing=0;
    const used=new Set<string>();
    for(const a of selected){const units=balances.get(`${a.contract}:${a.tokenId}`);if(units===undefined)throw new Error('Included balance missing.');
      const inventoryKey=`erc1155:137:${a.contract}:${a.tokenId}`,attribution=diagnostics.trackedAttribution.find(t=>t.asset===inventoryKey);
      const basis=diagnostics.chainInventory.inventoryComplete&&!diagnostics.attributionTruncated&&diagnostics.originalUnordered.length===0&&diagnostics.unexplainedCanonicalEvents===0&&
        inventory.state?.target.hash===block.hash&&attribution?.trackedUnits===units.toString()?attribution.trackedBasisUnits:null;
      inventoryPositions.push({key:inventoryKey,contract:a.contract,tokenId:a.tokenId,ownedUnits:units.toString(),costBasisUnits:basis??null});
      if(units===0n)continue;
      const ref=references.find(r=>r.assetId===a.tokenId&&(r.module==='v1_ctf')===(a.contract===c.conditionalTokens.toLowerCase())&&(r.module==='combo')===(a.kind==='combo'));
      const inferredContract=tradingIdMatchesProtocol(a.tokenId,'v2')?c.positionManager:tradingIdMatchesProtocol(a.tokenId,'v1')?c.conditionalTokens:null;
      const old=inferredContract?.toLowerCase()===a.contract?cached.snapshot?.positions.find(p=>p.key===`${a.kind}:${a.tokenId}`):undefined;
      const condition=ref?.conditionId??(old?.asset.kind==='clob'?old.asset.conditionId:null);
      if((a.kind==='clob'&&!condition)||used.has(`${a.kind}:${a.tokenId}`)){metadataMissing++;continue;}
      used.add(`${a.kind}:${a.tokenId}`);
      positions.push({key:`${a.kind}:${a.tokenId}`,ownerId:actor.id,walletId:wallet.id,depositWallet:wallet.depositWallet,
        asset:a.kind==='combo'?{kind:'combo',positionId:a.tokenId}:{kind:'clob',tokenId:a.tokenId,conditionId:condition!},
        label:ref?.title?`${ref.title}${ref.outcome?` · ${ref.outcome}`:''}`:old?.label??`Position ${a.tokenId}`,
        mode:a.kind==='combo'?'combo':old?.mode??null,draftRevisionId:old?.draftRevisionId??null,ownedUnits:units.toString(),reservedUnits:null,availableUnits:null,
        costBasisUnits:basis??null,costBasisMethod:basis===null||basis===undefined?'unknown':'fifo_confirmed_fills',indicativeValueUnits:null,observedAt,
        resolution:{state:ref?.resolved?'resolved':'unknown',observedAt,sourceRef:ref?`data-v2-token:${a.tokenId}`:null}});
    }
    // No known candidates while scanning is not proof of an empty wallet.
    if(!selected.length&&!inventory.coverage.inventoryComplete){await advanceInventory();return {...cached,state:cached.snapshot?'stale':'unavailable',history:diagnostics,
      message:'Canonical discovery is partial; retained included holdings are historical. This is not a zero-wallet observation.'};}
    const snapshot:PortfolioSnapshot=portfolioSnapshotSchema.parse({ownerId:actor.id,walletId:wallet.id,depositWallet:wallet.depositWallet,observedAt,positions,
      complete:inventory.coverage.inventoryComplete&&inventory.state?.target.hash===block.hash&&!truncated&&metadataMissing===0});
    const stored=await db.from('gambo_portfolio_snapshots').upsert({owner_id:actor.id,wallet_id:wallet.id,observed_at:observedAt,payload:snapshot},{onConflict:'wallet_id'});
    if(stored.error)throw new Error('Portfolio observation could not be stored.');
    await advanceInventory();
    return {...cached,snapshot,state:snapshot.complete&&Date.now()-Number(block.timestamp)*1000<=30000?'ready':'stale',inventoryPositions,inventoryTruncated:truncated,history:diagnostics,
      message:`Included balances verified at finalized block ${block.number}; ${selected.length}/${candidates.size} known contract/token candidates included. ${truncated?'Bounded view is truncated. ':''}${metadataMissing?`${metadataMissing} holdings lack unambiguous display metadata; retained in inventoryPositions. `:''}Chain inventory ${inventory.coverage.state}; discovery ${diagnostics.discoveryComplete?'complete':'partial'}; basis ${diagnostics.basisComplete?'complete':'partial'}. Historical observations are not spend authority.`};
  } catch {
    return {...cached,state:cached.snapshot?'stale':'unavailable',message:'Fresh owned-position verification is unavailable. Included snapshot is historical, not spend authority; this is not a zero balance.'};
  }
}
