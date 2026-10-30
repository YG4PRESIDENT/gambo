import 'server-only';
import { createPublicClient, PositionFilterType, SignerType, WalletType,
  AssetType, erc20TransferCall, routerRedeemCall, type SecureClient, type ServiceClient, type TransactionCall } from '@polymarket/client';
import { fetchTransaction, isWalletDeployed, prepareErc20Transfer, prepareRedeemPositions, prepareGaslessTransaction, updateBalanceAllowance, fetchBalanceAllowance } from '@polymarket/client/actions';
import { RelayerExecuteResponseSchema } from '@polymarket/bindings/relayer';
import { hashTypedData, verifyTypedData, type TypedData } from 'viem';
import { z } from '@gambo/core/validation';
import { parseUnits, positiveUnitsSchema } from '@gambo/core/money';
import { walletBatchSchema, walletCallSchema, validateWalletActionChallenge, type WalletActionChallenge,
  type WalletActionReview, type WalletBatch, collateralWrapCalls } from '@gambo/core/wallet-actions';
import type { OwnedPosition } from '@gambo/core/portfolio';
import { collateralUnwrapCalls } from '@gambo/core/collateral-offramp';
import { walletSetupRequirements } from '../accounts/wallet';
import { ApiError } from '../api-v1';

export type MoneyOutWallet = { id: string; ownerId: string; ownerEoa: string; depositWallet: string };
// These inspected 0.14.0 getters are intentionally omitted from its public declarations.
// Only the fixed relayer service is exposed here, never arbitrary URLs or a signer.
type WalletSDK = SecureClient & { environment: { chainId: number; walletDerivation: { depositWalletFactory: string } };
  supportsGasless: boolean; relayer: ServiceClient };
export const sdkJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => typeof entry === 'bigint' ? entry.toString() : entry));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function assertSDKMoneyWallet(client: SecureClient, wallet: MoneyOutWallet): void {
  const context = client as WalletSDK;
  const expected = walletSetupRequirements();
  if (client.account.signerType !== SignerType.OWNER || client.account.walletType !== WalletType.DEPOSIT_WALLET
    || !same(client.account.signer, wallet.ownerEoa) || !same(client.account.wallet, wallet.depositWallet)
    || context.environment.chainId !== 137 || context.supportsGasless !== true
    || !same(context.environment.walletDerivation.depositWalletFactory, expected.derivation.depositWalletFactory)) {
    throw new ApiError(409, 'PERSONAL_DEPOSIT_WALLET_REQUIRED', 'The exact owner-controlled Polygon Deposit Wallet is required.');
  }
}
export async function checkSDKWalletDeployment(client: SecureClient, wallet: MoneyOutWallet): Promise<void> {
  assertSDKMoneyWallet(client, wallet);
  if (!await isWalletDeployed(client, { wallet: wallet.depositWallet, type: WalletType.DEPOSIT_WALLET }, { retries: 0, timeout: 8000 })) {
    throw new ApiError(409, 'DEPOSIT_WALLET_NOT_DEPLOYED', 'The personal Deposit Wallet is not deployed. Preparation cannot deploy it.');
  }
}
type Workflow = AsyncGenerator<{ kind: string; payload?: unknown }, unknown, unknown>;
async function captureBatch(raw: unknown, signer: string): Promise<WalletBatch> {
  const workflow = raw as Workflow;
  try {
    let step = await workflow.next();
    if (!step.done && step.value.kind === 'requestAddress') step = await workflow.next(signer);
    if (step.done || step.value.kind !== 'signGaslessTypedData') throw new Error('Expected the SDK DepositWallet Batch signing step; no EOA transaction or message signing is allowed.');
    return walletBatchSchema.parse(sdkJson(step.value.payload));
  } finally { await workflow.return(undefined); } // stops BEFORE /submit, approval or nonce retry
}
function callsFromSDK(calls: TransactionCall[]) {
  return calls.map((call) => walletCallSchema.parse({ target: call.to, value: String(call.value ?? 0n), data: call.data }));
}
/** Offline reconstruction of the exact allowed redeem calls, matching pinned
 * positions.ts/protocol.ts. Actual workflow still resolves protocol/balances;
 * any added call, altered condition/outcome/balance or approval is rejected.
 */
