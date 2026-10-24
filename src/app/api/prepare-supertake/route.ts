import { tradeOptions, tradeResponse } from '@/lib/server/trading/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Region is intentionally not pinned to a restricted location or used as an eligibility bypass.
export function POST(request: Request) { return tradeResponse(request, 'prepare'); }
export const OPTIONS = tradeOptions;
