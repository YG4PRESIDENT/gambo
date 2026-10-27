import { apiOptions, apiRoute, apiSuccess, authenticatedContext, readApiJson } from '@/lib/server/api-v1';
import { createRuntimeQuote, quoteCreationRequestSchema } from '@/lib/server/trading/quote-runtime';
import { createNodeQuotePorts } from '@/lib/server/trading/node-quotes';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  return apiRoute(request, async () => {
    const auth = await authenticatedContext(request);
    const raw = await readApiJson(request, quoteCreationRequestSchema);
    // Real Node SDK factories; missing independent policy/fee/account evidence
    // still fails closed. No flags or caller-supplied prices authorize execution.
    return apiSuccess(await createRuntimeQuote(request, auth, raw, createNodeQuotePorts(auth.db)));
  });
}

export function OPTIONS(request: Request): Response { return apiOptions(request, ['POST']); }
