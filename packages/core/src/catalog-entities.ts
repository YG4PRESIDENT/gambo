import { z } from 'zod';
import type { CatalogEvent, CatalogMarket, PhaseOneCompetition } from './markets';

export const catalogStatisticSchema = z.enum([
  'winner', 'points', 'point_margin', 'passing_yards', 'rushing_yards', 'receiving_yards',
  'passing_interceptions', 'passing_touchdowns', 'rushing_touchdowns',
  'receiving_touchdowns', 'rebounds', 'assists', 'three_pointers', 'unknown',
]);
export const catalogSemanticsSchema = z.object({
  version: z.literal(1),
  status: z.enum(['resolved', 'partial', 'unknown']),
  issues: z.array(z.string()),
  participants: z.array(z.object({
    kind: z.enum(['team', 'player']), name: z.string().min(1), providerId: z.string().nullable(),
  }).strict()),
  subject: z.object({ kind: z.enum(['game', 'team', 'player', 'unknown']), name: z.string().nullable() }).strict(),
  statistic: catalogStatisticSchema,
  threshold: z.object({
    operator: z.enum(['gt', 'gte', 'lt', 'lte', 'eq']),
    value: z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/),
    /** The proposition in the question, NOT an automatic interpretation of the NO side. */
    source: z.literal('question'),
  }).strict().nullable(),
  period: z.enum(['full_game', 'first_half', 'second_half', 'q1', 'q2', 'q3', 'q4', 'unknown']),
  resolution: z.object({
    rules: z.string().nullable(), overtime: z.enum(['included', 'excluded', 'unspecified']),
  }).strict(),
  outcomeMeanings: z.array(z.object({
    index: z.number().int().nonnegative(),
    kind: z.enum(['affirmation', 'rejection', 'over', 'under', 'participant', 'unknown']),
    /** Exact provider label, never a rewritten settlement condition. */
    label: z.string(),
  }).strict()),
}).strict();
export type CatalogSemantics = z.infer<typeof catalogSemanticsSchema>;
export type CatalogStatistic = z.infer<typeof catalogStatisticSchema>;

/** Read-only retrieval port. No candidate is an executable quote or trading eligibility. */
export type CatalogCandidateQuery = {
  competition?: PhaseOneCompetition;
  text?: string;
  eventId?: string;
  limit?: number; // 1..50; defaults to 20
  offset?: number; // 0..10000
  maxAgeMs?: number; // 1..300000; defaults to 60000
};
export type CatalogCandidate = {
  event: Omit<CatalogEvent, 'markets'>;
  market: CatalogMarket;
  observedAt: string;
};
export type CatalogCandidateResult = {
  source: 'durable-index' | 'bounded-gamma-fallback';
  priceKind: 'indicative';
  fetchedAt: string;
  candidates: CatalogCandidate[];
  hasMore: boolean;
  coverage: {
    eventEndDateMin: string | null;
    unavailableCompetitions: PhaseOneCompetition[];
    truncatedCompetitions: PhaseOneCompetition[];
    maxAgeMs: number;
  };
};
export interface CatalogCandidatePort {
  retrieveCandidates(query: CatalogCandidateQuery): Promise<CatalogCandidateResult>;
}
