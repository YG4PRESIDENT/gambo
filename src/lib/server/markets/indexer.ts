import { PHASE_ONE_COMPETITIONS, isPhaseOneCompetition, providerIdSchema, type CatalogEvent, type PhaseOneCompetition } from '../../domain/markets';
import type { CompetitionContext } from './gamma';
import type { CatalogInventoryStore } from './inventory';

/** Gamma-only read operations. There is intentionally no order, wallet or signing capability. */
export interface CatalogIngestionPort {
  getContexts(): Promise<CompetitionContext[]>;
  readPage(input: { competition: PhaseOneCompetition; offset: number; pageSize: number; eventEndDateMin: string }): Promise<{
    context: CompetitionContext; rawCount: number; events: CatalogEvent[];
  }>;
}

/** Explicit worker entry point, not called by a request/import. At most six upstream event pages/run. */
export async function refreshCatalogInventory(
  source: CatalogIngestionPort, store: CatalogInventoryStore, options: { maxPages?: number } = {},
): Promise<{ pagesCommitted: number; failedCompetitions: PhaseOneCompetition[] }> {
  const maxPages = options.maxPages ?? 3;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 6) throw new Error('Invalid refresh budget');
  const contexts = await source.getContexts();
  if (contexts.some((item) => !isPhaseOneCompetition(item.competition) || !providerIdSchema.safeParse(item.seriesId).success)
    || contexts.length > 3 || new Set(contexts.map((item) => item.competition)).size !== contexts.length
    || new Set(contexts.map((item) => item.seriesId)).size !== contexts.length) throw new Error('Ambiguous ingestion mappings');
  let pagesCommitted = 0;
  const failed = new Set<PhaseOneCompetition>(PHASE_ONE_COMPETITIONS.filter((item) => !contexts.some((context) => context.competition === item.id)).map((item) => item.id));
  // Each league gets a turn; a single large inventory cannot consume the entire run budget.
  for (let page = 0; page < maxPages && contexts.length > 0; page++) {
    const context = contexts[page % contexts.length]!;
    if (failed.has(context.competition)) continue;
    const claim = await store.claim(context.competition, context.seriesId);
    if (!claim) continue; // Another worker owns the lease.
    try {
      const result = await source.readPage({ competition: claim.competition, offset: claim.next_offset,
        pageSize: claim.page_size, eventEndDateMin: claim.event_end_date_min });
      if (result.context.competition !== claim.competition || result.context.seriesId !== claim.series_id) throw new Error('Series mapping changed');
      await store.commit(claim, result.events, result.rawCount);
      pagesCommitted++;
    } catch {
      failed.add(claim.competition);
      await store.fail(claim); // No cursor movement on upstream/validation failure.
    }
  }
  return { pagesCommitted, failedCompetitions: [...failed] };
}
