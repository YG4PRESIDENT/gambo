import { z } from '@gambo/core/validation';
import { signingChallengeSchema, tradeReviewSchema, validateReviewedChallenge, type SigningChallenge, type TradeReview } from '@gambo/core/signing';
import { hashTypedData } from 'viem';
import { parseUnits } from '@gambo/core/money';
import { executionReferencesSchema, type ExecutionReferences, type ExecutionState } from '@gambo/core/operations';
import { prepareSDKOrder, verifyOwnerSignature, DefiniteSubmissionFailure, type SDKSession, type VenuePlan, type PreparedOrder } from './sdk-signing';

export class TradeError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export type Actor = { id: string; did: string };
export type WalletAccount = { id: string; ownerId: string; ownerEoa: string; depositWallet: string; credentials: { key: string; secret: string; passphrase: string } };
export type ExecutableQuote = {
  id: string; ownerId: string; walletId: string; draftRevisionId: string; mode: 'single' | 'combo'; labels: string[];
  budgetUnits: string; principalUnits: string; platformFeeUnits: string; builderFeeUnits: string; totalDebitUnits: string;
  expiresAt: string; plan: VenuePlan;
  singleEvidence?: { expectedTakerAmount: string; platformRate?: string; platformExponent?: number; builderTakerBps?: string; feeRounding?: string };
  comboEvidence?: { builderTakerBps: string; feePolicyRef: string };
  reviewQuoteId?: string | null;
};
export type ChallengeRecord = { challenge: SigningChallenge; ownerId: string; walletId: string; prepared: PreparedOrder;
  state: ExecutionState; result: Record<string, unknown> | null };
export interface TradeStore {
  loadQuote(id: string, ownerId: string): Promise<ExecutableQuote | null>;
  loadWallet(id: string, ownerId: string): Promise<WalletAccount | null>;
  put(record: ChallengeRecord): Promise<ChallengeRecord>;
  get(id: string, ownerId: string): Promise<ChallengeRecord | null>;
  claim(id: string, ownerId: string): Promise<boolean>;
  finish(id: string, ownerId: string, state: 'submitted' | 'unknown' | 'failed', result: Record<string, unknown>): Promise<void>;
}
export type BridgeDependencies = {
  authenticate(request: Request): Promise<Actor>;
  eligibility(request: Request, actor: Actor): Promise<void>;
  store: TradeStore;
  session(wallet: WalletAccount): Promise<SDKSession>;
  submit(session: SDKSession, record: ChallengeRecord, signature: string): Promise<{ providerRef: string; providerStatus: string }>;
  builderCode: string;
  beforeClaim?(session: SDKSession, record: ChallengeRecord, quote: ExecutableQuote): Promise<void>;
  now?: () => number;
};

/** Validate without requiring freshness: status/recovery must still work after expiry. */
export function assertRecordIntegrity(record: ChallengeRecord, wallet?: WalletAccount): void {
  const challenge = signingChallengeSchema.parse(record.challenge);
  const prepared = signingChallengeSchema.parse({ ...challenge, typedData: record.prepared.typedData });
  const { review, typedData } = challenge;
  if (JSON.stringify(typedData) !== JSON.stringify(prepared.typedData)
    || JSON.stringify(typedData.message.contents) !== JSON.stringify(review.order)
    || challenge.expiresAt !== review.expiresAt
    || typedData.message.verifyingContract.toLowerCase() !== review.depositWallet.toLowerCase()
    || typedData.domain.verifyingContract.toLowerCase() !== review.exchange.toLowerCase()
    || !Number.isSafeInteger(record.prepared.expiration) || record.prepared.expiration < 0
    || typeof record.prepared.postOnly !== 'boolean'
    || (record.prepared.route === 'clob' && !['GTC', 'GTD', 'FOK', 'FAK'].includes(record.prepared.orderType))
    || record.prepared.route !== (review.mode === 'combo' ? 'combo' : 'clob')
    || (record.prepared.route === 'combo' && (!record.prepared.rfqId || !record.prepared.quoteId
      || record.prepared.orderType !== 'RFQ' || record.prepared.expiration !== 0 || record.prepared.postOnly))
    || (wallet && (wallet.id !== record.walletId || wallet.ownerId !== record.ownerId
      || wallet.ownerEoa.toLowerCase() !== review.ownerEoa.toLowerCase()
      || wallet.depositWallet.toLowerCase() !== review.depositWallet.toLowerCase()))) {
    throw new TradeError(409, 'SIGNING_TERMS_CHANGED', 'Persisted signing terms require review. No new submission is permitted.');
  }
}

export function executionReferences(record: ChallengeRecord): ExecutionReferences {
  assertRecordIntegrity(record);
  const { domain, types, message } = record.prepared.typedData;
  return executionReferencesSchema.parse({ route: record.prepared.route,
    orderDigest: hashTypedData({ domain: { ...domain, verifyingContract: domain.verifyingContract as `0x${string}` },
      types: { Order: types.Order }, primaryType: 'Order', message: message.contents }),
    salt: message.contents.salt, ...(record.prepared.rfqId ? { rfqId: record.prepared.rfqId } : {}),
    ...(record.prepared.quoteId ? { quoteId: record.prepared.quoteId } : {}),
    ...(typeof record.result?.providerRef === 'string' ? { providerRef: record.result.providerRef } : {}),
  });
}

