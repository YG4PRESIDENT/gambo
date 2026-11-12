import type { Game, LeagueId, MarketFeed, Pick } from '../src/lib/types';

export function makePick(overrides: Partial<Pick> = {}): Pick {
  return {
    eventId: '101', marketId: '1001', outcomeIndex: 0, key: '1001:0',
    label: 'Broncos', question: 'Broncos vs. Chiefs', eventTitle: 'Broncos vs. Chiefs',
    eventSlug: 'nfl-den-kc-2099-12-31', league: 'nfl', startsAt: '2099-12-31T20:00:00.000Z',
    marketPrice: 0.6, tokenId: '123456', rules: 'This market resolves to the winner, including overtime.',
    ...overrides,
  };
}

function game(eventId: string, marketId: string, league: LeagueId, teams: string[]): Game {
  const title = `${teams[0]} vs. ${teams[1]}`;
  return {
    id: eventId, title, league, slug: `${league}-game-${eventId}`, startsAt: '2099-12-31T20:00:00.000Z', volume: 12_000,
    picks: teams.map((team, index) => makePick({ eventId, marketId, league, key: `${marketId}:${index}`, outcomeIndex: index, label: team, eventTitle: title, eventSlug: `${league}-game-${eventId}`, question: title, marketPrice: index ? 0.4 : 0.6 })),
  };
}

export const fixtureGames = [
  game('101', '1001', 'nfl', ['Broncos', 'Chiefs']),
  game('102', '1002', 'nfl', ['Bills', 'Jets']),
  game('103', '1003', 'nba', ['Warriors', 'Lakers']),
  game('104', '1004', 'cfb', ['Georgia', 'Alabama']),
];

export const fixtureFeed: MarketFeed = { games: fixtureGames, fetchedAt: new Date().toISOString(), unavailableLeagues: [] };

export function rawEvent() {
  return {
    id: '101', title: 'Broncos vs. Chiefs', slug: 'nfl-den-kc-2099-12-31',
    active: true, closed: false, startTime: '2099-12-31T20:00:00Z', volume: 12_000,
    series: [{ id: '12185' }], sport: { sport: 'nfl' },
    markets: [{
      id: '1001', version: 'v1', question: 'Broncos vs. Chiefs', description: 'Including overtime.',
      active: true, closed: false, acceptingOrders: true, enableOrderBook: true,
      sportsMarketType: 'moneyline', outcomes: '["Broncos","Chiefs"]',
      outcomePrices: '["0.6","0.4"]', clobTokenIds: '["1099511751232","1099512282097"]',
    }],
  };
}
