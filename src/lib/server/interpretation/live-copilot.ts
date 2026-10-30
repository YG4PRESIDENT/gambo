import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { copilotResultSchema, type CopilotResult } from '@gambo/core/supertake';
import { parseUnits } from '@gambo/core/money';
import type { MarketCatalog } from '@gambo/core/markets';
import type { InterpretationCandidate } from '@gambo/core/interpretation';
import { boundedCandidates, retrieveCandidates } from './catalog';
import { catalogCopilot } from '../sandbox/copilot';
import { liveAiConfiguration, requestStructuredCopilot, type ModelSlot } from './open-weights';
export { liveAiConfiguration, requestStructuredCopilot } from './open-weights';
export async function reserveLiveAi(db: SupabaseClient, config: ReturnType<typeof liveAiConfiguration>) {
  const r = await db.rpc('gambo_reserve_ai', { p_id: randomUUID(), p_daily: config.daily, p_minute: config.minute }); return !r.error && r.data === true;
}
function safeMatch(text: string, candidate: InterpretationCandidate, passingConfirmed = false) {
  const market = `${candidate.question} ${candidate.marketType}`, q = text.toLowerCase();
  if (/\b(not|never|unless|without|inverse)\b|(?:don|doesn|won|can)[’']t/i.test(text)) return false;
  if (/interceptions?|\bints?\b/i.test(text) && !/interception/i.test(market)) return false;
  if (/passing.*(?:td|touchdown)|(?:td|touchdown).*passes/i.test(text) && !/passing|passes/i.test(market)) return false;
  if (/rushing.*(?:td|touchdown)/i.test(text) && !/rushing/i.test(market)) return false;
  if (/\btds?\b|touchdowns?/i.test(text) && (!/touchdown|\btds?\b/i.test(market) || (!passingConfirmed && !/passing|passes|rushing|receiving/i.test(text)))) return false;
  if (/opponent|holds them|defen[cs]e/i.test(text) && /under/i.test(text) && !/team.?total/i.test(candidate.marketType)) return false;
  const threshold = /\b(?:under|over|least|most)\s+(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\+/.exec(q);
  if (threshold && (!candidate.line || parseUnits(candidate.line) !== parseUnits(threshold[1] ?? threshold[2]!))) return false;
  if (/\b(?:quarter|half)\b/i.test(text) && !/quarter|half/i.test(market)) return false;
  return true;
}
const sideFor = (candidate: InterpretationCandidate) => /^no(?:\b|$)/i.test(candidate.outcome) ? 'NO' : /^yes(?:\b|$)/i.test(candidate.outcome) ? 'YES' : candidate.leg.outcomeIndex === 0 ? 'YES' : 'NO';
export async function liveCopilot(text: string, catalog: MarketCatalog, options: { env?: Readonly<Record<string, string | undefined>>;
  reserve?: (slot: ModelSlot) => Promise<boolean>; transport?: typeof fetch; quick?: 'tnf' | 'fade_favorite' | 'safe_parlay'; passingConfirmed?: boolean;
  /** Internal paid-analysis caller only; never accepted by the public drafting route. */ deepScan?: boolean } = {}): Promise<CopilotResult> {
  const env = options.env ?? process.env, config = liveAiConfiguration(env), fallback = () => catalogCopilot(text, catalog, 'live', options.quick, options.passingConfirmed);
  if (!config.enabled || options.quick || /[£€¥]|\b(?:EUR|GBP|BTC|ETH)\b/.test(text) || (!text.includes('$') && /\b(?:put|bet|stake)\s+\d/i.test(text))) return fallback();
  const amounts = [...text.matchAll(/\$([^\s;!?]+)/g)]; let amount: string | null = null;
  try { if (amounts.length > 1) throw new Error('Budget ambiguity'); if (amounts.length) { amount = amounts[0]![1]!.replace(/[.,]$/, ''); if (parseUnits(amount) <= 0n) throw new Error('Invalid budget'); } } catch { return fallback(); }
  const chunks = text.split(/\s+and\s+|[,;\n]+/i).map((v) => v.trim()).filter((v) => v && !/^(?:put|bet|stake|for)?\s*\$[\d.]+(?:\s+on it)?[.!]?$/i.test(v));
  if (!chunks.length || chunks.length > 10) return fallback();
  const pool = boundedCandidates(catalog).candidates.filter((c) => c.selectable && catalog.events.find((e) => e.id === c.leg.eventId)?.markets.find((m) => m.id === c.leg.marketId)?.outcomes.length === 2);
  const clauses = chunks.map((source, i) => {
    let candidates = retrieveCandidates(source, pool);
    if (!candidates.length && !/touchdown|\btds?\b|interception|yards|points|over|under|spread|quarter|half/i.test(source)) {
      const terms = new Set(source.toLowerCase().match(/[a-z]{4,}/g) ?? []);
      candidates = pool.filter((c) => /moneyline|match.?winner/i.test(c.marketType) && (c.fixture.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((word) => terms.has(word))).slice(0, 6);
    }
    return { id: `clause-${i + 1}`, source, candidates };
  });
  if (clauses.every((clause) => !clause.candidates.length) || !options.reserve) return fallback();
  try {
    const output = await requestStructuredCopilot(config, { text, now: new Date().toISOString(), catalogCheckedAt: catalog.fetchedAt,
      clauses: clauses.map((c) => ({ id: c.id, text: c.source, candidates: c.candidates.map((v) => ({ id: v.id, side: sideFor(v), fixture: v.fixture,
        startsAt: v.startsAt, question: v.question, outcome: v.outcome, marketType: v.marketType, line: v.line, rules: v.rules })) })) }, env, options.transport,
    { deepScan: options.deepScan, reserve: options.reserve });
    if (output.clauses.length !== clauses.length || new Set(output.clauses.map((c) => c.clauseId)).size !== clauses.length) throw new Error('Model omitted/duplicated clauses');
    const selections: CopilotResult['selections'] = [], questions: string[] = [];
    for (const clause of clauses) {
      const result = output.clauses.find((c) => c.clauseId === clause.id); if (!result) throw new Error('Missing clause');
      const candidate = clause.candidates.find((c) => c.id === result.candidateId);
      if (!candidate || result.question || result.side !== sideFor(candidate) || !safeMatch(clause.source, candidate, options.passingConfirmed)) questions.push(result.question ?? `Review the exact fixture/statistic/threshold/period for “${clause.source}”.`);
      else selections.push({ leg: candidate.leg, label: candidate.exactText, weight: '0' });
    }
    if (new Set(selections.map((s) => s.leg.marketId)).size !== selections.length) questions.push('Choose one exact outcome per market; nothing was silently removed.');
    const commentary = /guarante|risk.?free|sure.?thing|can.?t lose|cannot lose|free money|winning (?:pick|bet)|safe (?:bet|parlay)/i.test(output.commentary) ? 'Exact markets only. Review the rules, settlement mode and fresh price before your decision.' : output.commentary;
    return copilotResultSchema.parse({ engine: output.engine, headline: questions.length ? 'One detail before we build it.' : `${selections.length} catalog matches. Review every term.`,
      explanation: commentary, selections, questions, mentionedAmount: amount, recommendedMode: output.recommendedMode.toLowerCase(), alternatives: [] });
  } catch { return fallback(); }
}