function assertQuoteBinding(record: ChallengeRecord, quote: ExecutableQuote): void {
  const { review } = record.challenge;
  if (quote.reviewQuoteId && quote.reviewQuoteId !== quote.id) throw new TradeError(409, 'BASKET_AUTHORIZATION_REQUIRED', 'A Basket child cannot use standalone Single authorization.');
  if (quote.ownerId !== record.ownerId || quote.walletId !== record.walletId || quote.id !== review.quoteId
    || quote.draftRevisionId !== review.draftRevisionId || quote.mode !== review.mode
    || quote.expiresAt !== review.expiresAt || quote.principalUnits !== review.order.makerAmount
    || quote.budgetUnits !== review.budgetUnits || quote.totalDebitUnits !== review.totalDebitUnits
    || quote.platformFeeUnits !== review.platformFeeUnits || quote.builderFeeUnits !== review.builderFeeUnits
    || JSON.stringify(quote.labels) !== JSON.stringify(review.labels)) {
    throw new TradeError(409, 'QUOTE_CHANGED', 'Executable terms differ from the reviewed quote.');
  }
  const plan = quote.plan, prepared = record.prepared;
  if (plan.route === 'combo') {
    if (prepared.route !== 'combo' || plan.quote.direction !== 'BUY' || plan.quote.rfqId !== prepared.rfqId
      || plan.quote.quoteId !== prepared.quoteId || plan.quote.positionId !== review.order.tokenId
      || parseUnits(plan.quote.makerAmount).toString() !== review.order.makerAmount
      || parseUnits(plan.quote.takerAmount).toString() !== review.order.takerAmount
      || parseUnits(plan.quote.totalRequired).toString() !== review.totalDebitUnits
      || !Number.isSafeInteger(plan.quote.expiresAt) || Number(plan.quote.expiresAt) < Date.parse(review.expiresAt)) throw new TradeError(409, 'QUOTE_CHANGED', 'RFQ bytes or costs differ from review.');
  } else if (prepared.route !== 'clob' || plan.request.side !== 'BUY' || plan.request.assetId !== review.order.tokenId
    || (quote.singleEvidence && quote.singleEvidence.expectedTakerAmount !== review.order.takerAmount)
    || prepared.expiration !== (plan.kind === 'limit' ? plan.request.expiration ?? 0 : 0)
    || prepared.postOnly !== (plan.kind === 'limit' && plan.request.postOnly === true)
    || prepared.orderType !== (plan.kind === 'limit' ? (plan.request.expiration ? 'GTD' : 'GTC') : plan.request.orderType ?? 'FOK')) {
    throw new TradeError(409, 'QUOTE_CHANGED', 'Order submission envelope differs from review.');
  }
}

