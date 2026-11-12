import 'server-only';
import { decryptL2Credentials } from '../accounts/credentials';
import { assertActionPolicy, type PolicyEvidence } from '../security/boundaries';
import { ApiError } from '../api-v1';
import { assertPurchaseAvailable } from '../operations/intent';
import { verifyPrivySession } from './session';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { signingChallengeSchema, orderTypedDataSchema } from '@gambo/core/signing';
import { createTradeBridge, TradeError, type Actor, type ChallengeRecord, type ExecutableQuote, type TradeStore, type WalletAccount } from './bridge';
import { createSDKSession, comboAcceptancePayload, comboSubmissionResult, submitSDKClob, submitOriginalComboEnvelope } from './sdk-signing';
import { fetchOrderBook } from '@polymarket/client/actions';
import { walletSetupRequirements } from '../accounts/wallet';
import { createFinancialPolicy } from '../security/financial-policy';
import { featureEnabled } from '../security/session-policy';
import { readBuilderBps, readExplicitFees } from './node-quotes';

const credentialsSchema = z.object({ key: z.string().min(1), secret: z.string().min(1), passphrase: z.string().min(1) }).strict();
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new TradeError(503, 'SERVER_SETUP_REQUIRED', 'Trading services have not been configured.');
  return value;
}
export function nodeFinancialDatabase(): SupabaseClient {
  return createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
}
async function authenticate(request: Request, db: SupabaseClient): Promise<Actor> {
  const token = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token || token.length > 16_384) throw new TradeError(401, 'SIGN_IN_REQUIRED', 'Sign in to your own account.');
  const appId = required('PRIVY_APP_ID');
  const verificationKey = required('PRIVY_VERIFICATION_KEY').replace(/\\n/g, '\n');
  let did: string;
  try { did = await verifyPrivySession(token, appId, verificationKey); }
  catch { throw new TradeError(401, 'INVALID_SESSION', 'Sign in again.'); }
  const { data, error } = await db.from('gambo_users').select('id').eq('privy_did', did).maybeSingle();
  if (error || !data) throw new TradeError(409, 'ACCOUNT_SETUP_REQUIRED', 'Finish your personal account setup.');
  return { id: data.id, did };
}

/** A flag is only a kill switch, never legal/provider/location approval.
 * The default route has no trusted assessment adapter and therefore cannot open
 * positions. Read/reconciliation use their separate owner-scoped routes.
 */
export type TradingPolicyAdapter = {
  assessOpen(request: Request, actor: Actor): Promise<PolicyEvidence | null>;
};
async function eligibility(request: Request, actor: Actor, policy?: TradingPolicyAdapter): Promise<void> {
  if (!featureEnabled('GAMBO_TRADING_ENABLED') && process.env.TRADING_ENABLED !== 'true') throw new TradeError(503, 'TRADING_NOT_ENABLED', 'Real-money execution is not enabled.');
  try { assertActionPolicy('open', actor.id, policy ? await policy.assessOpen(request, actor) : null); }
  catch (error) {
    if (error instanceof Error && 'status' in error && 'code' in error) {
      throw new TradeError(Number(error.status), String(error.code), error.message);
    }
    throw new TradeError(503, 'ACTION_POLICY_UNAVAILABLE', 'A current verified open-position policy assessment is required.');
  }
}

