import { z } from '@gambo/core/validation';
import { getMarketCatalog } from '../src/lib/server/markets/catalog';
import { kalshiInventory, kalshiTermsHash, rulesHash } from '../src/lib/server/reference/kalshi';
import { compareCanonicalMarket, canonicalDictionarySummary } from '../src/lib/server/reference/canonical-sports';
import { polymarketTermsHash } from '../src/lib/server/reference/equivalence';
// Default read-only evidence report. Runtime quote references persist equivalent checks;
// no manual approval entry or arbitrary pair seeding is necessary or performed here.
async function main(){
 const args=process.argv.slice(2);if(args.length>1)throw new Error('Use one competition: nfl, cfb or nba.');
 const competition=z.enum(['nfl','cfb','nba']).parse(args[0]??'nfl');
 const [catalog,...books]=await Promise.all([getMarketCatalog(),...(['GAME','SPREAD','TOTAL']as const).map((kind)=>kalshiInventory(competition,fetch,kind))]);
 const candidates=books.flatMap((b)=>b.markets),evaluations=[];
 for(const event of catalog.events.filter((e)=>e.competition===competition).slice(0,20))for(const market of event.markets.filter((m)=>m.outcomes.length===2&&m.rules).slice(0,10))for(const side of market.outcomes)for(const candidate of candidates){
  const proof=compareCanonicalMarket(event,market,side.index,candidate);if(!proof.canonicalKey)continue;
  evaluations.push({...proof,legKey:`${event.id}:${market.id}:${side.index}`,ticker:candidate.ticker,polymarketRulesHash:rulesHash(market.rules!),kalshiRulesHash:rulesHash(`${candidate.rules_primary}\n${candidate.rules_secondary??''}`),polymarketTermsHash:polymarketTermsHash(event,market,side.index),kalshiTermsHash:kalshiTermsHash(candidate)});
 }
 console.log(JSON.stringify({competition,dictionary:canonicalDictionarySummary(),catalogPartial:catalog.truncatedCompetitions.includes(competition),referencePartial:books.some((b)=>b.hasMore),evaluations:evaluations.slice(0,100),verifiedExactPairs:evaluations.filter((e)=>e.termsVerified).length,
  warning:'Names are not settlement equivalence. Only fully recognized identical rules may verify; observed standard cancellation/postponement differences remain rejections. No price/financial authorization or guaranteed arbitrage.'},null,2));
}
void main().catch(()=>{console.error('Canonical public discovery unavailable. No pair/equivalence was fabricated.');process.exitCode=1;});
