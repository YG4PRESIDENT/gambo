import { getCatalogEvent, getMarketCatalog } from './markets/catalog';
import { isPhaseOneCompetition, type CatalogEvent } from '../domain/markets';
import { pickKey, type Game, type MarketFeed, type Pick } from '../types';

/** Compatibility projection for the old read/share UI, not the Phase 1 catalog contract.
 * The canonical /api/catalog retains every market type and both YES/NO outcomes.
 */
export function legacyGame(event: CatalogEvent): Game | null {
  if (!isPhaseOneCompetition(event.competition) || !event.startsAt) return null;
  const picks: Pick[] = [];
  for (const market of event.markets) {
    if (market.marketType !== 'moneyline' || market.clobStatus !== 'open') continue;
    const binary = market.outcomes[0]?.label.toLowerCase() === 'yes' && market.outcomes[1]?.label.toLowerCase() === 'no';
    for (const outcome of market.outcomes) {
      if (binary && outcome.index !== 0) continue;
      if (!outcome.referencePrice || !outcome.clobTokenId) continue;
      const price = Number(outcome.referencePrice);
      if (price <= 0 || price >= 1) continue;
      const match = /^Will (.+?) win(?: on \d{4}-\d{2}-\d{2})?\?$/.exec(market.question);
      const label = binary ? match?.[1] || market.groupTitle || market.question : outcome.label;
      const ref = { eventId: event.id, marketId: market.id, outcomeIndex: outcome.index };
      picks.push({ ...ref, key: pickKey(ref), label, question: market.question, eventTitle: event.title,
        eventSlug: event.slug, league: event.competition, startsAt: event.startsAt,
        marketPrice: price, tokenId: outcome.clobTokenId, rules: market.rules || 'Market rules are currently unavailable.' });
    }
  }
  return picks.length ? { id: event.id, title: event.title, slug: event.slug, league: event.competition, startsAt: event.startsAt, volume: event.volume, picks } : null;
}

export async function getMarketFeed(): Promise<MarketFeed> {
  const catalog = await getMarketCatalog();
  return { games: catalog.events.map(legacyGame).filter((game): game is Game => game !== null),
    fetchedAt: catalog.fetchedAt, unavailableLeagues: catalog.unavailableCompetitions };
}

export async function getGame(eventId: string): Promise<Game | null> {
  const event = await getCatalogEvent(eventId);
  return event ? legacyGame(event) : null;
}
