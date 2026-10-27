import { z } from './validation';
import { positiveUnitsSchema, unitsSchema } from './money';
import { ownedPositionSchema, positionAssetSchema, positionKey, walletAddressSchema, type OwnedPosition } from './portfolio';

export const exitQuoteRequestSchema = z.object({ positionKey: z.string().min(1).max(100), sizeUnits: positiveUnitsSchema }).strict();
export const exitQuoteSchema = z.object({
  id: z.uuid(), purpose: z.literal('sell_owned_position'), ownerId: z.uuid(), walletId: z.uuid(),
  depositWallet: walletAddressSchema, positionKey: z.string().min(1).max(100), asset: positionAssetSchema,
  draftRevisionId: z.uuid().nullable(), mode: z.enum(['single', 'basket', 'combo']).nullable(),
  route: z.enum(['clob_sell', 'combo_sell_rfq']), sizeUnits: positiveUnitsSchema,
  grossReceiveUnits: positiveUnitsSchema, venueFeeUnits: unitsSchema, builderFeeUnits: unitsSchema,
  netReceiveUnits: positiveUnitsSchema, maxDebitUnits: z.literal('0'),
  // CLOB discloses conservative fee caps / minimum net; RFQ supplies exact net.
  feeTerms: z.enum(['caps','exact']).optional(),
  // This slice supports sponsored gas only; no unreviewed native-token debit.
  gasSponsored: z.literal(true), issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  balanceObservedAt: z.iso.datetime(), liquidity: z.literal('quoted_not_guaranteed'),
}).strict().superRefine((quote, ctx) => {
  if (quote.positionKey !== positionKey(quote.asset) || (quote.asset.kind === 'combo') !== (quote.route === 'combo_sell_rfq')
    || (quote.asset.kind === 'combo') !== (quote.mode === 'combo')) ctx.addIssue({ code: 'custom', message: 'Exit asset/route mismatch' });
  if (BigInt(quote.grossReceiveUnits) !== BigInt(quote.netReceiveUnits) + BigInt(quote.venueFeeUnits) + BigInt(quote.builderFeeUnits))
    ctx.addIssue({ code: 'custom', message: 'Exit fees do not reconcile' });
  if (Date.parse(quote.expiresAt) <= Date.parse(quote.issuedAt) || Date.parse(quote.balanceObservedAt) > Date.parse(quote.issuedAt))
    ctx.addIssue({ code: 'custom', message: 'Invalid actual quote window' });
});
export type ExitQuote = z.infer<typeof exitQuoteSchema>;
// Deliberately separate from TradeReview/BUY signing. A UI review is NOT a signature.
export const exitReviewSchema = z.object({
  purpose: z.literal('sell_owned_position'), quote: exitQuoteSchema,
}).strict();
export type ExitReview = z.infer<typeof exitReviewSchema>;
export type ExitIntent = { id: string; state: 'awaiting_exit_signature'; review: ExitReview };

export function assertExitTerms(quote: ExitQuote, position: OwnedPosition, ownerId: string, now: number, maxBalanceAgeMs = 15_000): void {
  exitQuoteSchema.parse(quote);
  ownedPositionSchema.parse(position);
  if (quote.ownerId !== ownerId || position.ownerId !== ownerId || quote.walletId !== position.walletId
    || quote.depositWallet.toLowerCase() !== position.depositWallet.toLowerCase() || quote.positionKey !== position.key
    || quote.asset.kind !== position.asset.kind
    || quote.asset.kind === 'clob' && position.asset.kind === 'clob' && quote.asset.conditionId.toLowerCase() !== position.asset.conditionId.toLowerCase()
    || quote.mode !== position.mode
    || quote.draftRevisionId !== position.draftRevisionId) throw new Error('Exit ownership or immutable position mismatch');
  if (!Number.isFinite(now) || !Number.isFinite(maxBalanceAgeMs) || maxBalanceAgeMs <= 0
    || Date.parse(quote.expiresAt) <= now || Date.parse(quote.issuedAt) > now
    || Date.parse(position.observedAt) > now || now - Date.parse(position.observedAt) > maxBalanceAgeMs)
    throw new Error('Fresh owned units and an unexpired quote are required');
  if (position.resolution.state === 'resolved' || position.availableUnits === null
    || BigInt(quote.sizeUnits) > BigInt(position.availableUnits)) throw new Error('Requested sale exceeds available owned units or needs redemption');
}
