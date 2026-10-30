import { apiOptions } from '@/lib/server/api-v1';
import { ensureReadyHttp } from '@/lib/server/accounts/provision-http';
export const runtime = 'nodejs';
export function OPTIONS(request: Request) { return apiOptions(request, ['POST']); }
export function POST(request: Request) { return ensureReadyHttp(request); }
