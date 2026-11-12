import 'server-only';
import { decryptL2Credentials } from '../accounts/credentials';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchBuilderFeeRates, fetchMarketInfo, fetchOrderBook } from '@polymarket/client/actions';
import type { BuyQuote } from '@gambo/core/bets';
import { allocateUnits, parseUnits, positiveUnitsSchema } from '@gambo/core/money';
import { quoteCreationRequestSchema, validateExecutableQuoteReview } from '@gambo/core/quotes-review';
import type { CatalogEvent } from '@gambo/core/markets';
import { ApiError } from '../api-v1';
import { loadOwnedDraftRevision } from '../drafts/store';
import { assertPurchaseAvailable } from '../operations/intent';
import { TradeError, type Actor, type ExecutableQuote, type WalletAccount } from './bridge';
import { createSingleQuote, type SingleQuoteDependencies, type VerifiedSingleFees } from './quotes';
import { prepareSDKOrder, type SDKSession } from './sdk-signing';
import type { QuoteCreationContext, ProducedQuote } from './quote-contract';

export { quoteCreationRequestSchema };
export type QuoteFactories = {
  single(context: QuoteCreationContext): Promise<ProducedQuote>;
  combo?(context: QuoteCreationContext): Promise<ProducedQuote>;
  basket?(context: QuoteCreationContext): Promise<ProducedQuote>;
};
export type QuoteRuntimePorts = {
  /** Action-specific OPEN policy: actual operator, customer and deployment eligibility. */
  authorizeOpen(request: Request, actor: Actor): Promise<void>;
  factories: QuoteFactories;
  now?: () => number;
};
const unavailable = (code: string, message: string): never => { throw new ApiError(503, code, message); };
function credentials(ciphertext: string, binding: { ownerId: string; walletId: string }): WalletAccount['credentials'] {
  try { return decryptL2Credentials(ciphertext, binding); }
  catch { return unavailable('WALLET_CREDENTIALS_UNAVAILABLE', 'Secure personal venue credentials are unavailable.'); }
}

/** Official SDK read/prepare adapter. No signer, account creation, POST or order is
 * invoked here. The injected verifier must establish explicit (not defaulted)
 * fees, collateral rounding/caps and the actual depth validity policy.
 */
export function createSDKSingleQuoteDependencies(session: SDKSession, ports: {
  loadEvent(eventId: string): Promise<CatalogEvent | null>;
  verifyEvidence(input: {
    assetId: string; conditionId: string; builderCode: string;
    book: Awaited<ReturnType<typeof fetchOrderBook>>;
    market: Awaited<ReturnType<typeof fetchMarketInfo>>;
    builder: Awaited<ReturnType<typeof fetchBuilderFeeRates>>;
    now: number;
  }): Promise<{ fees: VerifiedSingleFees; observedAt: string; expiresAt: string }>;
  now(): number;
  randomUUID?(): string;
}): SingleQuoteDependencies {
  return {
    loadEvent: ports.loadEvent, now: ports.now, randomUUID: ports.randomUUID,
    prepare: (plan) => prepareSDKOrder(session, plan),
    async snapshot(input) {
      const [book, market, builder] = await Promise.all([
        fetchOrderBook(session.client, { assetId: input.assetId }, { retries: 0, timeout: 8000 }),
        fetchMarketInfo(session.client, { conditionId: input.conditionId }, { retries: 0, timeout: 8000 }),
        fetchBuilderFeeRates(session.client, { builderCode: input.builderCode }, { retries: 0, timeout: 8000 }),
      ]);
      if (!market.tokens.some((token) => token.assetId === input.assetId) || market.tickSize !== book.tickSize
        || market.negRisk !== book.negRisk) {
        return unavailable('SINGLE_EVIDENCE_MISMATCH', 'Venue metadata does not reconcile with this asset.');
      }
      // Bindings normalize raw builder_*_fee_rate_bps to a fractional rate:
      // 100 raw bps becomes builder.taker === 0.01. Convert its decimal string
      // exactly; multiplying the JS number by 10000 would reintroduce float math.
      let builderRate: bigint;
      try { builderRate = parseUnits(String(builder.taker)); }
      catch { return unavailable('SINGLE_FEE_EVIDENCE_MISMATCH', 'Builder fee precision is unsupported.'); }
      if (builderRate % 100n !== 0n || builderRate > 10_000n) return unavailable('SINGLE_FEE_EVIDENCE_MISMATCH', 'Builder fee exceeds the verified taker cap.');
      const builderBps = (builderRate / 100n).toString();
      const evidence = await ports.verifyEvidence({ ...input, book, market, builder, now: ports.now() });
      // Number-valued SDK metadata is serialized, not used for money arithmetic.
      // Verification must additionally prove that raw fields were present: the SDK
      // normalizes an absent feeInfo to zero, which alone cannot authorize a quote.
      if (evidence.fees.platformRate !== String(market.feeInfo.rate)
        || evidence.fees.platformExponent !== market.feeInfo.exponent
        || evidence.fees.builderTakerBps !== builderBps) {
        return unavailable('SINGLE_FEE_EVIDENCE_MISMATCH', 'Verified fees differ from venue metadata.');
      }
      return { assetId: book.assetId, conditionId: book.conditionId, hash: book.hash, asks: book.asks,
        tickSize: String(book.tickSize), minOrderSize: book.minOrderSize, negRisk: market.negRisk, ...evidence };
    },
  };
}

