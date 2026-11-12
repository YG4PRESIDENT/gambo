import { z } from 'zod';
import { positiveUnitsSchema, unitsSchema } from './money';

export const moneyAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/)
  .refine((v) => !/^0x0{40}$/i.test(v), 'Zero address is not a destination');
export const moneyAssetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('crypto'), chainId: z.literal(137), contract: moneyAddressSchema,
    symbol: z.string().min(1).max(16), decimals: z.number().int().min(0).max(18) }).strict(),
  z.object({ kind: z.literal('fiat'), currency: z.string().regex(/^[A-Z]{3}$/), decimals: z.number().int().min(0).max(4) }).strict(),
]);
export const moneyDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('wallet'), address: moneyAddressSchema }).strict(),
  // Opaque server-owned provider destination, never bank account details in public plans.
  z.object({ kind: z.literal('fiat_destination'), destinationId: z.uuid(), label: z.string().min(1).max(80) }).strict(),
]);
export const moneyLegSchema = z.object({
  id: z.uuid(), kind: z.enum(['onramp', 'conversion', 'delivery', 'crypto_transfer', 'fiat_payout']),
  provider: z.string().min(1).max(80), providerRouteId: z.string().min(1).max(200),
  inputAsset: moneyAssetSchema, outputAsset: moneyAssetSchema,
  inputUnits: positiveUnitsSchema, minimumReceiveUnits: positiveUnitsSchema,
  minimumInputUnits: positiveUnitsSchema, destination: moneyDestinationSchema,
  fees: z.array(z.object({ label: z.string().min(1).max(80), asset: moneyAssetSchema, units: unitsSchema,
    collection: z.enum(['included', 'additional_debit']) }).strict()).max(10),
  requirements: z.array(z.enum(['kyc', 'verified_entity', 'verified_destination', 'user_signature', 'gas_sponsorship'])).max(5),
}).strict().refine((v) => !positiveUnitsSchema.safeParse(v.inputUnits).success
  || !positiveUnitsSchema.safeParse(v.minimumInputUnits).success
  || BigInt(v.inputUnits) >= BigInt(v.minimumInputUnits), 'Below route minimum');

export const moneyPlanSchema = z.object({
  id: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), personalWallet: moneyAddressSchema,
  kind: z.enum(['funding', 'crypto_transfer', 'fiat_payout']), destinationId: z.uuid().nullable(),
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  debitAsset: moneyAssetSchema, maxDebitUnits: positiveUnitsSchema,
  // Evidence references are server-assigned, not caller assertions or signing authority.
  routeApprovalId: z.string().min(1).max(200),
  legs: z.array(moneyLegSchema).min(1).max(6),
}).strict().superRefine((v, ctx) => {
  if (!v.legs.length || !positiveUnitsSchema.safeParse(v.maxDebitUnits).success
    || v.legs.some((l) => !positiveUnitsSchema.safeParse(l.inputUnits).success
      || !positiveUnitsSchema.safeParse(l.minimumReceiveUnits).success || l.fees.some((f) => !unitsSchema.safeParse(f.units).success))) return;
  if (Date.parse(v.expiresAt) <= Date.parse(v.issuedAt)) ctx.addIssue({ code: 'custom', message: 'Invalid plan expiry' });
  if (new Set(v.legs.map((l) => l.id)).size !== v.legs.length) ctx.addIssue({ code: 'custom', message: 'Duplicate leg' });
  const additional = v.legs.flatMap((l) => l.fees).filter((f) => f.collection === 'additional_debit');
  if (additional.some((f) => !sameMoneyAsset(f.asset, v.debitAsset))) {
    ctx.addIssue({ code: 'custom', message: 'Additional debit fees must use the bounded debit asset' });
  }
  const total = BigInt(v.legs[0]!.inputUnits) + additional.reduce((sum, f) => sum + BigInt(f.units), 0n);
  if (!sameMoneyAsset(v.debitAsset, v.legs[0]!.inputAsset) || BigInt(v.maxDebitUnits) < total) {
    ctx.addIssue({ code: 'custom', message: 'Invalid debit bound' });
  }
  for (let i = 1; i < v.legs.length; i++) {
    if (!sameMoneyAsset(v.legs[i - 1]!.outputAsset, v.legs[i]!.inputAsset)
      || BigInt(v.legs[i - 1]!.minimumReceiveUnits) < BigInt(v.legs[i]!.inputUnits)) {
      ctx.addIssue({ code: 'custom', message: 'Unfunded intermediate leg' });
    }
  }
});
// Server-owned route journal, not the legacy signing.ts FundingPlan modal DTO.
export const storedFundingPlanSchema = moneyPlanSchema.refine((v) => v.kind === 'funding' && v.destinationId === null
  && v.legs.every((l) => ['onramp', 'conversion', 'delivery'].includes(l.kind) && l.destination.kind === 'wallet' && l.destination.address.toLowerCase() === v.personalWallet.toLowerCase())
  && v.legs.at(-1)?.outputAsset.kind === 'crypto', 'Funding must deliver to the personal wallet');
