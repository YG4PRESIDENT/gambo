import { z } from 'zod';
import { draftRevisionSchema, financialModeSchema, legSchema, type DraftInput } from './bets';
import { positiveUnitsSchema } from './money';
import type { PhaseOneCompetition } from './markets';

const clauseIdSchema = z.string().regex(/^clause-(?:[1-9]|10)$/);
export const interpretationAnswersSchema = z.object({
  corrections: z.array(z.object({
    clauseId: clauseIdSchema, sourceText: z.string().min(1).max(4000), text: z.string().trim().min(1).max(4000),
  }).strict()).max(10).optional(),
  selections: z.array(z.object({
    clauseId: clauseIdSchema, sourceText: z.string().min(1).max(4000),
    candidateId: z.string().regex(/^[1-9]\d{0,23}:[1-9]\d{0,23}:\d+$/),
    // Explicit manual correction/selection of these displayed terms, not equivalence inferred by AI.
    acceptExactTerms: z.literal(true),
  }).strict()).max(10).optional(),
  budgetUnits: positiveUnitsSchema.optional(),
  mode: financialModeSchema.optional(),
  weightsBps: z.array(z.number().int().min(1).max(10000)).min(2).max(10).optional(),
}).strict();
export const interpretationRequestSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  draft: draftRevisionSchema.optional(),
  answers: interpretationAnswersSchema.optional(),
}).strict();
export type InterpretationRequest = z.infer<typeof interpretationRequestSchema>;

export type InterpretationCandidate = {
  id: string;
  leg: z.infer<typeof legSchema>;
  competition: PhaseOneCompetition;
  fixture: string;
  startsAt: string | null;
  question: string;
  outcome: string;
  marketType: string;
  line: string | null;
  rules: string | null;
  /** Only this complete literal text can resolve without manual exact-term acceptance. */
  exactText: string;
  selectable: boolean;
  unavailableReason: string | null;
};
export type InterpretationQuestion = {
  id: string;
  clauseId: string | null;
  kind: 'exact_selection' | 'narrative' | 'logical_scope' | 'budget' | 'mode' | 'weights' | 'manual_correction' | 'catalog';
  message: string;
  candidateIds: string[];
};
export type InterpretationClause = {
  id: string;
  originalText: string;
  text: string;
  selectedCandidateId: string | null;
  candidates: InterpretationCandidate[];
};
/** A proposal only: no persisted revision, quote, compatibility guarantee or spending consent. */
export type InterpretationResult = {
  status: 'resolved' | 'clarification' | 'unavailable' | 'disabled';
  text: string;
  draftBudgetUnits: string | null;
  clauses: InterpretationClause[];
  questions: InterpretationQuestion[];
  proposal: DraftInput | null;
  reason: { code: string; message: string } | null;
  catalog: {
    fetchedAt: string;
    truncated: boolean;
    unavailableCompetitions: PhaseOneCompetition[];
  } | null;
  ai: { status: 'disabled' | 'not_used' | 'used'; reason: string };
  reviewRequired: true;
  authorization: 'none';
};
