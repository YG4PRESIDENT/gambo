import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPublicClient, type SecureClient } from '@polymarket/client';
import { builderApiKey } from '@polymarket/client/node';
import { z } from '@gambo/core/validation';
import { positiveUnitsSchema } from '@gambo/core/money';
import { fuelAssetSchema } from '@gambo/core/fuel-wallet';
import { fuelWalletTerms } from '../fuel/commerce';
import { moneyAddressSchema } from '@gambo/core/funding';
import { readVerifiedCollateralUnwrap } from './collateral-offramp';
import { readVerifiedCollateralWrap } from '../funding/wrap';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { signatureSchema } from '@gambo/core/signing';
import { redemptionTargetKey, redemptionTargetSchema, groupOwnedRedemptions } from '@gambo/core/redemption';
import { COLLATERAL_ONRAMP, collateralWrapSource, collateralWrapTermsSchema, validateWalletActionChallenge, type CollateralWrapTerms, type WalletActionReview } from '@gambo/core/wallet-actions';
import { ApiError } from '../api-v1';
import { decryptL2Credentials } from '../accounts/credentials';
import { walletSetupRequirements } from '../accounts/wallet';
import { loadOwnedSnapshot } from '../portfolio/service';
import { assertActionPolicy, type PolicyEvidence } from '../security/boundaries';
import { autoSessionPolicyEnabled } from '../security/session-policy';
import type { Actor } from '../trading/bridge';
import { createSDKSession, type SDKSession } from '../trading/sdk-signing';
import { walletActionStore, walletActionView, type WalletActionRecord } from './journal';
import { confirmedWalletActionReceipt, confirmedWalletActionEvidence, type WalletReceiptAccounting } from './receipt';
import { checkSDKWalletDeployment, inspectSDKCollateralReturn, prepareSDKMoneyOut, readSDKMoneyInventory,
  readSDKMoneyOutStatus, refreshSDKConversionBalance, submitSDKMoneyOut, verifySDKMoneyOutSignature, walletSubmissionEnvelope, type MoneyOutWallet } from './sdk';

const transfer = z.object({ action: z.literal('prepare'), kind: z.literal('transfer_collateral_to_owner'),
  amountUnits: positiveUnitsSchema, idempotencyKey: z.uuid() }).strict();
const unwrap = z.object({ action: z.literal('prepare'), kind: z.literal('unwrap_collateral_to_usdce'),
  amountUnits: positiveUnitsSchema, recipientAddress: moneyAddressSchema, idempotencyKey: z.uuid() }).strict();
const wrap = z.object({ action: z.literal('prepare'), kind: z.literal('wrap_collateral_to_pusd'),
  sourceAsset: moneyAddressSchema, amountUnits: positiveUnitsSchema, idempotencyKey: z.uuid() }).strict();
const redeem = z.object({ action: z.literal('prepare'), kind: z.literal('redeem_positions'),
  target: redemptionTargetSchema, idempotencyKey: z.uuid() }).strict();
const fuel = z.object({ action: z.literal('prepare'), kind: z.literal('fuel_purchase'), asset: fuelAssetSchema, platform: z.enum(['web','ios','android']), idempotencyKey: z.uuid() }).strict();
const fingerprintSchema = z.union([wrap.omit({ idempotencyKey: true }), transfer.omit({ idempotencyKey: true }), redeem.omit({ idempotencyKey: true }), unwrap.omit({ idempotencyKey: true }), fuel.omit({ idempotencyKey: true })]);
export const walletActionRequestSchema = z.union([transfer, redeem, unwrap, fuel, wrap,
  z.object({ action: z.literal('execute'), operationId: z.uuid(), signature: signatureSchema }).strict(),
  z.object({ action: z.literal('revoke'), operationId: z.uuid(), confirmRevokeUnused: z.literal(true) }).strict(),
  z.object({ action: z.literal('reconcile'), operationId: z.uuid() }).strict(),
  z.object({ action: z.literal('inspect_collateral_return') }).strict(),
  z.object({ action: z.literal('read_inventory') }).strict(),
]);
/** A trusted provider/operator adapter, not env flags, body fields or guessed geo headers.
 * Withdraw assessment must verify the specific purpose, personal destination,
 * contract deployment and accepted sponsorship/costs. Read never borrows OPEN permission.
 */
