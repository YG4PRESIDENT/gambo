import { z } from 'zod';
import { MAX_UINT256 } from './money';
import { catalogSemanticsSchema } from './catalog-entities';

export const PHASE_ONE_COMPETITIONS = [
  { id: 'nfl', sport: 'american-football', name: 'NFL' },
  { id: 'cfb', sport: 'american-football', name: 'College Football' },
  { id: 'nba', sport: 'basketball', name: 'NBA' },
] as const;
export const phaseOneCompetitionSchema = z.enum(['nfl', 'cfb', 'nba']);
export type PhaseOneCompetition = z.infer<typeof phaseOneCompetitionSchema>;
export function isPhaseOneCompetition(value: unknown): value is PhaseOneCompetition {
  return phaseOneCompetitionSchema.safeParse(value).success;
}

export const providerIdSchema = z.string().regex(/^[1-9]\d{0,23}$/);
const positionIdSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/)
  .refine((value) => /^\d{1,78}$/.test(value) && BigInt(value) <= MAX_UINT256, 'Position ID exceeds uint256');
export const clobTokenIdSchema = positionIdSchema.brand<'ClobTokenId'>();
export const comboPositionIdSchema = positionIdSchema.brand<'ComboPositionId'>();
export const referencePriceSchema = z.string().regex(/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/);

/** Sport-agnostic data shape. The Phase 1 allowlist is enforced at the server boundary. */
export const catalogMarketSchema = z.object({
  id: providerIdSchema,
  eventId: providerIdSchema,
  question: z.string().min(1),
  slug: z.string().min(1),
  marketType: z.string().min(1),
  rules: z.string().nullable(),
  conditionId: z.string().regex(/^0x[\da-fA-F]{64}$/).nullable(),
  groupTitle: z.string().nullable(),
  line: z.string().nullable(),
  clobStatus: z.enum(['open', 'paused', 'closed']),
  comboStatus: z.enum(['enabled', 'pending', 'disabled', 'unknown']),
  /** Optional for old persisted catalogs; absence means semantics have not been normalized. */
  semantics: catalogSemanticsSchema.optional(),
  outcomes: z.array(z.object({
    index: z.number().int().nonnegative(),
    label: z.string().min(1),
    clobTokenId: clobTokenIdSchema.nullable(),
    comboPositionId: comboPositionIdSchema.nullable(),
    referencePrice: referencePriceSchema.nullable(),
  }).strict()).min(2),
}).strict();

export const catalogEventSchema = z.object({
  id: providerIdSchema,
  title: z.string().min(1),
  slug: z.string().min(1),
  competition: z.string().min(1),
  sport: z.string().min(1),
  startsAt: z.iso.datetime({ offset: true }).nullable(),
  live: z.boolean().nullable(),
  fixture: z.object({ away: z.string().min(1), home: z.string().min(1), source: z.literal('gamma-ordering') }).strict().optional(),
  volume: z.number().finite().nonnegative(),
  markets: z.array(catalogMarketSchema),
}).strict();
export type CatalogEvent = z.infer<typeof catalogEventSchema>;
export type CatalogMarket = z.infer<typeof catalogMarketSchema>;
export type MarketCatalog = {
  source: 'polymarket-gamma';
  priceKind: 'indicative';
  fetchedAt: string;
  coverage: { eventEndDateMin: string };
  events: CatalogEvent[];
  unavailableCompetitions: PhaseOneCompetition[];
  truncatedCompetitions: PhaseOneCompetition[];
};
