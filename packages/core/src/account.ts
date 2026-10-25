import { z } from 'zod';
import { addressSchema, signatureSchema } from './signing';

const nonzeroAddress = addressSchema.refine((v) => !/^0x0{40}$/i.test(v));
export const walletLinkReviewSchema = z.object({
  purpose: z.literal('link-personal-wallet'), challengeId: z.uuid(), ownerId: z.uuid(),
  ownerDid: z.string().regex(/^did:privy:[^\s]+$/).max(256), ownerEoa: nonzeroAddress,
  chainId: z.literal(137), audience: z.string().url().max(256),
  nonce: z.string().regex(/^0x[\da-f]{64}$/), expiresAt: z.iso.datetime(),
  statement: z.literal('Link this personal signing wallet to my Gambo account. This does not approve trading, transfers, or withdrawals.'),
}).strict();
export type WalletLinkReview = z.infer<typeof walletLinkReviewSchema>;
export const walletLinkChallengeSchema = z.object({ review: walletLinkReviewSchema }).strict();
export type WalletLinkChallenge = z.infer<typeof walletLinkChallengeSchema>;
const LINK_FIELDS = [
  { name: 'purpose', type: 'string' }, { name: 'challengeId', type: 'string' },
  { name: 'ownerId', type: 'string' }, { name: 'ownerDid', type: 'string' },
  { name: 'ownerEoa', type: 'address' }, { name: 'audience', type: 'string' },
  { name: 'nonce', type: 'bytes32' }, { name: 'expiresAt', type: 'string' },
  { name: 'statement', type: 'string' },
] as const;
/** Construct locally from a strict purpose-specific review, never server-supplied arbitrary EIP-712. */
export function walletLinkTypedData(raw: WalletLinkReview) {
  const { chainId, ...message } = walletLinkReviewSchema.parse(raw);
  return { domain: { name: 'Gambo Personal Wallet Link', version: '1', chainId },
    primaryType: 'PersonalWalletLink' as const,
    types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }] as const, PersonalWalletLink: LINK_FIELDS }, message };
}
export function validateWalletLink(raw: unknown, approved: WalletLinkReview, ownerEoa: string, audience: string, now = Date.now()): WalletLinkChallenge {
  const challenge = walletLinkChallengeSchema.parse(raw);
  const review = walletLinkReviewSchema.parse(approved);
  if (JSON.stringify(challenge.review) !== JSON.stringify(review)) throw new Error('Wallet linking terms changed after review.');
  if (review.ownerEoa.toLowerCase() !== ownerEoa.toLowerCase() || review.audience !== audience) throw new Error('Wrong wallet or application audience.');
  const expiry = Date.parse(review.expiresAt);
  if (!Number.isFinite(now) || expiry <= now || expiry > now + 5 * 60_000) throw new Error('Wallet link challenge expired or exceeds its review window.');
  return challenge;
}
export async function requestWalletLinkSignature(raw: WalletLinkChallenge, approved: WalletLinkReview, ownerEoa: string, audience: string,
  request: (args: { method: 'eth_signTypedData_v4'; params: [string, string] }) => Promise<unknown>): Promise<string> {
  const challenge = validateWalletLink(raw, approved, ownerEoa, audience);
  return signatureSchema.parse(await request({ method: 'eth_signTypedData_v4', params: [ownerEoa, JSON.stringify(walletLinkTypedData(challenge.review))] }));
}
export const personalWalletReadinessSchema = z.object({
  chainId: z.literal(137), signatureType: z.literal(3), ready: z.literal(false),
  links: z.array(z.object({ ownerEoa: nonzeroAddress, verifiedAt: z.iso.datetime({ offset: true }) }).strict()).max(10),
  setup: z.array(z.object({ challenge: walletLinkChallengeSchema, state: z.enum(['prepared', 'linked']), idempotencyKey: z.uuid() }).strict()).max(10),
  wallets: z.array(z.object({ id: z.uuid(), ownerEoa: nonzeroAddress, depositWallet: nonzeroAddress,
    provisioningStatus: z.string().min(1).max(64) }).strict()).max(10),
  blockers: z.array(z.string().min(1).max(200)).max(32),
}).strict();
export type PersonalWalletReadiness = z.infer<typeof personalWalletReadinessSchema>;
