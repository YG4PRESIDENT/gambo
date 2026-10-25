import 'server-only';
import { decryptL2Credentials } from '../accounts/credentials';
import { assertActionPolicy, type PolicyEvidence } from '../security/boundaries';
import { ApiError } from '../api-v1';
import { assertPurchaseAvailable } from '../operations/intent';
import { verifyPrivySession } from './session';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { buildHmacSignature } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { signingChallengeSchema, orderTypedDataSchema } from '@gambo/core/signing';
import { createTradeBridge, TradeError, type Actor, type ChallengeRecord, type ExecutableQuote, type TradeStore, type WalletAccount } from './bridge';
import { createSDKSession, comboAcceptancePayload, comboSubmissionResult, submitSDKClob } from './sdk-signing';

const credentialsSchema = z.object({ key: z.string().min(1), secret: z.string().min(1), passphrase: z.string().min(1) }).strict();
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new TradeError(503, 'SERVER_SETUP_REQUIRED', 'Trading services have not been configured.');
  return value;
}
function database(): SupabaseClient {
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
  if (process.env.GAMBO_TRADING_ENABLED !== 'true') throw new TradeError(503, 'TRADING_NOT_ENABLED', 'Real-money execution is not enabled.');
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
  const db = database();
  const builderCredentials = () => credentialsSchema.parse({ key: required('POLY_BUILDER_API_KEY'), secret: required('POLY_BUILDER_SECRET'), passphrase: required('POLY_BUILDER_PASSPHRASE') });
  return createTradeBridge({
    authenticate: (request) => authenticate(request, db), eligibility: (request, actor) => eligibility(request, actor, policy), store: storeFor(db), builderCode: process.env.POLY_BUILDER_CODE ?? '',
    session: (wallet: WalletAccount) => createSDKSession(wallet.ownerEoa, wallet.depositWallet, wallet.credentials, builderCredentials()),
    async submit(session, record, signature) {
      if (record.prepared.route === 'clob') return submitSDKClob(session, record.prepared, signature);
      // Documented direct acceptance preserves the original SDK-created nonce/order
      // across serverless requests. Calling acceptComboQuote again would create a new salt.
      const builder = builderCredentials();
      const gateway = new URL(required('POLY_COMBO_GATEWAY_URL'));
      if (gateway.protocol !== 'https:' || !gateway.hostname.endsWith('.polymarket.com') || gateway.username || gateway.password) throw new Error('Unapproved gateway origin');
      const { path, body: rawBody } = comboAcceptancePayload(record.prepared, signature);
      const timestamp = Math.floor(Date.now() / 1000);
      const account = session.client.credentials;
      const response = await fetch(new URL(path, gateway), { method: 'POST', signal: AbortSignal.timeout(15_000), headers: {
        'Content-Type': 'application/json', POLY_ADDRESS: session.client.account.signer,
        POLY_API_KEY: account.key, POLY_PASSPHRASE: account.passphrase, POLY_TIMESTAMP: String(timestamp),
        POLY_SIGNATURE: await buildHmacSignature(account.secret, timestamp, 'POST', path, rawBody),
        POLY_BUILDER_API_KEY: builder.key, POLY_BUILDER_PASSPHRASE: builder.passphrase, POLY_BUILDER_TIMESTAMP: String(timestamp),
        POLY_BUILDER_SIGNATURE: await buildHmacSignature(builder.secret, timestamp, 'POST', path, rawBody),
      }, body: rawBody });
      if (!response.ok) throw new Error('RFQ acceptance response requires reconciliation');
      return comboSubmissionResult(await response.json(), record.prepared.rfqId!);
    },
  });
}
