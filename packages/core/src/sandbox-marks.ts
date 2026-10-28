import type { SandboxPosition } from './sandbox';
/** Deterministic moving practice marks, never market data or credited cash. */
export function sandboxMark(position: SandboxPosition, now = Date.now()): bigint {
  if (position.state !== 'open') return BigInt(position.returnedUnits);
  const elapsed = Math.max(0, Math.floor(now / 15000) - Math.floor(Date.parse(position.openedAt) / 15000));
  const seed = Number.parseInt(position.id.replaceAll('-', '').slice(-6), 16);
  const bps = ((seed + elapsed * 17) % 121 - 60) * 20;
  const mark = BigInt(position.stakeUnits) * BigInt(10000 + bps) / 10000n;
  const maximum = BigInt(position.payoutUnits);
  return mark > maximum ? maximum : mark > 0n ? mark : 1n;
}
