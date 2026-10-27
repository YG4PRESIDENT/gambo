import { ApiError, apiFailure, apiOptions, apiRoute, apiSuccess, authenticatedContext } from '@/lib/server/api-v1';
import { z } from '@gambo/core/validation';
import { boundedJson } from '@/lib/server/security/boundaries';
import { loadPersonalWallet } from '@/lib/server/portfolio/service';
import { prepareOwnedRedemption, readRedemptions } from '@/lib/server/redemptions/service';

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
    const { actor, db } = await authenticatedContext(request);
    const wallet = await loadPersonalWallet(db, actor.id);
    if (!wallet) throw new ApiError(409, 'WALLET_SETUP_REQUIRED', 'Set up your own Deposit Wallet first.');
    if (Number(request.headers.get('content-length') ?? '0') > 4096) throw new ApiError(413, 'REQUEST_TOO_LARGE', 'Use a condition or Combo position identifier only.');
    // Explicitly unsupported until purpose-specific approvals/signing/journal are wired.
    const result = await prepareOwnedRedemption(wallet, z.unknown().parse(await boundedJson(request, 4096)), null);
    return apiSuccess(result);
  } catch (error) { return apiFailure(error); } });
}
