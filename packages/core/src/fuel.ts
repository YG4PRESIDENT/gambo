import { z } from './validation';
import { unitsSchema } from './money';
export const FUEL_PACK_CREDITS = 20;
export const FUEL_PACK_UNITS = '4990000';
export const FUEL_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'; // Native Polygon USDC, NOT USDC.e/pUSD.
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/).refine((v) => !/^0x0{40}$/i.test(v));
export function fuelTransferData(recipient: string): `0x${string}` {
  address.parse(recipient);
  return `0xa9059cbb${recipient.slice(2).toLowerCase().padStart(64, '0')}${BigInt(FUEL_PACK_UNITS).toString(16).padStart(64, '0')}`;
}
export const fuelReviewSchema = z.object({ id: z.uuid(), ownerId: z.uuid(), ownerDid: z.string().startsWith('did:privy:'),
  ownerEoa: address, merchant: address, chainId: z.literal(137), asset: z.literal(FUEL_USDC), amountUnits: z.literal(FUEL_PACK_UNITS),
  credits: z.literal(FUEL_PACK_CREDITS), nonce: unitsSchema, gasLimit: unitsSchema, maxFeePerGas: unitsSchema, maxPriorityFeePerGas: unitsSchema,
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(), startBlock: unitsSchema, checkoutApprovalRef: z.string().min(1).max(200),
}).strict().refine((r) => r.ownerEoa.toLowerCase() !== r.merchant.toLowerCase() && BigInt(r.gasLimit) >= 21000n && BigInt(r.gasLimit) <= 150000n
  && BigInt(r.maxFeePerGas) > 0n && BigInt(r.maxFeePerGas) <= 1000000000000n && BigInt(r.maxPriorityFeePerGas) <= BigInt(r.maxFeePerGas), 'Invalid bounded Fuel payment.');
export type FuelReview = z.infer<typeof fuelReviewSchema>;
const hex = (value: string) => `0x${BigInt(value).toString(16)}`;
export function fuelTransaction(raw: unknown) {
  const r = fuelReviewSchema.parse(raw);
  return { from: r.ownerEoa, to: r.asset, chainId: '0x89', value: '0x0', data: fuelTransferData(r.merchant), nonce: hex(r.nonce),
    gas: hex(r.gasLimit), maxFeePerGas: hex(r.maxFeePerGas), maxPriorityFeePerGas: hex(r.maxPriorityFeePerGas) };
}
export type FuelRpc = (request: { method: string; params?: unknown[] }) => Promise<unknown>;
/** Invoke ONLY after the server's atomic first claim. No wallet switch, retry or nonce replacement. */
export async function requestFuelPayment(raw: unknown, connected: string, rpc: FuelRpc): Promise<string> {
  const review = fuelReviewSchema.parse(raw);
  const current = () => { if (connected.toLowerCase() !== review.ownerEoa.toLowerCase() || Date.parse(review.expiresAt) <= Date.now()) throw new Error('Original Fuel payment expired or account changed. Read its status; do not replace it.'); };
  current();
  if (BigInt(String(await rpc({ method: 'eth_chainId' }))) !== 137n) throw new Error('Fuel requires native USDC on Polygon. No network switch or transfer occurred.');
  const accounts = await rpc({ method: 'eth_accounts' });
  if (!Array.isArray(accounts) || !accounts.some((a) => typeof a === 'string' && a.toLowerCase() === connected.toLowerCase())) throw new Error('Original Fuel wallet unavailable.');
  const nonce = await rpc({ method: 'eth_getTransactionCount', params: [connected, 'pending'] });
  if (BigInt(String(nonce)) !== BigInt(review.nonce)) throw new Error('Original wallet nonce changed. No replacement payment is authorized.');
  current();
  const hash = await rpc({ method: 'eth_sendTransaction', params: [fuelTransaction(review)] }); // sole side effect
  if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('Fuel payment acknowledgement unknown. Recover the original transaction; do not pay again.');
  return hash;
}
export const fuelPurchaseSchema = z.object({ review: fuelReviewSchema, state: z.enum(['prepared', 'wallet_pending', 'confirmed', 'failed', 'revoked']),
  transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable(), mayResubmit: z.literal(false) }).strict();
export type FuelPurchase = z.infer<typeof fuelPurchaseSchema>;
