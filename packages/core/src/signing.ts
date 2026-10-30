import { z } from 'zod';
import { positiveUnitsSchema, unitsSchema } from './money';

export const addressSchema = z.string().regex(/^0x[\da-fA-F]{40}$/);
export const signatureSchema = z.string().regex(/^0x[\da-fA-F]{130}$/);
const bytes32 = z.string().regex(/^0x[\da-fA-F]{64}$/);
export const ZERO_BYTES32 = `0x${'0'.repeat(64)}`;
export const EXCHANGES = {
  '0xe111180000d2663c0091e4f400237545b87b996b': '2',
  '0xe2222d279d744050d28e00520010520000310f59': '2',
  '0xe3333700ca9d93003f00f0f71f8515005f6c00aa': '3',
} as const;
export const ORDER_TYPE = 'Order(uint256 salt,address maker,address signer,uint256 tokenId,uint256 makerAmount,uint256 takerAmount,uint8 side,uint8 signatureType,uint256 timestamp,bytes32 metadata,bytes32 builder)';
export const ORDER_FIELDS = [
  ['salt', 'uint256'], ['maker', 'address'], ['signer', 'address'], ['tokenId', 'uint256'],
  ['makerAmount', 'uint256'], ['takerAmount', 'uint256'], ['side', 'uint8'], ['signatureType', 'uint8'],
  ['timestamp', 'uint256'], ['metadata', 'bytes32'], ['builder', 'bytes32'],
].map(([name, type]) => ({ name: name!, type: type! }));
const DOMAIN_FIELDS = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address']].map(([name, type]) => ({ name: name!, type: type! }));
const WRAP_FIELDS = [['contents', 'Order'], ['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address'], ['salt', 'bytes32']].map(([name, type]) => ({ name: name!, type: type! }));
export const ORDER_TYPES = { EIP712Domain: DOMAIN_FIELDS, Order: ORDER_FIELDS, TypedDataSign: WRAP_FIELDS };
export const orderMessageSchema = z.object({
  salt: unitsSchema, maker: addressSchema, signer: addressSchema, tokenId: unitsSchema,
  makerAmount: positiveUnitsSchema, takerAmount: positiveUnitsSchema,
  side: z.literal(0), signatureType: z.literal(3), timestamp: unitsSchema,
  metadata: z.literal(ZERO_BYTES32), builder: bytes32,
}).strict();
const field = z.object({ name: z.string(), type: z.string() }).strict();
export const orderTypedDataSchema = z.object({
  domain: z.object({ name: z.literal('Polymarket CTF Exchange'), version: z.enum(['2', '3']), chainId: z.literal(137), verifyingContract: addressSchema }).strict(),
  types: z.object({ EIP712Domain: z.array(field), Order: z.array(field), TypedDataSign: z.array(field) }).strict(),
  primaryType: z.literal('TypedDataSign'),
  message: z.object({ contents: orderMessageSchema, name: z.literal('DepositWallet'), version: z.literal('1'), chainId: z.literal(137), verifyingContract: addressSchema, salt: z.literal(ZERO_BYTES32) }).strict(),
}).strict().superRefine((data, ctx) => {
  const expected = EXCHANGES[data.domain.verifyingContract.toLowerCase() as keyof typeof EXCHANGES];
  if (expected !== data.domain.version) ctx.addIssue({ code: 'custom', message: 'Unapproved exchange/domain' });
  for (const key of ['EIP712Domain', 'Order', 'TypedDataSign'] as const) {
    if (JSON.stringify(data.types[key]) !== JSON.stringify(ORDER_TYPES[key])) ctx.addIssue({ code: 'custom', message: 'Unapproved signing type structure' });
  }
  const wallet = data.message.verifyingContract.toLowerCase();
  if (data.message.contents.maker.toLowerCase() !== wallet || data.message.contents.signer.toLowerCase() !== wallet) ctx.addIssue({ code: 'custom', message: 'Order must belong to its Deposit Wallet' });
});
export type OrderTypedData = z.infer<typeof orderTypedDataSchema>;
export const tradeReviewSchema = z.object({
  quoteId: z.uuid(), draftRevisionId: z.uuid(), mode: z.enum(['single', 'combo']),
  ownerEoa: addressSchema, depositWallet: addressSchema,
  labels: z.array(z.string().min(1).max(1000)).min(1).max(10),
  budgetUnits: positiveUnitsSchema, platformFeeUnits: unitsSchema, builderFeeUnits: unitsSchema,
  totalDebitUnits: positiveUnitsSchema, expiresAt: z.iso.datetime(),
  exchange: addressSchema, order: orderMessageSchema,
}).strict().superRefine((review, ctx) => {
  if ([review.order.makerAmount, review.platformFeeUnits, review.builderFeeUnits, review.totalDebitUnits, review.budgetUnits].some((value) => !unitsSchema.safeParse(value).success)) return;
  const cost = BigInt(review.order.makerAmount) + BigInt(review.platformFeeUnits) + BigInt(review.builderFeeUnits);
  if (cost !== BigInt(review.totalDebitUnits) || cost > BigInt(review.budgetUnits)) ctx.addIssue({ code: 'custom', message: 'Reviewed all-in amount is invalid' });
  if ((review.mode === 'single' && review.labels.length !== 1) || (review.mode === 'combo' && review.labels.length < 2)) ctx.addIssue({ code: 'custom', message: 'Review does not match financial mode' });
}).readonly();
export type TradeReview = z.infer<typeof tradeReviewSchema>;
export const signingChallengeSchema = z.object({ id: z.uuid(), expiresAt: z.iso.datetime(), review: tradeReviewSchema, typedData: orderTypedDataSchema }).strict();
export type SigningChallenge = z.infer<typeof signingChallengeSchema>;

