import { OrderSide, OrderType } from '@polymarket/client';
import { assertQuoteMatchesDraft, buyQuoteSchema, legKey, type BuyQuote, type Leg } from '@gambo/core/bets';
import { allocateUnits, parseUnits } from '@gambo/core/money';
import type { ExecutableQuote } from './bridge';
import type { ProducedQuote, QuoteCreationContext } from './quote-contract';
import { assertQuoteClock, assertQuoteContext, quoteFailure, requireLiveExpiry } from './combos/guards';
import { basketAuthorizationHash, type BasketAuthorizationTerms } from './baskets/authorization';

export type BasketChildRequest = { leg: Leg; legKey: string; allInCapUnits: string };
export type BasketChildQuote = {
  /** Canonical CLOB asset resolved server-side for this exact leg, not a Combo underlying ID. */
  assetId: string; quote: BuyQuote; execution: ExecutableQuote;
  /** Exact SDK-generated original; Node factory captures this ONCE during quoting. */
  prepared?: import('./sdk-signing').PreparedOrder;
};
export type BasketReceipt = { authorizationHash: string; terms: BasketAuthorizationTerms };
export type BasketQuoteDependencies = {
  now(): number;
  assertOpenAllowed(context: QuoteCreationContext): Promise<void>;
  /** Null until execution can bind/review ALL child orders under one Basket authorization.
   * An individual Single/Combo signature, batch call or FOK does not implement this port.
   */
  authorization: { assertReady(context: QuoteCreationContext): Promise<void> } | null;
  /** Reuse Agent 06's authoritative CLOB depth/fee planner through this child port.
   * Child quotes refer to the actual Basket revision ID; do not persist a fabricated Single revision.
   */
  quoteChild(context: QuoteCreationContext, child: BasketChildRequest): Promise<BasketChildQuote>;
  /** Persist the complete immutable aggregate + children atomically, service-only. */
  persist(receipt: BasketReceipt): Promise<void>;
};

export function planBasketAllocations(context: QuoteCreationContext): BasketChildRequest[] {
  assertQuoteContext(context, 'basket');
  const input = context.draft.input;
  if (input.mode !== 'basket') quoteFailure('MODE_REVIEW_REQUIRED', 'A separate reviewed Basket revision is required.');
  const allocations = allocateUnits(BigInt(input.budgetUnits), input.weightsBps);
  return input.legs.map((leg, index) => ({ leg, legKey: legKey(leg), allInCapUnits: allocations[index]!.toString() }));
}

const costFields = ['principalUnits', 'platformFeeUnits', 'builderFeeUnits', 'totalDebitUnits'] as const;
function validateChild(context: QuoteCreationContext, requested: BasketChildRequest, raw: BasketChildQuote, now: number): BasketChildQuote {
  const quote = buyQuoteSchema.parse(raw.quote);
  const execution = raw.execution;
  if (quote.mode !== 'single' || quote.ownerId !== context.actor.id || quote.walletId !== context.wallet.id
    || quote.draftRevisionId !== context.draft.id || quote.legKeys[0] !== requested.legKey
    || quote.builderCode.toLowerCase() !== context.builderCode.toLowerCase()
    || Date.parse(quote.issuedAt) > now || execution.id !== quote.id || execution.mode !== 'single'
    || execution.ownerId !== quote.ownerId || execution.walletId !== quote.walletId
    || execution.draftRevisionId !== quote.draftRevisionId || execution.expiresAt !== quote.expiresAt
    || execution.budgetUnits !== requested.allInCapUnits || execution.labels.length !== 1 || !execution.labels[0]?.trim()
    || costFields.some((field) => execution[field] !== quote.cost[field])
    || BigInt(quote.cost.totalDebitUnits) > BigInt(requested.allInCapUnits)) {
    quoteFailure('BASKET_CHILD_MISMATCH', 'A child quote differs from the exact owned Basket leg or all-in allocation.');
  }
  requireLiveExpiry(Date.parse(quote.expiresAt), now);
  const plan = execution.plan;
  // Limit/GTC orders require additional bounded outstanding-order accounting, not supplied here.
  // Per-child FOK reduces residual child size but NEVER makes this Basket atomic.
  if (plan.route !== 'clob' || plan.kind !== 'market' || plan.request.side !== OrderSide.BUY
    || plan.request.orderType !== OrderType.FOK || !raw.assetId
    || (plan.request.assetId ?? plan.request.tokenId) !== raw.assetId
    || plan.request.builderCode?.toLowerCase() !== context.builderCode.toLowerCase()
    || typeof plan.request.amount !== 'string' || typeof plan.request.maxSpend !== 'string'
    || typeof plan.request.maxPrice !== 'string') {
    quoteFailure('BASKET_CHILD_UNBOUNDED', 'Every Basket child requires an exact string-valued BUY plan, price limit and all-in cap.');
  }
  if (parseUnits(plan.request.amount) !== BigInt(quote.cost.principalUnits)
    || parseUnits(plan.request.maxSpend) !== BigInt(quote.cost.totalDebitUnits)
    || parseUnits(plan.request.maxPrice) <= 0n || parseUnits(plan.request.maxPrice) >= 1_000_000n) {
    quoteFailure('BASKET_CHILD_UNBOUNDED', 'The child execution plan does not bind the reviewed principal, price and all-in debit.');
  }
  return { ...raw, quote };
}

