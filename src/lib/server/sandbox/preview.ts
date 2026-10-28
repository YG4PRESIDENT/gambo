import 'server-only';
import { cache } from 'react';
import { z } from '@gambo/core/validation';
import { squadDraftSchema } from '@gambo/core/squads';
import { assertSandboxRequest, sandboxDatabase } from './access';
/** Explicitly published room picks only: no EOA, take text, personal balance or signature. */
export const squadPreview = cache(async (id: string) => {
  assertSandboxRequest(new Request('http://127.0.0.1:3010/'));
  const db = sandboxDatabase(), key = z.uuid().parse(id);
  const [room, members] = await Promise.all([db.from('gambo_sandbox_rooms').select('title,revision,locked,draft').eq('id', key).maybeSingle(),
    db.from('gambo_sandbox_room_members').select('public_id', { count: 'exact', head: true }).eq('room_id', key)]);
  if (room.error || !room.data || members.error) throw new Error('Published room unavailable.');
  return { title: String(room.data.title), revision: Number(room.data.revision), locked: !!room.data.locked,
    draft: squadDraftSchema.parse(room.data.draft), members: members.count ?? 0 };
});
