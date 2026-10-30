import type { CatalogEvent, CatalogMarket } from '@gambo/core/markets';
import { rulesHash } from './kalshi';
/** Binds more than boilerplate rules: rescheduled/renamed fixtures and changed sides invalidate review. */
export function polymarketTermsHash(event:CatalogEvent,market:CatalogMarket,index:number){
  return rulesHash(JSON.stringify({eventId:event.id,title:event.title,competition:event.competition,startsAt:event.startsAt,fixture:event.fixture,
    marketId:market.id,question:market.question,type:market.marketType,line:market.line,outcome:market.outcomes.find((o)=>o.index===index)?.label,
    rules:market.rules,semantics:market.semantics}));
}
