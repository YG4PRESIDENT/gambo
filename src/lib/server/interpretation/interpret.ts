import { draftInputSchema } from '@gambo/core/bets';
import { parseUnits, positiveUnitsSchema } from '@gambo/core/money';
import { interpretationRequestSchema, type InterpretationClause, type InterpretationQuestion, type InterpretationResult } from '@gambo/core/interpretation';
import type { MarketCatalog } from '@gambo/core/markets';
import { boundedCandidates, retrieveCandidates } from './catalog';
import { createStructuredAiAdapter, type AiClarifier } from './ai';

export class InterpretationInputError extends Error {}
export type InterpretationDependencies = {
  loadCatalog(): Promise<MarketCatalog>;
  ai?: AiClarifier;
  enabled?: boolean;
};

function question(clause: InterpretationClause): InterpretationQuestion {
  const logical = /\b(opposite|inverse|unless|either|not both|if|instead|or)\b/i.test(clause.text);
  const narrative = /\b(ugly|rain|shootout|kicking|vibes?)\b/i.test(clause.text);
  return { id: `select-${clause.id}`, clauseId: clause.id,
    kind: logical ? 'logical_scope' : narrative ? 'narrative' : 'exact_selection',
    message: logical ? 'Specify the individual outcomes and their relationship. An opposite take is not automatically the inverse of a whole parlay.'
      : narrative ? 'What exact statistic, threshold and period express this narrative? “Ugly rain shootout” and “zero kicking” do not define a market.'
      : /opponent.{0,30}under/i.test(clause.text) ? 'Which opponent, fixture and opponent team-total market under this exact threshold? A game total is not a substitute.'
      : /interceptions?|\bints?\b/i.test(clause.text) ? 'Choose the exact interceptions statistic, threshold, period and fixture. Passing touchdowns are not a substitute.'
      : /\b(loss|lose|loses)\b/i.test(clause.text) ? 'Which team loses in which fixture, under which rules? This does not invert any other leg.'
      : 'Choose the exact fixture, statistic, threshold, period and settlement rules. Listed candidates are manual choices, not inferred equivalents.',
    candidateIds: clause.candidates.map((candidate) => candidate.id),
  };
}

