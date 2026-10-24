import { draftInputSchema, legSchema, type Leg, type DraftInput } from '@gambo/core/bets';

export type InterpretationAnswers = {
  corrections?: { clauseId: string; sourceText: string; text: string }[];
  selections?: { clauseId: string; sourceText: string; candidateId: string; acceptExactTerms: true }[];
  budgetUnits?: string; mode?: 'single' | 'combo' | 'basket'; weightsBps?: number[];
};
type Candidate = { id: string; selectable: boolean; exactTerms: string; details: string; leg: Leg | null };
type Clause = { id: string; sourceText: string; originalText: string; details: string; candidates: Candidate[] };
/** Projection of Agent 05's DTO; the complete provider terms remain visible, never summarized away. */
export type Interpretation = { status: 'resolved' | 'clarification' | 'unavailable' | 'disabled'; proposal: DraftInput | null;
  clauses: Clause[]; questions: string[]; message: string; coverage: string };
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Interpretation response is unsupported.');
  return value as Record<string, unknown>;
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
      return { id: candidate.id, selectable: candidate.selectable === true, exactTerms: candidate.exactText, details: JSON.stringify(candidate, null, 2), leg: leg.success ? leg.data : null };
    }) : [];
    const originalText = clause.originalText ?? clause.sourceText ?? sourceText;
    if (typeof originalText !== 'string') throw new Error('Original clause reference is unsupported.');
    return { id: clause.id, sourceText, originalText, details: JSON.stringify({ ...clause, candidates: undefined }, null, 2), candidates };
  }) : [];
  return { status: value.status as Interpretation['status'], proposal: value.proposal ? draftInputSchema.parse(value.proposal) : null, clauses,
    questions: Array.isArray(value.questions) ? value.questions.map((question: unknown) => typeof question === 'string' ? question : JSON.stringify(question, null, 2)) : [],
    message: typeof value.reason === 'string' ? value.reason : value.reason && typeof value.reason === 'object' && 'message' in value.reason && typeof value.reason.message === 'string' ? value.reason.message : typeof value.message === 'string' ? value.message : 'Interpretation is a draft suggestion only, not spending consent.',
    coverage: JSON.stringify(value.catalog ?? value.coverage ?? value.catalogCoverage ?? 'Catalog coverage is bounded; inventory may be unavailable.', null, 2) };
}
