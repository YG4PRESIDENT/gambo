import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { catalogEventSchema, catalogMarketSchema, phaseOneCompetitionSchema, type CatalogEvent, type PhaseOneCompetition } from '../../domain/markets';
import type { CatalogCandidate, CatalogCandidateQuery } from '../../../../packages/core/src/catalog-entities';

export const candidateQuerySchema = z.object({
  competition: phaseOneCompetitionSchema.optional(), text: z.string().trim().max(160).default(''),
  eventId: z.string().regex(/^[1-9]\d{0,23}$/).optional(), limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).max(10_000).default(0), maxAgeMs: z.number().int().min(1).max(300_000).default(60_000),
}).strict();
const jobSchema = z.object({
  competition: phaseOneCompetitionSchema, series_id: z.string().regex(/^[1-9]\d{0,23}$/),
  next_offset: z.number().int().nonnegative(), page_size: z.number().int().min(1).max(10),
  event_end_date_min: z.string(), lease_token: z.uuid(),
});
export type CatalogRefreshClaim = z.infer<typeof jobSchema>;
export interface CatalogInventoryStore {
  claim(competition: PhaseOneCompetition, seriesId: string): Promise<CatalogRefreshClaim | null>;
  commit(claim: CatalogRefreshClaim, events: CatalogEvent[], rawCount: number): Promise<void>;
  fail(claim: CatalogRefreshClaim): Promise<void>;
}

/** Inject a server-only service-role client. Never create it from user headers or expose it to a client. */
export function createSupabaseCatalogInventory(db: SupabaseClient): CatalogInventoryStore & {
  search(query: CatalogCandidateQuery): Promise<{ candidates: CatalogCandidate[]; hasMore: boolean }>;
  coverage(): Promise<{ competition: PhaseOneCompetition; eventEndDateMin: string; complete: boolean; available: boolean; updatedAt: string }[]>;
} {
  return {
    async claim(competition, seriesId) {
      const { data, error } = await db.rpc('claim_catalog_refresh', { p_competition: competition, p_series_id: seriesId });
      if (error) throw new Error('Catalog refresh claim unavailable');
      return data === null ? null : jobSchema.parse(data);
    },
    async commit(claim, events, rawCount) {
      const validated = events.map((event) => catalogEventSchema.parse(event));
      if (validated.some((event) => event.competition !== claim.competition) || !Number.isInteger(rawCount)
        || rawCount < validated.length || rawCount > claim.page_size) throw new Error('Invalid catalog page');
      const { error } = await db.rpc('commit_catalog_refresh', {
        p_competition: claim.competition, p_lease_token: claim.lease_token, p_offset: claim.next_offset,
        p_events: validated, p_raw_count: rawCount,
      });
      if (error) throw new Error('Catalog refresh commit unavailable');
    },
    async fail(claim) {
      const { error } = await db.rpc('fail_catalog_refresh', { p_competition: claim.competition, p_lease_token: claim.lease_token });
      if (error) throw new Error('Catalog refresh failure recording unavailable');
    },
    async search(input) {
      const query = candidateQuerySchema.parse(input);
      const { data, error } = await db.rpc('search_catalog_candidates', {
        p_competition: query.competition ?? null, p_text: query.text, p_event_id: query.eventId ?? null,
        p_limit: query.limit + 1, p_offset: query.offset, p_max_age_ms: query.maxAgeMs,
      });
      if (error || !Array.isArray(data)) throw new Error('Catalog index unavailable');
      const candidates = data.slice(0, query.limit).map((row: { event_payload: unknown; market_payload: unknown; observed_at: string }) => {
        const market = catalogMarketSchema.parse(row.market_payload);
        const event = catalogEventSchema.omit({ markets: true }).strip().parse(row.event_payload);
        if (event.id !== market.eventId || !phaseOneCompetitionSchema.safeParse(event.competition).success
          || (query.competition && query.competition !== event.competition)
          || (query.eventId && query.eventId !== event.id) || !Number.isFinite(Date.parse(row.observed_at))) throw new Error('Invalid stored catalog candidate');
        return { event, market, observedAt: new Date(row.observed_at).toISOString() };
      });
      return { candidates, hasMore: data.length > query.limit };
    },
    async coverage() {
      const { data, error } = await db.from('catalog_refresh_jobs').select('competition,event_end_date_min,status,updated_at');
      if (error || !data) throw new Error('Catalog coverage unavailable');
      return data.map((row) => ({ competition: phaseOneCompetitionSchema.parse(row.competition), eventEndDateMin: z.string().parse(row.event_end_date_min),
        complete: row.status === 'complete', available: row.status !== 'failed', updatedAt: z.string().parse(row.updated_at) }));
    },
  };
}
