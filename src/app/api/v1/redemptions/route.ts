import { randomUUID } from 'node:crypto';
import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { z } from '@gambo/core/validation';
import { boundedJson } from '@/lib/server/security/boundaries';
import { redemptionTargetSchema } from '@gambo/core/redemption';
import { loadPersonalWallet } from '@/lib/server/portfolio/service';
import { readRedemptions } from '@/lib/server/redemptions/service';
import { createRuntimeWalletActions } from '@/lib/server/withdrawals/runtime';
import { createNodeMoneyOutPolicy } from '@/lib/server/withdrawals/policy';

export const runtime = 'nodejs';
export function OPTIONS(request: Request): Response { return apiOptions(request, ['GET', 'POST']); }
export function GET(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const { actor, db } = await authenticatedContext(request);
    const wallet = await loadPersonalWallet(db, actor.id);
    if (!wallet) throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'Set up your own Deposit Wallet first.');
    const response = apiSuccess(await readRedemptions(db, wallet));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return apiFailure(error); } });
}
export function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => { try {
    const auth = await authenticatedContext(request);
    const raw = await boundedJson(request, 4096);
    const service = createRuntimeWalletActions(request, auth, { policy: createNodeMoneyOutPolicy(auth.db) });
    const action = z.object({ action: z.enum(['execute','reconcile','revoke']), operationId: z.uuid() }).passthrough().safeParse(raw);
    if (action.success) return apiSuccess(await service.act(raw));
    const requestShape = z.object({ target: redemptionTargetSchema, idempotencyKey: z.uuid().optional() }).strict().parse(raw);
    const result = await service.act({ action: 'prepare', kind: 'redeem_positions', target: requestShape.target,
      idempotencyKey: requestShape.idempotencyKey ?? randomUUID() });
    return apiSuccess(result);
  } catch (error) { return apiFailure(error); } });
}
