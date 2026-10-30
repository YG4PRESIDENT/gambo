import { z } from './validation';
import { moneyAddressSchema } from './funding';
import { positiveUnitsSchema } from './money';
import { POLYGON_COLLATERAL, POLYGON_USDCE } from './collateral-offramp';

export const COLLATERAL_ONRAMP = '0x93070a847efEf7F70739046A929D47a521F5B8ee' as const;
export const POLYGON_NATIVE_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' as const;
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const address = moneyAddressSchema.refine((v) => !/^0x0{40}$/i.test(v));
/** Exact ctf-exchange-v2 ccc0596074f4dfd62c944fbca4de252893b82b4b accepts
 * these two distinct sources. Deployment/customer acceptance is independent;
 * these are source-specific wraps, not an inferred exchange or FX route. */
export const collateralWrapSourceSchema = z.union([z.literal(POLYGON_USDCE), z.literal(POLYGON_NATIVE_USDC)]);
export function collateralWrapSource(raw: string): typeof POLYGON_USDCE | typeof POLYGON_NATIVE_USDC {
  const asset = [POLYGON_USDCE, POLYGON_NATIVE_USDC].find((a) => a.toLowerCase() === raw.toLowerCase());
  return collateralWrapSourceSchema.parse(asset);
}
export const collateralWrapTermsSchema = z.object({
  kind: z.literal('wrap_collateral_to_pusd'), asset: collateralWrapSourceSchema, outputAsset: z.literal(POLYGON_COLLATERAL),
  onramp: z.literal(COLLATERAL_ONRAMP), recipient: address, vault: address,
  amountUnits: positiveUnitsSchema.refine((v) => BigInt(v) < (1n << 256n), 'uint256 overflow'),
  deployment: z.object({ onrampCodeHash: hash, sourceCodeHash: hash, collateralCodeHash: hash,
    collateralImplementation: z.literal('0xCe84E053301A82937F90ee2C2c1889cAb1db25dE'), collateralImplementationCodeHash: hash }).strict(),
}).strict();
export type CollateralWrapTerms = z.infer<typeof collateralWrapTermsSchema>;
export function collateralWrapCalls(raw: CollateralWrapTerms) {
  const t = collateralWrapTermsSchema.parse(raw);
  const word = (v: string) => v.slice(2).toLowerCase().padStart(64, '0');
  const amount = BigInt(t.amountUnits).toString(16).padStart(64, '0');
  const approve = (value: string) => ({ target: t.asset, value: '0' as const, data: `0x095ea7b3${word(t.onramp)}${value}` });
  // keccak256("wrap(address,address,uint256)")[0:4]
  return [approve(amount), { target: t.onramp, value: '0' as const,
    data: `0x62355638${word(t.asset)}${word(t.recipient)}${amount}` }, approve('0'.repeat(64))];
}
