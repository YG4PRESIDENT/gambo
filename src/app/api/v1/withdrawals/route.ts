import { randomUUID } from 'node:crypto';
import { z } from '@gambo/core/validation';
import { AUTO_POLICY_MONEY_READINESS, UNCONFIGURED_MONEY_READINESS, type MoneyStatus } from '@gambo/core/funding';
import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { createMoneyStore, loadOwnedPlan, MoneyError } from '@/lib/server/funding/service';
import { boundedJson } from '@/lib/server/security/boundaries';
import { autoSessionPolicyEnabled } from '@/lib/server/security/session-policy';
import { createRuntimeWalletActions, walletActionRequestSchema } from '@/lib/server/withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '@/lib/server/withdrawals/policy';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const { actor, db } = await authenticatedContext(request);
    const query = z.object({ planId: z.uuid().optional(), operationId: z.uuid().optional() }).strict()
      .refine((v) => !(v.planId && v.operationId)).parse(Object.fromEntries(new URL(request.url).searchParams));
    const store = createMoneyStore(db);
    const operation = query.operationId ? await store.getOperation(query.operationId, actor.id) : null;
    if (query.operationId && !operation) throw new ApiError(404, 'OPERATION_NOT_FOUND', 'Withdrawal operation not found.');
    const planId = operation?.planId ?? query.planId;
    const plan = planId ? await loadOwnedPlan(store, planId, actor) : null;
    if (plan?.kind === 'funding') throw new ApiError(404, 'PLAN_NOT_FOUND', 'Withdrawal plan not found.');
    const response = apiSuccess<MoneyStatus>({ readiness: autoSessionPolicyEnabled() ? AUTO_POLICY_MONEY_READINESS : UNCONFIGURED_MONEY_READINESS, plan, operation });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return apiFailure(error instanceof MoneyError ? new ApiError(error.status, error.code, error.message) : error);
  } });
}
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const auth = await authenticatedContext(request);
    const raw = await boundedJson(request, 4096);
    // New withdrawal calls can use the exact wallet-action adapter directly.
    // Legacy callers that already hold an operation ID are passed through unchanged.
    if (raw && typeof raw === 'object' && ('action' in raw || 'operationId' in raw)) {
      return apiSuccess(await createRuntimeWalletActions(request, auth, { policy: createNodeMoneyOutPolicy(auth.db) }).act(walletActionRequestSchema.parse(raw)));
    }
    const input = z.object({ amountUnits: z.string().regex(/^[1-9][0-9]*$/), recipientAddress: z.string().regex(/^0x[\da-fA-F]{40}$/).optional(),
      idempotencyKey: z.uuid().optional(), kind: z.enum(['unwrap_collateral_to_usdce','transfer_collateral_to_owner']).default('unwrap_collateral_to_usdce') }).strict().parse(raw);
    let recipient = input.recipientAddress;
    if (!recipient) {
      const wallet = await auth.db.from('gambo_wallets').select('owner_eoa').eq('owner_id', auth.actor.id)
        .eq('chain_id', 137).eq('signature_type', 3).eq('provisioning_status', 'ready').limit(1).maybeSingle();
      if (wallet.error || !wallet.data?.owner_eoa) throw new ApiError(409, 'PERSONAL_WALLET_REQUIRED', 'Set up your personal Deposit Wallet first.');
      recipient = wallet.data.owner_eoa;
    }
    const body = input.kind === 'transfer_collateral_to_owner'
      ? { action: 'prepare', kind: input.kind, amountUnits: input.amountUnits, idempotencyKey: input.idempotencyKey ?? randomUUID() }
      : { action: 'prepare', kind: input.kind, amountUnits: input.amountUnits, recipientAddress: recipient, idempotencyKey: input.idempotencyKey ?? randomUUID() };
    return apiSuccess(await createRuntimeWalletActions(request, auth, { policy: createNodeMoneyOutPolicy(auth.db) }).act(body));
  } catch (error) { return apiFailure(error); } });
}
