import 'server-only';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from '@gambo/core/validation';
import { bestAskFromBids, edgeBps, type SharpEdge } from '@gambo/core/supertake';
import { parseUnits } from '@gambo/core/money';
import { legKey } from '@gambo/core/bets';
import type { SandboxPricedLeg } from '@gambo/core/sandbox';
import type { CatalogEvent, CatalogMarket } from '@gambo/core/markets';
import { compareInformationalMarket } from './canonical-sports';
const origin='https://api.elections.kalshi.com/trade-api/v2';
export const KALSHI_CACHE_MS=15000;
const ticker=z.string().regex(/^[A-Z0-9-]{1,120}$/);
const marketSchema=z.object({ticker,title:z.string(),event_ticker:z.string().optional(),subtitle:z.string().optional(),yes_sub_title:z.string().optional(),no_sub_title:z.string().optional(),
  strike_type:z.string().optional(),custom_strike:z.record(z.string(),z.unknown()).optional(),floor_strike:z.number().nullable().optional(),cap_strike:z.number().nullable().optional(),
  rules_primary:z.string(),rules_secondary:z.string().optional(),status:z.string(),close_time:z.string().optional(),expected_expiration_time:z.string().optional()});
export type ReferencePair={legKey:string;ticker:string;side:'yes'|'no';polymarketRulesHash:string;kalshiRulesHash:string;reviewRef:string;
  expiresAt?:string;polymarketTermsHash?:string;kalshiTermsHash?:string};
export const INFORMATIONAL_REFERENCE_PAIRS:readonly ReferencePair[]=[]; // Explicit fixture injection; never legal settlement/arbitrage approval.
export const rulesHash=(rules:string)=>createHash('sha256').update(rules).digest('hex');
export function kalshiTermsHash(m:z.infer<typeof marketSchema>){return rulesHash(JSON.stringify({ticker:m.ticker,event:m.event_ticker,title:m.title,subtitle:m.subtitle,yes:m.yes_sub_title,no:m.no_sub_title,
  strike:m.strike_type,custom:m.custom_strike,floor:m.floor_strike,cap:m.cap_strike,close:m.close_time,expiration:m.expected_expiration_time,rules:m.rules_primary,secondary:m.rules_secondary}));}
const cache=new Map<string,{at:number;data:unknown}>(),pending=new Map<string,Promise<unknown>>();
async function publicJson(path:string,transport:typeof fetch=fetch):Promise<unknown>{
  const cached=cache.get(path);if(transport===fetch&&cached&&Date.now()-cached.at<KALSHI_CACHE_MS)return cached.data;
  if(transport===fetch&&pending.has(path))return pending.get(path)!;
  const work=(async()=>{
    const response=await transport(`${origin}${path}`,{redirect:'error',signal:AbortSignal.timeout(6500),headers:{Accept:'application/json'},cache:'no-store'});
    if(!response.ok)throw new Error('Kalshi public feed unavailable');const reader=response.body?.getReader();if(!reader)throw new Error('Empty public feed');
    const chunks:Uint8Array[]=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2000000){await reader.cancel();throw new Error('Public reference bound exceeded');}chunks.push(value);}}finally{reader.releaseLock();}
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if(transport===fetch){if(cache.size>=128)cache.delete(cache.keys().next().value!);cache.set(path,{at:Date.now(),data});}return data;
  })();
  if(transport!==fetch)return work;pending.set(path,work);try{return await work;}finally{pending.delete(path);}
}
const pairSchema=z.object({legKey:z.string().regex(/^[1-9]\d*:[1-9]\d*:[01]$/),ticker,side:z.enum(['yes','no']),polymarketRulesHash:z.string().regex(/^[a-f0-9]{64}$/),kalshiRulesHash:z.string().regex(/^[a-f0-9]{64}$/),
  polymarketTermsHash:z.string().regex(/^[a-f0-9]{64}$/),kalshiTermsHash:z.string().regex(/^[a-f0-9]{64}$/),reviewRef:z.string().min(1).max(300),expiresAt:z.iso.datetime()}).strict();
