import type { CatalogMarket } from '../../domain/markets';
import type { CatalogSemantics, CatalogStatistic } from '../../../../packages/core/src/catalog-entities';

const playerStats: Record<string, { statistic: CatalogStatistic; words: RegExp }> = {
  player_passing_interceptions: { statistic: 'passing_interceptions', words: /^(?:passing )?interceptions?$/i },
  player_passing_yards: { statistic: 'passing_yards', words: /^passing yards$/i },
  player_rushing_yards: { statistic: 'rushing_yards', words: /^rushing yards$/i },
  player_receiving_yards: { statistic: 'receiving_yards', words: /^receiving yards$/i },
  player_passing_touchdowns: { statistic: 'passing_touchdowns', words: /^passing touchdowns?$/i },
  player_rushing_touchdowns: { statistic: 'rushing_touchdowns', words: /^rushing touchdowns?$/i },
  player_receiving_touchdowns: { statistic: 'receiving_touchdowns', words: /^receiving touchdowns?$/i },
  player_points: { statistic: 'points', words: /^points$/i },
  player_rebounds: { statistic: 'rebounds', words: /^rebounds$/i },
  player_assists: { statistic: 'assists', words: /^assists$/i },
  player_threes: { statistic: 'three_pointers', words: /^(?:three pointers|3-pointers)$/i },
};
const number = '-?(?:0|[1-9]\\d*)(?:\\.\\d+)?';
const proposition = new RegExp(`^(.+?): (Over|Under|At least|At most|Exactly) (${number}) (.+?)\\??$`, 'i');
const operator = { over: 'gt', under: 'lt', 'at least': 'gte', 'at most': 'lte', exactly: 'eq' } as const;