export function expectedRedemptionCalls(terms: Extract<WalletActionReview['terms'], { kind: 'redeem_positions' }>, positions: OwnedPosition[]) {
  const { contracts } = walletSetupRequirements();
  const rows = positions.filter((position) => terms.positionKeys.includes(position.key));
  if (rows.length !== terms.positionKeys.length || rows.some((position) => !terms.balances.some((balance) => balance.positionKey === position.key && balance.units === position.ownedUnits))) throw new Error('Reviewed redemption balances changed.');
  if (terms.target.kind === 'condition') {
    if (rows.some((row) => row.asset.kind !== 'clob' || !same(row.asset.conditionId, terms.target.kind === 'condition' ? terms.target.conditionId : ''))) throw new Error('Redemption condition scope changed.');
    // CTF conditions have arbitrary 32-byte IDs. V2 conditions may be represented
    // as zero-left-padded bytes31; determine V2 using ALL original position IDs.
    const normalized = BigInt(terms.target.conditionId);
    const v2 = rows.every((row) => {
      const token = row.asset.kind === 'clob' ? row.asset.tokenId : row.asset.positionId;
      return BigInt(token) >> 8n === normalized && [0n, 1n].includes(BigInt(token) & 255n);
    });
    if (!v2) throw new ApiError(503, 'BOUNDED_REDEMPTION_UNAVAILABLE', 'Legacy condition-wide redemption can burn unreviewed balances. Only exact amount-bounded V2 redemptions are connected.');
  }
  return callsFromSDK([...rows].sort((a, b) => {
    const id = (row: OwnedPosition) => BigInt(row.asset.kind === 'combo' ? row.asset.positionId : row.asset.tokenId);
    return id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0;
  }).map((row) => {
    const token = row.asset.kind === 'combo' ? row.asset.positionId : row.asset.tokenId;
    if (terms.target.kind === 'combo' && (row.asset.kind !== 'combo' || token !== terms.target.positionId)) throw new Error('Redemption position scope changed.');
    const hex = BigInt(positiveUnitsSchema.parse(token)).toString(16).padStart(64, '0');
    const outcome = Number.parseInt(hex.slice(-2), 16);
    const condition = `0x${hex.slice(0, -2)}`;
    if (outcome !== 0 && outcome !== 1) throw new Error('Unsupported V2 outcome.');
    return routerRedeemCall(contracts.router as never, condition as never, outcome, BigInt(row.ownedUnits));
  }));
}
export async function prepareSDKMoneyOut(input: { client: SecureClient; wallet: MoneyOutWallet; id: string;
  terms: WalletActionReview['terms']; sponsorshipApprovalId: string; positions?: OwnedPosition[]; now?: number }): Promise<WalletActionChallenge> {
  const { client, wallet, terms } = input;
  const now = input.now ?? Date.now();
  await checkSDKWalletDeployment(client, wallet);
  const { contracts } = walletSetupRequirements();
  const metadata = `Gambo ${terms.kind} ${input.id}`;
  let typedData: WalletBatch, expected: WalletActionReview['calls'];
  if (terms.kind === 'transfer_collateral_to_owner') {
    if (!same(terms.asset, contracts.collateralToken) || !same(terms.recipient, wallet.ownerEoa)) throw new Error('Only collateral return to the verified personal EOA is supported.');
    const request = { amount: BigInt(positiveUnitsSchema.parse(terms.amountUnits)), tokenAddress: contracts.collateralToken,
      recipientAddress: wallet.ownerEoa, metadata };
    expected = callsFromSDK([erc20TransferCall(request.tokenAddress as never, request.recipientAddress as never, request.amount)]);
    typedData = await captureBatch(await prepareErc20Transfer(client, request), client.account.signer);
  } else if (terms.kind === 'fuel_purchase') {
    expected = callsFromSDK([erc20TransferCall(terms.asset as never, terms.recipient as never, BigInt(terms.amountUnits))]);
    typedData = await captureBatch(await prepareGaslessTransaction(client, { metadata,
      calls: expected.map((call) => ({ to: call.target, value: 0n, data: call.data as `0x${string}` })) }), client.account.signer);
  } else if (terms.kind === 'unwrap_collateral_to_usdce' || terms.kind === 'wrap_collateral_to_pusd') {
    expected = terms.kind === 'wrap_collateral_to_pusd' ? collateralWrapCalls(terms) : collateralUnwrapCalls(terms);
    typedData = await captureBatch(await prepareGaslessTransaction(client, { metadata,
      calls: expected.map((call) => ({ to: call.target, value: 0n, data: call.data as `0x${string}` })) }), client.account.signer);
  } else {
    expected = expectedRedemptionCalls(terms, input.positions ?? []);
    const request = terms.target.kind === 'combo' ? { positionId: terms.target.positionId, metadata } : { conditionId: terms.target.conditionId, metadata };
    typedData = await captureBatch(await prepareRedeemPositions(client, request), client.account.signer);
  }
  if (JSON.stringify(typedData.message.calls) !== JSON.stringify(expected)
    || BigInt(typedData.message.deadline) * 1000n <= BigInt(now)
    || BigInt(typedData.message.deadline) * 1000n > BigInt(now + 660000)) throw new Error('The SDK changed the reviewed calls or signing deadline.');
  const review: WalletActionReview = { id: input.id, ownerId: wallet.ownerId, walletId: wallet.id, ownerEoa: wallet.ownerEoa,
    depositWallet: wallet.depositWallet, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(Math.min(now + 120000, Number(BigInt(typedData.message.deadline) * 1000n))).toISOString(),
    nonce: typedData.message.nonce, deadline: typedData.message.deadline,
    terms, calls: expected, bankPayout: false, gasSponsored: true, sponsorshipApprovalId: input.sponsorshipApprovalId };
  // Sponsorship/route acceptance is required from the trusted caller before this function.
  return validateWalletActionChallenge({ review, typedData }, review, wallet.ownerEoa, now);
}
export function walletActionDigest(challenge: WalletActionChallenge): string {
  const data = walletBatchSchema.parse(challenge.typedData);
  return hashTypedData<TypedData, string>({ ...data, domain: { ...data.domain, verifyingContract: data.domain.verifyingContract as `0x${string}` } });
}
export async function verifySDKMoneyOutSignature(challenge: WalletActionChallenge, signature: string): Promise<boolean> {
  try { return await verifyTypedData<TypedData, string>({ ...challenge.typedData,
    domain: { ...challenge.typedData.domain, verifyingContract: challenge.review.depositWallet as `0x${string}` },
    address: challenge.review.ownerEoa as `0x${string}`, signature: signature as `0x${string}` }); } catch { return false; }
}
/** Owner Batch signatures are raw EOA signatures, NOT CLOB ERC-7739 order wrapping.
 * Reconstruct the pinned SDK's original WALLET envelope; never refresh nonce/deadline.
 */