function storeFor(db: SupabaseClient): TradeStore {
  function record(row: Record<string, unknown>): ChallengeRecord {
    const payload = row.payload as ChallengeRecord;
    if (payload.ownerId !== row.owner_id || payload.walletId !== row.wallet_id || payload.challenge.id !== row.id
      || payload.challenge.review.quoteId !== row.quote_id) throw new TradeError(409, 'JOURNAL_INTEGRITY_ERROR', 'Stored ownership or signing terms differ.');
    return { ...payload, challenge: signingChallengeSchema.parse(payload.challenge), prepared: { ...payload.prepared, typedData: orderTypedDataSchema.parse(payload.prepared.typedData) }, state: row.state as ChallengeRecord['state'], result: row.result as Record<string, unknown> | null };
  }
  return {
    async loadQuote(id, ownerId) {
      const { data, error } = await db.from('gambo_execution_quotes').select('payload,owner_id,wallet_id,review_quote_id').eq('id', id).eq('owner_id', ownerId).maybeSingle();
      if (error) throw new TradeError(503, 'QUOTE_STORAGE_UNAVAILABLE', 'Executable quote storage is unavailable.');
      if (!data) return null;
      if (!data.review_quote_id) throw new TradeError(409, 'QUOTE_REVIEW_REQUIRED', 'A fresh owned immutable review is required; legacy unbound quotes cannot start a purchase.');
      try { await assertPurchaseAvailable(db, ownerId, { quoteId: id }); }
      catch (error) { if (error instanceof ApiError) throw new TradeError(error.status, error.code, error.message); throw error; }
      return { ...(data.payload as ExecutableQuote), id, ownerId: data.owner_id, walletId: data.wallet_id, reviewQuoteId: data.review_quote_id };
    },
    async loadWallet(id, ownerId) {
      const { data, error } = await db.from('gambo_wallets').select('id,owner_id,owner_eoa,deposit_address,venue_credentials_ciphertext,provisioning_status').eq('id', id).eq('owner_id', ownerId).eq('provisioning_status', 'ready').maybeSingle();
      if (error) throw new TradeError(503, 'WALLET_STORAGE_UNAVAILABLE', 'Personal wallet storage is unavailable.');
      if (!data?.venue_credentials_ciphertext) return null;
      return { id: data.id, ownerId: data.owner_id, ownerEoa: data.owner_eoa, depositWallet: data.deposit_address, credentials: decryptL2Credentials(data.venue_credentials_ciphertext, { ownerId: data.owner_id, walletId: data.id }) };
    },
    async put(value) {
      const { data, error } = await db.from('gambo_signing_challenges').insert({ id: value.challenge.id, quote_id: value.challenge.review.quoteId, owner_id: value.ownerId, wallet_id: value.walletId, payload: value, expires_at: value.challenge.expiresAt }).select().single();
      if (error?.code === '23505') {
        const existing = await db.from('gambo_signing_challenges').select().eq('owner_id', value.ownerId).eq('quote_id', value.challenge.review.quoteId).single();
        if (existing.data) return record(existing.data);
      }
      if (error || !data) throw new TradeError(503, 'CHALLENGE_STORAGE_UNAVAILABLE', 'Could not safely persist signing terms.');
      return record(data);
    },
    async get(id, ownerId) {
      const { data, error } = await db.from('gambo_signing_challenges').select().eq('id', id).eq('owner_id', ownerId).maybeSingle();
      if (error) throw new TradeError(503, 'CHALLENGE_STORAGE_UNAVAILABLE', 'Signing status is unavailable.');
      return data ? record(data) : null;
    },
    async claim(id, ownerId) {
      const { data, error } = await db.rpc('gambo_claim_signature', { p_id: id, p_owner: ownerId });
      if (error) throw new TradeError(503, 'SUBMISSION_CLAIM_FAILED', 'Could not safely reserve this submission.');
      return data === true;
    },
    async finish(id, ownerId, state, result) {
      const { error } = await db.rpc('gambo_finish_signature', { p_id: id, p_owner: ownerId, p_state: state, p_result: result });
      if (error) throw new TradeError(503, 'RECONCILIATION_REQUIRED', 'Submission status requires reconciliation. Do not place another copy.');
    },
  };
}
export function runtimeBridge(policy?: TradingPolicyAdapter) {
  const db = nodeFinancialDatabase();
  const verifiedPolicy = policy ?? createFinancialPolicy(db);
  const builderCredentials = () => credentialsSchema.parse({ key: required('POLY_BUILDER_API_KEY'), secret: required('POLY_BUILDER_SECRET'), passphrase: required('POLY_BUILDER_PASSPHRASE') });
  return createTradeBridge({
    authenticate: (request) => authenticate(request, db), eligibility: (request, actor) => eligibility(request, actor, verifiedPolicy), store: storeFor(db), builderCode: process.env.POLY_BUILDER_CODE ?? '',
    session: (wallet: WalletAccount) => createSDKSession(wallet.ownerEoa, wallet.depositWallet, wallet.credentials, builderCredentials()),
    async beforeClaim(session, record, quote) {
      const order=record.challenge.review.order;
      const bps=await readBuilderBps(session.client,order.builder);
      if(quote.plan.route==='clob') {
        const proof=quote.singleEvidence;
        const book=await fetchOrderBook(session.client,{assetId:order.tokenId},{retries:0,timeout:8000});
        const explicit=await readExplicitFees(session.client,book.conditionId,order.builder);
        if(!proof || proof.builderTakerBps!==bps.toString() || proof.platformRate!==String(explicit.market.fd.r)
          || proof.platformExponent!==explicit.market.fd.e || proof.feeRounding!=='aggregate-ceil-collateral') {
          throw new TradeError(409,'FEE_TERMS_CHANGED','Venue or builder fees changed. Review a fresh quote before signing again.');
        }
      } else if(!quote.comboEvidence || quote.comboEvidence.builderTakerBps!==bps.toString()) {
        throw new TradeError(409,'FEE_TERMS_CHANGED','Verified original Combo builder fee evidence is required.');
      }
      const orders=await session.client.listOpenOrders({}, {retries:0,timeout:8000}).firstPage();
      if(orders.items.length || orders.hasMore || orders.limitReached)throw new TradeError(409,'OPEN_ORDERS_REQUIRE_RECONCILIATION','Reconcile existing open orders before this purchase; none was canceled.');
      const rpc=(session.client as unknown as {rpc:{ethCall(call:{to:string;data:`0x${string}`},options:{timeout:number}):Promise<string>}}).rpc;
      const balance=await rpc.ethCall({to:walletSetupRequirements().contracts.collateralToken,
        data:`0x70a08231${record.challenge.review.depositWallet.slice(2).toLowerCase().padStart(64,'0')}`},{timeout:8000});
      if(!/^0x[0-9a-fA-F]{64}$/.test(balance) || BigInt(balance)<BigInt(record.challenge.review.totalDebitUnits))throw new TradeError(409,'SPENDABLE_COLLATERAL_REQUIRED','Fresh on-chain collateral is insufficient or unavailable. No purchase was submitted.');
    },
    async submit(session, record, signature) {
      if (record.prepared.route === 'clob') return submitSDKClob(session, record.prepared, signature);
      // Documented direct acceptance preserves the original SDK-created nonce/order
      // across serverless requests. Calling acceptComboQuote again would create a new salt.
      const { path, body } = comboAcceptancePayload(record.prepared, signature);
      return comboSubmissionResult(await submitOriginalComboEnvelope(session, path, body), record.prepared.rfqId!);
    },
  });
}
