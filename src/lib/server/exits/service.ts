import 'server-only';
import { z } from '@gambo/core/validation';
import { parseUnits, unitsSchema } from '@gambo/core/money';
import { OrderSide, type ComboQuote } from '@polymarket/client';
import { assertExitTerms, exitQuoteRequestSchema, exitQuoteSchema, exitReviewSchema,
  type ExitIntent, type ExitQuote, type ExitReview } from '@gambo/core/exits';
import { ownedPositionSchema, type OwnedPosition } from '@gambo/core/portfolio';
import { ApiError } from '@/lib/server/api-v1';

export type ExitPrincipal = { ownerId: string; walletId: string; depositWallet: string };
export type ExitVenueTerms = Pick<ExitQuote, 'route' | 'sizeUnits' | 'grossReceiveUnits' | 'venueFeeUnits' | 'builderFeeUnits'
  | 'netReceiveUnits' | 'maxDebitUnits' | 'gasSponsored' | 'issuedAt' | 'expiresAt'>;
/** Normalize the actual official SDK SELL RFQ, not multiplied leg prices. Fee
 * breakdown must be separately verified; missing split/sponsorship is unavailable.
 * Keep the original ComboQuote as serverArtifact for nonce-preserving acceptance.
 */
export function comboSellQuoteTerms(input: {
  quote: ComboQuote; position: OwnedPosition; sizeUnits: string; builderCode: string;
  venueFeeUnits: string; builderFeeUnits: string; gasSponsored: true; issuedAt: string;
}): ExitVenueTerms {
  const { quote, position } = input;
  if (quote.direction !== OrderSide.SELL || position.asset.kind !== 'combo' || quote.positionId !== position.asset.positionId
    || quote.builderCode.toLowerCase() !== input.builderCode.toLowerCase()) throw new Error('RFQ is not the owned attributed SELL');
  const sizeUnits = parseUnits(quote.makerAmount).toString();
  if (sizeUnits !== input.sizeUnits || parseUnits(quote.totalRequired).toString() !== sizeUnits) throw new Error('SELL RFQ size mismatch');
  const gross = parseUnits(quote.takerAmount);
  const net = parseUnits(quote.netReceive);
  const venueFeeUnits = unitsSchema.parse(input.venueFeeUnits);
  const builderFeeUnits = unitsSchema.parse(input.builderFeeUnits);
  if (gross !== net + BigInt(venueFeeUnits) + BigInt(builderFeeUnits)) throw new Error('Actual SELL fee breakdown unavailable');
  return { route: 'combo_sell_rfq', sizeUnits, grossReceiveUnits: gross.toString(), netReceiveUnits: net.toString(),
    venueFeeUnits, builderFeeUnits, gasSponsored: input.gasSponsored, maxDebitUnits: '0', issuedAt: input.issuedAt,
    expiresAt: new Date(quote.expiresAt).toISOString() };
}
export interface ExitPort {
  /** Close eligibility is distinct from opening a BUY. Must include operator/venue rules. */
  closeActionPolicy(principal: ExitPrincipal): Promise<void>;
  /** Fresh chain balance minus open sell orders AND pending/unknown exit reservations. */
  loadOwnedPosition(principal: ExitPrincipal, key: string): Promise<OwnedPosition | null>;
  clobSell(principal: ExitPrincipal, position: OwnedPosition, sizeUnits: string): Promise<{ terms: ExitVenueTerms; serverArtifact: unknown }>;
  /** Preserve actual SELL RFQ netReceive, expiry, original nonce and authenticated bytes. */
  comboSellRfq(principal: ExitPrincipal, position: OwnedPosition, sizeUnits: string): Promise<{ terms: ExitVenueTerms; serverArtifact: unknown }>;
  /** Immutable quote + original provider artifact, unique id, owner/wallet scoped; not a BUY quote table. */
  saveQuote(quote: ExitQuote, serverArtifact: unknown): Promise<void>;
  loadQuote(ownerId: string, quoteId: string): Promise<ExitQuote | null>;
  /** Agent08 integration: atomic owner/wallet/position reservation + quote claim. Must
   * recheck available units/expiry inside transaction. Same quote returns same intent.
   * Unknown submission keeps reservation until reconciled. No signing/submission here.
   */
  reserveReviewedExit(principal: ExitPrincipal, review: ExitReview): Promise<ExitIntent>;
}
const prepareSchema = z.object({ action: z.literal('review'), quoteId: z.uuid() }).strict();
export function createExitServices(port: ExitPort | null, now: () => number = Date.now) {
  function required(): ExitPort {
    if (!port) throw new ApiError(503, 'EXIT_ROUTE_UNAVAILABLE', 'Cash-out is not connected. A reviewed SELL signer, liquidity route and durable reservation journal are required. No sale was submitted.');
    return port;
  }
  function assertPrincipal(position: OwnedPosition, principal: ExitPrincipal, key: string): void {
    ownedPositionSchema.parse(position);
    if (position.key !== key || position.ownerId !== principal.ownerId || position.walletId !== principal.walletId
      || position.depositWallet.toLowerCase() !== principal.depositWallet.toLowerCase())
      throw new ApiError(404, 'POSITION_NOT_FOUND', 'An owned position is required.');
  }
  return {
    async quote(principal: ExitPrincipal, body: unknown): Promise<{ quote: ExitQuote }> {
      const input = exitQuoteRequestSchema.parse(body);
      const deps = required();
      await deps.closeActionPolicy(principal);
      const position = await deps.loadOwnedPosition(principal, input.positionKey);
      if (!position) throw new ApiError(404, 'POSITION_NOT_FOUND', 'An owned position is required.');
      assertPrincipal(position, principal, input.positionKey);
      if (position.availableUnits === null || BigInt(input.sizeUnits) > BigInt(position.availableUnits)
        || position.resolution.state === 'resolved' || now() - Date.parse(position.observedAt) > 15_000
        || Date.parse(position.observedAt) > now())
        throw new ApiError(409, 'OWNED_UNITS_UNAVAILABLE', 'Fresh available owned units are required; resolved positions use redemption.');
      const result = position.asset.kind === 'combo'
        ? await deps.comboSellRfq(principal, position, input.sizeUnits)
        : await deps.clobSell(principal, position, input.sizeUnits);
      if (result.terms.sizeUnits !== input.sizeUnits) throw new ApiError(409, 'EXIT_SIZE_CHANGED', 'Review a new exit size.');
      const quote = exitQuoteSchema.parse({ ...result.terms, id: crypto.randomUUID(), purpose: 'sell_owned_position',
        ownerId: principal.ownerId, walletId: principal.walletId, depositWallet: principal.depositWallet,
        positionKey: position.key, asset: position.asset, mode: position.mode, draftRevisionId: position.draftRevisionId,
        balanceObservedAt: position.observedAt, liquidity: 'quoted_not_guaranteed' });
      assertExitTerms(quote, position, principal.ownerId, now());
      await deps.saveQuote(quote, result.serverArtifact);
      return { quote };
    },
    async review(principal: ExitPrincipal, body: unknown): Promise<{ intent: ExitIntent }> {
      const input = prepareSchema.parse(body);
      const deps = required();
      await deps.closeActionPolicy(principal);
      const quote = await deps.loadQuote(principal.ownerId, input.quoteId);
      if (!quote || quote.id !== input.quoteId) throw new ApiError(404, 'EXIT_QUOTE_NOT_FOUND', 'Request a personal cash-out quote.');
      const position = await deps.loadOwnedPosition(principal, quote.positionKey);
      if (!position) throw new ApiError(404, 'POSITION_NOT_FOUND', 'An owned position is required.');
      assertPrincipal(position, principal, quote.positionKey);
      assertExitTerms(quote, position, principal.ownerId, now());
      const review = exitReviewSchema.parse({ purpose: 'sell_owned_position', quote });
      return { intent: await deps.reserveReviewedExit(principal, review) };
    },
  };
}