export type MoneyAsset = z.infer<typeof moneyAssetSchema>;
export type MoneyPlan = z.infer<typeof moneyPlanSchema>;
/** UI dollar caps use six decimals; provider fiat quotes may use cents. No rounding or guessed FX. */
export function fundingDollarCap(plan: Pick<MoneyPlan,'debitAsset'|'maxDebitUnits'>): string {
  const asset = plan.debitAsset;
  if (!(asset.kind === 'fiat' && asset.currency === 'USD' || asset.kind === 'crypto' && asset.chainId === 137 && asset.contract.toLowerCase() === '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359') || asset.decimals > 6) throw new Error('An exact USD/native-USDC funding cap is required; no FX was inferred.');
  return (BigInt(unitsSchema.parse(plan.maxDebitUnits)) * 10n ** BigInt(6 - asset.decimals)).toString();
}
export function sameMoneyAsset(a: MoneyAsset, b: MoneyAsset): boolean {
  return a.kind === 'crypto' && b.kind === 'crypto'
    ? a.chainId === b.chainId && a.contract.toLowerCase() === b.contract.toLowerCase() && a.decimals === b.decimals
    : a.kind === 'fiat' && b.kind === 'fiat' && a.currency === b.currency && a.decimals === b.decimals;
}

export const moneyLegStateSchema = z.enum(['awaiting_provider', 'pending', 'confirmed', 'failed', 'unknown']);
export const moneyOperationSchema = z.object({
  id: z.uuid(), planId: z.uuid(), ownerId: z.uuid(), walletId: z.uuid(), version: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
  legs: z.array(z.object({ legId: z.uuid(), state: moneyLegStateSchema,
    providerRef: z.string().min(1).max(300).nullable(), receiptId: z.string().min(1).max(500).nullable(),
    receivedUnits: unitsSchema.nullable() }).strict()).min(1).max(6),
}).strict().superRefine((v, ctx) => {
  if (new Set(v.legs.map((l) => l.legId)).size !== v.legs.length) ctx.addIssue({ code: 'custom', message: 'Duplicate operation leg' });
  for (const leg of v.legs) {
    if (leg.state === 'confirmed' ? !leg.receiptId || !leg.providerRef || !positiveUnitsSchema.safeParse(leg.receivedUnits).success
      : leg.receiptId !== null || leg.receivedUnits !== null) {
      ctx.addIssue({ code: 'custom', message: 'Only independently confirmed delivery may carry received units and a receipt' });
    }
  }
});
export type MoneyOperation = z.infer<typeof moneyOperationSchema>;
export type MoneyReadiness = { enabled: boolean; blockers: readonly string[] };
export type MoneyStatus = { readiness: MoneyReadiness; plan: MoneyPlan | null; operation: MoneyOperation | null };
export const AUTO_POLICY_MONEY_READINESS: MoneyReadiness = {
  enabled: true,
  blockers: [],
};
export const UNCONFIGURED_MONEY_READINESS: MoneyReadiness = {
  enabled: false,
  blockers: [
    'Accepted provider route, operator entity and action-specific user eligibility are not verified.',
    'Personal Deposit Wallet USDC → pUSD conversion and independently confirmed delivery are not connected.',
    'Money-out route, destination, fees, minimums and required identity checks must be proven before deposits.',
    'Bank/card payout is not the same as a crypto transfer, cash-out sale or redemption.',
  ],
};