export function createTradeBridge(deps: BridgeDependencies) {
  const now = deps.now ?? Date.now;
  async function prepare(request: Request, body: unknown): Promise<SigningChallenge> {
    const input = z.object({ quoteId: z.uuid() }).strict().parse(body);
    const actor = await deps.authenticate(request);
    await deps.eligibility(request, actor);
    const quote = await deps.store.loadQuote(input.quoteId, actor.id);
    if (!quote || quote.ownerId !== actor.id) throw new TradeError(404, 'QUOTE_NOT_FOUND', 'A reviewed executable quote is required.');
    if (quote.reviewQuoteId && quote.reviewQuoteId !== quote.id) throw new TradeError(409, 'BASKET_AUTHORIZATION_REQUIRED', 'A Basket child cannot use standalone Single authorization.');
    if (Date.parse(quote.expiresAt) <= now()) throw new TradeError(409, 'QUOTE_EXPIRED', 'Request a fresh quote.');
    const wallet = await deps.store.loadWallet(quote.walletId, actor.id);
    if (!wallet || wallet.ownerId !== actor.id) throw new TradeError(403, 'WALLET_NOT_READY', 'Your own provisioned trading wallet is required.');
    const prepared = await prepareSDKOrder(await deps.session(wallet), quote.plan);
    const order = prepared.typedData.message.contents;
    if (order.builder.toLowerCase() !== deps.builderCode.toLowerCase() || order.makerAmount !== quote.principalUnits
      || prepared.route !== (quote.mode === 'combo' ? 'combo' : 'clob')) throw new TradeError(409, 'QUOTE_CHANGED', 'Provider terms changed. Review a fresh quote.');
    const review: TradeReview = tradeReviewSchema.parse({ quoteId: quote.id, draftRevisionId: quote.draftRevisionId, mode: quote.mode,
      ownerEoa: wallet.ownerEoa, depositWallet: wallet.depositWallet, labels: quote.labels, budgetUnits: quote.budgetUnits,
      platformFeeUnits: quote.platformFeeUnits, builderFeeUnits: quote.builderFeeUnits, totalDebitUnits: quote.totalDebitUnits,
      expiresAt: quote.expiresAt, exchange: prepared.typedData.domain.verifyingContract, order });
    const challenge = signingChallengeSchema.parse({ id: crypto.randomUUID(), expiresAt: quote.expiresAt, review, typedData: prepared.typedData });
    validateReviewedChallenge(challenge, review, wallet.ownerEoa, now());
    const candidate: ChallengeRecord = { challenge, ownerId: actor.id, walletId: wallet.id, prepared, state: 'awaiting_signature', result: null };
    assertRecordIntegrity(candidate, wallet);
    assertQuoteBinding(candidate, quote);
    const stored = await deps.store.put(candidate);
    assertRecordIntegrity(stored, wallet);
    assertQuoteBinding(stored, quote);
    return stored.challenge;
  }

  async function execute(request: Request, body: unknown): Promise<Record<string, unknown>> {
    const input = z.object({ challengeId: z.uuid(), signature: z.string().regex(/^0x[\da-fA-F]{130}$/) }).strict().parse(body);
    const actor = await deps.authenticate(request);
    const record = await deps.store.get(input.challengeId, actor.id);
    if (!record || record.ownerId !== actor.id || record.challenge.id !== input.challengeId) throw new TradeError(404, 'CHALLENGE_NOT_FOUND', 'Signing request not found.');
    assertRecordIntegrity(record);
    // Read/replay is not a new-position action and must survive an eligibility/config change.
    if (record.state !== 'awaiting_signature') return { ...(record.result ?? {}), challengeId: input.challengeId, state: record.state };
    await deps.eligibility(request, actor);
    const quote = await deps.store.loadQuote(record.challenge.review.quoteId, actor.id);
    if (!quote) throw new TradeError(404, 'QUOTE_NOT_FOUND', 'The owned executable quote is unavailable.');
    assertQuoteBinding(record, quote);
    const wallet = await deps.store.loadWallet(record.walletId, actor.id);
    if (!wallet) throw new TradeError(403, 'WALLET_NOT_READY', 'Trading wallet is unavailable.');
    assertRecordIntegrity(record, wallet);
    if (record.challenge.review.order.builder.toLowerCase() !== deps.builderCode.toLowerCase()) throw new TradeError(409, 'BUILDER_CHANGED', 'Review a quote with the current approved builder.');
    validateReviewedChallenge(record.challenge, record.challenge.review, wallet.ownerEoa, now());
    if (!(await verifyOwnerSignature(record.challenge.typedData, input.signature, wallet.ownerEoa))) throw new TradeError(403, 'INVALID_SIGNATURE', 'The signature does not belong to this wallet owner and reviewed order.');
    const references = executionReferences(record);
    const session = await deps.session(wallet); // setup/authorization errors happen before claiming submission
    await deps.beforeClaim?.(session, record, quote); // fresh fees/funds; no authority or submission
    if (!(await deps.store.claim(input.challengeId, actor.id))) {
      const current = await deps.store.get(input.challengeId, actor.id);
      if (current && current.ownerId === actor.id && current.challenge.id === input.challengeId && current.state !== 'awaiting_signature') {
        assertRecordIntegrity(current);
        return { ...(current.result ?? {}), challengeId: input.challengeId, state: current.state };
      }
      if (Date.parse(record.challenge.expiresAt) <= now()) throw new TradeError(409, 'QUOTE_EXPIRED', 'The submission window closed. Review a fresh quote.');
      throw new TradeError(409, 'DRAFT_SUBMISSION_CONFLICT', 'This slip changed or already has another submission. Check its saved revision and original operation; do not buy another copy.');
    }
    let state: 'submitted' | 'unknown' | 'failed';
    let result: Record<string, unknown>;
    try {
      const acknowledgement = await deps.submit(session, record, input.signature);
      state = 'submitted'; // explicitly NOT filled, regardless of acknowledgement wording
      result = { ...acknowledgement, references: { ...references, providerRef: acknowledgement.providerRef } };
    } catch (error) {
      state = error instanceof DefiniteSubmissionFailure ? 'failed' : 'unknown';
      result = error instanceof DefiniteSubmissionFailure
        ? { code: 'VENUE_REJECTED', providerStatus: error.providerStatus,
          ...(error.providerRef ? { providerRef: error.providerRef } : {}), references }
        : { code: 'SUBMISSION_REQUIRES_RECONCILIATION', references, message: 'The outcome is not confirmed. Do not place another copy.' };
    }
    // A DB failure after an accepted POST must not erase its reference or attempt another POST.
    // The claimed row remains recoverable as submitting if this durable write fails.
    await deps.store.finish(input.challengeId, actor.id, state, result);
    return { ...result, challengeId: input.challengeId, state };
  }
  return { prepare, execute };
}
