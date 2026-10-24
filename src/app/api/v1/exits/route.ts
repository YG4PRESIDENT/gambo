import { ApiError, apiFailure, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { z } from '@gambo/core/validation';
import { readJson } from '@/lib/server/http';
import { createExitServices } from '@/lib/server/exits/service';
import { loadPersonalWallet } from '@/lib/server/portfolio/service';

export const runtime = 'nodejs';
// No BUY bridge reuse and no generic signing fallback. Coordinator must supply
// the approved SELL/fee/nonce adapter and durable reservation port before enabling.
const services = createExitServices(null);
export async function POST(request: Request): Promise<Response> {
  try {
    const { actor, db } = await authenticatedContext(request);
    const wallet = await loadPersonalWallet(db, actor.id);
    if (!wallet) throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'Set up your own Deposit Wallet first.');
    if (Number(request.headers.get('content-length') ?? '0') > 4096) throw new ApiError(413, 'REQUEST_TOO_LARGE', 'Use a position key and exact size only.');
    const body: unknown = await readJson(request, z.unknown());
    const principal = { ownerId: actor.id, walletId: wallet.id, depositWallet: wallet.depositWallet };
    const result = body !== null && typeof body === 'object' && 'action' in body
      ? await services.review(principal, body) : await services.quote(principal, body);
    const response = apiSuccess(result);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return apiFailure(error); }
}
