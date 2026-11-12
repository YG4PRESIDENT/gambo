import { assertQuoteMatchesDraft, buyQuoteSchema, draftRevisionSchema, legKey, type BuyQuote, type Leg } from '@gambo/core/bets';
import { allocateUnits } from '@gambo/core/money';
import { catalogEventSchema, isPhaseOneCompetition, protocolConditionMatches, tradingIdMatchesProtocol, type CatalogEvent } from '@gambo/core/markets';
import { TradeError, type ExecutableQuote } from './bridge';
import type { QuoteCreationContext, ProducedQuote } from './quote-contract';
import { assertOrderProtocol, type PreparedOrder, type VenuePlan } from './sdk-signing';
import { OrderSide, OrderType } from '@polymarket/client';

const SCALE = 1_000_000n;
const CENT = 10_000n; // pinned SDK market BUY amount precision is two decimal places
const SHARE_QUANTA: Readonly<Record<string, bigint>> = { '0.1': 1_000n, '0.01': 100n, '0.005': 10n, '0.0025': 1n, '0.001': 10n, '0.0001': 1n }; // pinned SDK requested-share precision
const TICKS = new Set(Object.keys(SHARE_QUANTA));
const unavailable = (message: string): never => { throw new TradeError(503, 'SINGLE_QUOTE_UNAVAILABLE', message); };

/** Trusted server evidence, never accepted in an HTTP request. Fee units are debit caps.
 * This rounding contract must be established against the actual venue/account before use.
 * In particular, an SDK-defaulted missing fee field is NOT verified zero fees.
 */
export type VerifiedSingleFees = {
  sourceRef: string;
  validUntil: string;
  platformRate: string;
  platformExponent: number;
  builderTakerBps: string;
  rounding: 'aggregate-ceil-collateral';
};
export type SingleQuoteSnapshot = {
  assetId: string;
  conditionId: string;
  hash: string;
  observedAt: string;
  expiresAt: string;
  tickSize: string;
  minOrderSize: string;
  negRisk: boolean;
  asks: ReadonlyArray<{ price: string; size: string }>;
  fees: VerifiedSingleFees;
};
export type SingleExecutionQuote = ExecutableQuote & {
  singleEvidence: {
    bookHash: string; observedAt: string; feeSourceRef: string;
    platformRate: string; platformExponent: number; builderTakerBps: string;
    feeRounding: VerifiedSingleFees['rounding']; maxPrice: string; expectedTakerAmount: string;
  };
};
export type SingleQuoteDependencies = {
  loadEvent(eventId: string): Promise<CatalogEvent | null>;
  snapshot(input: { assetId: string; conditionId: string; builderCode: string }): Promise<SingleQuoteSnapshot>;
  /** Official backend SDK prepare-only workflow; must neither sign nor post. */
  prepare(plan: VenuePlan): Promise<PreparedOrder>;
  now(): number;
  randomUUID?(): string;
};

function decimal(value: string): bigint {
  if (!/^(0|[1-9]\d{0,77})(\.\d{1,6})?$/.test(value)) return unavailable('Provider decimal precision is unsupported.');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * SCALE + BigInt(fraction.padEnd(6, '0'));
}
function human(value: bigint): string { return `${value / SCALE}.${(value % SCALE).toString().padStart(6, '0')}`; }
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
function timestamp(value: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) return unavailable('Provider validity evidence is missing.');
  return result;
}

/** Exact conservative fee/collateral ratio over every valid fill price up to the limit.
 * Platform fee = shares * rate * (p * (1-p))^exponent. We do not use the SDK's
 * floating-point maxSpend estimator or assume the worst ask maximizes the fee.
 */
function platformRatio(rate: bigint, exponent: number, tick: bigint, limit: bigint): { n: bigint; d: bigint } {
  let best = { n: 0n, d: 1n };
  for (let price = tick; price <= limit; price += tick) {
    const n = rate * (price * (SCALE - price)) ** BigInt(exponent);
    const d = price * SCALE ** BigInt(2 * exponent);
    if (n * best.d > best.n * d) best = { n, d };
  }
  return best;
}

function validateContext(context: QuoteCreationContext): void {
  const draft = draftRevisionSchema.parse(context.draft);
  if (draft.ownerId !== context.actor.id || context.wallet.ownerId !== context.actor.id) throw new TradeError(403, 'QUOTE_OWNERSHIP_MISMATCH', 'Your own draft and personal wallet are required.');
  if (!/^0x[\da-fA-F]{64}$/.test(context.builderCode) || /^0x0{64}$/.test(context.builderCode)) unavailable('A registered signed builder code is required.');
}

export async function createSingleQuote(context: QuoteCreationContext, deps: SingleQuoteDependencies): Promise<ProducedQuote> {
  validateContext(context);
  if (context.draft.input.mode !== 'single') throw new TradeError(409, 'QUOTE_MODE_MISMATCH', 'Single quoting cannot change the reviewed financial mode.');
  const { quote, execution } = await planSingle(context, deps, context.draft.input.legs[0]!, context.draft.input.budgetUnits, false);
  return { mode: 'single', quote, execution };
}

