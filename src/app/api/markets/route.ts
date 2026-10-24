import { getMarketFeed } from '@/lib/server/polymarket';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return Response.json(await getMarketFeed(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'The live board is taking a breather. Try again in a moment.' }, { status: 503 });
  }
}