/** Agent 07 factories plug in without mode substitution. A missing factory is
 * unavailable; a failed Combo never calls Basket. Runtime has no default financial
 * provider/policy because the zero-account baseline has neither approved access
 * nor established fee/depth-validity evidence.
 */
export async function createRuntimeQuote(request: Request, auth: { actor: Actor; db: SupabaseClient }, raw: unknown,
  ports?: QuoteRuntimePorts): Promise<{ quote: BuyQuote }> {
  const parsed = quoteCreationRequestSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, 'INVALID_QUOTE_REQUEST', 'Provide only draftId and draftRevisionId.');
  const { actor, db } = auth;
  const input = parsed.data;
  const draft = await loadOwnedDraftRevision(db, actor, input.draftId, input.draftRevisionId);
  if (!ports) return unavailable('QUOTE_PROVIDER_NOT_READY', 'Executable quoting requires approved venue access, an open-position policy, verified fee caps and fresh depth validity evidence.');
  await ports.authorizeOpen(request, actor);
  await assertPurchaseAvailable(db, actor.id, { draftId: draft.draftId });
  const wallets = await db.from('gambo_wallets').select('id,owner_id,owner_eoa,deposit_address,venue_credentials_ciphertext')
    .eq('owner_id', actor.id).eq('chain_id', 137).eq('signature_type', 3).eq('provisioning_status', 'ready').limit(2);
  if (wallets.error) return unavailable('WALLET_STORAGE_UNAVAILABLE', 'Personal wallet storage is unavailable.');
  if (wallets.data?.length !== 1 || !wallets.data[0]!.venue_credentials_ciphertext) throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'One verified ready personal Deposit Wallet is required.');
  const account = wallets.data[0]!;
  const wallet: WalletAccount = { id: account.id, ownerId: account.owner_id, ownerEoa: account.owner_eoa,
    depositWallet: account.deposit_address, credentials: credentials(account.venue_credentials_ciphertext, { ownerId: account.owner_id, walletId: account.id }) };
  const builderCode = process.env.POLY_BUILDER_CODE ?? '';
  if (!/^0x[\da-fA-F]{64}$/.test(builderCode) || /^0x0{64}$/.test(builderCode)) return unavailable('BUILDER_SETUP_REQUIRED', 'Registered builder attribution is required.');
  const clock = ports.now ?? Date.now;
  const context: QuoteCreationContext = { actor, wallet, draft, builderCode, now: clock() };
  const factory = ports.factories[draft.input.mode];
  if (!factory) return unavailable('QUOTE_MODE_UNAVAILABLE', `Executable ${draft.input.mode} quoting is not connected.`);
  let produced: ProducedQuote;
  try { produced = await factory(context); }
  catch (error) {
    if (error instanceof TradeError) throw new ApiError(error.status, error.code, error.message);
    if (error instanceof ApiError) throw error;
    return unavailable('QUOTE_PROVIDER_UNAVAILABLE', 'Fresh executable terms are unavailable. No order was placed.');
  }
  const quote = validateExecutableQuoteReview(produced.quote, draft, { ownerId: actor.id, walletId: wallet.id, builderCode, now: clock() });
  if (produced.mode !== quote.mode) throw new ApiError(503, 'QUOTE_MODE_MISMATCH', 'Provider execution mode differs from the immutable draft.');
  const executions = produced.mode === 'basket' ? produced.executions : [produced.execution];
  validateExecutions(quote, executions, context);
  const saved = await db.rpc('gambo_persist_buy_quote', { p_quote: quote, p_executions: executions, p_draft_id: draft.draftId });
  if (saved.error) return unavailable('QUOTE_STORAGE_UNAVAILABLE', 'Executable terms could not be durably stored. No order was placed.');
  if (Date.parse(quote.expiresAt) <= clock()) throw new ApiError(409, 'QUOTE_EXPIRED', 'Terms expired during persistence. Request a fresh quote.');
  return { quote }; // no credentials, provider raw bytes, token IDs or execution plans
}

