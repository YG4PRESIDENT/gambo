import { apiOptions, apiRoute, apiSuccess, ApiError, authenticatedContext } from '@/lib/server/api-v1';
import { kalshiFeedStatus, reviewedReferencePairs, kalshiInventory, compareKalshiLeg } from '@/lib/server/reference/kalshi';
import { polymarketTermsHash } from '@/lib/server/reference/equivalence';
import { getCatalogEvent } from '@/lib/server/markets/catalog';
import { buyQuoteSchema, legSchema } from '@gambo/core/bets';
import { positiveUnitsSchema } from '@gambo/core/money';
import { z } from '@gambo/core/validation';
export const runtime = 'nodejs';
export function OPTIONS(request: Request) { return apiOptions(request, ['GET']); }
export async function GET(request: Request) {
  return apiRoute(request, async () => {
    const params = new URL(request.url).searchParams, id = params.get('quoteId'), pairs = await reviewedReferencePairs();
    if (!id) {
      if (params.has('competition')) return apiSuccess({ inventory: await kalshiInventory(z.enum(['nfl','cfb','nba']).parse(params.get('competition'))), reviewedPairs: pairs.length });
      return apiSuccess({ feed: await kalshiFeedStatus(), reviewedPairs: pairs.length, cacheMs: 15000 });
    }
    const { actor, db } = await authenticatedContext(request);
    const stored = await db.from('gambo_buy_quotes').select('payload').eq('id', z.uuid().parse(id)).eq('owner_id', actor.id).maybeSingle();
    if (stored.error || !stored.data) throw new ApiError(404, 'QUOTE_NOT_FOUND', 'Original owned quote not found.');
    const quote = buyQuoteSchema.parse(stored.data.payload);
    if (Date.parse(quote.expiresAt) <= Date.now()) throw new ApiError(409, 'QUOTE_EXPIRED', 'Reference comparison requires fresh execution terms.');
    if (quote.mode === 'combo') return apiSuccess({ references: [], reason: 'No Kalshi combined RFQ counterpart. Marginal prices are not an executable Combo comparison.' });
    const executions = await db.from('gambo_execution_quotes').select('payload').eq('review_quote_id', quote.id).eq('owner_id', actor.id).limit(10);
    if (executions.error) throw new ApiError(503, 'REFERENCE_UNAVAILABLE', 'Owned execution evidence is unavailable.');
    const schema = z.object({ principalUnits: positiveUnitsSchema, singleEvidence: z.object({ expectedTakerAmount: positiveUnitsSchema }),
      plan: z.object({ route: z.literal('clob'), request: z.object({ assetId: z.string() }) }) });
    const rows = (executions.data ?? []).map((row) => schema.parse(row.payload));
    const references = [];
    for (const key of quote.legKeys) {
      const [eventId, marketId, outcome] = key.split(':');
      const leg = legSchema.parse({ eventId, marketId, outcomeIndex: Number(outcome) });
      const event = await getCatalogEvent(leg.eventId), market = event?.markets.find((m) => m.id === leg.marketId), side = market?.outcomes.find((o) => o.index === leg.outcomeIndex);
      const row = rows.find((r) => r.plan.request.assetId === side?.clobTokenId);
      if (!market?.rules || !side || !row) continue;
      const amount = BigInt(row.singleEvidence.expectedTakerAmount), executionAskPpm = ((BigInt(row.principalUnits) * 1000000n + amount - 1n) / amount).toString();
      references.push(await compareKalshiLeg({ ...leg, label: market.question, pricePpm: executionAskPpm, source: 'live-reference' },
        { model: false, rules: market.rules, executionAskPpm, pairs, sharesUnits: row.singleEvidence.expectedTakerAmount, event: event ?? undefined, market, polymarketTermsHash: event ? polymarketTermsHash(event,market,leg.outcomeIndex) : undefined }));
    }
    if (Date.parse(quote.expiresAt) <= Date.now()) throw new ApiError(409, 'QUOTE_EXPIRED', 'Execution terms expired during this reference read.');
    return apiSuccess({ references, reason: references.some((reference) => reference.termsVerified) ? 'Execution-effective price vs same-terms top-of-book reference; reference fees/depth excluded.' : 'Automatic canonical comparison found no currently verified same-settlement reference. Different rules and unrecognized terms do not become an edge.' });
  });
}