export async function interpretTake(raw: unknown, dependencies: InterpretationDependencies): Promise<InterpretationResult> {
  const request = interpretationRequestSchema.parse(raw);
  const ai = dependencies.ai ?? createStructuredAiAdapter();
  const result: InterpretationResult = { status: 'clarification', text: request.text, draftBudgetUnits: null, clauses: [], questions: [], proposal: null,
    reason: null, catalog: null, ai: ai.state, reviewRequired: true, authorization: 'none' };
  if (dependencies.enabled === false) return { ...result, status: 'disabled', reason: { code: 'INTERPRETATION_DISABLED', message: 'Interpretation is disabled. Manual draft creation remains separate.' } };
  let catalog: MarketCatalog;
  try { catalog = await dependencies.loadCatalog(); }
  catch { return { ...result, status: 'unavailable', reason: { code: 'CATALOG_UNAVAILABLE', message: 'Trusted NFL/CFB/NBA catalog retrieval is unavailable. No selections were invented.' } }; }
  const bounded = boundedCandidates(catalog);
  result.catalog = { fetchedAt: catalog.fetchedAt, truncated: bounded.truncated, unavailableCompetitions: catalog.unavailableCompetitions };

  // Full catalog rules may mention a $1 payout; that is not the user's draft budget.
  const exact = bounded.candidates.some((candidate) => candidate.exactText === request.text);
  // A dollar amount is a proposed budget only. Never round, coerce floats, or infer funding/consent.
  let narrativeBudget: string | undefined;
  const amounts = exact ? [] : [...request.text.matchAll(/\$([^\s;!?]+)/g)];
  if (amounts.length === 1) {
    try {
      const units = parseUnits(amounts[0]![1]!.replace(/[.,]$/, '')).toString();
      if (positiveUnitsSchema.safeParse(units).success) narrativeBudget = units;
    } catch { /* Focused exact-budget question below; malformed amounts are not guessed. */ }
  }
  const suppliedBudget = request.answers?.budgetUnits ?? request.draft?.input.budgetUnits;
  // A default/editor amount must not silently override the amount in the take.
  // Resolve the conflict by explicitly editing the take or displayed input.
  const budgetConflict = amounts.length > 0 && (!narrativeBudget || (suppliedBudget !== undefined && suppliedBudget !== narrativeBudget));
  const budgetUnits = budgetConflict ? undefined : suppliedBudget ?? narrativeBudget;
  result.draftBudgetUnits = budgetUnits ?? null;
  const stripped = request.text.replace(/^\s*(?:(?:put|bet|spend)\s+)?\$(?:0|[1-9]\d*)(?:\.\d{1,6})?\s+(?:on\s+)?/i, '').trim();
  // Exact full catalog text is opaque: never split its fixture, question or rules.
  const segments = exact ? [request.text] : stripped.split(/\s+and\s+|[,;\n]+/i).map((text) => text.trim()).filter(Boolean);
  if (!segments.length || segments.length > 10) return { ...result, status: 'clarification', reason: { code: 'LEG_COUNT', message: 'Specify one Single selection or 2–10 individual Combo/Basket selections.' },
    questions: [{ id: 'leg-count', clauseId: null, kind: 'manual_correction', message: 'Rewrite the take as at most ten explicit individual selections.', candidateIds: [] }] };
  result.clauses = segments.map((text, index) => ({ id: `clause-${index + 1}`, originalText: text, text, selectedCandidateId: null, candidates: [] }));

  const corrections = request.answers?.corrections ?? [];
  const selections = request.answers?.selections ?? [];
  for (const entries of [corrections, selections]) {
    if (new Set(entries.map((entry) => entry.clauseId)).size !== entries.length) throw new InterpretationInputError('Duplicate clause answers are not allowed.');
    if (entries.some((entry) => !result.clauses.some((clause) => clause.id === entry.clauseId))) throw new InterpretationInputError('Answer refers to an unknown clause.');
  }
  for (const clause of result.clauses) {
    const correction = corrections.find((entry) => entry.clauseId === clause.id);
    if (correction) {
      if (correction.sourceText !== clause.originalText) throw new InterpretationInputError('Correction belongs to stale source text.');
      clause.text = correction.text;
    }
    clause.candidates = retrieveCandidates(clause.text, bounded.candidates);
    const selection = selections.find((entry) => entry.clauseId === clause.id);
    if (selection) {
      if (selection.sourceText !== clause.text) throw new InterpretationInputError('Selection belongs to stale or uncorrected source text.');
      const candidate = clause.candidates.find((entry) => entry.id === selection.candidateId);
      if (!candidate) throw new InterpretationInputError('Selection is not in this clause’s current bounded trusted candidates. Correct the text or search a more exact fixture.');
      if (candidate.selectable) clause.selectedCandidateId = candidate.id;
      else result.questions.push({ id: `unavailable-${clause.id}`, clauseId: clause.id, kind: 'manual_correction', message: candidate.unavailableReason!, candidateIds: [candidate.id] });
    } else {
      const matches = clause.candidates.filter((candidate) => candidate.selectable && candidate.exactText === clause.text);
      if (matches.length === 1) clause.selectedCandidateId = matches[0]!.id;
    }
    if (!clause.selectedCandidateId) result.questions.push(question(clause));
  }
  if (!budgetUnits) result.questions.push({ id: 'budget', clauseId: null, kind: 'budget', message: budgetConflict ? 'The amount in your take is ambiguous or differs from the displayed draft amount. Edit the take or amount so they agree; neither amount was silently chosen.' : 'Provide one exact positive draft budget (up to six decimal places). This is not spending authorization or proof of funds.', candidateIds: [] });
  const count = result.clauses.length;
  const requestedMode = request.answers?.mode ?? request.draft?.input.mode;
  const mode = count === 1 ? (!requestedMode || requestedMode === 'single' ? 'single' : undefined)
    : requestedMode && requestedMode !== 'single' ? requestedMode : undefined;
  if (!mode) result.questions.push({ id: 'mode', clauseId: null, kind: 'mode', message: count === 1 ? 'Choose Single for one selection.' : 'Choose true Combo (one combined position, if compatible) or Basket (independent positions, possible partial execution). No automatic fallback.', candidateIds: [] });
  const weightsBps = request.answers?.weightsBps;
  if (mode === 'basket' && (!weightsBps || weightsBps.length !== count || weightsBps.reduce((sum, n) => sum + n, 0) !== 10000)) {
    result.questions.push({ id: 'weights', clauseId: null, kind: 'weights', message: 'Explicitly provide a positive Basket weight for each leg totaling 10000 basis points. Positions settle independently.', candidateIds: [] });
  }
  const selected = result.clauses.map((clause) => clause.candidates.find((candidate) => candidate.id === clause.selectedCandidateId));
  const marketIds = selected.filter((candidate) => candidate !== undefined).map((candidate) => candidate.leg.marketId);
  if (new Set(marketIds).size !== marketIds.length) result.questions.push({ id: 'duplicates', clauseId: null, kind: 'manual_correction', message: 'Choose only one outcome per market; duplicate and contradictory selections cannot form this draft.', candidateIds: [] });

  const unresolved = result.clauses.filter((clause) => !clause.selectedCandidateId);
  if (unresolved.length && ai.state.status !== 'disabled') {
    try {
      const clarification = await ai.clarify(unresolved);
      result.questions.push(...clarification.questions);
      result.ai = clarification.used
        ? { status: 'used', reason: 'Structured AI supplied clarification only. All catalog terms and selections remain server-validated/manual.' }
        : { status: 'not_used', reason: 'AI input exceeded its bounded context or no AI request was made. Manual clarification is preserved.' };
    } catch {
      result.ai = { status: 'not_used', reason: 'Structured AI was unavailable or returned invalid references. Deterministic/manual clarification is preserved.' };
    }
  }
  if (unresolved.some((clause) => clause.candidates.length === 0) || (!bounded.candidates.length)) {
    result.status = 'unavailable';
    result.reason = { code: 'NO_EXACT_CANDIDATES', message: 'No grounded candidates were found for one or more clauses in this bounded catalog. This is not proof that a market never exists. Correct the text/fixture or choose manually; no substitute was selected.' };
  }
  if (!result.questions.length && budgetUnits && mode) {
    const parsed = draftInputSchema.safeParse({ text: request.text, budgetUnits, mode,
      legs: selected.map((candidate) => candidate!.leg), ...(mode === 'basket' ? { weightsBps } : {}) });
    if (parsed.success) {
      result.proposal = parsed.data;
      result.status = 'resolved';
      result.reason = { code: 'REVIEW_REQUIRED', message: 'Draft proposal only. Review the exact selected terms. Provider compatibility, eligibility, price, fees and any spending authorization are separate.' };
    }
  }
  return result;
}
