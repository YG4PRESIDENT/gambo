import { tradeOptions, tradeResponse } from '@/lib/server/trading/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) { return tradeResponse(request, 'execute'); }
export const OPTIONS = tradeOptions;
