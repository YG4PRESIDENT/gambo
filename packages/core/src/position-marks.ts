import { unitsSchema } from './money';
/** Indicative two-sided midpoint only. Not sale proceeds, spendable money or a guarantee.
 * Keep the half-ppm until multiplication, then floor the final six-decimal value. */
export function positionMidpointMark(input: { sharesUnits: string; costBasisUnits: string; bidPpm: string; askPpm: string }) {
  const units = BigInt(unitsSchema.parse(input.sharesUnits)), basis = BigInt(unitsSchema.parse(input.costBasisUnits));
  const bid = BigInt(unitsSchema.parse(input.bidPpm)), ask = BigInt(unitsSchema.parse(input.askPpm));
  if (bid > ask || ask > 1000000n) throw new Error('A non-crossed exact two-sided book is required.');
  const value = units * (bid + ask) / 2000000n;
  return { markUnits: value.toString(), unrealizedPnlUnits: (value - basis).toString(), midpointNumeratorPpm: (bid + ask).toString(), midpointDenominator: 2 as const, indicativeOnly: true as const };
}
