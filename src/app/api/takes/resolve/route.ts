import { z } from '@gambo/core/validation';
import { pickReferenceSchema } from '@/lib/takes';
import { readJson } from '@/lib/server/http';
import { resolvePicks } from '@/lib/server/resolve';

const schema = z.object({ picks: z.array(pickReferenceSchema).min(1).max(3) }).strict();

export async function POST(request: Request) {
  try {
    const { picks } = await readJson(request, schema);
    return Response.json(await resolvePicks(picks), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'This take could not be refreshed. No bet has been placed.' }, { status: 400 });
  }
}