/** Native-safe validation: no Node SDK, global crypto, network or signing side effects. */
export function validateReviewedChallenge(raw: unknown, approved: TradeReview, ownerEoa: string, now = Date.now()): SigningChallenge {
  const challenge = signingChallengeSchema.parse(raw);
  const review = tradeReviewSchema.parse(approved);
  if (!Number.isFinite(now) || Date.parse(challenge.expiresAt) <= now || challenge.expiresAt !== review.expiresAt) throw new Error('Quote expired');
  if (challenge.review.ownerEoa.toLowerCase() !== ownerEoa.toLowerCase() || review.ownerEoa.toLowerCase() !== ownerEoa.toLowerCase()) throw new Error('Wrong signing account');
  if (JSON.stringify(challenge.review) !== JSON.stringify(review)) throw new Error('Terms changed after review');
  if (JSON.stringify(challenge.typedData.message.contents) !== JSON.stringify(review.order)
    || challenge.typedData.message.verifyingContract.toLowerCase() !== review.depositWallet.toLowerCase()
    || challenge.typedData.domain.verifyingContract.toLowerCase() !== review.exchange.toLowerCase()) throw new Error('Signing payload differs from reviewed order');
  return challenge;
}

/** Called by an explicit reviewed action, never by initialization, effects or link-open. */
export async function requestReviewedSignature(challenge: SigningChallenge, review: TradeReview, ownerEoa: string,
  request: (args: { method: 'eth_signTypedData_v4'; params: [string, string] }) => Promise<unknown>, now = Date.now()): Promise<string> {
  const validated = validateReviewedChallenge(challenge, review, ownerEoa, now);
  return signatureSchema.parse(await request({ method: 'eth_signTypedData_v4', params: [ownerEoa, JSON.stringify(validated.typedData)] }));
}

export const fundingPlanSchema = z.object({
  id: z.uuid(), ownerEoa: addressSchema, depositWallet: addressSchema, fundingAddress: addressSchema,
  chainId: z.literal(137), sourceAsset: z.literal('USDC'), destinationAsset: z.enum(['pUSD','USDC']),
  amount: z.string().regex(/^(0|[1-9]\d*)(\.\d{1,6})?$/), expiresAt: z.iso.datetime(),
}).strict();
export type FundingPlan = z.infer<typeof fundingPlanSchema>;
export function validateFundingPlan(raw: unknown, ownerEoa: string): FundingPlan {
  const plan = fundingPlanSchema.parse(raw);
  if (plan.ownerEoa.toLowerCase() !== ownerEoa.toLowerCase() || Date.parse(plan.expiresAt) <= Date.now()) throw new Error('Funding route is expired or belongs to another user');
  return plan;
}
