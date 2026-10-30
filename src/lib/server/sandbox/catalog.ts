import 'server-only';
import { catalogEventSchema, type CatalogEvent, type MarketCatalog, type PhaseOneCompetition } from '@gambo/core/markets';
import { legKey, type DraftInput } from '@gambo/core/bets';
import { sandboxPricedLegSchema, type SandboxPricedLeg } from '@gambo/core/sandbox';
import { createCatalogProvider } from '../markets/catalog';

const live = createCatalogProvider({ maxPages: 1, ttlMs: 60000 });
let lastLive: MarketCatalog | null = null;
type PracticeCatalog = Omit<MarketCatalog, 'source'> & { source: 'sandbox-fixture' };
export function practiceCatalog(now = Date.now()): PracticeCatalog {
  const games: [PhaseOneCompetition, string, string, string][] = [
    ['nfl', 'Denver Broncos', 'Kansas City Chiefs', '0.55'], ['nfl', 'Pittsburgh Steelers', 'New Orleans Saints', '0.48'],
    ['cfb', 'Alabama Crimson Tide', 'Georgia Bulldogs', '0.46'], ['cfb', 'Ohio State Buckeyes', 'Michigan Wolverines', '0.61'],
    ['nba', 'Los Angeles Lakers', 'Boston Celtics', '0.43'], ['nba', 'Golden State Warriors', 'New York Knicks', '0.52'],
  ];
  const events = games.map(([competition, a, b, probability], index) => {
    const id = String(990000000000 + index), marketId = String(991000000000 + index);
    return catalogEventSchema.parse({ id, title: `${a} vs. ${b}`, slug: `practice-${competition}-${index}`, competition,
      sport: competition === 'nba' ? 'basketball' : 'american-football', startsAt: new Date(now + 86400000).toISOString(), live: false, volume: 0,
      markets: [{ id: marketId, eventId: id, question: `${a} vs. ${b}`, slug: `practice-moneyline-${index}`, marketType: 'moneyline',
        rules: 'Practice fixture only. Choose the winning team; use the result simulator to settle this virtual position. Combo: every selected team must win.',
        conditionId: null, groupTitle: null, line: null, clobStatus: 'open', comboStatus: 'enabled', outcomes: [
          { index: 0, label: a, clobTokenId: null, comboPositionId: null, referencePrice: probability },
          { index: 1, label: b, clobTokenId: null, comboPositionId: null, referencePrice: String((100 - Math.round(Number(probability) * 100)) / 100) },
        ] }, ...(index === 0 ? [
          { id: String(992000000000), eventId: id, question: 'Bo Nix: 2+ passing touchdowns', slug: 'practice-nix-2-pass-td', marketType: 'player_prop',
            rules: 'Practice fixture. YES if Bo Nix records at least 2 passing touchdowns in this exact game, including overtime. Rushing touchdowns do not count.', conditionId: null,
            groupTitle: 'Passing touchdowns', line: '2', clobStatus: 'open', comboStatus: 'enabled', outcomes: [
              { index: 0, label: 'Yes · 2+ passing TDs', clobTokenId: null, comboPositionId: null, referencePrice: '0.44' },
              { index: 1, label: 'No · fewer than 2 passing TDs', clobTokenId: null, comboPositionId: null, referencePrice: '0.56' }] },
          { id: String(993000000000), eventId: id, question: 'Kansas City Chiefs team total: under 20 points', slug: 'practice-chiefs-under-20', marketType: 'team_total',
            rules: 'Practice fixture. YES if Kansas City scores fewer than 20 points in this exact game, including overtime. This is opponent team total, not game total.', conditionId: null,
            groupTitle: 'Chiefs points', line: '20', clobStatus: 'open', comboStatus: 'enabled', outcomes: [
              { index: 0, label: 'Yes · Chiefs under 20', clobTokenId: null, comboPositionId: null, referencePrice: '0.39' },
              { index: 1, label: 'No · Chiefs 20 or more', clobTokenId: null, comboPositionId: null, referencePrice: '0.61' }] },
          { id: String(994000000000), eventId: id, question: 'Broncos vs Chiefs game total: under 41.5 points', slug: 'practice-game-under-41-5', marketType: 'total',
            rules: 'Practice fixture. YES if combined points are below 41.5, including overtime. A different winning condition from either team total.', conditionId: null,
            groupTitle: 'Combined points', line: '41.5', clobStatus: 'open', comboStatus: 'enabled', outcomes: [
              { index: 0, label: 'Yes · game under 41.5', clobTokenId: null, comboPositionId: null, referencePrice: '0.52' },
              { index: 1, label: 'No · game over 41.5', clobTokenId: null, comboPositionId: null, referencePrice: '0.48' }] },
        ] : index === 4 ? [{ id: '995000000000', eventId: id, question: 'LeBron James: 25+ points', slug: 'practice-lebron-25-points', marketType: 'player_prop',
          rules: 'Practice fixture only. YES if LeBron James scores at least 25 points in this Lakers–Celtics game, including overtime. Not rebounds, assists or a different fixture.', conditionId: null,
          groupTitle: 'Player points', line: '25', clobStatus: 'open', comboStatus: 'enabled', outcomes: [
            { index: 0, label: 'Yes · 25+ points', clobTokenId: null, comboPositionId: null, referencePrice: '0.58' },
            { index: 1, label: 'No · fewer than 25 points', clobTokenId: null, comboPositionId: null, referencePrice: '0.42' }] }] : [])], });
  });
  return { source: 'sandbox-fixture', priceKind: 'indicative', fetchedAt: new Date(now).toISOString(), coverage: { eventEndDateMin: new Date(now).toISOString() },
    events, unavailableCompetitions: [], truncatedCompetitions: [] };
}
export async function sandboxCatalog(source: 'live' | 'practice'): Promise<{ catalog: MarketCatalog | PracticeCatalog; source: 'live' | 'cached' | 'practice' }> {
  if (source === 'practice') return { catalog: practiceCatalog(), source: 'practice' };
  try {
    const catalog = await live.getCatalog();
    if (!catalog.events.some((event) => event.markets.length)) throw new Error('Empty live inventory');
    lastLive = catalog; return { catalog, source: 'live' };
  } catch {
    if (lastLive) return { catalog: lastLive, source: 'cached' };
    return { catalog: practiceCatalog(), source: 'practice' };
  }
}
export async function pricedSandboxLegs(input: DraftInput, source: 'live' | 'practice'): Promise<SandboxPricedLeg[]> {
  const result = await sandboxCatalog(source);
  const events = new Map<string, CatalogEvent>(result.catalog.events.map((event) => [event.id, event]));
  const practice = practiceCatalog();
  return input.legs.map((leg) => {
    // Existing selections retain their exact realm/ID; never replace a real leg with a fixture.
    const event = events.get(leg.eventId) ?? (source === 'practice' ? practice.events.find((event) => event.id === leg.eventId) : undefined);
    const market = event?.markets.find((market) => market.id === leg.marketId);
    const outcome = market?.outcomes.find((outcome) => outcome.index === leg.outcomeIndex);
    if (!event || !market || !outcome?.referencePrice || market.clobStatus !== 'open') throw new Error('Refresh this exact market before locking in.');
    const [whole, fraction = ''] = outcome.referencePrice.split('.');
    const ppm = BigInt(whole!) * 1000000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'));
    return sandboxPricedLegSchema.parse({ ...leg, label: `${market.question} — ${outcome.label}`, pricePpm: ppm.toString(),
      source: result.source === 'practice' ? 'practice-fixture' : result.source === 'cached' ? 'cached-reference' : 'live-reference' });
  });
}
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
export async function matchSandboxTake(text: string, source: 'live' | 'practice') {
  const result = await sandboxCatalog(source);
  return matchCatalogTake(text, result.catalog, result.source);
}
export function matchCatalogTake(text: string, catalog: Pick<MarketCatalog, 'events'>, source: string) {
  const result = { catalog, source };
  const lower = text.toLowerCase();
  const chunks = text.split(/\s+and\s+|[,;\n]+/i).map((chunk) => chunk.trim()).filter(Boolean);
  const selections: { leg: { eventId: string; marketId: string; outcomeIndex: number }; label: string; weight: string }[] = [];
  const questions: string[] = [];
  if (chunks.length > 10) return { selections: [], questions: ['Choose up to 10 exact picks. Nothing was left out of a smaller slip.'], source: result.source, mentionedAmount: null };
  for (const chunk of chunks) {
    const query = new Set(words(chunk));
    const candidates = result.catalog.events.flatMap((event) => event.markets.filter((market) => /moneyline|match.?winner/i.test(market.marketType) && market.outcomes.length === 2)
      .flatMap((market) => market.outcomes.filter((outcome) => !/^(yes|no)$/i.test(outcome.label)).map((outcome) => ({ event, market, outcome,
        score: words(outcome.label).filter((word) => word.length > 2 && query.has(word)).length })))).filter((entry) => entry.score > 0);
    const bestScore = Math.max(0, ...candidates.map((entry) => entry.score));
    const best = candidates.filter((entry) => entry.score === bestScore);
    const winner = best.length === 1 && /\b(win|wins|beat|beats|roll|rolls|moneyline|ml|lose|loses|loss)\b/i.test(chunk) ? best[0] : null;
    if (!winner || /\b(?:no|not|never|without|unless|fail|fails|failed)\b|\b(?:don|doesn|won|can|isn|aren)[’']t\b|touchdown|interception|\btds?\b|\bpts?\b|points|over|under|spread|quarter|half/i.test(chunk)) {
      questions.push(`Which exact market matches “${chunk}”? Pick it below.`); continue;
    }
    const lose = /\b(lose|loses|loss)\b/i.test(chunk);
    const outcome = lose ? winner.market.outcomes.find((outcome) => outcome.index !== winner.outcome.index)! : winner.outcome;
    const leg = { eventId: winner.event.id, marketId: winner.market.id, outcomeIndex: outcome.index };
    if (!selections.some((entry) => legKey(entry.leg) === legKey(leg))) selections.push({ leg, label: `${winner.market.question} — ${outcome.label}`, weight: '0' });
  }
  return { selections, questions, source: result.source, mentionedAmount: /\$(\d+(?:\.\d{1,6})?)(?![\d.])/.exec(lower)?.[1] ?? null };
}
