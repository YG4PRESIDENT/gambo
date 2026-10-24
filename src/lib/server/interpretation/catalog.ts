import { legKey } from '@gambo/core/bets';
import { isPhaseOneCompetition, type MarketCatalog } from '@gambo/core/markets';
import type { InterpretationCandidate } from '@gambo/core/interpretation';

export const MAX_CANDIDATES_PER_CLAUSE = 6;
const MAX_EVENTS = 30;
const MAX_MARKETS = 600;
const MAX_OUTCOMES = 1200;

/** Read-only trusted catalog projection; never accept candidate metadata from the request/model. */
export function boundedCandidates(catalog: MarketCatalog): { candidates: InterpretationCandidate[]; truncated: boolean } {
  const candidates: InterpretationCandidate[] = [];
  let markets = 0;
  let truncated = catalog.events.length > MAX_EVENTS || catalog.truncatedCompetitions.length > 0;
  for (const event of catalog.events.slice(0, MAX_EVENTS)) {
    if (!isPhaseOneCompetition(event.competition)) continue;
    for (const market of event.markets) {
      if (++markets > MAX_MARKETS) { truncated = true; break; }
      if (event.title.length > 500 || market.question.length > 1000 || (market.rules?.length ?? 0) > 8000) {
        truncated = true;
        continue;
      }
      for (const outcome of market.outcomes) {
        if (candidates.length >= MAX_OUTCOMES) { truncated = true; break; }
        if (outcome.label.length > 300) { truncated = true; continue; }
        const leg = { eventId: event.id, marketId: market.id, outcomeIndex: outcome.index };
        const unavailableReason = market.clobStatus !== 'open' ? 'This market is not open.'
          : !market.rules?.trim() ? 'Verified settlement rules are missing.'
          : !event.startsAt ? 'The fixture start time is missing.'
          : !outcome.clobTokenId && !outcome.comboPositionId ? 'No provider position identifier is available.' : null;
        candidates.push({
          id: legKey(leg), leg, competition: event.competition, fixture: event.title, startsAt: event.startsAt,
          question: market.question, outcome: outcome.label, marketType: market.marketType, line: market.line,
          rules: market.rules, selectable: unavailableReason === null, unavailableReason,
          exactText: `${event.title} (${event.competition}, ${event.startsAt ?? 'time unavailable'}) | ${market.question} | ${outcome.label} | Type: ${market.marketType}; Line: ${market.line ?? 'not supplied'} | Rules: ${market.rules ?? 'unavailable'}`,
        });
      }
    }
    if (markets > MAX_MARKETS || candidates.length >= MAX_OUTCOMES) break;
  }
  // Conflicting duplicate IDs must never acquire authority by array order.
  const counts = new Map<string, number>();
  for (const candidate of candidates) counts.set(candidate.id, (counts.get(candidate.id) ?? 0) + 1);
  return { candidates: candidates.filter((candidate) => counts.get(candidate.id) === 1), truncated };
}

const tokens = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const stop = new Set(['a', 'an', 'the', 'on', 'to', 'and', 'i', 'think', 'will', 'with', 'is', 'at', 'for', 'of', 'it', 'be']);

/** Ranked choices for explicit review, NOT semantic equivalence or executable inventory. */
export function retrieveCandidates(text: string, pool: InterpretationCandidate[]): InterpretationCandidate[] {
  const exact = pool.filter((candidate) => candidate.exactText === text);
  if (exact.length) return exact.slice(0, MAX_CANDIDATES_PER_CLAUSE);
  const query = [...new Set(tokens(text).filter((term) => !stop.has(term)))];
  if (!query.length) return [];
  const wantsInterceptions = /interceptions?|\bints?\b/i.test(text);
  const wantsTD = /\btds?\b|\btouchdowns?\b/i.test(text);
  const wantsPassingTD = /(?:tds?|touchdowns?)\s*passes|passing\s*(?:tds?|touchdowns?)/i.test(text);
  const opponentUnder = /opponent.{0,30}under/i.test(text);
  return pool.map((candidate) => {
    const marketText = `${candidate.question} ${candidate.marketType}`;
    // No opponent-total -> game-total or interceptions -> touchdown substitution, even as a suggestion.
    if (wantsInterceptions && !/interception/i.test(marketText)) return { candidate, score: 0 };
    if (wantsTD && !/(touchdown|\btds?\b)/i.test(marketText)) return { candidate, score: 0 };
    if (wantsPassingTD && !/(passing|passes)/i.test(marketText)) return { candidate, score: 0 };
    if (opponentUnder && !/opponent/i.test(candidate.question)) return { candidate, score: 0 };
    const terms = new Set(tokens(`${candidate.fixture} ${marketText} ${candidate.outcome}`));
    const score = query.filter((term) => terms.has(term)).length;
    return { candidate, score };
  }).filter(({ score }) => score >= Math.min(2, query.length))
    .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
    .slice(0, MAX_CANDIDATES_PER_CLAUSE).map(({ candidate }) => candidate);
}
