import { z } from './validation';
import { positiveUnitsSchema, unitsSchema } from './money';
import { moneyAddressSchema } from './funding';
import { signatureSchema } from './signing';
import { redemptionTargetSchema } from './redemption';
import { collateralUnwrapCalls, collateralUnwrapTermsSchema } from './collateral-offramp';
import { fuelWalletTermsSchema } from './fuel-wallet';
import { collateralWrapCalls, collateralWrapTermsSchema } from './collateral-wrap';
export { collateralWrapCalls, collateralWrapTermsSchema, collateralWrapSourceSchema, collateralWrapSource, COLLATERAL_ONRAMP, POLYGON_NATIVE_USDC, type CollateralWrapTerms } from './collateral-wrap';

const field = <N extends string, T extends string>(name: N, type: T) => z.object({ name: z.literal(name), type: z.literal(type) }).strict();
export const walletCallSchema = z.object({ target: moneyAddressSchema, value: z.literal('0'),
  data: z.string().regex(/^0x(?:[\da-fA-F]{2})+$/).max(131074) }).strict();
export const walletBatchSchema = z.object({
  domain: z.object({ name: z.literal('DepositWallet'), version: z.literal('1'), chainId: z.literal(137), verifyingContract: moneyAddressSchema }).strict(),
  primaryType: z.literal('Batch'),
  types: z.object({
    EIP712Domain: z.tuple([field('name', 'string'), field('version', 'string'), field('chainId', 'uint256'), field('verifyingContract', 'address')]),
    Batch: z.tuple([field('wallet', 'address'), field('nonce', 'uint256'), field('deadline', 'uint256'), field('calls', 'Call[]')]),
    Call: z.tuple([field('target', 'address'), field('value', 'uint256'), field('data', 'bytes')]),
  }).strict(),
  message: z.object({ wallet: moneyAddressSchema, nonce: unitsSchema, deadline: positiveUnitsSchema,
    calls: z.array(walletCallSchema).min(1).max(32) }).strict(),
}).strict().refine((v) => v.domain.verifyingContract.toLowerCase() === v.message.wallet.toLowerCase(), 'Batch wallet mismatch');
export type WalletBatch = z.infer<typeof walletBatchSchema>;
export const walletActionTermsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('transfer_collateral_to_owner'), asset: moneyAddressSchema,
    recipient: moneyAddressSchema, amountUnits: positiveUnitsSchema }).strict(),
  collateralUnwrapTermsSchema,
  collateralWrapTermsSchema,
  fuelWalletTermsSchema,
  z.object({ kind: z.literal('redeem_positions'), target: redemptionTargetSchema,
    positionKeys: z.array(z.string().min(1).max(100)).min(1).max(500),
    balances: z.array(z.object({ positionKey: z.string().min(1).max(100), units: positiveUnitsSchema }).strict()).min(1).max(500),
    balanceObservedAt: z.iso.datetime() }).strict(),
]);
export const walletActionReviewSchema = z.object({
  id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), ownerEoa: moneyAddressSchema, depositWallet: moneyAddressSchema,
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(), nonce: unitsSchema, deadline: positiveUnitsSchema, terms: walletActionTermsSchema,
  calls: z.array(walletCallSchema).min(1).max(32),
  // Withdrawal is not fiat payout; sponsorship is separately assessed, not inferred from a builder key.
  bankPayout: z.literal(false), gasSponsored: z.literal(true), sponsorshipApprovalId: z.string().min(1).max(200),
}).strict();
export const walletActionChallengeSchema = z.object({ review: walletActionReviewSchema, typedData: walletBatchSchema }).strict();
export type WalletActionReview = z.infer<typeof walletActionReviewSchema>;
export type WalletActionChallenge = z.infer<typeof walletActionChallengeSchema>;
export const walletActionStateSchema = z.enum(['awaiting_signature', 'submitting', 'submitted', 'unknown', 'confirmed', 'failed', 'revoked']);
export type WalletActionState = z.infer<typeof walletActionStateSchema>;
export const walletActionViewSchema = z.object({ id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(),
  state: walletActionStateSchema, challenge: walletActionChallengeSchema,
  providerRef: z.string().min(1).max(300).nullable(), transactionHash: z.string().regex(/^0x[\da-fA-F]{64}$/).nullable(),
  mayResubmit: z.literal(false), balanceCredited: z.literal(false) }).strict();
