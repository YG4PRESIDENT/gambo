import { draftInputSchema, legSchema, legKey, type Leg, type DraftInput } from '@gambo/core/bets';
import { formatUnits } from '@gambo/core/money';
import type { Editor } from '../../state/slip-model';

import type { InterpretationRequest } from '@gambo/core/interpretation';
export type InterpretationAnswers = NonNullable<InterpretationRequest['answers']>;
type Candidate = { id: string; selectable: boolean; exactTerms: string; details: string; leg: Leg | null };
type Clause = { id: string; sourceText: string; originalText: string; details: string; candidates: Candidate[] };
/** Projection of Agent 05's DTO; the complete provider terms remain visible, never summarized away. */
export type Interpretation = { status: 'resolved' | 'clarification' | 'unavailable' | 'disabled'; proposal: DraftInput | null;
  clauses: Clause[]; questions: string[]; message: string; coverage: string };
/** A grounded proposal edits context only; it never grants Basket/spending consent. */
export function resolvedInterpretationEditor(result: Interpretation): Pick<Editor, 'selections' | 'stake' | 'mode'> {
  if (result.status !== 'resolved' || !result.proposal) throw new Error('Resolve the exact take before changing the slip.');
  const proposal = result.proposal, weights = proposal.mode === 'basket' ? proposal.weightsBps : [];
  const selections = proposal.legs.map((leg, i) => {
    const candidate = result.clauses.flatMap((clause) => clause.candidates).find((c) => c.selectable && c.leg && legKey(c.leg) === legKey(leg));
    if (!candidate) throw new Error('Exact proposal terms are missing. No selections changed.');
    return { leg, label: candidate.exactTerms, weight: String(weights[i] ?? 0) };
  });
  return { selections, mode: proposal.mode, stake: formatUnits(BigInt(proposal.budgetUnits)) };
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Interpretation response is unsupported.');
  return value as Record<string, unknown>;
}
function coverageText(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Catalog coverage is bounded; some inventory may be unavailable.';
  const catalog = raw as Record<string, unknown>;
  const unavailable = Array.isArray(catalog.unavailableCompetitions)
    ? catalog.unavailableCompetitions.filter((value): value is string => typeof value === 'string' && ['nfl', 'cfb', 'nba'].includes(value)).map((value) => value.toUpperCase()) : [];
  return [typeof catalog.fetchedAt === 'string' ? `Catalog checked ${catalog.fetchedAt}.` : '',
    catalog.truncated === true ? 'Only part of the inventory was checked.' : 'Coverage is bounded, not exhaustive.',
    unavailable.length ? `Currently unavailable: ${unavailable.join(', ')}.` : ''].filter(Boolean).join(' ');
}
export function decodeInterpretation(raw: unknown): Interpretation {
  const value = record(raw);
  if (!['resolved', 'clarification', 'unavailable', 'disabled'].includes(String(value.status))) throw new Error('Interpretation response is unsupported; use exact market selection instead.');
  const clauses = Array.isArray(value.clauses) ? value.clauses.map((item: unknown) => {
    const clause = record(item);
    // Only literal server text is used as a stale-answer reference. No paraphrasing or trimming.
    const sourceText = clause.currentText ?? clause.text ?? clause.sourceText;
    if (typeof clause.id !== 'string' || typeof sourceText !== 'string') throw new Error('Clause reference is unsupported; no selections changed.');
    const candidates = Array.isArray(clause.candidates) ? clause.candidates.map((item: unknown) => {
      const candidate = record(item);
      if (typeof candidate.id !== 'string' || typeof candidate.exactText !== 'string') throw new Error('Candidate terms are unsupported.');
      const leg = legSchema.safeParse(candidate.leg);
      return { id: candidate.id, selectable: candidate.selectable === true, exactTerms: candidate.exactText, details: typeof candidate.unavailableReason === 'string' ? candidate.unavailableReason : 'Accept only if the complete terms above match what you intended. No bet is placed by selecting a candidate.', leg: leg.success ? leg.data : null };
    }) : [];
    const originalText = clause.originalText ?? clause.sourceText ?? sourceText;
    if (typeof originalText !== 'string') throw new Error('Original clause reference is unsupported.');
    return { id: clause.id, sourceText, originalText, details: originalText === sourceText ? `Your phrase: ${sourceText}` : `Original phrase: ${originalText}\nYour correction: ${sourceText}`, candidates };
  }) : [];
  return { status: value.status as Interpretation['status'], proposal: value.proposal ? draftInputSchema.parse(value.proposal) : null, clauses,
    questions: Array.isArray(value.questions) ? value.questions.map((question: unknown) => {
      if (typeof question === 'string') return question;
      const item = record(question);
      if (typeof item.message !== 'string') throw new Error('Clarification text is unsupported; no selections changed.');
      return item.message;
    }) : [],
    message: typeof value.reason === 'string' ? value.reason : value.reason && typeof value.reason === 'object' && 'message' in value.reason && typeof value.reason.message === 'string' ? value.reason.message : typeof value.message === 'string' ? value.message : 'Interpretation is a draft suggestion only, not spending consent.',
    coverage: coverageText(value.catalog ?? value.coverage ?? value.catalogCoverage) };
}