async function fileReferencePairs():Promise<readonly ReferencePair[]>{
  const path=process.env.KALSHI_REVIEWED_PAIRS_FILE??'config/kalshi-pairs.json';
  if(!/^config\/[a-zA-Z0-9_-]+\.json$/.test(path))return [];
  try{const bytes=await readFile(join(process.cwd(),'config',path.slice('config/'.length)));if(bytes.length>524288)return [];const pairs=z.array(pairSchema).max(200).parse(JSON.parse(bytes.toString('utf8')));
    if(new Set(pairs.map((p)=>p.legKey)).size!==pairs.length)return [];return pairs.filter((p)=>Date.parse(p.expiresAt)>Date.now());}catch{return [];}
}
export async function informationalPairSummary(){
  try{const {nodeFinancialDatabase}=await import('../trading/runtime');const r=await nodeFinancialDatabase().from('gambo_reference_evaluations').select('leg_key,ticker,observed_at,expires_at').eq('state','informational').limit(200);
    if(r.error)throw new Error('Reference registry unavailable');return {available:true,observedPairs:r.data??[],observedPairCount:r.data?.length??0,comparison_mode:'INFORMATIONAL_BENCHMARK' as const,settlementEquivalent:false as const};
  }catch{return {available:false,observedPairs:[],observedPairCount:0,comparison_mode:'INFORMATIONAL_BENCHMARK' as const,settlementEquivalent:false as const};}
}
export async function reviewedReferencePairs():Promise<readonly ReferencePair[]>{
  const file=await fileReferencePairs();
  try { const {nodeFinancialDatabase}=await import('../trading/runtime');const result=await nodeFinancialDatabase().from('gambo_reference_evaluations').select('evidence').eq('state','informational').eq('comparison_mode','INFORMATIONAL_BENCHMARK').gt('expires_at',new Date().toISOString()).limit(200);
    if(result.error)return file;const pairs=(result.data??[]).flatMap((row)=>{const parsed=pairSchema.safeParse(row.evidence.pair);return parsed.success?[parsed.data]:[];});
    return [...file,...pairs.filter((p)=>!file.some((f)=>f.legKey===p.legKey))];
  }catch{return file;}
}
const series={nfl:'KXNFL',cfb:'KXNCAAF',nba:'KXNBA'} as const;
export async function automaticReferencePairs(event:CatalogEvent,market:CatalogMarket,index:number):Promise<readonly ReferencePair[]>{
  if(!event.fixture||!event.startsAt||!['nfl','cfb','nba'].includes(event.competition))return [];
  const kind=/^moneyline$/.test(market.marketType)?'GAME':/^spreads?$/.test(market.marketType)?'SPREAD':/^totals?$/.test(market.marketType)?'TOTAL':null;
  if(!kind)return [];const pairs:ReferencePair[]=[];
  try{const candidates=await kalshiInventory(event.competition as keyof typeof series,fetch,kind),{polymarketTermsHash}=await import('./equivalence');
    const polyHash=polymarketTermsHash(event,market,index),expiresAt=new Date(Date.now()+KALSHI_CACHE_MS).toISOString();
    for(const candidate of candidates.markets){const match=compareInformationalMarket(event,market,index,candidate);if(!match.canonicalKey)continue;
      const pair:ReferencePair={legKey:`${event.id}:${market.id}:${index}`,ticker:candidate.ticker,side:match.side!,polymarketRulesHash:rulesHash(market.rules??''),kalshiRulesHash:rulesHash(`${candidate.rules_primary}\n${candidate.rules_secondary??''}`),
        polymarketTermsHash:polyHash,kalshiTermsHash:kalshiTermsHash(candidate),reviewRef:`automatic:${match.matcherVersion}:${match.canonicalKey}`,expiresAt};
      if(match.informationalMatch)pairs.push(pair);
      try{const {nodeFinancialDatabase}=await import('../trading/runtime');await nodeFinancialDatabase().from('gambo_reference_evaluations').upsert({leg_key:pair.legKey,ticker:pair.ticker,polymarket_terms_hash:polyHash,kalshi_terms_hash:pair.kalshiTermsHash,
        state:match.informationalMatch?'informational':'rejected',comparison_mode:'INFORMATIONAL_BENCHMARK',evidence:{...match,pair},observed_at:new Date().toISOString(),expires_at:expiresAt},{onConflict:'leg_key,ticker,polymarket_terms_hash,kalshi_terms_hash'});}catch{/* Persisted evidence is useful but cannot fabricate a comparison. */}
    }
  }catch{/* Public data/DB outages never imply equivalence or zero prices. */}return pairs;
}
/** Informational candidate discovery only. No equivalent-rulebook, trading or hedge claim. */
export async function kalshiInventory(competition:keyof typeof series='nfl',transport:typeof fetch=fetch,kind:'GAME'|'SPREAD'|'TOTAL'='GAME'){
  const raw=await publicJson(`/markets?limit=100&series_ticker=${series[competition]}${kind}&status=open`,transport);
  const data=z.object({markets:z.array(marketSchema).max(100),cursor:z.string().optional()}).parse(raw);
  return {markets:data.markets,hasMore:!!data.cursor,competition,observedAt:new Date(Date.now()).toISOString(),settlementVerified:false as const};
}
let inventory:{at:number;result:{count:number;checkedAt:string;available:boolean}}|null=null;
let statusPending:Promise<{count:number;checkedAt:string;available:boolean}>|null=null;
export async function kalshiFeedStatus(){
  if(inventory&&Date.now()-inventory.at<KALSHI_CACHE_MS)return inventory.result;if(statusPending)return statusPending;
  statusPending=(async()=>{let count=0,available=false;try{const r=await kalshiInventory();count=r.markets.length;available=true;}catch{/* Unavailable, never zero-price authority. */}
    const result={count,checkedAt:new Date().toISOString(),available};inventory={at:Date.now(),result};return result;})().finally(()=>{statusPending=null;});return statusPending;
}
export async function readKalshiBenchmark(pair:ReferencePair,transport?:typeof fetch,now=Date.now()) {
  ticker.parse(pair.ticker); if(pair.expiresAt&&Date.parse(pair.expiresAt)<=now)throw new Error('Reference expired.');
  const meta=z.object({market:marketSchema}).parse(await publicJson(`/markets/${pair.ticker}`,transport)).market;
  if(meta.ticker!==pair.ticker||!['active','open'].includes(meta.status)||rulesHash(`${meta.rules_primary}\n${meta.rules_secondary??''}`)!==pair.kalshiRulesHash
    ||(pair.kalshiTermsHash&&kalshiTermsHash(meta)!==pair.kalshiTermsHash))throw new Error('Reference metadata changed.');
  const path=`/markets/${pair.ticker}/orderbook?depth=20`,book=bestAskFromBids(await publicJson(path,transport),pair.side);
  if(!book)throw new Error('No observed side reference level.');
  return {...book,ticker:pair.ticker,observedAt:new Date(transport?now:cache.get(path)?.at??now).toISOString(),comparison_mode:'INFORMATIONAL_BENCHMARK' as const,rulesDiffer:true as const};
}
export async function compareKalshiLeg(leg:SandboxPricedLeg,options:{model:boolean;rules:string;pairs?:readonly ReferencePair[];transport?:typeof fetch;now?:number;executionAskPpm?:string;polymarketTermsHash?:string;sharesUnits?:string;event?:CatalogEvent;market?:CatalogMarket}):Promise<SharpEdge>{
  const now=options.now??Date.now(),key=legKey(leg),execution=options.executionAskPpm?BigInt(options.executionAskPpm):BigInt(leg.pricePpm)+2000n<1000000n?BigInt(leg.pricePpm)+2000n:999999n;
  if(execution<=0n||execution>=1000000n||(!options.model&&!options.executionAskPpm))throw new Error('Fresh execution price required');
  const base={legKey:key,observedAt:new Date(now).toISOString(),executionAskPpm:execution.toString(),executionIsModel:options.model,referenceFeeIncluded:false as const};
  const known=options.pairs??await reviewedReferencePairs();
  const pairs=known.some((p)=>p.legKey===key)?known:options.event&&options.market?await automaticReferencePairs(options.event,options.market,leg.outcomeIndex):known;
  const pair=pairs.find((p)=>p.legKey===key&&p.reviewRef&&p.polymarketRulesHash===rulesHash(options.rules)&&(!p.expiresAt||Date.parse(p.expiresAt)>now)
    &&(!p.polymarketTermsHash||p.polymarketTermsHash===options.polymarketTermsHash));
  if(pair)try{
    const book=await readKalshiBenchmark(pair,options.transport,now);
    const enough=!options.sharesUnits||parseUnits(book.quantity)>=BigInt(options.sharesUnits);
    return {...base,observedAt:book.observedAt,source:'kalshi',ticker:pair.ticker,referenceAskPpm:book.askPpm,
      comparison_mode:'INFORMATIONAL_BENCHMARK',rulesDiffer:true,referenceSizeSufficient:enough,
      improvementBps:null,reason:'Informational Reference Price (Different Venue Rules Apply). Not an executable quote, equivalent settlement, hedge, payout advantage or arbitrage. Fees/depth remain separate.',termsVerified:false};
  }catch{/* Expired, mismatched, thin or offline evidence is not reused. */}
  if(options.model){const seed=Number.parseInt(rulesHash(key).slice(0,6),16),reference=execution+BigInt(18000+seed%24000),bounded=reference<1000000n?reference:999999n;
    return {...base,source:'model',comparison_mode:'SANDBOX_MODEL',ticker:null,referenceAskPpm:bounded.toString(),improvementBps:edgeBps(execution.toString(),bounded.toString()),reason:'Explicit Sandbox reference model. Not a Kalshi observation.',termsVerified:false};}
  return {...base,source:'unavailable',comparison_mode:'UNAVAILABLE',ticker:null,referenceAskPpm:null,improvementBps:null,termsVerified:false,reason:pair?'Fresh informational reference unavailable.':'No fresh canonical fixture/side/line informational reference. Different legal rules are allowed; live mode never substitutes a model price.'};
}
