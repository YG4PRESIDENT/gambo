import type { MoneyAsset } from '@gambo/core/funding';
import { formatUnits, parseUnits } from '@gambo/core/money';
/** Six-decimal accounting; compact displays never round spendable cash upward.
 * Signing reviews use exactDollars, retaining every approved fractional unit. */
export function dollars(raw: string | bigint, compact = false): string {
  const units = typeof raw === 'bigint' ? raw : BigInt(raw);
  const negative = units < 0n, absolute = negative ? -units : units;
  const cents = absolute / 10000n;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (cents % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}$${whole}${compact && fraction === '00' ? '' : `.${fraction}`}`;
}
export function assetAmount(raw: string, asset: MoneyAsset): string {
  const code = asset.kind === 'crypto' ? asset.symbol : asset.currency;
  const value = formatUnits(BigInt(raw), asset.decimals);
  return ['USD', 'PUSD', 'USDC', 'USDC.E'].includes(code.toUpperCase()) ? `$${value}` : `${value} ${code}`;
}
export function exactDollars(raw: string | bigint): string { return `$${formatUnits(BigInt(raw))}`; }
export function stakeLabel(value: string): string {
  try { return exactDollars(parseUnits(value)); } catch { return '$—'; }
}
export function multiplier(ppm: string): string {
  const value = BigInt(ppm), hundredths = (value + 5000n) / 10000n;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}×`;
}
export function consumerMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Something went wrong. Try again.';
  return message.replace(/\bpUSD\b/g, 'dollars');
}