export interface MoneyOutPolicyAdapter {
  assess(input: { request: Request; actor: Actor; wallet: MoneyOutWallet; action: 'read' | 'withdraw'; purpose: string;
    destination?: { recipient: string; amountUnits: string; asset?: string; platform?: string; commerceAssessmentId?: string } }): Promise<{
    evidence: PolicyEvidence | null; sponsorshipApprovalId?: string; minimumConfirmations?: number;
    conversionApproval?: { chainId: 137; walletId: string; depositWallet: string; sourceAsset: string; outputAsset: string;
      onramp: string; recipient: string; amountUnits: string; acceptanceEvidenceRef: string;
      vault: string; deployment: CollateralWrapTerms['deployment'] };
  }>;
}
async function ownedWallet(db: SupabaseClient, actor: Actor, id?: string): Promise<MoneyOutWallet & { ciphertext: string }> {
  let query = db.from('gambo_wallets').select('id,owner_id,owner_eoa,deposit_address,venue_credentials_ciphertext')
    .eq('owner_id', actor.id).eq('chain_id', 137).eq('signature_type', 3).eq('provisioning_status', 'ready');
  if (id) query = query.eq('id', id);
  const { data, error } = await query.limit(2);
  if (error) throw new ApiError(503, 'WALLET_STORAGE_UNAVAILABLE', 'Your personal wallet could not be read.');
  if (data?.length !== 1) throw new ApiError(409, 'PERSONAL_WALLET_REQUIRED', 'One verified ready personal Deposit Wallet is required.');
  const row = data[0]!;
  const link = await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id', actor.id).eq('owner_eoa', row.owner_eoa).maybeSingle();
  if (link.error || !link.data) throw new ApiError(409, 'WALLET_OWNERSHIP_REQUIRED', 'Verify ownership of the existing personal signer first.');
  return { id: row.id, ownerId: actor.id, ownerEoa: row.owner_eoa, depositWallet: row.deposit_address, ciphertext: row.venue_credentials_ciphertext ?? '' };
}
export function createRuntimeWalletActions(request: Request, auth: { actor: Actor; db: SupabaseClient }, options: {
  policy?: MoneyOutPolicyAdapter; now?: () => number;
  // Trusted dependency injection for worker/local protocol tests, never constructed from HTTP JSON.
  store?: ReturnType<typeof walletActionStore>;
  wallet?: (id?: string) => Promise<MoneyOutWallet & { ciphertext: string }>;
  session?: (wallet: MoneyOutWallet & { ciphertext: string }, body?: string) => Promise<SDKSession>;
  receipt?: typeof confirmedWalletActionReceipt;
  status?: (providerRef: string) => ReturnType<typeof readSDKMoneyOutStatus>;
  unwrap?: typeof readVerifiedCollateralUnwrap;
  wrap?: typeof readVerifiedCollateralWrap;
  evidence?: typeof confirmedWalletActionEvidence;
  refreshConversion?: (original: WalletActionRecord) => Promise<void>;
} = {}) {
  const { actor, db } = auth, store = options.store ?? walletActionStore(db), clock = options.now ?? Date.now;
  const wallet = options.wallet ?? ((id?: string) => ownedWallet(db, actor, id));
  async function assess(account: MoneyOutWallet, action: 'read' | 'withdraw', purpose: string,
    destination?: { recipient: string; amountUnits: string; asset?: string; platform?: string; commerceAssessmentId?: string }) {
    const result = options.policy ? await options.policy.assess({ request, actor, wallet: account, action, purpose, destination }) : null;
    assertActionPolicy(action, actor.id, result?.evidence ?? null, clock());
    if (action === 'withdraw' && purpose === 'wrap_collateral_to_pusd' && !autoSessionPolicyEnabled(process.env)) {
      const bound = result?.conversionApproval;
      const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
      if (!bound || !destination?.asset || bound.chainId !== 137 || bound.walletId !== account.id
        || !same(bound.depositWallet, account.depositWallet) || !same(bound.recipient, account.depositWallet)
        || !same(destination.recipient, account.depositWallet) || bound.amountUnits !== destination.amountUnits
        || !same(bound.sourceAsset, destination.asset)
        || !collateralWrapTermsSchema.shape.asset.safeParse(bound.sourceAsset).success
        || !same(bound.outputAsset, POLYGON_COLLATERAL) || !same(bound.onramp, COLLATERAL_ONRAMP)
        || !bound.acceptanceEvidenceRef?.trim() || !bound.vault || !bound.deployment) throw new ApiError(503, 'CONVERSION_ACCEPTANCE_UNVERIFIED', 'Fresh independently issued exact wallet, source, amount and onramp acceptance is required. Funding is not conversion or purchase consent.');
    }
    if (action === 'withdraw' && (!result?.sponsorshipApprovalId || !Number.isInteger(result.minimumConfirmations)
      || result.minimumConfirmations! < 1 || result.minimumConfirmations! > 1024)) throw new ApiError(503, 'MONEY_OUT_ROUTE_UNVERIFIED', 'Purpose-specific route, gas sponsorship and receipt finality must be verified.');
    return result!;
  }
  function assertConversionDeployment(terms: CollateralWrapTerms, permission: Awaited<ReturnType<typeof assess>>) {
    const bound = permission.conversionApproval;
    if (!bound || bound.vault.toLowerCase() !== terms.vault.toLowerCase()
      || !Object.entries(terms.deployment).every(([key, value]) =>
        typeof bound.deployment[key as keyof typeof bound.deployment] === 'string'
        && bound.deployment[key as keyof typeof bound.deployment].toLowerCase() === value.toLowerCase())) {
      throw new ApiError(503, 'CONVERSION_DEPLOYMENT_UNVERIFIED', 'Independent exact source-specific deployed code, proxy and vault acceptance is required. Observed bytecode is not acceptance.');
    }
  }
  async function session(account: MoneyOutWallet & { ciphertext: string }, body?: string): Promise<SDKSession> {
    if (options.session) return options.session(account, body);
    const builder = z.object({ key: z.string().min(1), secret: z.string().min(1), passphrase: z.string().min(1) }).safeParse({
      key: process.env.POLY_BUILDER_API_KEY, secret: process.env.POLY_BUILDER_SECRET, passphrase: process.env.POLY_BUILDER_PASSPHRASE });
    if (!builder.success || !account.ciphertext) throw new ApiError(503, 'WALLET_PROVIDER_NOT_CONFIGURED', 'Verified personal venue credentials and builder access are required.');
    return createSDKSession(account.ownerEoa, account.depositWallet,
      decryptL2Credentials(account.ciphertext, { ownerId: actor.id, walletId: account.id }), builder.data,
      { walletSubmissionBody: body });
  }
  async function get(id: string): Promise<WalletActionRecord> {
    const result = await store.get(actor.id, z.uuid().parse(id));
    if (!result || result.ownerId !== actor.id) throw new ApiError(404, 'WALLET_ACTION_NOT_FOUND', 'Original personal wallet action not found.');
    return result;
  }
  async function assertTransferFunds(client: SecureClient, account: MoneyOutWallet, units: string, asset: string = walletSetupRequirements().contracts.collateralToken) {
    const orders = await client.listOpenOrders({}, { retries: 0, timeout: 8000 }).firstPage();
    if (orders.items.length || orders.hasMore || orders.limitReached) throw new ApiError(409, 'OPEN_ORDERS_REQUIRE_RECONCILIATION', 'Reconcile existing open orders before transferring collateral. No order was canceled.');
    type RpcClient = { rpc: { ethCall(call: { to: string; data: `0x${string}` }, options: { timeout: number }): Promise<string> } };
    const rpc = (client as unknown as RpcClient).rpc;
    const balance = await rpc.ethCall({ to: asset,
      data: `0x70a08231${account.depositWallet.slice(2).toLowerCase().padStart(64, '0')}` }, { timeout: 8000 });
    if (!/^0x[\da-fA-F]{64}$/.test(balance) || BigInt(balance) < BigInt(units)) throw new ApiError(409, 'COLLATERAL_BALANCE_UNAVAILABLE', 'Fresh unreserved balance in the exact reviewed asset is insufficient or unavailable. Review an independently accepted funding plan; a funding callback cannot buy Fuel or wagers.');
  }
  async function refreshConversion(original: WalletActionRecord) {
    if (original.state !== 'confirmed' || original.challenge.review.terms.kind !== 'wrap_collateral_to_pusd') return;
    try {
      const account = await wallet(original.walletId);
      await assess(account,'read',original.challenge.review.terms.kind);
      if (options.refreshConversion) return await options.refreshConversion(original);
      const sdk = await session(account);
      await refreshSDKConversionBalance(sdk.client);
      const { error } = await db.rpc('gambo_mark_conversion_refreshed', { p_id: original.id, p_owner: actor.id });
      if (error) throw error;
    } catch { /* Confirmed receipt is durable. Cache refresh remains pending; never submit/sign again. */ }
  }
  return {
    async read(id: string) { return walletActionView(await get(id)); },
    async act(raw: unknown) {
      const input = walletActionRequestSchema.parse(raw);
      if (input.action === 'revoke') {
        await get(input.operationId);
        if (!await store.revoke(actor.id, input.operationId)) throw new ApiError(409, 'WALLET_ACTION_ALREADY_CLAIMED', 'The original action may already exist. Revocation cannot cancel an on-chain submission.');
        return walletActionView(await get(input.operationId));
      }
      if (input.action === 'reconcile') {
        const original = await get(input.operationId);
        if (original.state === 'confirmed') { await refreshConversion(original); return walletActionView(original); }
        if (!['submitting', 'submitted', 'unknown'].includes(original.state) || !original.providerRef) return walletActionView(original);
        const { review } = original.challenge;
        const permission = await assess({ id: original.walletId, ownerId: actor.id, ownerEoa: review.ownerEoa, depositWallet: review.depositWallet }, 'read', review.terms.kind);
        const builder = process.env.POLY_BUILDER_API_KEY && process.env.POLY_BUILDER_SECRET && process.env.POLY_BUILDER_PASSPHRASE
          ? builderApiKey({ key: process.env.POLY_BUILDER_API_KEY, secret: process.env.POLY_BUILDER_SECRET, passphrase: process.env.POLY_BUILDER_PASSPHRASE }) : undefined;
        const observed = options.status ? await options.status(original.providerRef)
          : await readSDKMoneyOutStatus(createPublicClient({ apiKey: builder }), original.providerRef);
        if (observed.transactionId !== original.providerRef || (original.transactionHash && observed.transactionHash
          && original.transactionHash.toLowerCase() !== observed.transactionHash.toLowerCase())) throw new ApiError(409, 'WALLET_RECEIPT_MISMATCH', 'Keep the original provider reference and reconcile its exact receipt.');
        let receipt: string | null = null, accounting: WalletReceiptAccounting | null = null;
        if (observed.state === 'STATE_CONFIRMED' && observed.transactionHash && permission.minimumConfirmations) {
          if (options.receipt && review.terms.kind !== 'wrap_collateral_to_pusd') receipt = await options.receipt(original.challenge, observed.transactionHash, permission.minimumConfirmations);
          else { accounting = await (options.evidence ?? confirmedWalletActionEvidence)(original.challenge, observed.transactionHash, permission.minimumConfirmations); receipt = accounting?.receiptKey ?? null; }
        }
        // Relayer confirmation is not a wallet receipt. Failed/invalid status alone
        // cannot release a still-valid signed batch or make an unknown action retryable.
        await store.finish(actor.id, original.id, receipt ? 'confirmed' : ['STATE_NEW', 'STATE_EXECUTED', 'STATE_MINED', 'STATE_CONFIRMED'].includes(observed.state) ? 'submitted' : 'unknown',
          original.providerRef, observed.transactionHash, receipt, accounting);
        const finished = await get(original.id);
        await refreshConversion(finished);
        return walletActionView(finished);
      }
      if (input.action === 'execute') {
        const original = await get(input.operationId);
        if (original.state !== 'awaiting_signature') return walletActionView(original); // no new policy, credentials, nonce, submit or permission
        const account = await wallet(original.walletId);
        if (account.ownerId !== actor.id || account.id !== original.walletId
          || account.depositWallet.toLowerCase() !== original.challenge.review.depositWallet.toLowerCase()
          || account.ownerEoa.toLowerCase() !== original.challenge.review.ownerEoa.toLowerCase()) throw new ApiError(409, 'WALLET_ACTION_OWNER_CHANGED', 'Recover the original personal wallet; this operation cannot be moved to a replacement.');
        validateWalletActionChallenge(original.challenge, original.challenge.review, account.ownerEoa, clock());
        if (!await verifySDKMoneyOutSignature(original.challenge, input.signature)) throw new ApiError(403, 'WALLET_ACTION_SIGNATURE_INVALID', 'The exact personal owner signature is required.');
        const originalTerms = original.challenge.review.terms;
        const permission = await assess(account, 'withdraw', originalTerms.kind,
          originalTerms.kind === 'unwrap_collateral_to_usdce' || originalTerms.kind === 'fuel_purchase' || originalTerms.kind === 'wrap_collateral_to_pusd' ? { recipient: originalTerms.recipient, amountUnits: originalTerms.amountUnits,
            ...(originalTerms.kind === 'wrap_collateral_to_pusd' ? { asset: originalTerms.asset } : {}),
            ...(originalTerms.kind === 'fuel_purchase' ? { asset: originalTerms.asset, platform: originalTerms.platform, commerceAssessmentId: originalTerms.commerceAssessmentId } : {}) } : undefined);
        if (permission.sponsorshipApprovalId !== original.challenge.review.sponsorshipApprovalId) throw new ApiError(409, 'SPONSORSHIP_TERMS_CHANGED', 'Review the current purpose-specific sponsorship terms again.');
        const body = JSON.stringify(walletSubmissionEnvelope(original.challenge, input.signature));
        const sdk = await session(account, body);
        await checkSDKWalletDeployment(sdk.client, account);
        if ('amountUnits' in originalTerms) await assertTransferFunds(sdk.client, account, originalTerms.amountUnits, originalTerms.asset);
        if (originalTerms.kind === 'wrap_collateral_to_pusd') {
          if (!autoSessionPolicyEnabled(process.env)) assertConversionDeployment(originalTerms, permission);
          await (options.wrap ?? readVerifiedCollateralWrap)(originalTerms.asset, account.depositWallet, originalTerms.amountUnits, originalTerms, clock());
        }
        if (originalTerms.kind === 'unwrap_collateral_to_usdce') await (options.unwrap ?? readVerifiedCollateralUnwrap)(originalTerms.recipient, originalTerms.amountUnits, originalTerms, clock());
        if (!await store.claim(actor.id, original.id)) {
          const current = await get(original.id);
          if (current.state !== 'awaiting_signature') return walletActionView(current);
          throw new ApiError(409, 'WALLET_ACTION_CONFLICT', 'The original wallet is busy or terms expired. Reconcile existing operations; do not create another copy.');
        }
        let result: Awaited<ReturnType<typeof submitSDKMoneyOut>>;
        try { result = await submitSDKMoneyOut(sdk.client, original.challenge, input.signature); }
        catch { await store.finish(actor.id, original.id, 'unknown', null, null); return walletActionView(await get(original.id)); }
        await store.finish(actor.id, original.id, ['STATE_NEW', 'STATE_EXECUTED', 'STATE_MINED', 'STATE_CONFIRMED'].includes(result.state) ? 'submitted' : 'unknown', result.transactionId, result.transactionHash);
        return walletActionView(await get(original.id)); // acknowledgement never credits a balance
      }
      if (input.action === 'read_inventory' || input.action === 'inspect_collateral_return') {
        const account = await wallet();
        await assess(account, 'read', input.action);
        if (input.action === 'read_inventory') return readSDKMoneyInventory(account);
        const sdk = await session(account);
        return inspectSDKCollateralReturn(sdk.client, account);
      }
      const { idempotencyKey, ...fingerprint } = input;
      const previous = await store.find(actor.id, idempotencyKey);
      if (previous) {
        if (JSON.stringify(fingerprintSchema.parse(previous.request)) !== JSON.stringify(fingerprintSchema.parse(fingerprint))) throw new ApiError(409, 'WALLET_ACTION_IDEMPOTENCY_CONFLICT', 'This key belongs to different original wallet-action terms.');
        return walletActionView(previous);
      }
      if (input.kind === 'wrap_collateral_to_pusd') {
        try { collateralWrapSource(input.sourceAsset); }
        catch { throw new ApiError(503, 'CONVERSION_SOURCE_UNSUPPORTED', 'Only exact native Polygon USDC or USDC.e sources are supported; independent source-specific acceptance is required.'); }
      }
      const account = await wallet();
      const fuelTerms = input.kind === 'fuel_purchase' ? await fuelWalletTerms(db, actor, account, input) : null;
      const permission = await assess(account, 'withdraw', input.kind,
        fuelTerms ? { recipient: fuelTerms.recipient, amountUnits: fuelTerms.amountUnits, asset: fuelTerms.asset, platform: fuelTerms.platform, commerceAssessmentId: fuelTerms.commerceAssessmentId }
          : input.kind === 'wrap_collateral_to_pusd' ? { recipient: account.depositWallet, amountUnits: input.amountUnits, asset: collateralWrapSource(input.sourceAsset) }
          : input.kind === 'unwrap_collateral_to_usdce' ? { recipient: input.recipientAddress, amountUnits: input.amountUnits } : undefined);
      const sdk = await session(account);
      let terms: WalletActionReview['terms'];
      let positions;
      if (input.kind === 'wrap_collateral_to_pusd') {
        // Unsupported source is rejected before any SDK preparation/signature.
        terms = await (options.wrap ?? readVerifiedCollateralWrap)(input.sourceAsset, account.depositWallet, input.amountUnits, undefined, clock());
        if (!autoSessionPolicyEnabled(process.env)) assertConversionDeployment(terms, permission);
        await assertTransferFunds(sdk.client, account, input.amountUnits, terms.asset);
      } else if (input.kind === 'fuel_purchase' && fuelTerms) {
        await assertTransferFunds(sdk.client, account, fuelTerms.amountUnits, fuelTerms.asset);
        terms = fuelTerms;
      } else if (input.kind === 'unwrap_collateral_to_usdce') {
        await assertTransferFunds(sdk.client, account, input.amountUnits);
        terms = await (options.unwrap ?? readVerifiedCollateralUnwrap)(input.recipientAddress, input.amountUnits, undefined, clock());
      } else if (input.kind === 'transfer_collateral_to_owner') {
        await assertTransferFunds(sdk.client, account, input.amountUnits);
        terms = { kind: input.kind, amountUnits: input.amountUnits, asset: walletSetupRequirements().contracts.collateralToken, recipient: account.ownerEoa };
      } else if (input.kind === 'redeem_positions') {
        const snapshot = await loadOwnedSnapshot(db, account);
        const age = snapshot ? clock() - Date.parse(snapshot.observedAt) : Infinity;
        if (!snapshot?.complete || age < 0 || age > 15000) throw new ApiError(409, 'REDEMPTION_SCOPE_UNAVAILABLE', 'A complete fresh reconciled wallet scope is required before redemption. Data API marks alone are not authority.');
        const group = groupOwnedRedemptions(snapshot.positions, actor.id, account.id).find((value) => redemptionTargetKey(value.target) === redemptionTargetKey(input.target));
        if (!group?.redeemable) throw new ApiError(409, 'NOT_REDEEMABLE', 'Resolved unreserved owned balances are required.');
        positions = snapshot.positions.filter((position) => group.positionKeys.includes(position.key));
        terms = { kind: input.kind, target: group.target, positionKeys: group.positionKeys,
          balances: positions.map((position) => ({ positionKey: position.key, units: position.ownedUnits })), balanceObservedAt: snapshot.observedAt };
      }
      else throw new ApiError(400, 'WALLET_ACTION_TERMS_REQUIRED', 'Exact owned action terms are required.');
      const challenge = await prepareSDKMoneyOut({ client: sdk.client, wallet: account, id: randomUUID(), terms, sponsorshipApprovalId: permission.sponsorshipApprovalId!, positions, now: clock() });
      return walletActionView(await store.put(idempotencyKey, fingerprint, challenge));
    },
  };
}
