import { z } from '@gambo/core/validation';
import { getMarketCatalog } from '../src/lib/server/markets/catalog';
import { kalshiInventory,kalshiTermsHash,rulesHash } from '../src/lib/server/reference/kalshi';
import { polymarketTermsHash } from '../src/lib/server/reference/equivalence';
// Public read-only research. This command NEVER writes/approves config/kalshi-pairs.json.
async function main(){
  const args=process.argv.slice(2);if(args.length>1)throw new Error('Use at most one competition: nfl, cfb or nba.');
  const competition=z.enum(['nfl','cfb','nba']).parse(args[0]??'nfl');
  const [catalog,reference]=await Promise.all([getMarketCatalog(),kalshiInventory(competition)]);
  const words=(s:string)=>new Set(s.toLowerCase().match(/[a-z]{4,}/g)??[]),suggestions=[];
  for(const event of catalog.events.filter((e)=>e.competition===competition).slice(0,20))for(const market of event.markets.filter((m)=>m.clobStatus==='open'&&m.outcomes.length===2&&m.rules).slice(0,10)){
    const tokens=words(event.title);
    const candidates=reference.markets.filter((m)=>[...words(`${m.title} ${m.rules_primary}`)].filter((w)=>tokens.has(w)).length>=2).slice(0,3);
    for(const side of market.outcomes)for(const candidate of candidates)suggestions.push({legKey:`${event.id}:${market.id}:${side.index}`,polymarket:{fixture:event.title,startsAt:event.startsAt,question:market.question,outcome:side.label,rules:market.rules,
      rulesHash:rulesHash(market.rules!),termsHash:polymarketTermsHash(event,market,side.index)},kalshi:{ticker:candidate.ticker,title:candidate.title,rules_primary:candidate.rules_primary,rules_secondary:candidate.rules_secondary,
      rulesHash:rulesHash(`${candidate.rules_primary}\n${candidate.rules_secondary??''}`),termsHash:kalshiTermsHash(candidate)},settlementVerified:false});
  }
  console.log(JSON.stringify({competition,referenceHasMore:reference.hasMore,suggestions:suggestions.slice(0,100),warning:'Research candidates ONLY. Independently review exact fixture/stat/threshold/period/outcome, overtime/tie, postponement/cancellation/fair-price treatment. No arbitrage or approved pair inferred.'},null,2));
}
void main().catch(()=>{console.error('Public discovery unavailable. No pair was approved or written.');process.exitCode=1;});
