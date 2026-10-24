import { appleAssociation } from '@/lib/server/associations';
export const dynamic = 'force-dynamic';
export function GET(request: Request) { return appleAssociation(process.env.APPLE_TEAM_ID, process.env.APPLE_BUNDLE_ID, process.env.GAMBO_VERIFIED_LINK_ORIGIN, new URL(request.url).origin); }