/** Agent 07's narrow child port. Keeps the REAL Basket revision/owner; never
 * fabricates a Single revision or authorizes Basket from a Combo failure.
 */
export async function createBasketSingleChild(context: QuoteCreationContext,
  input: { leg: Leg; legKey: string; allInCapUnits: string }, deps: SingleQuoteDependencies): Promise<{
    assetId: string; quote: BuyQuote; execution: ExecutableQuote;
  }> {
  validateContext(context);
  if (context.draft.input.mode !== 'basket') throw new TradeError(409, 'QUOTE_MODE_MISMATCH', 'An explicit weighted Basket revision is required.');
  const index = context.draft.input.legs.findIndex((leg) => legKey(leg) === input.legKey);
  const caps = allocateUnits(BigInt(context.draft.input.budgetUnits), context.draft.input.weightsBps);
  if (index < 0 || legKey(input.leg) !== input.legKey || caps[index]!.toString() !== input.allInCapUnits) {
    throw new TradeError(409, 'BASKET_CHILD_MISMATCH', 'Child selection and deterministic allocation must match the actual Basket revision.');
  }
  return planSingle(context, deps, context.draft.input.legs[index]!, input.allInCapUnits, true);
}

async function planSingle(context: QuoteCreationContext, deps: SingleQuoteDependencies, leg: Leg,
  budgetUnits: string, basketChild: boolean): Promise<{ assetId: string; quote: BuyQuote; execution: SingleExecutionQuote }> {
  const eventRaw = await deps.loadEvent(leg.eventId);
  if (!eventRaw) return unavailable('The canonical event is unavailable.');
  const event = catalogEventSchema.parse(eventRaw);
  const market = event.markets.find((item) => item.id === leg.marketId);
  const outcome = market?.outcomes.find((item) => item.index === leg.outcomeIndex);
  if (event.id !== leg.eventId || !isPhaseOneCompetition(event.competition) || !market || market.eventId !== event.id
    || market.clobStatus !== 'open' || !market.conditionId || !market.rules || !outcome?.clobTokenId
    || !market.protocolVersion || !tradingIdMatchesProtocol(outcome.clobTokenId, market.protocolVersion)) return unavailable('The exact canonical selection and explicit protocol are not executable.');
  // Indicative outcome.referencePrice is deliberately never read.
  const snapshot = await deps.snapshot({ assetId: outcome.clobTokenId, conditionId: market.conditionId, builderCode: context.builderCode });
  const now = deps.now();
  if (!Number.isFinite(now) || !Number.isFinite(context.now) || now < context.now) unavailable('The quote clock is unavailable.');
  const expires = Math.min(timestamp(snapshot.expiresAt), timestamp(snapshot.fees.validUntil));
  if (timestamp(snapshot.observedAt) > now || expires <= now || timestamp(snapshot.observedAt) >= expires) unavailable('Fresh depth and actual validity bounds are required.');
  if (snapshot.assetId !== outcome.clobTokenId || !protocolConditionMatches(snapshot.conditionId, market.conditionId, market.protocolVersion)
    || !snapshot.hash || !TICKS.has(snapshot.tickSize) || snapshot.asks.length === 0 || snapshot.asks.length > 20_000) unavailable('Verified full-depth data is unavailable.');
  const tick = decimal(snapshot.tickSize);
  const minimum = decimal(snapshot.minOrderSize);
  const fees = snapshot.fees;
  if (!fees.sourceRef || fees.rounding !== 'aggregate-ceil-collateral' || !Number.isInteger(fees.platformExponent)
    || fees.platformExponent < 0 || fees.platformExponent > 8 || !/^(0|[1-9]\d{0,2})$/.test(fees.builderTakerBps)) unavailable('Verified fee calculation and rounding data are required.');
  const rate = decimal(fees.platformRate);
  const builderBps = BigInt(fees.builderTakerBps);
  if (rate > SCALE || builderBps > 100n || minimum <= 0n) unavailable('Provider fee or minimum constraints are unsupported.');
  const levels = snapshot.asks.map((item) => ({ price: decimal(item.price), size: decimal(item.size) }))
    .sort((a, b) => a.price < b.price ? -1 : a.price > b.price ? 1 : 0);
  if (levels.some((item, index) => item.price < tick || item.price > SCALE - tick || item.price % tick !== 0n || item.size <= 0n
    || (index > 0 && item.price === levels[index - 1]!.price))) unavailable('Order-book levels violate tick, size or uniqueness constraints.');

  // Reserve proven maximum fees, not a made-up spread or a fee-free budget.
  // Use the whole valid price range when sizing, so fee caps do not oscillate as
  // the terminal depth level changes. Never downsize a thin book into a tiny fill.
  const ratio = platformRatio(rate, fees.platformExponent, tick, SCALE - tick);
  const caps = (principal: bigint) => ({ platform: ceil(principal * ratio.n, ratio.d), builder: ceil(principal * builderBps, 10_000n) });
  const budget = BigInt(budgetUnits);
  let low = 0n;
  let high = budget / CENT;
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    const principal = mid * CENT;
    const cap = caps(principal);
    if (principal + cap.platform + cap.builder <= budget) low = mid; else high = mid - 1n;
  }
  const principal = low * CENT;
  if (principal <= 0n) unavailable('The all-in budget is below executable precision.');
  let remaining = principal * SCALE; // exact price-micro-units * share-micro-units
  let depthShares = 0n;
  let limit = 0n;
  for (const level of levels) {
    if (remaining === 0n) break;
    const available = level.price * level.size;
    const take = available < remaining ? available : remaining;
    depthShares += take / level.price;
    remaining -= take;
    limit = level.price;
  }
  if (remaining !== 0n || depthShares < minimum) unavailable('Available depth cannot support this full-size Single.');
  const cap = caps(principal);
  const totalDebit = principal + cap.platform + cap.builder;
  if (typeof snapshot.negRisk !== 'boolean') unavailable('Verified market risk metadata is required.');
  const protocol = { version: market.protocolVersion, negRisk: snapshot.negRisk };
  const plan: VenuePlan = { route: 'clob', kind: 'market', protocol, request: { assetId: outcome.clobTokenId, side: OrderSide.BUY,
    amount: human(principal), ...(basketChild ? { maxSpend: human(totalDebit) } : {}),
    maxPrice: human(limit), builderCode: context.builderCode, orderType: OrderType.FOK } };
  const prepared = await deps.prepare(plan);
  assertOrderProtocol(prepared.typedData, outcome.clobTokenId, protocol);
  const order = prepared.typedData.message.contents;
  const shareQuantum = SHARE_QUANTA[snapshot.tickSize]!;
  const expectedTaker = ceil(principal * SCALE, limit * shareQuantum) * shareQuantum;
  if (prepared.route !== 'clob' || prepared.orderType !== OrderType.FOK || order.makerAmount !== principal.toString()
    || order.tokenId !== outcome.clobTokenId || order.builder.toLowerCase() !== context.builderCode.toLowerCase()
    || order.maker.toLowerCase() !== context.wallet.depositWallet.toLowerCase() || order.signer.toLowerCase() !== context.wallet.depositWallet.toLowerCase()
    || order.signatureType !== 3 || order.side !== 0 || !/^[1-9]\d*$/.test(order.takerAmount)
    || BigInt(order.takerAmount) !== expectedTaker || BigInt(order.takerAmount) < minimum || BigInt(order.takerAmount) > depthShares
    || BigInt(order.takerAmount) * limit < principal * SCALE) unavailable('Official SDK amounts do not reconcile with reviewed depth and debit constraints.');
  const finishedAt = deps.now();
  if (!Number.isFinite(finishedAt) || finishedAt < now || finishedAt >= expires) unavailable('Provider terms expired during quote preparation.');
  const id = (deps.randomUUID ?? (() => crypto.randomUUID()))();
  const cost = { principalUnits: principal.toString(), platformFeeUnits: cap.platform.toString(), builderFeeUnits: cap.builder.toString(), totalDebitUnits: totalDebit.toString() };
  const childOrSingle = buyQuoteSchema.parse({ id, ownerId: context.actor.id, walletId: context.wallet.id, draftRevisionId: context.draft.id,
    mode: 'single', builderCode: context.builderCode, issuedAt: new Date(finishedAt).toISOString(), expiresAt: new Date(expires).toISOString(),
    cost, legKeys: [legKey(leg)] });
  // Child identity/selection/cap were checked against the actual Basket above.
  // Its Single quote is internal; only Agent 07's aggregate Basket is public.
  const quote = basketChild ? childOrSingle : assertQuoteMatchesDraft(childOrSingle, context.draft,
    { ownerId: context.actor.id, walletId: context.wallet.id, now: finishedAt });
  const execution: SingleExecutionQuote = { id, ownerId: context.actor.id, walletId: context.wallet.id, draftRevisionId: context.draft.id,
    mode: 'single', labels: [`${event.title} · ${market.question} · ${outcome.label}`], budgetUnits,
    ...cost, expiresAt: quote.expiresAt, plan,
    singleEvidence: { bookHash: snapshot.hash, observedAt: snapshot.observedAt, feeSourceRef: fees.sourceRef,
      platformRate: fees.platformRate, platformExponent: fees.platformExponent, builderTakerBps: fees.builderTakerBps,
      feeRounding: fees.rounding, maxPrice: human(limit), expectedTakerAmount: expectedTaker.toString() } };
  return { assetId: outcome.clobTokenId, quote, execution };
}
