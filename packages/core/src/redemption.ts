import { z } from './validation';
import { positiveUnitsSchema, unitsSchema } from './money';
import { ownedPositionSchema, walletAddressSchema, type OwnedPosition } from './portfolio';

export const redemptionTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('condition'), conditionId: z.string().regex(/^0x[\da-fA-F]{64}$/) }).strict(),
  z.object({ kind: z.literal('combo'), positionId: positiveUnitsSchema }).strict(),
]);
export type RedemptionTarget = z.infer<typeof redemptionTargetSchema>;
export function redemptionTargetKey(target: RedemptionTarget): string {
  return target.kind === 'condition' ? `condition:${target.conditionId.toLowerCase()}` : `combo:${target.positionId}`;
}
export type RedemptionGroup = {
  ownerId: string; walletId: string; depositWallet: string; target: RedemptionTarget;
  positionKeys: string[]; observedAt: string; redeemable: boolean;
};
/** A condition redeem consumes wallet balances, not one take's allocation. */
export function groupOwnedRedemptions(positions: OwnedPosition[], ownerId: string, walletId: string): RedemptionGroup[] {
  const groups = new Map<string, RedemptionGroup>();
  const seen = new Set<string>();
  for (const raw of positions) {
    const position = ownedPositionSchema.parse(raw);
    if (position.ownerId !== ownerId || position.walletId !== walletId) throw new Error('Foreign redemption balance');
    if (seen.has(position.key)) throw new Error('Duplicate wallet position');
    seen.add(position.key);
    if (BigInt(position.ownedUnits) === 0n) continue;
    const target: RedemptionTarget = position.asset.kind === 'clob'
      ? { kind: 'condition', conditionId: position.asset.conditionId } : { kind: 'combo', positionId: position.asset.positionId };
    const key = redemptionTargetKey(target);
    const group = groups.get(key) ?? { ownerId, walletId, depositWallet: position.depositWallet,
      target, positionKeys: [], observedAt: position.observedAt, redeemable: true };
    if (group.depositWallet.toLowerCase() !== position.depositWallet.toLowerCase() || group.observedAt !== position.observedAt)
      throw new Error('Inconsistent wallet balance snapshot');
    group.positionKeys.push(position.key);
    group.redeemable = group.redeemable && position.resolution.state === 'resolved' && position.resolution.sourceRef !== null
      && position.reservedUnits === '0' && position.availableUnits === position.ownedUnits;
    groups.set(key, group);
  }
  return [...groups.values()];
}
export const redemptionReceiptSchema = z.object({
  ownerId: z.uuid(), walletId: z.uuid(), depositWallet: walletAddressSchema, chainId: z.literal(137),
  transactionHash: z.string().regex(/^0x[\da-fA-F]{64}$/), logIndex: z.number().int().nonnegative().safe(),
  target: redemptionTargetSchema, collateralAsset: walletAddressSchema, receivedUnits: unitsSchema,
  confirmedAt: z.iso.datetime(), blockHash: z.string().regex(/^0x[\da-fA-F]{64}$/),
}).strict();
export type RedemptionReceipt = z.infer<typeof redemptionReceiptSchema>;
export type RedemptionHistory = {
  state: 'read_only' | 'unavailable'; message: string; groups: RedemptionGroup[];
  observedAt: string | null; receipts: RedemptionReceipt[]; receiptsTruncated: boolean; redemptionAvailable: false;
};
export const redemptionReviewSchema = z.object({
  id: z.uuid(), purpose: z.literal('redeem_owned_balances'), ownerId: z.uuid(), walletId: z.uuid(),
  depositWallet: walletAddressSchema, target: redemptionTargetSchema,
  positionKeys: z.array(z.string().min(1).max(100)).min(1).max(500),
  balances: z.array(z.object({ positionKey: z.string().min(1).max(100), units: positiveUnitsSchema }).strict()).min(1).max(500),
  balanceObservedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  // Hash of allowlisted chain/target/calldata/value plan, never browser-supplied calldata.
  callsHash: z.string().regex(/^0x[\da-fA-F]{64}$/),
  authorization: z.enum(['one_time_owner_signature', 'explicit_scoped_operator_approval']),
  expectedReceiveUnits: unitsSchema, maxDebitUnits: z.literal('0'), gasSponsored: z.literal(true),
}).strict();
export type RedemptionReview = z.infer<typeof redemptionReviewSchema>;
/** Event identity is wallet/chain/tx/log, never take ID. No wallet balance is credited here. */
export function uniqueRedemptionReceipts(raw: RedemptionReceipt[]): RedemptionReceipt[] {
  const events = new Map<string, RedemptionReceipt>();
  for (const value of raw) {
    const receipt = redemptionReceiptSchema.parse(value);
    const key = `${receipt.chainId}:${receipt.walletId}:${receipt.transactionHash.toLowerCase()}:${receipt.logIndex}`;
    const previous = events.get(key);
    if (previous && (previous.ownerId !== receipt.ownerId || previous.depositWallet.toLowerCase() !== receipt.depositWallet.toLowerCase()
      || redemptionTargetKey(previous.target) !== redemptionTargetKey(receipt.target) || previous.receivedUnits !== receipt.receivedUnits
      || previous.collateralAsset.toLowerCase() !== receipt.collateralAsset.toLowerCase() || previous.blockHash.toLowerCase() !== receipt.blockHash.toLowerCase()))
      throw new Error('Conflicting redemption receipt; reconcile instead of crediting again');
    events.set(key, previous ?? receipt);
  }
  return [...events.values()];
}
