import { z } from './validation';
import { moneyAddressSchema } from './funding';
import { POLYGON_COLLATERAL } from './collateral-offramp';
import { FUEL_PACK_CREDITS, FUEL_PACK_UNITS, FUEL_USDC } from './fuel';
export const fuelAssetSchema = z.enum([FUEL_USDC, POLYGON_COLLATERAL]);
export const fuelWalletTermsSchema = z.object({ kind: z.literal('fuel_purchase'), asset: fuelAssetSchema, recipient: moneyAddressSchema,
  amountUnits: z.literal(FUEL_PACK_UNITS), credits: z.literal(FUEL_PACK_CREDITS), platform: z.enum(['web', 'ios', 'android']), commerceAssessmentId: z.uuid() }).strict();
export type FuelWalletTerms = z.infer<typeof fuelWalletTermsSchema>;
