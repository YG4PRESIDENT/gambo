import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { draftInputSchema } from '@gambo/core/bets';
import { executionEnvironment } from '@gambo/core/execution-env';
import { getMarketCatalog } from '../markets/catalog';
import { liveAiConfiguration,liveCopilot } from '../interpretation/live-copilot';
import { ApiError } from '../api-v1';
import type { Actor } from '../trading/bridge';
export async function liveFuelAnalysis(actor:Actor,db:SupabaseClient,raw:unknown){
  const input=z.object({id:z.uuid(),kind:z.enum(['deep_scan','hedge']),input:draftInputSchema}).strict().parse(raw);
  if(executionEnvironment(process.env)!=='live')throw new ApiError(404,'NOT_FOUND','Use the separate Sandbox realm.');
  const fingerprint=createHash('sha256').update(JSON.stringify({kind:input.kind,input:input.input})).digest('hex');
  const prior=await db.from('gambo_fuel_actions').select('fingerprint,kind,result').eq('id',input.id).eq('owner_id',actor.id).maybeSingle();
  if(prior.error)throw new ApiError(503,'FUEL_STORAGE_UNAVAILABLE','Check your original analysis.');
  if(prior.data){if(prior.data.fingerprint!==fingerprint||prior.data.kind!==input.kind)throw new ApiError(409,'FUEL_IDEMPOTENCY_CONFLICT','Original analysis inputs changed.');return {action:prior.data.result};}
  const user=await db.from('gambo_users').select('fuel_balance').eq('id',actor.id).single();
  if(user.error||user.data.fuel_balance<1)throw new ApiError(409,'FUEL_EMPTY','Top up Fuel before running another analysis.');
  const config=liveAiConfiguration();if(!config.enabled)throw new ApiError(503,'LIVE_ANALYSIS_UNAVAILABLE','Approved live compute is not configured. No Fuel was consumed.');
  const result=await liveCopilot(input.input.text,await getMarketCatalog(),{deepScan:input.kind==='deep_scan',reserve:async(slot)=>{
    // Stable per-original-analysis/per-provider IDs: no replay can buy another model attempt.
    const hex=createHash('sha256').update(`${input.id}:${slot}`).digest('hex');
    const id=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
    const r=await db.rpc('gambo_reserve_ai',{p_id:id,p_daily:config.daily,p_minute:config.minute});return !r.error&&r.data===true;
  }});
  if(result.engine==='catalog-copilot'||result.questions.length)throw new ApiError(503,'LIVE_ANALYSIS_UNCONFIRMED','Live analysis was not completed. Read the original analysis ID; no Fuel was consumed. Do not automatically create another ID.');
  const keys=(legs:readonly {eventId:string;marketId:string;outcomeIndex:number}[])=>legs.map((l)=>`${l.eventId}:${l.marketId}:${l.outcomeIndex}`).sort().join('|');
  if(keys(result.selections.map((s)=>s.leg))!==keys(input.input.legs))throw new ApiError(409,'ANALYSIS_TERMS_CHANGED','The model did not preserve your exact selected terms. No Fuel was consumed.');
  const action={id:input.id,engine:result.engine,heading:input.kind==='deep_scan'?'Live Catalog Edge Review':'Read-only Hedge Scope Review',
    summary:`${result.explanation} ${input.kind==='hedge'?'Opposing every Combo leg is not a complete hedge: mixed outcomes can lose both.':''} No executable hedge/arbitrage, price, profit or order is implied. Read a fresh owned quote for same-settlement Kalshi prices.`,createdAt:new Date().toISOString()};
  const saved=await db.rpc('gambo_consume_fuel',{p_owner:actor.id,p_id:input.id,p_kind:input.kind,p_fingerprint:fingerprint,p_result:action});
  if(saved.error)throw new ApiError(503,'FUEL_STATUS_UNKNOWN','Read this original analysis ID and Fuel history before running anything again.');return saved.data;
}