export function walletSubmissionEnvelope(challenge: WalletActionChallenge, signature: string) {
  const batch = walletBatchSchema.parse(challenge.typedData), { review } = challenge;
  return { depositWalletParams: { calls: batch.message.calls.map(({ data, target, value }) => ({ data, target, value })), deadline: batch.message.deadline, depositWallet: review.depositWallet },
    from: review.ownerEoa, metadata: `Gambo ${review.terms.kind} ${review.id}`, nonce: batch.message.nonce, signature,
    to: walletSetupRequirements().derivation.depositWalletFactory, type: 'WALLET' as const };
}
export async function submitSDKMoneyOut(client: SecureClient, challenge: WalletActionChallenge, signature: string) {
  assertSDKMoneyWallet(client, { id: challenge.review.walletId, ownerId: challenge.review.ownerId,
    ownerEoa: challenge.review.ownerEoa, depositWallet: challenge.review.depositWallet });
  const service = (client as WalletSDK).relayer;
  if (!service || typeof service.post !== 'function') throw new Error('Pinned SDK Relayer transport unavailable.');
  // Actual SDK-authenticated submit, but NO high-level workflow/re-sign/retry loop.
  return service.post('/submit', { json: walletSubmissionEnvelope(challenge, signature), schema: RelayerExecuteResponseSchema, timeout: 15000 });
}
/** The original journal reference supplies ownership binding. A public SDK read
 * does not need a fresh signer, OPEN eligibility, L2 decryption or wallet deployment.
 */
