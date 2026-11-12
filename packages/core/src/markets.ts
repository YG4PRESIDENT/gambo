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
/** Gamma's explicit protocol version, never inferred from time or an absent field. */
export const marketProtocolVersionSchema = z.enum(['v1', 'v2']);
export type MarketProtocolVersion = z.infer<typeof marketProtocolVersionSchema>;
const V2_RESERVED_BITS_MASK = ((1n << 64n) - 1n) << 40n;
/** Matches SDK 0.14 protocol.ts; classification alone is NOT market authority. */
export function isV2TradingId(id: string): boolean {
  const parsed = positionIdSchema.safeParse(id);
  return parsed.success && (BigInt(parsed.data) & V2_RESERVED_BITS_MASK) === 0n;
}
export function tradingIdMatchesProtocol(id: string, version: MarketProtocolVersion): boolean {
  if (!positionIdSchema.safeParse(id).success) return false;
  if (version === 'v1') return !isV2TradingId(id);
  if (version !== 'v2' || !isV2TradingId(id)) return false;
  const value = BigInt(id), module = value >> 248n, outcome = value & 255n;
  return module >= 1n && module <= 3n && outcome <= 1n;
}
/** Equality across documented bytes31 / right-zero-padded bytes32 forms.
 * Never truncate an arbitrary market hash or infer its protocol. */
export function protocolConditionMatches(left:string,right:string,version:MarketProtocolVersion):boolean {
  const canonical=(value:string)=>{
    if(/^0x[\da-fA-F]{64}$/.test(value))return value.toLowerCase();
    if(version==='v2'&&/^0x[\da-fA-F]{62}$/.test(value))return `${value.toLowerCase()}00`;
    return null;
  };
  const a=canonical(left),b=canonical(right);return a!==null&&b!==null&&a===b;
}
export function protocolExchange(version: MarketProtocolVersion, negRisk: boolean): { exchange: string; domainVersion: '2' | '3' } {
  if (version === 'v2') return { exchange: '0xe3333700ca9d93003f00f0f71f8515005f6c00aa', domainVersion: '3' };
  if (version !== 'v1' || typeof negRisk !== 'boolean') throw new Error('Explicit market protocol and risk metadata required');
  return { exchange: negRisk ? '0xe2222d279d744050d28e00520010520000310f59' : '0xe111180000d2663c0091e4f400237545b87b996b', domainVersion: '2' };
}
export const referencePriceSchema = z.string().regex(/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/);

/** Sport-agnostic data shape. The Phase 1 allowlist is enforced at the server boundary. */
export const catalogMarketSchema = z.object({
  id: providerIdSchema,
  eventId: providerIdSchema,
  question: z.string().min(1),
  slug: z.string().min(1),
  marketType: z.string().min(1),
  rules: z.string().nullable(),
  conditionId: z.string().regex(/^0x(?:[\da-fA-F]{62}|[\da-fA-F]{64})$/).nullable(),
  /** Optional only for old persisted catalogs; absent metadata cannot authorize a new quote. */
  protocolVersion: marketProtocolVersionSchema.optional(),
  groupTitle: z.string().nullable(),
  line: z.string().nullable(),
  clobStatus: z.enum(['open', 'paused', 'closed']),
  comboStatus: z.enum(['enabled', 'pending', 'disabled', 'unknown']),
  /** Optional for old persisted catalogs; absence means semantics have not been normalized. */
  semantics: catalogSemanticsSchema.optional(),
  outcomes: z.array(z.object({
    index: z.number().int().nonnegative(),
    label: z.string().min(1),
    /** Selected CLOB trading asset: CTF token for v1, PositionManager ID for v2. */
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
