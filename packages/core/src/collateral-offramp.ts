import { z } from './validation';
import { moneyAddressSchema } from './funding';
import { positiveUnitsSchema } from './money';

// Official Polygon registry: https://docs.polymarket.com/resources/contracts.md
// https://docs.polymarket.com/concepts/pusd.md specifies USDC.e, NOT native USDC.
export const COLLATERAL_OFFRAMP = '0x2957922Eb93258b93368531d39fAcCA3B4dC5854' as const;
export const POLYGON_USDCE = '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174' as const;
export const POLYGON_COLLATERAL = '0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB' as const;
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const nonzeroAddress = moneyAddressSchema.refine((value) => !/^0x0{40}$/i.test(value), 'A nonzero recipient is required.');
export const collateralUnwrapTermsSchema = z.object({
  kind: z.literal('unwrap_collateral_to_usdce'), asset: z.literal(POLYGON_COLLATERAL), outputAsset: z.literal(POLYGON_USDCE),
  offramp: z.literal(COLLATERAL_OFFRAMP), recipient: nonzeroAddress, vault: nonzeroAddress,
  amountUnits: positiveUnitsSchema,
  deployment: z.object({ offrampCodeHash: hash, collateralImplementation: nonzeroAddress,
    collateralImplementationCodeHash: hash, outputCodeHash: hash }).strict(),
}).strict();
export type CollateralUnwrapTerms = z.infer<typeof collateralUnwrapTermsSchema>;
/** Framework-free, exact three-call batch: bounded approval, unwrap, zero approval.
 * No unlimited allowance, native-USDC substitution, callback, router or arbitrary calldata.
 */
export function collateralUnwrapCalls(raw: CollateralUnwrapTerms) {
  const terms = collateralUnwrapTermsSchema.parse(raw);
  const addressWord = (value: string) => value.slice(2).toLowerCase().padStart(64, '0');
  const amount = BigInt(terms.amountUnits).toString(16).padStart(64, '0');
  const approve = (value: string) => ({ target: terms.asset, value: '0' as const, data: `0x095ea7b3${addressWord(terms.offramp)}${value}` });
  return [approve(amount), { target: terms.offramp, value: '0' as const,
    data: `0x8cc7104f${addressWord(terms.outputAsset)}${addressWord(terms.recipient)}${amount}` }, approve('0'.repeat(64))];
}