export type WalletActionView = z.infer<typeof walletActionViewSchema>;

export function transferCollateralData(recipient: string, amountUnits: string): string {
  const address = moneyAddressSchema.parse(recipient), amount = positiveUnitsSchema.parse(amountUnits);
  return `0xa9059cbb${address.slice(2).toLowerCase().padStart(64, '0')}${BigInt(amount).toString(16).padStart(64, '0')}`;
}
/** Reviewed money-out Batch only; a BUY, login/link challenge or arbitrary transaction cannot pass. */
export function validateWalletActionChallenge(raw: unknown, expected: WalletActionReview, connectedEoa: string, now = Date.now()): WalletActionChallenge {
  const value = walletActionChallengeSchema.parse(raw), review = walletActionReviewSchema.parse(expected);
  const batch = value.typedData;
  if (JSON.stringify(value.review) !== JSON.stringify(review) || review.ownerEoa.toLowerCase() !== connectedEoa.toLowerCase()
    || batch.message.wallet.toLowerCase() !== review.depositWallet.toLowerCase()
    || batch.message.nonce !== review.nonce || batch.message.deadline !== review.deadline
    || JSON.stringify(batch.message.calls) !== JSON.stringify(review.calls)
    || Date.parse(review.issuedAt) > now || Date.parse(review.expiresAt) <= now
    || BigInt(batch.message.deadline) * 1000n < BigInt(Date.parse(review.expiresAt))) throw new Error('Wallet action account, terms or expiry changed. Review again.');
  if (review.terms.kind === 'transfer_collateral_to_owner') {
    const call = review.calls[0];
    if (review.calls.length !== 1 || review.terms.recipient.toLowerCase() !== review.ownerEoa.toLowerCase()
      || !call || call.target.toLowerCase() !== review.terms.asset.toLowerCase()
      || call.data.toLowerCase() !== transferCollateralData(review.terms.recipient, review.terms.amountUnits)) throw new Error('Transfer differs from the exact reviewed collateral and personal recipient.');
  }
  if (review.terms.kind === 'fuel_purchase') {
    const terms = review.terms, call = review.calls[0];
    if (review.calls.length !== 1 || !call || [review.ownerEoa, review.depositWallet, terms.asset].some((a) => a.toLowerCase() === terms.recipient.toLowerCase())
      || call.target.toLowerCase() !== terms.asset.toLowerCase() || call.value !== '0'
      || call.data.toLowerCase() !== transferCollateralData(terms.recipient, terms.amountUnits)) throw new Error('Fuel differs from the exact reviewed treasury, asset, pack or amount.');
  }
  if (review.terms.kind === 'wrap_collateral_to_pusd') {
    if (review.terms.recipient.toLowerCase() !== review.depositWallet.toLowerCase()
      || JSON.stringify(review.calls) !== JSON.stringify(collateralWrapCalls(review.terms))) throw new Error('Conversion differs from the exact personal source, amount, recipient or bounded calls.');
  }
  if (review.terms.kind === 'unwrap_collateral_to_usdce') {
    const terms = review.terms, expectedCalls = collateralUnwrapCalls(terms);
    if ([review.depositWallet, terms.asset, terms.offramp, terms.vault].some((address) => address.toLowerCase() === terms.recipient.toLowerCase())
      || JSON.stringify(review.calls) !== JSON.stringify(expectedCalls)) throw new Error('Unwrap differs from the exact reviewed approval, asset, amount or recipient.');
  }
  return value;
}
export async function requestWalletActionSignature(raw: unknown, expected: WalletActionReview, connectedEoa: string,
  rpc: (request: { method: 'eth_signTypedData_v4'; params: [string, string] }) => Promise<unknown>, now = Date.now()): Promise<string> {
  const value = validateWalletActionChallenge(raw, expected, connectedEoa, now);
  return signatureSchema.parse(await rpc({ method: 'eth_signTypedData_v4', params: [connectedEoa, JSON.stringify(value.typedData)] }));
}
