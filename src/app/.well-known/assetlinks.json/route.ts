import { androidAssociation } from '@/lib/server/associations';
export const dynamic = 'force-dynamic';
export function GET(request: Request) { return androidAssociation(process.env.ANDROID_PACKAGE, process.env.ANDROID_SHA256_FINGERPRINTS, process.env.GAMBO_VERIFIED_LINK_ORIGIN, new URL(request.url).origin); }
