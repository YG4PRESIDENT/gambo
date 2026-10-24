import { z } from '@gambo/core/validation';
import { positiveUnitsSchema } from '@gambo/core/money';
import { withdrawalPlanSchema, type WithdrawalPlan } from '@gambo/core/withdrawals';
import { sameMoneyAsset } from '@gambo/core/funding';
import type { Actor } from '../trading/bridge';
import { assertPlanBinding, MoneyError, type MoneyPlanPorts } from '../funding/service';

export const withdrawalRequestSchema = z.object({
  kind: z.enum(['crypto_transfer', 'fiat_payout']), amountUnits: positiveUnitsSchema,
  destinationId: z.uuid(),
}).strict();
/** Destination resolution/KYC lives in a reviewed server provider adapter, not caller JSON. */
export async function createWithdrawalPlan(actor: Actor, body: unknown, ports: MoneyPlanPorts): Promise<WithdrawalPlan> {
  const input = withdrawalRequestSchema.parse(body);
  await ports.authorize('withdraw', actor); // independent from permission to open a position
  const wallet = await ports.wallet(actor);
  if (wallet.ownerId !== actor.id) throw new MoneyError(403, 'WALLET_OWNER_MISMATCH', 'Your personal wallet is required.');
  const plan = withdrawalPlanSchema.parse(await ports.issue({ actor, wallet, ...input }));
  assertPlanBinding(plan, actor, wallet, ports.now?.() ?? Date.now());
  if (plan.kind !== input.kind || plan.destinationId !== input.destinationId || !sameMoneyAsset(plan.debitAsset, wallet.spendableAsset)
    || plan.maxDebitUnits !== input.amountUnits) {
    throw new MoneyError(409, 'WITHDRAWAL_TERMS_CHANGED', 'Review the actual withdrawal type and total debit.');
  }
  const last = plan.legs.at(-1)!;
  if (input.kind === 'fiat_payout' && (last.destination.kind !== 'fiat_destination'
    || last.destination.destinationId !== input.destinationId)) {
    throw new MoneyError(409, 'DESTINATION_CHANGED', 'The accepted payout destination changed.');
  }
  // For crypto, assertAcceptedRoute must resolve this exact destinationId from
  // server storage to the final wallet address and verify control/acceptance.
  await ports.assertAcceptedRoute(plan, actor, wallet);
  await ports.store.putPlan(plan);
  return plan;
}
