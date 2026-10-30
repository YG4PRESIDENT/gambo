import 'server-only';
import { createHash } from 'node:crypto';
import { z } from '@gambo/core/validation';
import { parseUnits } from '@gambo/core/money';
import type { CatalogEvent, CatalogMarket } from '@gambo/core/markets';
import teams from '../../../../config/sports-teams.json';
export const CANONICAL_MATCHER_VERSION = 'sports-full-game-v1';
type Competition = 'nfl' | 'cfb' | 'nba';
export type MarketKind = 'MONEYLINE' | 'SPREAD' | 'TOTAL';
export const canonicalText = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const dictionary = z.array(z.object({ id: z.string(), competition: z.enum(['nfl', 'cfb', 'nba']), name: z.string(), aliases: z.array(z.string()) })).parse(teams);
const aliases = new Map<string, Set<string>>();
for (const team of dictionary) for (const alias of team.aliases) { const key = `${team.competition}:${canonicalText(alias)}`, ids = aliases.get(key) ?? new Set<string>(); ids.add(team.id); aliases.set(key, ids); }
/** Exact, competition-scoped aliases only. Ambiguous cities/nicknames NEVER pick the first match. */
export function canonicalTeam(competition: Competition, text: string): string | null {
  const ids = aliases.get(`${competition}:${canonicalText(text)}`); return ids?.size === 1 ? [...ids][0]! : null;
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const signedUnits = (value: string) => /^-?\d+(?:\.\d{1,6})?$/.test(value) ? ((value.startsWith('-') ? -1n : 1n) * parseUnits(value.replace(/^-/, ''))).toString() : null;
export function canonicalEvent(input: { competition: Competition; away: string; home: string; scheduledAt: string; kind: MarketKind }) {
  const away = canonicalTeam(input.competition, input.away), home = canonicalTeam(input.competition, input.home), time = Date.parse(input.scheduledAt);
  if (!away || !home || away === home || !Number.isFinite(time)) return null;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
  return { competition: input.competition, sport: input.competition === 'nba' ? 'basketball' : 'football', away, home, gameDateWindow: day, kind: input.kind };
}
export type Settlement = { period: 'full_game'; overtime: 'included' | 'unspecified'; postpone: 'complete-eventually' | 'start-within-48h'; cancellation: 'half' | 'fair-price'; tie: 'half' | 'otherwise' | 'unspecified' };
/** A conservative grammar, not a similarity score. Unknown/mixed extra rules fail closed.
 * The observed standard templates DIFFER on cancellation and postponement. */
export function canonicalSettlement(rules: string): Settlement | null {
  const text = rules.replace(/\s+/g, ' ').trim();
  if (/first (?:half|quarter)|1st (?:half|quarter)|regulation only|excluding overtime|abandon|suspend|mercy|fair value.*(?:exception|unless)/i.test(text)) return null;
  const poly = /If the game is postponed, this market will remain open until the game has been completed\. If the game is cance(?:l|ll)ed entirely, with no make-up game, this market will resolve 50-50\./i;
  const kalshi = /If the game is postponed but begins within 48 hours of its originally scheduled start time, the market will remain open and resolve based on the official final result\. If the game is cancelled or not started within 48 hours of its originally scheduled start, all markets will resolve to a fair price\./i;
  const p = poly.test(text), k = kalshi.test(text); if (p === k) return null;
  // All post-outcome normative text must be one recognized template, plus explicit OT/tie clauses.
  const start = text.search(/If the game is postponed/i); if (start < 0) return null;
  const remainder = text.slice(start).replace(p ? poly : kalshi, '')
    .replace(/The result will be determined based on the final score including any overtime periods\./i, '')
    .replace(/If the game ends in a tie, this market will resolve 50-50\./i, '')
    .replace(/Kalshi is not affiliated, associated, authorized, endorsed by, or in any way officially connected with the Governing League\. All trademarks, logos, and brand names are the property of their respective owners\./, '').trim();
  if (remainder) return null;
  return { period: 'full_game', overtime: /including (?:any )?overtime/i.test(text) ? 'included' : 'unspecified', postpone: p ? 'complete-eventually' : 'start-within-48h',
    cancellation: p ? 'half' : 'fair-price', tie: /tie.*(?:50-50|50\/50)/i.test(text) ? 'half' : /Otherwise, this market will resolve/i.test(text) ? 'otherwise' : 'unspecified' };
}
export type KalshiSportsMarket = { ticker: string; title: string; rules_primary: string; rules_secondary?: string; floor_strike?: number | null; cap_strike?: number | null; event_ticker?: string };
const months: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
function kalshiFixture(m: KalshiSportsMarket, competition: Competition) {
  const match = /\bin the (.+?) vs (.+?) (Pro Basketball|Pro Football|College Football) game originally scheduled for ([A-Za-z]+) (\d{1,2}), (\d{4}), then the market resolves to Yes\.$/.exec(m.rules_primary)
    ?? /\bwins the (.+?) vs (.+?) (Pro Basketball|Pro Football|College Football) game originally scheduled for ([A-Za-z]+) (\d{1,2}), (\d{4}), then the market resolves to Yes\.$/.exec(m.rules_primary);
  if (!match || match[3] !== (competition === 'nba' ? 'Pro Basketball' : competition === 'nfl' ? 'Pro Football' : 'College Football')) return null;
  const month = months[match[4]!.slice(0, 3).toLowerCase()]; if (!month) return null;
  return { first: canonicalTeam(competition, match[1]!), second: canonicalTeam(competition, match[2]!), day: `${match[6]}-${month}-${match[5]!.padStart(2, '0')}` };
}
function exactPolymarketDefinition(event: CatalogEvent, market: CatalogMarket, kind: MarketKind): boolean {
  const rules = market.rules ?? '', intro = /^In the upcoming (NBA|NFL|CFB|NCAA Football) game, scheduled for ([A-Za-z]+) (\d{1,2}) at (\d{1,2}):(\d{2})\s*(AM|PM) ET:\s*/i.exec(rules);
  if (!intro || !event.startsAt || !event.fixture || (event.competition === 'nba' ? intro[1]!.toUpperCase() !== 'NBA' : event.competition === 'nfl' ? intro[1]!.toUpperCase() !== 'NFL' : !/CFB|NCAA Football/i.test(intro[1]!))) return false;
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(event.startsAt));
  const part = (type: string) => date.find((p) => p.type === type)?.value;
  if (months[intro[2]!.slice(0,3).toLowerCase()] !== months[part('month')!.toLowerCase()] || Number(intro[3]) !== Number(part('day')) || Number(intro[4]) !== Number(part('hour')) || intro[5] !== part('minute') || intro[6]!.toUpperCase() !== part('dayPeriod')) return false;
  const definition = rules.slice(intro[0].length).split(/If the game is postponed/i)[0]!.replace(/\s+/g,' ').trim(), competition = event.competition as Competition;
  if (kind === 'MONEYLINE') {
    const matches = [...definition.matchAll(/If the ([A-Za-z0-9 .&'’-]+) wins?, the market will resolve to "([A-Za-z0-9 .&'’-]+)"\./g)];
    const rest = definition.replace(/If the ([A-Za-z0-9 .&'’-]+) wins?, the market will resolve to "([A-Za-z0-9 .&'’-]+)"\./g,'').replace(/If the game ends in a tie, this market will resolve 50-50\./,'').trim();
    return !rest && matches.length === 2 && new Set(matches.map((m) => canonicalTeam(competition,m[1]!))).size === 2 && matches.every((m) => { const team=canonicalTeam(competition,m[1]!); return !!team && team===canonicalTeam(competition,m[2]!) && market.outcomes.some((o)=>canonicalTeam(competition,o.label)===team); });
  }
  if (market.line === null || signedUnits(market.line) === null) return false;
  if (kind === 'TOTAL') {
    const match = /^This market will resolve to "Over" if the (.+?) and (.+?) combine to score (\d+) or more points in this game\. If the combined total is less than (\d+), this market will resolve to "Under"\.$/.exec(definition);
    return !!match && match[3]===match[4] && signedUnits(market.line)!==null && BigInt(signedUnits(market.line)!) + 500000n === parseUnits(match[3]!) && new Set([canonicalTeam(competition,match[1]!),canonicalTeam(competition,match[2]!),canonicalTeam(competition,event.fixture.away),canonicalTeam(competition,event.fixture.home)]).size===2;
  }
  const match = /^This market will resolve to "(.+?)" if the (.+?) win the game by (\d+) or more points\. Otherwise, this market will resolve to "(.+?)"\. If the game ends in a tie, this market will resolve to "(.+?)"\.$/.exec(definition), question=/^Spread: (.+?) \((-?\d+(?:\.\d+)?)\)$/.exec(market.question);
  return !!match && !!question && canonicalTeam(competition,match[1]!)===canonicalTeam(competition,match[2]!) && canonicalTeam(competition,match[1]!)===canonicalTeam(competition,question[1]!) && canonicalTeam(competition,match[4]!)===canonicalTeam(competition,match[5]!) && market.outcomes.every((o)=>[canonicalTeam(competition,match[1]!),canonicalTeam(competition,match[4]!)].includes(canonicalTeam(competition,o.label))) && signedUnits(question[2]!)===signedUnits(market.line) && -BigInt(signedUnits(market.line)!) + 500000n === parseUnits(match[3]!);
}
export function compareCanonicalMarket(event: CatalogEvent, market: CatalogMarket, outcomeIndex: number, reference: KalshiSportsMarket) {
  const competition = event.competition as Competition;
  const base = { matcherVersion: CANONICAL_MATCHER_VERSION, termsVerified: false as boolean, canonicalKey: null as string | null, side: null as 'yes' | 'no' | null, reasons: [] as string[] };
  if (!['nfl', 'cfb', 'nba'].includes(competition) || !event.fixture || !event.startsAt || market.outcomes.length !== 2) return { ...base, reasons: ['AUTHORITATIVE_FIXTURE_REQUIRED'] };
  const kind: MarketKind | null = /^(?:moneyline|match_winner)$/.test(market.marketType) ? 'MONEYLINE' : /^(?:spreads?|spread)$/.test(market.marketType) ? 'SPREAD' : /^(?:totals?|total)$/.test(market.marketType) ? 'TOTAL' : null;
  if (!kind) return { ...base, reasons: ['FULL_GAME_KIND_REQUIRED'] };
  const fixture = canonicalEvent({ competition, away: event.fixture.away, home: event.fixture.home, scheduledAt: event.startsAt, kind }), other = kalshiFixture(reference, competition);
  if (!fixture || !other || other.day !== fixture.gameDateWindow || !other.first || !other.second || new Set([other.first, other.second, fixture.away, fixture.home]).size !== 2) return { ...base, reasons: ['EXACT_FIXTURE_MISMATCH'] };
  const outcome = market.outcomes.find((o) => o.index === outcomeIndex); if (!outcome) return { ...base, reasons: ['OUTCOME_MISMATCH'] };
  let side: 'yes' | 'no' | null = null, selector = '';
  if (kind === 'MONEYLINE') {
    const match = /^If (.+?) wins the /i.exec(reference.rules_primary), team = canonicalTeam(competition, outcome.label);
    if (match && team && team === canonicalTeam(competition, match[1]!)) { side = 'yes'; selector = team; }
  } else if (kind === 'TOTAL') {
    const match = /^If over (\d+(?:\.\d+)?) total points are scored in the /i.exec(reference.rules_primary);
    if (match && market.line !== null && signedUnits(match[1]!) === signedUnits(market.line) && /^(Over|Under)$/i.test(outcome.label)) {
      side = /^over$/i.test(outcome.label) ? 'yes' : 'no'; selector = `${signedUnits(market.line)}:${side}`;
    }
  } else {
    const match = /^If (.+?) wins by more than (\d+(?:\.\d+)?) points in the /i.exec(reference.rules_primary), question = /^Spread: (.+?) \((-?\d+(?:\.\d+)?)\)$/.exec(market.question);
    const favored = match ? canonicalTeam(competition, match[1]!) : null;
    if (match && question && favored && favored === canonicalTeam(competition, question[1]!) && signedUnits(question[2]!) === `-${signedUnits(match[2]!)}` && market.line !== null && signedUnits(market.line) === signedUnits(question[2]!)) {
      const team = canonicalTeam(competition, outcome.label); if (team === favored || team === fixture.away || team === fixture.home) { side = team === favored ? 'yes' : 'no'; selector = `${favored}:${signedUnits(question[2]!)}:${side}`; }
    }
  }
  if (!side) return { ...base, reasons: ['EXACT_OUTCOME_LINE_MISMATCH'] };
  const policy = canonicalSettlement(market.rules ?? ''), otherPolicy = canonicalSettlement(`${reference.rules_primary}\n${reference.rules_secondary ?? ''}`);
  const reasons = !policy || !otherPolicy ? ['SETTLEMENT_TEMPLATE_UNRECOGNIZED'] : (Object.keys(policy) as (keyof Settlement)[]).filter((k) => policy[k] !== otherPolicy[k]).map((key) => `SETTLEMENT_${key.toUpperCase()}_MISMATCH`);
  if (!exactPolymarketDefinition(event,market,kind)) reasons.push('OUTCOME_DEFINITION_UNVERIFIED');
  if (!/^\s*If the game is postponed/i.test(reference.rules_secondary ?? '')) reasons.push('SECONDARY_DEFINITION_UNVERIFIED');
  if (policy?.overtime === 'unspecified' || otherPolicy?.overtime === 'unspecified') reasons.push('OVERTIME_UNVERIFIED');
  return { ...base, canonicalKey: digest({ fixture, selector, policy }), side, termsVerified: reasons.length === 0, reasons };
}
/** Same sporting question, NOT the same legal settlement or an arbitrage/hedge approval.
 * Exact fixture, day, selected side, full-game period and handicap/total still matter. */
export function compareInformationalMarket(event: CatalogEvent, market: CatalogMarket, outcomeIndex: number, reference: KalshiSportsMarket) {
  const diagnostic = compareCanonicalMarket(event, market, outcomeIndex, reference);
  const periodMismatch = /first (?:half|quarter)|1st (?:half|quarter)|regulation only|excluding overtime/i.test(`${market.question} ${market.rules ?? ''} ${reference.rules_primary}`);
  const matched = !!diagnostic.canonicalKey && !!diagnostic.side && !periodMismatch && !diagnostic.reasons.includes('OUTCOME_DEFINITION_UNVERIFIED');
  return { ...diagnostic, termsVerified: false as const, comparison_mode: 'INFORMATIONAL_BENCHMARK' as const,
    informationalMatch: matched, rulesDiffer: true as const,
    canonicalKey: matched ? digest({ fixture: canonicalEvent({ competition: event.competition as Competition, away: event.fixture!.away, home: event.fixture!.home, scheduledAt: event.startsAt!,
      kind: /moneyline|match_winner/.test(market.marketType) ? 'MONEYLINE' : /spread/.test(market.marketType) ? 'SPREAD' : 'TOTAL' }), marketId: market.id, outcomeIndex, line: market.line }) : null,
    reasons: periodMismatch ? [...diagnostic.reasons, 'PERIOD_MISMATCH'] : diagnostic.reasons };
}
export function canonicalDictionarySummary() { return { count: dictionary.length, competitions: Object.fromEntries(['nfl', 'cfb', 'nba'].map((c) => [c, dictionary.filter((t) => t.competition === c).length])), source: 'ESPN public team names/IDs; not settlement approval' }; }
