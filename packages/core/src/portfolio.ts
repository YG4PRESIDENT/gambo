import { z } from './validation';
import { unitsSchema, positiveUnitsSchema } from './money';

export const walletAddressSchema = z.string().regex(/^0x[\da-fA-F]{40}$/)
  .refine((value) => !/^0x0{40}$/i.test(value), 'A personal wallet is required');
export const positionAssetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('clob'), tokenId: positiveUnitsSchema, conditionId: z.string().regex(/^0x(?:[\da-fA-F]{62}|[\da-fA-F]{64})$/) }).strict(),
  z.object({ kind: z.literal('combo'), positionId: positiveUnitsSchema }).strict(),
]);
export type PositionAsset = z.infer<typeof positionAssetSchema>;
export function positionKey(asset: PositionAsset): string {
  return asset.kind === 'clob' ? `clob:${asset.tokenId}` : `combo:${asset.positionId}`;
}
export const venueResolutionSchema = z.object({
  state: z.enum(['unknown', 'unresolved', 'proposed', 'disputed', 'resolved']),
  observedAt: z.iso.datetime(),
  // A venue/chain resolution reference, never a final-score feed.
  sourceRef: z.string().min(1).max(256).nullable(),
}).strict().refine((value) => value.state !== 'resolved' || value.sourceRef !== null, 'Resolved requires venue evidence');
export const ownedPositionSchema = z.object({
  key: z.string().min(1).max(100), ownerId: z.uuid(), walletId: z.uuid(), depositWallet: walletAddressSchema,
  asset: positionAssetSchema, label: z.string().min(1).max(500),
  // Null means external/unattributed holdings, not a guessed Single or Basket.
  mode: z.enum(['single', 'basket', 'combo']).nullable(), draftRevisionId: z.uuid().nullable(),
  ownedUnits: unitsSchema, reservedUnits: unitsSchema.nullable(), availableUnits: unitsSchema.nullable(),
  costBasisUnits: unitsSchema.nullable(), costBasisMethod: z.enum(['fifo_confirmed_fills', 'unknown']),
  indicativeValueUnits: unitsSchema.nullable(), observedAt: z.iso.datetime(), resolution: venueResolutionSchema,
}).strict().superRefine((value, ctx) => {
  if (value.key !== positionKey(value.asset)) ctx.addIssue({ code: 'custom', message: 'Position key mismatch' });
  if (value.mode === 'combo' && value.asset.kind !== 'combo' || value.asset.kind === 'combo' && value.mode !== 'combo')
    ctx.addIssue({ code: 'custom', message: 'Combo identity mismatch' });
  if ((value.availableUnits === null) !== (value.reservedUnits === null) || value.availableUnits !== null
    && BigInt(value.availableUnits) + BigInt(value.reservedUnits!) !== BigInt(value.ownedUnits))
    ctx.addIssue({ code: 'custom', message: 'Available units must reconcile to the wallet balance' });
  if ((value.costBasisUnits === null) !== (value.costBasisMethod === 'unknown'))
    ctx.addIssue({ code: 'custom', message: 'Unknown basis must not be displayed as zero' });
});
export type OwnedPosition = z.infer<typeof ownedPositionSchema>;
export const portfolioSnapshotSchema = z.object({
  ownerId: z.uuid(), walletId: z.uuid(), depositWallet: walletAddressSchema,
  observedAt: z.iso.datetime(), positions: z.array(ownedPositionSchema).max(500),
  complete: z.boolean(), // false includes bounded/paginated or otherwise partial reads
}).strict().superRefine((snapshot, ctx) => {
  const keys = new Set<string>();
  for (const position of snapshot.positions) {
    if (keys.has(position.key) || position.ownerId !== snapshot.ownerId || position.walletId !== snapshot.walletId
      || position.depositWallet.toLowerCase() !== snapshot.depositWallet.toLowerCase() || position.observedAt !== snapshot.observedAt)
      ctx.addIssue({ code: 'custom', message: 'Duplicate, foreign or mismatched position evidence' });
    keys.add(position.key);
  }
});
export type PortfolioSnapshot = z.infer<typeof portfolioSnapshotSchema>;
export type PortfolioView = {
  state: 'setup_required' | 'unavailable' | 'ready' | 'stale'; message: string;
  snapshot: PortfolioSnapshot | null;
  pending: { id: string; state: 'submitting' | 'submitted' | 'unknown' }[];
  pendingTruncated: boolean;
  exitsAvailable: false; redemptionsAvailable: false;
};

const fillSchema = z.object({
  id: z.string().min(1), ownerId: z.uuid(), walletId: z.uuid(), key: z.string().min(1),
  side: z.enum(['buy', 'sell']), units: positiveUnitsSchema,
  // BUY: confirmed collateral debit including actual purchase fees. SELL: unused for basis.
  collateralUnits: unitsSchema, sequence: z.number().int().nonnegative().safe(),
}).strict();
export type ConfirmedPositionFill = z.infer<typeof fillSchema>;

/** Chain balance is ownership; submissions/Data API marks are not ownership proof.
 * Transfers, redemptions or incomplete fill history make basis unknown, not invented.
 * Callers supply only confirmed fills and one fully reconciled reservation total.
 */
export function reconcileOwnedPosition(input: {
  position: Omit<OwnedPosition, 'availableUnits' | 'reservedUnits' | 'costBasisUnits' | 'costBasisMethod'>;
  fills: ConfirmedPositionFill[]; historyComplete: boolean; reservedUnits: string | null;
}): OwnedPosition {
  const { position } = input;
  const seen = new Set<string>();
  const lots: { units: bigint; cost: bigint }[] = [];
  let validBasis = input.historyComplete;
  let lastSequence = -1;
  for (const raw of [...input.fills].sort((a, b) => a.sequence - b.sequence)) {
    const fill = fillSchema.parse(raw);
    if (fill.ownerId !== position.ownerId || fill.walletId !== position.walletId || fill.key !== position.key)
      throw new Error('Foreign fill evidence');
    if (seen.has(fill.id) || fill.sequence === lastSequence) throw new Error('Duplicate or ambiguously ordered fill evidence');
    seen.add(fill.id); lastSequence = fill.sequence;
    let units = BigInt(fill.units);
    if (fill.side === 'buy') lots.push({ units, cost: BigInt(fill.collateralUnits) });
    else {
      while (units > 0n && lots.length) {
        const lot = lots[0]!;
        const consumed = units < lot.units ? units : lot.units;
        // Allocate each lot's exact fee-inclusive cost; the final slice retains rounding dust.
        lot.cost -= consumed === lot.units ? lot.cost : lot.cost * consumed / lot.units;
        lot.units -= consumed; units -= consumed;
        if (lot.units === 0n) lots.shift();
      }
      if (units !== 0n) validBasis = false;
    }
  }
  const balance = BigInt(unitsSchema.parse(position.ownedUnits));
  if (lots.reduce((sum, lot) => sum + lot.units, 0n) !== balance) validBasis = false;
  const reserved = input.reservedUnits === null ? null : BigInt(unitsSchema.parse(input.reservedUnits));
  const reservationsKnown = reserved !== null && reserved <= balance;
  return ownedPositionSchema.parse({ ...position,
    reservedUnits: reservationsKnown ? reserved.toString() : null,
    availableUnits: reservationsKnown ? (balance - reserved).toString() : null,
    costBasisUnits: validBasis ? lots.reduce((sum, lot) => sum + lot.cost, 0n).toString() : null,
    costBasisMethod: validBasis ? 'fifo_confirmed_fills' : 'unknown',
  });
}
