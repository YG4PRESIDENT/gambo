import { apiOptions, apiRoute, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { createRuntimeQuote, quoteCreationRequestSchema } from '@/lib/server/trading/quote-runtime';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const raw = await readApiJson(request, quoteCreationRequestSchema);
    // No provider/policy factory is configured at the zero-account baseline.
    // The runtime reports QUOTE_PROVIDER_NOT_READY instead of minting a quote.
    return apiSuccess(await createRuntimeQuote(request, auth, raw));
  });
}

export function OPTIONS(request: Request): Response { return apiOptions(request, ['POST']); }
