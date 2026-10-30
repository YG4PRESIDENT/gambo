import 'server-only';
import { createPublicClient, PositionFilterType, TradeFilterType, PositionStatus, ComboPositionStatus, SortDirection } from '@polymarket/client';
import { listActivity,listComboActivity,listComboPositions,listPositions,listTrades } from '@polymarket/client/actions';
import { toPaginationCursor } from '@polymarket/bindings';
import { dataStatusSchema } from '../../../../packages/core/src/wallet-history';
import type { HistoryStream } from '../../../../packages/core/src/wallet-history';

/** Pinned @polymarket/client 0.14.0: SDK source maps these to /v2/positions,
 * /v2/positions/combos, /v2/trades, /v2/activity, /v2/activity/combos.
 * There is deliberately no /redemptions endpoint. Full range, makers and dust
 * are requested explicitly. Opaque cursors retain the exact original filters. */
export async function readHistoryPage(stream:HistoryStream,wallet:string,cursor:string|null,transport?:typeof fetch,signal?:AbortSignal) {
  const client=createPublicClient({fetch:transport});
  const request={user:wallet,pageSize:100,...(cursor ? {cursor:toPaginationCursor(cursor)} : {})};
  const options={retries:0,timeout:8000,signal};
  const paginator = stream==='positions' ? listPositions(client,{...request,window:'full',filterType:PositionFilterType.Tokens,filterAmount:0},options)
    :stream==='closed_positions' ? listPositions(client,{...request,status:PositionStatus.Closed,window:'full'},options)
    :stream==='combo_positions' ? listComboPositions(client,{...request,status:[ComboPositionStatus.Open,ComboPositionStatus.Redeemable,ComboPositionStatus.Partial,ComboPositionStatus.ResolvedPartial,ComboPositionStatus.ResolvedWin,ComboPositionStatus.ResolvedLoss]},options)
    :stream==='trades' ? listTrades(client,{...request,window:'full',takerOnly:false,filterType:TradeFilterType.Tokens,filterAmount:0},options)
    :stream==='activity' ? listActivity(client,{...request,window:'full',sortDirection:SortDirection.Asc},options)
    :listComboActivity(client,request,options);
  const page=await paginator.firstPage();
  if (page.hasMore && !page.limitReached && (!page.nextCursor || page.nextCursor===cursor)) throw new Error('History cursor failed to advance.');
  return {items:page.items as unknown[],nextCursor:page.nextCursor??null,exhausted:!page.hasMore&&!page.limitReached,capped:page.limitReached===true};
}
/** Exact public global status schema; no credentials or invented wallet endpoint. */
export async function readGlobalHistoryStatus(transport:typeof fetch=fetch,signal?:AbortSignal) {
  const response=await transport('https://data-api.polymarket.com/v2/status',{method:'GET',redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(5000),...(signal?[signal]:[])])});
  if(!response.ok||!response.body)throw new Error('Indexer status unavailable.');
  const reader=response.body.getReader();let bytes=0,text='';const decoder=new TextDecoder();
  try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>65536){await reader.cancel();throw new Error('Indexer status oversized.');}text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
  return dataStatusSchema.parse(JSON.parse(text));
}
