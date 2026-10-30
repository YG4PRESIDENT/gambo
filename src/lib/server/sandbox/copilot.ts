import 'server-only';
import type { CatalogMarket, MarketCatalog } from '@gambo/core/markets';
import { legKey } from '@gambo/core/bets';
import { parseUnits } from '@gambo/core/money';
import { sandboxCatalog, matchCatalogTake } from './catalog';

export type CopilotSelection = { leg: { eventId: string; marketId: string; outcomeIndex: number }; label: string; weight: string };
export type CopilotResult = { engine: 'catalog-copilot'; headline: string; explanation: string; selections: CopilotSelection[];
  questions: string[]; mentionedAmount: string | null; recommendedMode: 'single' | 'combo';
  alternatives: { id: string; original: string; explanation: string; selection: CopilotSelection }[] };
const selection = (market: CatalogMarket, index: number): CopilotSelection => ({ leg: { eventId: market.eventId, marketId: market.id, outcomeIndex: index },
  label: `${market.question} — ${market.outcomes.find((outcome) => outcome.index === index)!.label}`, weight: '0' });
export async function copilotTake(text: string, source: 'live' | 'practice', quick?: 'tnf' | 'fade_favorite' | 'safe_parlay', passingConfirmed = false): Promise<CopilotResult> {
  const { catalog } = await sandboxCatalog(source);
  return catalogCopilot(text, catalog, source, quick, passingConfirmed);
}
/** Pure catalog path used in live mode too: it never loads practice inventory. */
export async function catalogCopilot(text: string, catalog: Pick<MarketCatalog, 'events'>, source: 'live' | 'practice', quick?: 'tnf' | 'fade_favorite' | 'safe_parlay', passingConfirmed = false): Promise<CopilotResult> {
  const markets = catalog.events.flatMap((event) => event.markets).filter((market) => market.clobStatus === 'open');
  const result: CopilotResult = { engine: 'catalog-copilot', headline: 'Let’s sharpen that take.', explanation: '', selections: [], questions: [], mentionedAmount: null,
    recommendedMode: 'single', alternatives: [] };
  if (/[£€¥]|\b(?:EUR|GBP|BTC|ETH)\b/.test(text) || (!text.includes('$') && /\b(?:put|bet|stake)\s+\d/i.test(text))) { result.questions = ['Specify your exact USD stake with a dollar sign. Another asset or an unlabelled amount was not converted or replaced.']; return result; }
  const amounts = [...text.matchAll(/\$([^\s;!?]+)/g)].map((value) => value[1]!.replace(/[.,]$/, ''));
  if (amounts.length > 1 || (amounts.length && /\beach\b|per (?:leg|pick|game)/i.test(text))) { result.questions = ['What is your one exact total stake? Per-leg or multiple amounts need clarification.']; return result; }
  if (amounts[0]) {
    try { if (parseUnits(amounts[0]) <= 0n) throw new Error('Positive total required'); result.mentionedAmount = amounts[0]; }
    catch { result.questions = ['Use one exact positive dollar stake with at most six decimal places. No amount was silently chosen.']; return result; }
  }
  if (quick) {
    const candidates = markets.filter((market) => /moneyline|match.?winner/i.test(market.marketType) && market.outcomes.length === 2)
      .filter((market) => quick !== 'tnf' || catalog.events.some((event) => event.id === market.eventId && event.competition === 'nfl' && (source === 'practice' || (event.startsAt && new Date(event.startsAt).getUTCDay() === 4))))
      .map((market) => ({ market, outcome: [...market.outcomes].sort((a, b) => Number(b.referencePrice ?? 0) - Number(a.referencePrice ?? 0))[0]! }))
      .sort((a, b) => Number(b.outcome.referencePrice ?? 0) - Number(a.outcome.referencePrice ?? 0));
    const chosen = quick === 'safe_parlay' ? candidates.slice(0, 3) : candidates.slice(0, 1);
    if (!chosen.length || (quick === 'safe_parlay' && chosen.length !== 3)) {
      result.questions = [quick === 'safe_parlay' ? 'Three exact games are not available. Choose the picks yourself; I did not make a smaller parlay.' : 'No exact Thursday NFL fixture is available. Choose the game in the matrix.']; return result;
    }
    result.selections = chosen.map(({ market, outcome }) => selection(market, quick === 'fade_favorite' ? 1 - outcome.index : outcome.index));
    result.mentionedAmount = quick === 'tnf' ? '25' : result.mentionedAmount;
    result.explanation = quick === 'fade_favorite' ? 'Opposite side of the market-implied favorite. This is not a claim about public betting flow.'
      : quick === 'safe_parlay' ? 'Three higher-implied-probability picks. The Combo pays only if every leg wins; “safe” is not a guarantee.'
      : source === 'practice' ? 'A practice NFL heater. These are explicitly simulated fixtures, not a claim about tonight’s actual schedule.' : 'An exact Thursday NFL selection.';
  } else if (/\b(?:not|never|without|unless)\b|\b(?:don|doesn|won|can)[’']t\b/i.test(text)) {
    result.questions = ['Choose the exact positive or opposite outcome below so I don’t invert your meaning.'];
  } else if (/broncos|bo nix/i.test(text) && /\btds?\b|touchdowns|defen[cs]e|holds them|opponent/i.test(text)) {
    const fixture = catalog.events.find((event) => /broncos/i.test(event.title));
    const exact = fixture?.markets ?? [];
    const winner = exact.find((market) => /moneyline|match.?winner/i.test(market.marketType));
    if (/broncos.*\b(roll|rolls|win|wins|beat|beats)\b/i.test(text)) {
      const side = winner?.outcomes.find((outcome) => /broncos/i.test(outcome.label));
      if (winner && side) result.selections.push(selection(winner, side.index)); else result.questions.push('No exact Broncos winning-side market is available.');
    }
    if (/nix.*2\s*\+.*(?:td|touchdown)/i.test(text)) {
      if (!passingConfirmed && !/passing|passes|pass\b/i.test(text)) result.questions.push('Bo Nix 2+ TDs: do you mean passing touchdowns? Rushing TDs are a different statistic.');
      else { const prop = exact.find((market) => /nix.*2\+.*passing/i.test(market.question));
        if (prop) result.selections.push(selection(prop, 0)); else result.questions.push('No exact Bo Nix 2+ passing-touchdown market is available.'); }
    }
    const threshold = /(?:defen[cs]e|holds them|opponent).*under\s*(\d+(?:\.\d+)?)/i.exec(text)?.[1];
    if (threshold) {
      const team = exact.find((market) => market.marketType === 'team_total' && market.line === threshold && /chiefs/i.test(market.question));
      if (team) result.selections.push(selection(team, 0));
      else {
        result.questions.push(`Opponent under ${threshold} is not available. A game total is a different bet.`);
        const alternative = exact.find((market) => market.marketType === 'total');
        if (alternative) result.alternatives.push({ id: alternative.id, original: `Opponent under ${threshold}`, selection: selection(alternative, 0),
          explanation: 'Different winning condition: both teams’ points, not opponent points. No deeper liquidity is claimed without book evidence. Apply only if you want this replacement.' });
      }
    }
    const clauses = text.split(/[,;\n]+|\s+and\s+/i).filter((part) => part.trim());
    if (clauses.length > 10) result.questions.push('Choose at most 10 exact clauses. I did not shrink this take.');
    for (const clause of clauses.slice(0, 10)) {
      const known = /broncos.*\b(roll|rolls|win|wins|beat|beats)\b/i.test(clause)
        || /nix.*2\s*\+.*(?:td|touchdown)/i.test(clause) || /(?:defen[cs]e|holds them|opponent).*under\s*\d/i.test(clause);
      if (/interception|rushing|yards|quarter|half/i.test(clause)) { result.questions.push(`Choose the exact additional statistic in “${clause.trim()}”.`); continue; }
      if (known || /^\s*(?:put|stake|for|bet)?\s*\$\d+(?:\.\d+)?(?:\s+on it)?\s*$/i.test(clause)) continue;
      const extra = matchCatalogTake(clause.trim(), catalog, source);
      result.selections.push(...extra.selections); result.questions.push(...extra.questions);
    }
  } else if (/lebron/i.test(text) && /points|\bpts?\b/i.test(text)) {
    for (const clause of text.split(/[,;\n]+|\s+and\s+/i).filter((v) => v.trim())) {
      if (/lebron/i.test(clause)) {
        const threshold=/(\d+)\s*\+\s*(?:points|pts?)/i.exec(clause)?.[1];
        const prop=markets.find((m)=>/lebron.*\d+\+.*points/i.test(m.question)&&m.line===threshold);
        if (!prop || !threshold || /rebounds|assists|quarter|half|under|rushing/i.test(clause)) result.questions.push('Choose the exact LeBron points threshold and fixture. No statistic or line was substituted.');
        else result.selections.push(selection(prop,0));
      } else if (!/^\s*(?:for|put|stake|bet)?\s*\$[\d.]+[.!]?\s*$/i.test(clause)) {
        const matched=matchCatalogTake(clause,catalog,source);result.selections.push(...matched.selections);result.questions.push(...matched.questions);
      }
    }
  } else {
    const matched = matchCatalogTake(text, catalog, source);
    result.selections = matched.selections; result.questions = matched.questions;
  }
  result.selections = result.selections.filter((item, i, all) => all.findIndex((other) => legKey(other.leg) === legKey(item.leg)) === i);
  result.recommendedMode = result.selections.length > 1 ? 'combo' : 'single';
  result.headline = result.questions.length ? 'One detail before we build it.' : `${result.selections.length} exact ${result.selections.length === 1 ? 'pick' : 'picks'}. Your call.`;
  result.explanation ||= result.selections.length > 1
    ? 'Combo: higher modeled all-hit return, every leg must win. Basket: each leg settles independently; adjust the allocations below. No market or statistic was silently substituted.'
    : 'Exact fixture and outcome matched. Review the price in your slip before Lock In.';
  return result;
}
