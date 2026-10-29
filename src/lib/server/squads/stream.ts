import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Actor } from '../trading/bridge';
import { readLiveSquadRoom } from './live';
/** Bounded server-pushed snapshots; durable SQL is authoritative across Node instances. */
export async function liveSquadStream(request: Request, id: string, db: SupabaseClient, actor?: Actor) {
  const initial = await readLiveSquadRoom(request, id, actor, db), encoder = new TextEncoder();
  let close = () => {}, closed = false, busy = false, previous = '', timer: ReturnType<typeof setInterval>, end: ReturnType<typeof setTimeout>;
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    close = () => { if (closed) return; closed = true; clearInterval(timer); clearTimeout(end); request.signal.removeEventListener('abort', close); try { controller.close(); } catch { /* consumer canceled */ } };
    const send = (room: typeof initial) => {
      const fingerprint = `${room.version}:${Math.floor(Date.now() / 15000)}`;
      if (previous === fingerprint || closed || (controller.desiredSize ?? 1) < 0) return;
      const json = JSON.stringify(room); if (Buffer.byteLength(json) > 524288) { close(); return; }
      previous = fingerprint; controller.enqueue(encoder.encode(`id: ${room.streamCursor}\nevent: room\ndata: ${json}\n\n`));
    };
    send(initial);
    timer = setInterval(() => { if (closed || busy) return; busy = true; void readLiveSquadRoom(request, id, actor, db).then(send).catch(close).finally(() => { busy = false; }); }, 1000);
    end = setTimeout(close, 60000); request.signal.addEventListener('abort', close, { once: true }); if (request.signal.aborted) close();
  }, cancel() { close(); } });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
