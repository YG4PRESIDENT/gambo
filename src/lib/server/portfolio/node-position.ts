import 'server-only';
import { createPublicClient,erc1155Abi,http } from 'viem';
import { polygon } from 'viem/chains';
import { fetchTokenReferences } from '@polymarket/client/actions';
import { production, type SecureClient } from '@polymarket/client';
import { ownedPositionSchema, type OwnedPosition } from '@gambo/core/portfolio';
import { positiveUnitsSchema } from '@gambo/core/money';
import { tradingIdMatchesProtocol } from '@gambo/core/markets';
import { walletSetupRequirements } from '../accounts/wallet';
import type { WalletAccount } from '../trading/bridge';
import { ApiError } from '../api-v1';

/** Exact requested asset metadata is not ownership. Only a fresh pinned Polygon
 * balance supplies units. Conservatively refuse when ANY live order exists;
 * never silently cancel it or treat indexer quantities as available shares.
 */
export async function readNodeOwnedPosition(wallet:WalletAccount,key:string,client:SecureClient,now:()=>number=Date.now):Promise<OwnedPosition>{
  const match=/^(clob|combo):([1-9][0-9]{0,77})$/.exec(key);
  if(!match)throw new ApiError(400,'INVALID_POSITION_KEY','Use the original canonical owned position.');
  const id=positiveUnitsSchema.parse(match[2]);
  const rows=await fetchTokenReferences(client,{assetIds:[id]},{retries:0,timeout:8000});
  if(rows.length!==1||rows[0]!.assetId!==id||(rows[0]!.module==='combo')!==(match[1]==='combo'))throw new ApiError(409,'POSITION_METADATA_UNAVAILABLE','The exact position metadata is unavailable.');
  const ref=rows[0]!;
  if(!tradingIdMatchesProtocol(id,ref.module==='v1_ctf'?'v1':'v2'))throw new ApiError(409,'POSITION_PROTOCOL_MISMATCH','Position namespace and authoritative module do not reconcile.');
  const orders=await client.listOpenOrders({}, {retries:0,timeout:8000}).firstPage();
  if(orders.items.length||orders.hasMore||orders.limitReached)throw new ApiError(409,'OPEN_ORDERS_REQUIRE_RECONCILIATION','Reconcile existing open orders before cash-out. No order was canceled.');
  const rpc=(production as unknown as {rpc:string}).rpc;
  if(new URL(rpc).protocol!=='https:')throw new Error('Pinned Polygon RPC required');
  const chain=createPublicClient({chain:polygon,transport:http(rpc,{retryCount:0,timeout:5000})});
  if(await chain.getChainId()!==137)throw new Error('Owned position chain mismatch');
  const block=await chain.getBlock({blockTag:'latest'});
  if(!block.hash||now()-Number(block.timestamp)*1000>30000||Number(block.timestamp)*1000>now()+15000)throw new ApiError(503,'CHAIN_BALANCE_STALE','A fresh canonical chain balance is required.');
  const contract=ref.module==='v1_ctf'?walletSetupRequirements().contracts.conditionalTokens:walletSetupRequirements().contracts.positionManager;
  const balance=await chain.readContract({address:contract as `0x${string}`,abi:erc1155Abi,functionName:'balanceOf',
    args:[wallet.depositWallet as `0x${string}`,BigInt(id)],blockNumber:block.number});
  if(balance<=0n)throw new ApiError(404,'POSITION_NOT_OWNED','No owned units were confirmed for this exact asset.');
  const observedAt=new Date(now()).toISOString();
  return ownedPositionSchema.parse({key,ownerId:wallet.ownerId,walletId:wallet.id,depositWallet:wallet.depositWallet,
    asset:match[1]==='combo'?{kind:'combo',positionId:id}:{kind:'clob',tokenId:id,conditionId:ref.conditionId},
    label:ref.title?`${ref.title}${ref.outcome?` · ${ref.outcome}`:''}`:`Original position ${id}`,
    mode:match[1]==='combo'?'combo':null,draftRevisionId:null,ownedUnits:balance.toString(),reservedUnits:'0',availableUnits:balance.toString(),
    costBasisUnits:null,costBasisMethod:'unknown',indicativeValueUnits:null,observedAt,
    resolution:{state:ref.resolved?'resolved':'unknown',observedAt,sourceRef:`data-v2-token:${id}`}});
}
