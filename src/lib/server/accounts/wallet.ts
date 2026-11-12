import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { verifyTypedData, type TypedData } from 'viem';
import { production } from '@polymarket/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from '@gambo/core/validation';
import { signatureSchema } from '@gambo/core/signing';
import { walletLinkChallengeSchema, walletLinkTypedData, type WalletLinkChallenge, type PersonalWalletReadiness } from '@gambo/core/account';
import type { Actor } from '../trading/bridge';
import { ApiError } from '../api-v1';

const proposedAddress = z.string().regex(/^0x[\da-fA-F]{40}$/).refine((v) => !/^0x0{40}$/i.test(v)).transform((v) => v.toLowerCase());
export const prepareWalletSchema = z.object({
  purpose: z.enum(['link-personal-wallet', 'deploy-deposit-wallet', 'trading-approvals', 'derive-l2-credentials']),
  ownerEoa: proposedAddress, idempotencyKey: z.uuid(),
}).strict();
export const executeWalletSchema = z.object({ challengeId: z.uuid(), signature: signatureSchema }).strict();
const storageFailure = () => new ApiError(503, 'WALLET_STORAGE_UNAVAILABLE', 'Personal wallet storage is unavailable.');
function audience(): string {
  const raw = process.env.GAMBO_WALLET_LINK_AUDIENCE;
  let url: URL;
  try { url = new URL(raw ?? ''); } catch { throw new ApiError(503, 'WALLET_LINK_NOT_CONFIGURED', 'Wallet linking requires a verified application audience.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.origin !== raw) throw new ApiError(503, 'WALLET_LINK_NOT_CONFIGURED', 'Wallet linking requires a verified HTTPS application origin.');
  return raw;
}
/** Configuration facts from the pinned SDK, NOT evidence of deployment/approvals/access. */
export function walletSetupRequirements() {
  // The pinned declarations intentionally expose only name/chainId on production.
  // Inspect and validate known configuration facts, never cast private SDK types into a signer API.
  const env = z.object({ chainId: z.literal(137), relayer: z.object({ rest: z.literal('https://relayer-v2.polymarket.com') }),
    walletDerivation: z.object({ depositWalletFactory: z.literal('0x00000000000Fb5C9ADea0298D729A0CB3823Cc07'),
      depositWalletBeacon: z.literal('0x7A18EDfe055488A3128f01F563e5B479D92ffc3a'), depositWalletImplementation: z.literal('0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB') }),
    contracts: z.object({
      collateralToken: z.literal('0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB'),
      conditionalTokens: z.literal('0x4D97DCd97eC945f40cF65F87097ACe5EA0476045'),
      standardExchange: z.literal('0xE111180000d2663C0091e4f400237545B87B996B'),
      negRiskExchange: z.literal('0xe2222d279d744050d28e00520010520000310F59'),
      negRiskAdapter: z.literal('0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296'),
      exchangeV3: z.literal('0xe3333700cA9d93003F00f0F71f8515005F6c00Aa'),
      positionManager: z.literal('0x006F54F7f9A22e0000CC2AB60031000000ae9fEF'),
      protocolV2Router: z.literal('0x12121212006e4CD160D18e3f00711DA5c3372600'),
      autoRedeemOperator: z.literal('0xa1200000d0002264C9a1698e001292D00E1b00af'),
    }),
  }).parse(production);
  return { sdk: '@polymarket/client@0.14.0', chainId: env.chainId, signatureType: 3,
    relayer: env.relayer.rest, derivation: env.walletDerivation,
    contracts: { collateralToken: env.contracts.collateralToken, conditionalTokens: env.contracts.conditionalTokens,
      standardExchange: env.contracts.standardExchange, negRiskExchange: env.contracts.negRiskExchange, negRiskAdapter: env.contracts.negRiskAdapter,
      exchangeV3: env.contracts.exchangeV3, positionManager: env.contracts.positionManager,
      router: env.contracts.protocolV2Router, autoRedeemer: env.contracts.autoRedeemOperator },
    operations: { deployment: 'deployDepositWallet (Relayer create)', approvals: 'bounded purpose-specific approvals; SDK blanket setup is not authorized',
      authentication: 'beginAuthentication signAuthMessage -> L2 credentials; no automatic createSecureClient provisioning' } };
}
export async function readPersonalWallet(actor: Actor, db: SupabaseClient): Promise<PersonalWalletReadiness> {
  const links = await db.from('gambo_wallet_owner_links').select('owner_eoa,verified_at').eq('owner_id', actor.id).order('verified_at');
  const wallets = await db.from('gambo_wallets').select('id,owner_eoa,deposit_address,provisioning_status,venue_credentials_ciphertext').eq('owner_id', actor.id).eq('chain_id', 137);
  const setup = await db.from('gambo_wallet_setup_challenges').select('payload,state,idempotency_key').eq('owner_id', actor.id).order('created_at', { ascending: false }).limit(10);
  const provisioning = await db.from('gambo_wallet_provisioning').select('wallet_id,state').eq('owner_id',actor.id);
  if (links.error || wallets.error || setup.error || provisioning.error) throw storageFailure();
  const ready = (wallets.data??[]).some((w)=>w.provisioning_status==='ready'&&!!w.venue_credentials_ciphertext&&(provisioning.data??[]).some((p)=>p.wallet_id===w.id&&p.state==='READY'));
  const states=(provisioning.data??[]).map((p)=>p.state);
  return { chainId: 137, signatureType: 3, ready,
    links: (links.data ?? []).map((v) => ({ ownerEoa: v.owner_eoa, verifiedAt: v.verified_at })),
    setup: (setup.data ?? []).map((v) => ({ challenge: walletLinkChallengeSchema.parse(v.payload), state: z.enum(['prepared', 'linked']).parse(v.state), idempotencyKey: z.uuid().parse(v.idempotency_key) })),
    wallets: (wallets.data ?? []).map((v) => ({ id: v.id, ownerEoa: v.owner_eoa, depositWallet: v.deposit_address, provisioningStatus: v.provisioning_status })),
    blockers: [...(!links.data?.length ? ['PERSONAL_EOA_OWNERSHIP_REQUIRED'] : []), ...(!ready ? states.includes('APPROVED') ? ['VENUE_CREDENTIAL_AUTH_REQUIRED'] : states.includes('DEPLOYED') ? ['REVIEW_BOUNDED_APPROVALS'] : ['DEPOSIT_WALLET_DEPLOYMENT_REQUIRED'] : [])] };
}
/** ownerEoa is only a proposed challenge target. It is NOT linked until a valid owner signature is verified. */
export async function prepareWalletSetup(actor: Actor, db: SupabaseClient, raw: unknown): Promise<{ challenge: WalletLinkChallenge }> {
  const input = prepareWalletSchema.parse(raw);
  if (input.purpose !== 'link-personal-wallet') throw new ApiError(503, 'WALLET_SETUP_PURPOSE_UNAVAILABLE', 'Deployment, bounded approvals and credential derivation require a separately verified provider/signature route. Nothing has been signed or submitted.');
  const existing = await db.from('gambo_wallet_setup_challenges').select('payload').eq('owner_id', actor.id).eq('idempotency_key', input.idempotencyKey).maybeSingle();
  if (existing.error) throw storageFailure();
  if (existing.data) return existingChallenge(existing.data.payload, actor, input.ownerEoa);
  const challenge: WalletLinkChallenge = { review: { purpose: 'link-personal-wallet', challengeId: randomUUID(), ownerId: actor.id,
    ownerDid: actor.did, ownerEoa: input.ownerEoa, chainId: 137, audience: audience(), nonce: `0x${randomBytes(32).toString('hex')}`,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    statement: 'Link this personal signing wallet to my Gambo account. This does not approve trading, transfers, or withdrawals.' } };
  const result = await db.from('gambo_wallet_setup_challenges').insert({ id: challenge.review.challengeId, owner_id: actor.id, owner_eoa: input.ownerEoa,
    idempotency_key: input.idempotencyKey, payload: challenge, expires_at: challenge.review.expiresAt }).select('payload').single();
  if (result.error?.code === '23505') {
    const retry = await db.from('gambo_wallet_setup_challenges').select('payload').eq('owner_id', actor.id).eq('idempotency_key', input.idempotencyKey).maybeSingle();
    if (retry.error || !retry.data) throw storageFailure();
    return existingChallenge(retry.data.payload, actor, input.ownerEoa);
  }
  if (result.error || !result.data) throw storageFailure();
  return { challenge: walletLinkChallengeSchema.parse(result.data.payload) };
}
function existingChallenge(raw: unknown, actor: Actor, ownerEoa: string) {
  const challenge = walletLinkChallengeSchema.parse(raw);
  if (challenge.review.ownerId !== actor.id || challenge.review.ownerDid !== actor.did || challenge.review.ownerEoa !== ownerEoa) throw new ApiError(409, 'WALLET_SETUP_CONFLICT', 'This idempotency key belongs to different wallet-link terms.');
  // Never rotate nonce/expiry on a retry. Expired reviews need an explicitly new key.
  return { challenge };
}
export async function executeWalletSetup(actor: Actor, db: SupabaseClient, raw: unknown): Promise<{ linked: true; ownerEoa: string; ready: false }> {
  const input = executeWalletSchema.parse(raw);
  const found = await db.from('gambo_wallet_setup_challenges').select('payload,state').eq('id', input.challengeId).eq('owner_id', actor.id).maybeSingle();
  if (found.error) throw storageFailure();
  if (!found.data) throw new ApiError(404, 'WALLET_SETUP_NOT_FOUND', 'Wallet link challenge not found.');
  const { review } = walletLinkChallengeSchema.parse(found.data.payload);
  if (review.ownerId !== actor.id || review.ownerDid !== actor.did || review.audience !== audience()) throw new ApiError(403, 'WALLET_OWNER_MISMATCH', 'This challenge belongs to another account or application.');
  if (found.data.state !== 'linked' && Date.parse(review.expiresAt) <= Date.now()) throw new ApiError(410, 'WALLET_SETUP_EXPIRED', 'Review a new wallet link challenge.');
  let verified = false;
  try { verified = await verifyTypedData<TypedData, string>({ ...walletLinkTypedData(review), address: review.ownerEoa as `0x${string}`, signature: input.signature as `0x${string}` }); } catch { /* Never expose cryptographic inputs in an error. */ }
  if (!verified) throw new ApiError(403, 'WALLET_SIGNATURE_INVALID', 'Wallet ownership was not proved.');
  const result = await db.rpc('gambo_complete_wallet_link', { p_id: input.challengeId, p_owner: actor.id, p_did: actor.did });
  if (result.error) {
    if (result.error.code === '23505') throw new ApiError(409, 'WALLET_ALREADY_LINKED', 'This account or signing wallet is already linked. Recover the existing personal wallet instead.');
    if (result.error.code === '22023') throw new ApiError(410, 'WALLET_SETUP_EXPIRED', 'Review a new wallet link challenge.');
    throw storageFailure();
  }
  if (result.data !== true) throw storageFailure();
  return { linked: true, ownerEoa: review.ownerEoa, ready: false };
}
