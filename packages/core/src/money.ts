import { z } from 'zod';

export const COLLATERAL_DECIMALS = 6;
export const MAX_UINT256 = (1n << 256n) - 1n;

/** JSON-safe base units. Never coerce a JS number into a financial amount. */
export const unitsSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/)
  .refine((value) => /^\d{1,78}$/.test(value) && BigInt(value) <= MAX_UINT256, 'Amount exceeds uint256');
export const positiveUnitsSchema = unitsSchema.refine((value) => /^\d{1,78}$/.test(value) && BigInt(value) > 0n, 'Amount must be positive');

export function parseUnits(value: string, decimals = COLLATERAL_DECIMALS): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('Invalid decimal precision');
  if (typeof value !== 'string' || value.length > 100) throw new Error('Invalid decimal amount');
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > decimals) throw new Error('Invalid decimal amount');
  const result = BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt((match[2] ?? '').padEnd(decimals, '0') || '0');
  if (result > MAX_UINT256) throw new Error('Amount exceeds uint256');
  return result;
}

export function formatUnits(value: bigint, decimals = COLLATERAL_DECIMALS): string {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_UINT256) throw new Error('Invalid unsigned amount');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('Invalid decimal precision');
  if (decimals === 0) return value.toString();
  const padded = value.toString().padStart(decimals + 1, '0');
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return padded.slice(0, -decimals) + (fraction ? `.${fraction}` : '');
}

/** Largest remainder allocation preserves the exact budget; ties retain leg order. */
export function allocateUnits(total: bigint, weightsBps: readonly number[]): bigint[] {
  if (typeof total !== 'bigint' || total <= 0n || total > MAX_UINT256) throw new Error('Invalid allocation budget');
  if (!weightsBps.length || weightsBps.some((weight) => !Number.isInteger(weight) || weight <= 0 || weight > 10_000)
    || weightsBps.reduce((sum, weight) => sum + weight, 0) !== 10_000) throw new Error('Weights must total 10000 basis points');
  const allocations = weightsBps.map((weight) => total * BigInt(weight) / 10_000n);
  const remaining = total - allocations.reduce((sum, amount) => sum + amount, 0n);
  const ranked = weightsBps.map((weight, index) => ({ index, remainder: total * BigInt(weight) % 10_000n }))
    .sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < Number(remaining); i++) allocations[ranked[i]!.index]! += 1n;
  if (allocations.some((amount) => amount === 0n)) throw new Error('Budget too small to fund every leg');
  return allocations;
}
