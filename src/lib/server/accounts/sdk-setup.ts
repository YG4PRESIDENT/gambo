import 'server-only';
import { createPublicClient, erc20ApprovalCall, type Signer } from '@polymarket/client';
import { concatHex, encodeAbiParameters, getCreate2Address, keccak256, padHex, toHex } from 'viem';
import { z } from '@gambo/core/validation';
import { addressSchema } from '@gambo/core/signing';
import { positiveUnitsSchema } from '@gambo/core/money';
import { walletSetupRequirements } from './wallet';

/** Offline candidates only. NEVER use either as a funding destination without factory/deployment proof.
 * Matches pinned 0.14.0 src/wallet.ts; the SDK keeps these helpers internal.
 */
export function deriveDepositWalletCandidates(rawOwnerEoa: string) {
  const ownerEoa = addressSchema.parse(rawOwnerEoa) as `0x${string}`;
  if (/^0x0{40}$/i.test(ownerEoa)) throw new Error('A nonzero personal EOA is required.');
  const { derivation } = walletSetupRequirements();
  const args = encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [derivation.depositWalletFactory, padHex(ownerEoa, { size: 32 })]);
  const argsLength = BigInt((args.length - 2) / 2);
  const salt = keccak256(args);
  const from = derivation.depositWalletFactory;
  const uupsHash = keccak256(concatHex([
    toHex(0x61003d3d8160233d3973n + (argsLength << 56n), { size: 10 }), derivation.depositWalletImplementation, '0x6009',
    '0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076',
    '0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3', args,
  ]));
  const beaconHash = keccak256(concatHex([
    toHex(0x6100523d8160233d3973n + (argsLength << 56n), { size: 10 }), derivation.depositWalletBeacon,
    '0x60195155f3363d3d373d3d363d602036600436635c60da',
    '0x1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c',
    '0xb3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3', args,
  ]));
  return { chainId: 137 as const, ownerEoa, factory: from,
    candidates: { beacon: getCreate2Address({ from, salt, bytecodeHash: beaconHash }), uups: getCreate2Address({ from, salt, bytecodeHash: uupsHash }) },
    verifiedRecipient: false as const };
}

/** One bounded pUSD BUY allowance, not SDK-wide trading setup/operator/redemption authority.
 * The caller must bind its exact units/exchange to an owned, reviewed setup operation.
 * Returned calls alone are NOT a signature challenge or permission to submit.
 */
export function prepareBoundedBuyApprovalCalls(input: { mode: 'single' | 'combo'; exchange: string; allowanceUnits: string }) {
  const units = positiveUnitsSchema.parse(input.allowanceUnits);
  if (BigInt(units) === (1n << 256n) - 1n) throw new Error('Unlimited approval is not supported.');
  const { contracts } = walletSetupRequirements();
  const allowed = input.mode === 'single' ? [contracts.standardExchange, contracts.negRiskExchange]
    : input.mode === 'combo' ? [contracts.exchangeV3] : [];
  const exchange = addressSchema.parse(input.exchange).toLowerCase();
  const approved = allowed.find((value) => value.toLowerCase() === exchange);
  if (!approved) throw new Error('This exchange is not approved for the reviewed BUY setup purpose.');
  type ApprovalAddress = Parameters<typeof erc20ApprovalCall>[0];
  return { chainId: 137 as const, allowanceUnits: units, calls: [erc20ApprovalCall(contracts.collateralToken as ApprovalAddress, approved as ApprovalAddress, BigInt(units))] };
}

/** SDK-created original L1 credential-auth data, stopped before signature or ANY provider request.
 * This is a server preparation port, deliberately not exposed through signReviewedTrade/signWalletLink.
 * Enabling requires a separate persisted credential-purpose challenge, replay-safe executor and policy.
 */
export async function prepareSDKL2CredentialAuth(ownerEoa: string, depositWallet: string, nonce: number) {
  const owner = addressSchema.parse(ownerEoa);
  const wallet = addressSchema.parse(depositWallet);
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(nonce);
  const derived = deriveDepositWalletCandidates(owner);
  if (![derived.candidates.beacon, derived.candidates.uups].some((value) => value.toLowerCase() === wallet.toLowerCase())) throw new Error('The wallet is not a personal Deposit Wallet candidate for this EOA.');
  // Pinned 0.14.0 src/clients.ts exposes this internal prepare workflow at runtime,
  // but strips it from declarations. Guard that inspected boundary; never replace
  // it with createSecureClient(), which may perform account/deployment requests.
  type AuthStep = { kind: string; payload?: unknown };
  type AuthWorkflow = AsyncGenerator<AuthStep, unknown, string | undefined>;
  type PreparationClient = ReturnType<typeof createPublicClient> & {
    beginAuthentication(request: { wallet: string; nonce: number }, signer: Signer): Promise<AuthWorkflow>;
  };
  const client = createPublicClient({ fetch: async () => { throw new Error('Provider requests are forbidden during credential preparation.'); } }) as PreparationClient;
  if (typeof client.beginAuthentication !== 'function') throw new Error('Pinned SDK authentication preparation is unavailable.');
  const refuse = async (): Promise<never> => { throw new Error('Credential preparation cannot sign or transact.'); };
  const workflow = await client.beginAuthentication({ wallet, nonce }, {
    getAddress: refuse, signTypedData: refuse, signMessage: refuse, sendTransaction: refuse,
  });
  try {
    const first = await workflow.next();
    if (first.done || first.value.kind !== 'requestAddress') throw new Error('Unexpected SDK account preparation.');
    type AddressReply = Parameters<typeof workflow.next>[0];
    const next = await workflow.next(owner as AddressReply);
    if (next.done || next.value.kind !== 'signAuthMessage') throw new Error('Unexpected SDK credential-signing purpose.');
    const data = z.object({
      domain: z.object({ name: z.literal('ClobAuthDomain'), version: z.literal('1'), chainId: z.literal(137) }).strict(),
      primaryType: z.literal('ClobAuth'),
      message: z.object({ address: addressSchema, nonce: z.number().int(), timestamp: z.string().regex(/^\d+$/),
        message: z.literal('This message attests that I control the given wallet') }).strict(),
      types: z.object({
        EIP712Domain: z.tuple([
          z.object({ name: z.literal('name'), type: z.literal('string') }).strict(),
          z.object({ name: z.literal('version'), type: z.literal('string') }).strict(),
          z.object({ name: z.literal('chainId'), type: z.literal('uint256') }).strict(),
        ]),
        ClobAuth: z.tuple([
          z.object({ name: z.literal('address'), type: z.literal('address') }).strict(),
          z.object({ name: z.literal('timestamp'), type: z.literal('string') }).strict(),
          z.object({ name: z.literal('nonce'), type: z.literal('uint256') }).strict(),
          z.object({ name: z.literal('message'), type: z.literal('string') }).strict(),
        ]),
      }).strict(),
    }).strict().parse(next.value.payload);
    if (data.message.address.toLowerCase() !== owner.toLowerCase() || data.message.nonce !== nonce) throw new Error('SDK authentication terms differ from the original account request.');
    return { ownerEoa: owner, depositWallet: wallet, nonce, timestamp: data.message.timestamp, typedData: data, providerRequestMade: false as const };
  } finally { await workflow.return(undefined as never); }
}
