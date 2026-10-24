import { OrderSide, SignerType, WalletType, type ComboQuote, type SecureClient } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { formatUnits, positiveUnitsSchema } from '@gambo/core/money';
import type { QuoteCreationContext } from '../quote-contract';
import { quoteFailure, requireLiveExpiry } from './guards';

const id = z.string().min(1).max(200);
const position = positiveUnitsSchema;
const readySchema = z.object({
  rfq_id: id, status: z.literal('AWAITING_REQUESTER_ACCEPTANCE'),
  expires_at: z.number().int().nonnegative(), builder_code: z.string().regex(/^0x[\da-fA-F]{64}$/),
  request: z.object({
    rfq_id: id, leg_position_ids: z.array(position).min(2).max(10),
    condition_id: z.string().min(1), yes_position_id: position, no_position_id: position,
    direction: z.literal('BUY'), side: z.literal('YES'),
    requested_size: z.object({ unit: z.literal('notional'), value_e6: positiveUnitsSchema }),
  }),
  quote: z.object({
    quote_id: id, blended_price_e6: positiveUnitsSchema,
    maker_amount_e6: positiveUnitsSchema, taker_amount_e6: positiveUnitsSchema,
    total_required_e6: positiveUnitsSchema,
  }),
});
const finalSchema = z.object({
  rfq_id: id, status: z.enum(['FAILED', 'EXPIRED', 'CANCELED']),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
export type ComboWireRequest = {
  signer_address: string; maker_address: string; signature_type: 3;
  leg_position_ids: string[]; direction: 'BUY'; side: 'YES';
  requested_size: { unit: 'notional'; value_e6: string };
};
export type ValidatedRfq = {
  quote: ComboQuote; principalUnits: string; totalDebitUnits: string;
  response: z.infer<typeof readySchema>;
};

/** Raw gateway fields are base units; SDK ComboQuote fields are human-readable decimals. */
export function validateComboResponse(raw: unknown, request: ComboWireRequest, builderCode: string, now: number): ValidatedRfq {
  const terminal = finalSchema.safeParse(raw);
  if (terminal.success) {
    const code = terminal.data.error?.code;
    if (terminal.data.status === 'EXPIRED' || code === 'EXPIRED_RFQ') quoteFailure('COMBO_EXPIRED', 'The RFQ expired.');
    if (code === 'NO_QUOTES') quoteFailure('COMBO_NO_QUOTE', 'No maker returned a usable Combo quote.');
    if (code === 'SIZE_TOO_LARGE') quoteFailure('COMBO_SIZE_UNAVAILABLE', 'The requested Combo size is unavailable.');
    if (code === 'MAKER_DECLINED') quoteFailure('COMBO_DECLINED', 'The maker declined this Combo.');
    quoteFailure('COMBO_UNAVAILABLE', 'The RFQ ended without an executable quote.');
  }
  const parsed = readySchema.safeParse(raw);
  if (!parsed.success) quoteFailure('COMBO_RESPONSE_INVALID', 'The RFQ response omitted valid exact quote terms.');
  const response = parsed.data;
  const echo = response.request;
  if (echo.rfq_id !== response.rfq_id || echo.direction !== request.direction || echo.side !== request.side
    || echo.requested_size.unit !== request.requested_size.unit || echo.requested_size.value_e6 !== request.requested_size.value_e6
    || echo.leg_position_ids.length !== request.leg_position_ids.length
    || echo.leg_position_ids.some((value, index) => value !== request.leg_position_ids[index])
    || response.builder_code.toLowerCase() !== builderCode.toLowerCase()) {
    quoteFailure('COMBO_REQUEST_MISMATCH', 'The gateway did not echo the requested legs, size or builder.');
  }
  requireLiveExpiry(response.expires_at, now); // Unix milliseconds, never seconds * 1000.
  const terms = response.quote;
  if (BigInt(terms.blended_price_e6) >= 1_000_000n
    || BigInt(terms.total_required_e6) < BigInt(terms.maker_amount_e6)
    || BigInt(terms.total_required_e6) > BigInt(request.requested_size.value_e6)) {
    quoteFailure('COMBO_COST_INVALID', 'The quoted all-in debit is outside the requested budget.');
  }
  // SDK brands only: every source field has been validated before this conversion.
  const quote = {
    rfqId: response.rfq_id, quoteId: terms.quote_id, direction: OrderSide.BUY,
    builderCode: response.builder_code, positionId: echo.yes_position_id,
    makerAmount: formatUnits(BigInt(terms.maker_amount_e6)), takerAmount: formatUnits(BigInt(terms.taker_amount_e6)),
    blendedPrice: formatUnits(BigInt(terms.blended_price_e6)), totalRequired: formatUnits(BigInt(terms.total_required_e6)),
    expiresAt: response.expires_at,
  } as ComboQuote;
  return { quote, principalUnits: terms.maker_amount_e6, totalDebitUnits: terms.total_required_e6, response };
}

/** Uses SDK endpoint-specific auth: POST gets account + builder; GET status gets account only.
 * No user signing, provisioning, acceptance, automatic retry or custom header spreading here.
 * Gateway responses do NOT echo account addresses. Bind those via this checked server session
 * and the persisted original request instead of claiming a nonexistent provider account echo.
 */
export function createSDKComboRequestPort(session: (context: QuoteCreationContext) => Promise<{ client: SecureClient }>) {
  return async (context: QuoteCreationContext, request: ComboWireRequest): Promise<unknown> => {
    const { client } = await session(context);
    // These internal getters exist in the inspected pinned src/clients.ts but
    // are omitted from public declarations. Do not guess headers or use a
    // caller-provided HTTP client to bypass SDK account/builder authentication.
    const gateway = client as SecureClient & {
      readonly hasBuilderApiKey: boolean;
      readonly builderGateway: { post(path: string, options: { json: ComboWireRequest; timeout: number }): Promise<unknown> };
    };
    if (client.account.signerType !== SignerType.OWNER || client.account.walletType !== WalletType.DEPOSIT_WALLET
      || client.account.signer.toLowerCase() !== context.wallet.ownerEoa.toLowerCase()
      || client.account.wallet.toLowerCase() !== context.wallet.depositWallet.toLowerCase()
      || request.signer_address.toLowerCase() !== client.account.signer.toLowerCase()
      || request.maker_address.toLowerCase() !== client.account.wallet.toLowerCase()
      || request.signature_type !== 3 || gateway.hasBuilderApiKey !== true
      || typeof gateway.builderGateway?.post !== 'function') {
      quoteFailure('COMBO_ACCOUNT_MISMATCH', 'The RFQ must use the owned type-3 account and backend builder credentials.');
    }
    return gateway.builderGateway.post('/v1/builder/rfq/requests', { json: request, timeout: 30_000 });
  };
}