/** Deliberately narrow grammar. Unknown semantics retain full provider question/rules/IDs. */
export function normalizeMarketSemantics(market: Omit<CatalogMarket, 'semantics'>): CatalogSemantics {
  const issues: string[] = [];
  const text = `${market.question} ${market.rules ?? ''}`;
  const periodMatches: CatalogSemantics['period'][] = [];
  for (const [period, expression] of [
    ['full_game', /\b(?:full game|entire game)\b/i],
    ['first_half', /\b(?:first|1st) half\b/i], ['second_half', /\b(?:second|2nd) half\b/i],
    ['q1', /\b(?:first|1st) quarter\b|\bQ1\b/i], ['q2', /\b(?:second|2nd) quarter\b|\bQ2\b/i],
    ['q3', /\b(?:third|3rd) quarter\b|\bQ3\b/i], ['q4', /\b(?:fourth|4th) quarter\b|\bQ4\b/i],
  ] as const) if (expression.test(text)) periodMatches.push(period);
  // No default full-game assumption, especially for markets missing resolution rules.
  const period = periodMatches.length === 1 ? periodMatches[0]! : 'unknown';
  if (period === 'unknown') issues.push('period_missing_or_ambiguous');
  const includesOT = /\b(?:including|includes?) overtime\b/i.test(market.rules ?? '');
  const excludesOT = /\b(?:excluding|excludes?|not including) overtime\b/i.test(market.rules ?? '');
  const overtime = includesOT && !excludesOT ? 'included' : excludesOT && !includesOT ? 'excluded' : 'unspecified';
  if (!market.rules) issues.push('resolution_rules_missing');
  if (includesOT && excludesOT) issues.push('overtime_rules_ambiguous');
  let subject: CatalogSemantics['subject'] = { kind: 'unknown', name: null };
  let statistic: CatalogStatistic = 'unknown';
  let threshold: CatalogSemantics['threshold'] = null;
  const participants: CatalogSemantics['participants'] = [];
  const match = proposition.exec(market.question.trim());
  const stat = playerStats[market.marketType];
  if (stat && match && stat.words.test(match[4]!)) {
    subject = { kind: 'player', name: match[1]!.trim() };
    participants.push({ kind: 'player', name: subject.name!, providerId: null });
    statistic = stat.statistic;
    threshold = { operator: operator[match[2]!.toLowerCase() as keyof typeof operator], value: match[3]!, source: 'question' };
    // Decimal strings are compared exactly without floating point coercion.
    if (market.line !== null && canonicalDecimal(market.line) !== canonicalDecimal(threshold.value)) {
      issues.push('question_line_conflict'); threshold = null;
    }
  } else if (match && /^points$/i.test(match[4]!)
    && ((market.marketType === 'totals' && /^game total$/i.test(match[1]!))
      || market.marketType === 'team_total' || market.marketType === 'team_totals')) {
    const isGame = market.marketType === 'totals';
    subject = { kind: isGame ? 'game' : 'team', name: isGame ? null : match[1]!.trim() };
    statistic = 'points';
    if (!isGame) participants.push({ kind: 'team', name: subject.name!, providerId: null });
    threshold = { operator: operator[match[2]!.toLowerCase() as keyof typeof operator], value: match[3]!, source: 'question' };
    if (market.line !== null && canonicalDecimal(market.line) !== canonicalDecimal(threshold.value)) {
      issues.push('question_line_conflict'); threshold = null;
    }
  } else if (market.marketType === 'moneyline' && market.outcomes.length === 2
    && market.outcomes.every((outcome) => !/^(?:yes|no|over|under|draw|tie)(?:\s|$)/i.test(outcome.label))
    && isExplicitFixture(market.question, market.outcomes.map((outcome) => outcome.label))) {
    statistic = 'winner'; subject = { kind: 'game', name: null };
    for (const outcome of market.outcomes) participants.push({ kind: 'team', name: outcome.label, providerId: null });
  } else {
    const margin = new RegExp(`^(.+?) to win by (more than|at least) (${number}) points\\??$`, 'i').exec(market.question.trim());
    if (market.marketType === 'spreads' && margin) {
      subject = { kind: 'team', name: margin[1]!.trim() };
      statistic = 'point_margin';
      participants.push({ kind: 'team', name: subject.name!, providerId: null });
      threshold = { operator: margin[2]!.toLowerCase() === 'more than' ? 'gt' : 'gte', value: margin[3]!, source: 'question' };
      if (market.line !== null && canonicalDecimal(market.line) !== canonicalDecimal(threshold.value)) issues.push('spread_line_convention_unverified');
    } else {
      // In particular a team total is not a game total, and a spread line is not an O/U.
      issues.push(stat ? 'player_proposition_ambiguous' : 'unsupported_proposition_grammar');
    }
  }
  if (subject.kind === 'unknown') issues.push('subject_unresolved');
  if (statistic === 'unknown') issues.push('statistic_unresolved');
  const outcomeMeanings = market.outcomes.map(({ index, label }) => ({ index, label,
    kind: /^yes$/i.test(label) ? 'affirmation' as const : /^no$/i.test(label) ? 'rejection' as const
      : /^over(?:\s|$)/i.test(label) ? 'over' as const : /^under(?:\s|$)/i.test(label) ? 'under' as const
        : statistic === 'winner' ? 'participant' as const : 'unknown' as const,
  }));
  if (outcomeMeanings.some((outcome) => outcome.kind === 'unknown')) issues.push('outcome_direction_unresolved');
  for (const outcome of market.outcomes) {
    const labelled = new RegExp(`^(?:Over|Under) (${number})$`, 'i').exec(outcome.label);
    if (labelled && threshold && canonicalDecimal(labelled[1]!) !== canonicalDecimal(threshold.value)) issues.push('outcome_threshold_conflict');
  }
  return { version: 1, status: issues.length === 0 ? 'resolved' : statistic === 'unknown' ? 'unknown' : 'partial',
    issues, participants, subject, statistic, threshold, period,
    resolution: { rules: market.rules, overtime }, outcomeMeanings };
}

function isExplicitFixture(question: string, labels: string[]): boolean {
  const normalized = question.trim().toLowerCase();
  return [' vs. ', ' vs ', ' at ', ' @ '].some((separator) =>
    normalized === `${labels[0]!.toLowerCase()}${separator}${labels[1]!.toLowerCase()}`
    || normalized === `${labels[1]!.toLowerCase()}${separator}${labels[0]!.toLowerCase()}`);
}

function canonicalDecimal(value: string): string | null {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return null;
  const normalized = value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return normalized === '-0' ? '0' : normalized;
}
