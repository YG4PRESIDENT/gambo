export const LEAGUES = [
  { id: 'nfl', label: 'NFL', name: 'Football', color: '#c9f56b' },
  { id: 'cfb', label: 'CFB', name: 'College Football', color: '#b7a0ff' },
  { id: 'nba', label: 'NBA', name: 'Basketball', color: '#f3a76f' },
] as const;

export type LeagueId = (typeof LEAGUES)[number]['id'];

export type PickReference = {
  eventId: string;
  marketId: string;
  outcomeIndex: number;
};

export type Pick = PickReference & {
  key: string;
  label: string;
  question: string;
  eventTitle: string;
  eventSlug: string;
  league: LeagueId;
  startsAt: string;
  marketPrice: number;
  tokenId: string | null;
  rules: string;
};

export type Game = {
  id: string;
  title: string;
  slug: string;
  league: LeagueId;
  startsAt: string;
  volume: number;
  picks: Pick[];
};

export type MarketFeed = {
  games: Game[];
  fetchedAt: string;
  unavailableLeagues: LeagueId[];
};

export type SharedTake = {
  v: 1;
  text: string;
  picks: PickReference[];
  stakeCents: number;
};

export type SavedTake = SharedTake & { code: string; savedAt: string; labels: string[] };

export type Estimate =
  | { kind: 'estimate'; grossReturn: string; cost: string; fetchedAt: string }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'combo-unavailable'; reason: string };

export function pickKey(pick: PickReference): string {
  return `${pick.marketId}:${pick.outcomeIndex}`;
}