function validateExecutions(quote: BuyQuote, executions: ExecutableQuote[], context: QuoteCreationContext): void {
  if (executions.length !== (quote.mode === 'basket' ? quote.legKeys.length : 1)
    || new Set(executions.map((item) => item.id)).size !== executions.length) throw new ApiError(503, 'INVALID_QUOTE_EXECUTIONS', 'Execution details do not reconcile.');
  const budgets = context.draft.input.mode === 'basket'
    ? allocateUnits(BigInt(context.draft.input.budgetUnits), context.draft.input.weightsBps)
    : [BigInt(context.draft.input.budgetUnits)];
  executions.forEach((execution, index) => {
    const cost = quote.mode === 'basket' ? quote.allocations[index]!.cost : quote.cost;
    const executionBudget = positiveUnitsSchema.safeParse(execution.budgetUnits);
    if (execution.ownerId !== quote.ownerId || execution.walletId !== quote.walletId || execution.draftRevisionId !== quote.draftRevisionId
      || (quote.mode === 'basket' ? !Number.isFinite(Date.parse(execution.expiresAt)) || Date.parse(execution.expiresAt) < Date.parse(quote.expiresAt) : execution.expiresAt !== quote.expiresAt)
      || execution.mode !== (quote.mode === 'basket' ? 'single' : quote.mode)
      || !executionBudget.success || BigInt(execution.budgetUnits) > budgets[index]!
      || BigInt(execution.budgetUnits) < BigInt(cost.totalDebitUnits)
      || (quote.mode !== 'basket' && execution.budgetUnits !== context.draft.input.budgetUnits)
      || (quote.mode !== 'basket' && execution.id !== quote.id)
      || execution.plan.route !== (execution.mode === 'combo' ? 'combo' : 'clob')
      || (['principalUnits', 'platformFeeUnits', 'builderFeeUnits', 'totalDebitUnits'] as const).some((field) => execution[field] !== cost[field])) {
      throw new ApiError(503, 'INVALID_QUOTE_EXECUTIONS', 'Private signing details differ from the reviewed quote.');
    }
  });
}

/** Convenience for the coordinator's approved Single factory; other modes are
 * supplied as createComboQuote(context, deps) / createBasketQuote(context, deps). */
export function singleQuoteFactory(dependencies: (context: QuoteCreationContext) => Promise<SingleQuoteDependencies>): QuoteFactories['single'] {
  return async (context) => createSingleQuote(context, await dependencies(context));
}
