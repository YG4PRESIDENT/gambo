import { assertQuoteMatchesDraft, legKey, type Leg } from '@gambo/core/bets';
import { positiveUnitsSchema, unitsSchema } from '@gambo/core/money';
import type { ExecutableQuote } from './bridge';
import type { ProducedQuote, QuoteCreationContext } from './quote-contract';
import { assertQuoteContext, quoteFailure, requireLiveExpiry } from './combos/guards';
import { validateComboResponse, type ComboWireRequest, type ValidatedRfq } from './combos/rfq';

export type ComboUnderlyingLeg = {
  leg: Leg; label: string; competition: 'NFL' | 'CFB' | 'NBA';
  /** Canonical V2 underlying position ID from Combo-enabled market metadata, NOT a CLOB token ID. */
  positionId: string; comboEnabled: boolean;
};
export type ComboReceipt = {
  quoteId: string; ownerId: string; walletId: string; draftRevisionId: string; builderCode: string;
  request: ComboWireRequest; response: ValidatedRfq['response'];
  underlyingLegs: ComboUnderlyingLeg[]; execution: ExecutableQuote;
};
export type ComboQuoteDependencies = {
  now(): number;
  /** Resolve exact event/stat/threshold/period/outcome, without substitution. */
  resolveLegs(context: QuoteCreationContext): Promise<ComboUnderlyingLeg[]>;
  /** Verify venue compatibility for this whole set; a shared event alone is not proof. */
  assertCompatible(context: QuoteCreationContext, legs: readonly ComboUnderlyingLeg[]): Promise<void>;
  assertOpenAllowed(context: QuoteCreationContext): Promise<void>;
  /** Null until Agent 08's purpose-specific durable acceptance + status route is wired. */
  acceptance: { assertReady(context: QuoteCreationContext): Promise<void> } | null;
  request(context: QuoteCreationContext, request: ComboWireRequest): Promise<unknown>;
  /** Authoritative fee attribution is required: do not guess the split from totalRequired. */
  fees(context: QuoteCreationContext, rfq: ValidatedRfq): Promise<{
    rfqId: string; platformFeeUnits: string; builderFeeUnits: string;
    proof?: { builderTakerBps: string; feePolicyRef: string };
  } | null>;
  /** Insert immutable, service-only data before exposing the public quote. Never overwrite by RFQ ID. */
  persist(receipt: ComboReceipt): Promise<void>;
};

/** Acquires one real BUY RFQ. It never accepts, signs or falls back to a Basket. */
export async function createComboQuote(context: QuoteCreationContext, deps: ComboQuoteDependencies): Promise<ProducedQuote> {
  assertQuoteContext(context, 'combo');
  if (!deps.acceptance) quoteFailure('COMBO_ACCEPTANCE_DISABLED', 'Live Combo acceptance is not connected.');
  await deps.assertOpenAllowed(context);
  await deps.acceptance.assertReady(context);
  const legs = await deps.resolveLegs(context);
  const requestedKeys = context.draft.input.legs.map(legKey);
  if (legs.length !== requestedKeys.length || legs.length < 2 || legs.length > 10
    || legs.some((resolved, index) => legKey(resolved.leg) !== requestedKeys[index]
      || !resolved.comboEnabled || !['NFL', 'CFB', 'NBA'].includes(resolved.competition)
      || !resolved.label.trim() || !positiveUnitsSchema.safeParse(resolved.positionId).success)
    || new Set(legs.map((leg) => leg.positionId)).size !== legs.length) {
    quoteFailure('COMBO_LEGS_UNAVAILABLE', 'Every requested leg needs its own exact Combo-enabled underlying position.');
  }
  await deps.assertCompatible(context, legs);
  const request: ComboWireRequest = {
    signer_address: context.wallet.ownerEoa, maker_address: context.wallet.depositWallet, signature_type: 3,
    leg_position_ids: legs.map((leg) => leg.positionId).sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0),
    direction: 'BUY', side: 'YES',
    requested_size: { unit: 'notional', value_e6: context.draft.input.budgetUnits },
  };
  // Snapshot the original bytes/IDs. An adapter must not mutate the checked request.
  const originalRequest = JSON.stringify(request);
  let raw: unknown;
  try { raw = await deps.request(context, request); }
  catch { quoteFailure('COMBO_RFQ_UNAVAILABLE', 'The authenticated RFQ request did not return a usable quote.'); }
  if (JSON.stringify(request) !== originalRequest) quoteFailure('COMBO_REQUEST_MUTATED', 'The original RFQ request changed.');
  const rfq = validateComboResponse(raw, request, context.builderCode, deps.now());
  const fees = await deps.fees(context, rfq);
  if (!fees || fees.rfqId !== rfq.quote.rfqId || !unitsSchema.safeParse(fees.platformFeeUnits).success
    || !unitsSchema.safeParse(fees.builderFeeUnits).success) {
    quoteFailure('COMBO_FEES_UNAVAILABLE', 'An authoritative platform/builder fee breakdown is unavailable.');
  }
  if (BigInt(rfq.principalUnits) + BigInt(fees.platformFeeUnits) + BigInt(fees.builderFeeUnits) !== BigInt(rfq.totalDebitUnits)) {
    quoteFailure('COMBO_FEES_MISMATCH', 'The disclosed fees do not reconcile with the actual all-in RFQ debit.');
  }
  const now = deps.now();
  requireLiveExpiry(rfq.quote.expiresAt, now);
  const quote = assertQuoteMatchesDraft({
    id: crypto.randomUUID(), ownerId: context.actor.id, walletId: context.wallet.id, draftRevisionId: context.draft.id,
    mode: 'combo', builderCode: context.builderCode, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(rfq.quote.expiresAt).toISOString(), legKeys: requestedKeys, rfqId: rfq.quote.rfqId,
    cost: { principalUnits: rfq.principalUnits, platformFeeUnits: fees.platformFeeUnits,
      builderFeeUnits: fees.builderFeeUnits, totalDebitUnits: rfq.totalDebitUnits },
  }, context.draft, { ownerId: context.actor.id, walletId: context.wallet.id, now });
  const execution: ExecutableQuote = {
    id: quote.id, ownerId: quote.ownerId, walletId: quote.walletId, draftRevisionId: quote.draftRevisionId,
    mode: 'combo', labels: legs.map((leg) => leg.label), budgetUnits: context.draft.input.budgetUnits,
    ...quote.cost, expiresAt: quote.expiresAt, plan: { route: 'combo', quote: rfq.quote },
    ...(fees.proof ? { comboEvidence: fees.proof } : {}),
  };
  await deps.persist({ quoteId: quote.id, ownerId: quote.ownerId, walletId: quote.walletId,
    draftRevisionId: quote.draftRevisionId, builderCode: quote.builderCode, request: JSON.parse(originalRequest) as ComboWireRequest,
    response: rfq.response, underlyingLegs: legs, execution });
  requireLiveExpiry(rfq.quote.expiresAt, deps.now());
  return { mode: 'combo', quote, execution };
}

export { createSDKComboRequestPort } from './combos/rfq';
