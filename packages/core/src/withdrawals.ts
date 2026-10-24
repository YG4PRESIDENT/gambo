import { moneyPlanSchema } from './funding';
import type { z } from 'zod';

/** A payout requires its own accepted provider destination, not a wallet transfer label. */
export const withdrawalPlanSchema = moneyPlanSchema.refine((v) => {
  const last = v.legs.at(-1);
  if (!last) return false;
  return v.destinationId !== null && ((v.kind === 'crypto_transfer' && last.kind === 'crypto_transfer'
    && last.destination.kind === 'wallet' && last.outputAsset.kind === 'crypto')
    || (v.kind === 'fiat_payout' && last.kind === 'fiat_payout'
      && last.destination.kind === 'fiat_destination' && last.outputAsset.kind === 'fiat'
      && last.requirements.includes('verified_entity') && last.requirements.includes('verified_destination')));
}, 'Withdrawal route and destination must match the actual payout type');
export type WithdrawalPlan = z.infer<typeof withdrawalPlanSchema>;