export async function refreshSDKConversionBalance(client: SecureClient) {
  await updateBalanceAllowance(client, { assetType: AssetType.COLLATERAL });
  // Current fetch, never a historical report or transaction resubmission.
  return fetchBalanceAllowance(client, { assetType: AssetType.COLLATERAL }, { retries: 0, timeout: 8000 });
}
export async function readSDKMoneyOutStatus(client: Parameters<typeof fetchTransaction>[0], providerRef: string) {
  return fetchTransaction(client, { transactionId: providerRef }, { retries: 0, timeout: 8000 });
}
/** Readable impacts only. Collateral return is NOT a bank withdrawal and can
 * consume/create positions; no execute loop, auto-accept or signed calldata is exposed.
 */
export async function inspectSDKCollateralReturn(client: SecureClient, wallet: MoneyOutWallet) {
  await checkSDKWalletDeployment(client, wallet);
  const plan = await client.planCollateralReturn();
  const { contracts } = walletSetupRequirements();
  if (plan.chainId !== 137 || !same(plan.wallet, wallet.depositWallet) || !same(plan.routerCall.to, contracts.router)
    || plan.operationCount !== plan.operations.length || plan.operations.length > 500) throw new Error('Collateral return changed wallet, chain, router or impact scope.');
  const amount = (value: string) => parseUnits(value).toString();
  return { planHash: plan.planHash, wallet: wallet.depositWallet, chainId: 137 as const, blockNumber: plan.blockNumber.toString(),
    startingUnits: amount(plan.startingPusd), netReturnUnits: amount(plan.netPusdOut), finalUnits: amount(plan.finalPusd),
    requiredInputUnits: amount(plan.requiredPusdInput), truncated: plan.truncated,
    consumed: plan.positionSummary.consumed.map((row) => ({ positionId: row.positionId, units: amount(row.amount) })),
    created: plan.positionSummary.created.map((row) => ({ positionId: row.positionId, units: amount(row.amount) })),
    operations: plan.operations.map((operation) => ({ kind: operation.kind, conditionId: operation.conditionId ?? null,
      eventId: operation.eventId ?? null, positionId: operation.positionId ?? null, conditionIndex: operation.conditionIndex, units: amount(operation.amount) })),
    signingAvailable: false as const, bankPayout: false as const };
}
/** SDK Data API v2, bounded + explicitly indicative. Never a chain balance,
 * available-unit reservation, confirmed fill, or settlement/withdrawal receipt.
 */
export async function readSDKMoneyInventory(wallet: MoneyOutWallet, transport?: typeof fetch) {
  const client = createPublicClient({ fetch: transport });
  const result: { clob: unknown[]; combos: unknown[]; truncated: boolean; authority: 'indicative_only' } = { clob: [], combos: [], truncated: false, authority: 'indicative_only' };
  for (const [key, paginator] of [
    ['clob', client.listPositions({ user: wallet.depositWallet, pageSize: 100, filterType: PositionFilterType.Tokens, filterAmount: 0 }, { retries: 0, signal: AbortSignal.timeout(15000), timeout: 8000 })],
    ['combos', client.listComboPositions({ user: wallet.depositWallet, pageSize: 100 }, { retries: 0, signal: AbortSignal.timeout(15000), timeout: 8000 })],
  ] as const) {
    let pages = 0;
    for await (const page of paginator) {
      for (const row of page.items) {
        const owned = z.object({ wallet: z.string() }).parse(row);
        if (!same(owned.wallet, wallet.depositWallet)) throw new Error('Foreign Data API wallet.');
        result[key].push(sdkJson(row));
      }
      pages++;
      if (page.limitReached || (pages >= 3 && page.hasMore)) { result.truncated = true; break; }
    }
  }
  return result;
}
