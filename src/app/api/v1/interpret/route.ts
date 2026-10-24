import { interpretationRequestSchema } from '@gambo/core/interpretation';
import { ApiError, apiFailure, apiSuccess, readApiJson } from '@/lib/server/api-v1';
import { getMarketCatalog } from '@/lib/server/markets/catalog';
import { InterpretationInputError, interpretTake } from '@/lib/server/interpretation/interpret';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function publicResponse(response: Response): Response {
  response.headers.set('Cache-Control', 'no-store');
  // Guest drafting uses public catalog data only. No identity, wallet or private DB access.
  response.headers.set('Access-Control-Allow-Origin', '*');
  return response;
}

export async function POST(request: Request): Promise<Response> {
  try {
    let input;
    try { input = await readApiJson(request, interpretationRequestSchema); }
    catch (error) {
      if (error instanceof ApiError && error.status === 413) throw error;
      throw new ApiError(400, 'INVALID_INTERPRETATION_REQUEST', 'Provide bounded JSON with text, an optional draft revision, and typed manual answers. Maximum body size is 65536 bytes.');
    }
    // Intentionally no concrete AI transport/configuration. Environment credentials alone cannot enable AI.
    const result = await interpretTake(input, { loadCatalog: getMarketCatalog,
      enabled: process.env.GAMBO_INTERPRETATION_DISABLED !== 'true' });
    return publicResponse(apiSuccess(result));
  } catch (error) {
    return publicResponse(apiFailure(error instanceof InterpretationInputError
      ? new ApiError(400, 'INVALID_INTERPRETATION_ANSWER', error.message) : error));
  }
}

export function OPTIONS(): Response {
  return publicResponse(new Response(null, { status: 204, headers: {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  } }));
}