/** Planning only: independent positions, possible partial execution, no fallback consent or unwind. */
export async function createBasketQuote(context: QuoteCreationContext, deps: BasketQuoteDependencies): Promise<ProducedQuote> {
  const allocations = planBasketAllocations(context);
  if (!deps.authorization) quoteFailure('BASKET_AUTHORIZATION_DISABLED', 'Aggregate reviewed Basket authorization is not connected.');
  await deps.assertOpenAllowed(context);
  await deps.authorization.assertReady(context);
  const children: BasketChildQuote[] = [];
  // Acquisition is read-only. If any leg is unavailable, expose no executable aggregate.
  for (const allocation of allocations) {
    const child = await deps.quoteChild(context, allocation);
    const now = deps.now();
    assertQuoteClock(now);
    children.push(validateChild(context, allocation, child, now));
  }
  if (new Set(children.map((child) => child.execution.id)).size !== children.length
    || new Set(children.map((child) => child.assetId)).size !== children.length) {
    quoteFailure('BASKET_DUPLICATE_CHILD', 'Every Basket child needs a distinct original quote ID and canonical asset.');
  }
  const now = deps.now();
  assertQuoteClock(now);
  const expiresAt = Math.min(...children.map((child) => Date.parse(child.quote.expiresAt)));
  requireLiveExpiry(expiresAt, now);
  const cost = Object.fromEntries(costFields.map((field) => [field,
    children.reduce((sum, child) => sum + BigInt(child.quote.cost[field]), 0n).toString()]));
  const quote = assertQuoteMatchesDraft({
    id: crypto.randomUUID(), mode: 'basket', ownerId: context.actor.id, walletId: context.wallet.id,
    draftRevisionId: context.draft.id, builderCode: context.builderCode,
    issuedAt: new Date(now).toISOString(), expiresAt: new Date(expiresAt).toISOString(),
    legKeys: allocations.map((allocation) => allocation.legKey), cost,
    allocations: children.map((child, index) => ({ legKey: allocations[index]!.legKey, cost: child.quote.cost })),
  }, context.draft, { ownerId: context.actor.id, walletId: context.wallet.id, now });
  const executions = children.map((child) => child.execution);
  const terms: BasketAuthorizationTerms = {
    version: 'gambo-basket-v1', mode: 'basket', settlement: 'independent', partialExecution: true, automaticUnwind: false,
    ownerEoa: context.wallet.ownerEoa, depositWallet: context.wallet.depositWallet, quote,
    children: executions.map((execution, index) => ({ legKey: allocations[index]!.legKey,
      allInCapUnits: allocations[index]!.allInCapUnits, execution,
      ...(children[index]!.prepared ? { prepared: children[index]!.prepared } : {}) })),
    weightsBps: [...context.draft.input.mode === 'basket' ? context.draft.input.weightsBps : []],
    budgetUnits: context.draft.input.budgetUnits,
  };
  await deps.persist({ terms, authorizationHash: basketAuthorizationHash(terms) });
  requireLiveExpiry(expiresAt, deps.now());
  return { mode: 'basket', quote, executions };
}

export { basketAuthorizationHash } from './baskets/authorization';
export type { BasketAuthorizationTerms } from './baskets/authorization';
