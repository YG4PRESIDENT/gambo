const SCALE = 1_000_000n;

function units(value: string): bigint {
  if (!/^\d{1,16}(?:\.\d{1,6})?$/.test(value)) throw new Error('Invalid book precision');
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, '0'));
}

function dollars(value: bigint): string {
  const cents = value / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

/** Indicative depth preview, NOT a firm/executable quote. All fees are excluded. */
export function estimateFromAsks(asks: { price: string; size: string }[], stakeCents: number, minimumShares = '0'):
  { grossReturn: string; cost: string } | null {
  if (!Number.isSafeInteger(stakeCents) || stakeCents < 100 || stakeCents > 50_000) return null;
  try {
    const levels = asks.map((ask) => ({ price: units(ask.price), size: units(ask.size) }))
      .filter((level) => level.price > 0n && level.price < SCALE && level.size > 0n)
      .sort((a, b) => a.price < b.price ? -1 : a.price > b.price ? 1 : 0);
    const budget = BigInt(stakeCents) * 10_000n;
    let remaining = budget;
    let shares = 0n;
    for (const level of levels) {
      const affordable = remaining * SCALE / level.price;
      const fill = affordable < level.size ? affordable : level.size;
      // Round cost UP, keeping the preview within its gross spending budget.
      const cost = (fill * level.price + SCALE - 1n) / SCALE;
      if (cost > remaining) return null;
      shares += fill;
      remaining -= cost;
      if (remaining <= 1n) break;
    }
    if (remaining > 10_000n || shares === 0n || shares < units(minimumShares)) return null;
    return { grossReturn: dollars(shares), cost: dollars(budget - remaining) };
  } catch {
    return null;
  }
}
