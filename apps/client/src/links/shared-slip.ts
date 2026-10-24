import { z } from '@gambo/core/validation';
import type { CatalogEvent } from '@gambo/core/markets';
import { publicSlipSchema, sharedLegSchema, type PublicSlip } from '@gambo/core/sharing';
import type { Selection } from '../state/slip-model';

/** Recheck identical fixture/outcome/rules. A similar market is never a copy. */
export function resolveSharedSelections(raw: PublicSlip, events: readonly CatalogEvent[]): Selection[] {
  const share = publicSlipSchema.parse(raw);
  return share.legs.map((leg, index) => {
    const matchingEvents = events.filter((event) => event.id === leg.eventId);
    const event = matchingEvents.length === 1 ? matchingEvents[0] : null;
    const matchingMarkets = event?.markets.filter((market) => market.id === leg.marketId && market.eventId === event.id) ?? [];
    const market = matchingMarkets.length === 1 ? matchingMarkets[0] : null;
    const matchingOutcomes = market?.outcomes.filter((outcome) => outcome.index === leg.outcomeIndex) ?? [];
    const outcome = matchingOutcomes.length === 1 ? matchingOutcomes[0] : null;
    if (!event || !market || !outcome) throw new Error('The original exact selection is unavailable. Choose current markets manually; no substitute was copied.');
    const current = sharedLegSchema.parse({ eventId: event.id, marketId: market.id, outcomeIndex: outcome.index,
      competition: event.competition, eventTitle: event.title, startsAt: event.startsAt, question: market.question,
      outcomeLabel: outcome.label, marketType: market.marketType, groupTitle: market.groupTitle, line: market.line, rules: market.rules });
    if (JSON.stringify(current) !== JSON.stringify(leg)) throw new Error('The original fixture or settlement terms changed. Review current markets manually; nothing was copied.');
    return { leg: { eventId: event.id, marketId: market.id, outcomeIndex: outcome.index },
      label: `${event.title} · ${market.question} — ${outcome.label}`, weight: share.mode === 'basket' ? String(share.weightsBps![index]) : '0' };
  });
}
export function sharedSlipPath(id: string): `/s/${string}` {
  return `/s/${z.uuid().parse(id)}`;
}
/** No guessed production domain. Custom scheme opening is handled by Expo Router. */
export function sharedSlipUrl(id: string, configuredOrigin?: string): string {
  if (!configuredOrigin) throw new Error('An owner-verified public link origin is required.');
  const origin = new URL(configuredOrigin);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.port || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid public link origin.');
  return `${origin.origin}${sharedSlipPath(id)}`;
}
