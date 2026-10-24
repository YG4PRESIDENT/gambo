import { z } from 'zod';
import { assertQuoteMatchesDraft, type BuyQuote, type DraftRevision } from './bets';

/** Quote creation references only immutable server-owned terms, never token IDs/prices. */
export const quoteCreationRequestSchema = z.object({ draftId: z.uuid(), draftRevisionId: z.uuid() }).strict();
export type QuoteCreationRequest = z.infer<typeof quoteCreationRequestSchema>;

/** Read-only review validation, not consent or proof of a fill. Fee fields bound the
 * maximum trading debit; actual charged fees are reconciled from venue receipts.
 */
export function validateExecutableQuoteReview(raw: unknown, draft: DraftRevision,
  context: { ownerId: string; walletId: string; builderCode: string; now?: number }): BuyQuote {
  if (draft.ownerId !== context.ownerId) throw new Error('An owned immutable draft is required');
  const quote = assertQuoteMatchesDraft(raw, draft, context);
  if (/^0x0{64}$/.test(quote.builderCode) || quote.builderCode.toLowerCase() !== context.builderCode.toLowerCase()) {
    throw new Error('Registered builder attribution changed');
  }
  return quote;
}
