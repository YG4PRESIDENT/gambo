import 'server-only';
import { sandboxActor, assertSandboxRequest } from './access';
import { readSquadRoom } from './rooms';
/** Bounded read-only SSE backed by durable SQL revisions/events, not process memory. */
export async function squadStream(request: Request, id: string): Promise<Response> {
  assertSandboxRequest(request);
  const owner = request.headers.has('authorization') ? await sandboxActor(request) : undefined;
  const initial = await readSquadRoom(request, id, owner), encoder = new TextEncoder();
  let closed = false, busy = false, previous = '', timer: ReturnType<typeof setInterval> | undefined, end: ReturnType<typeof setTimeout> | undefined;
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      close = () => { if (closed) return; closed = true; clearInterval(timer); clearTimeout(end); request.signal.removeEventListener('abort', close); try { controller.close(); } catch { /* canceled */ } };
      const send = (room: typeof initial) => {
        const fingerprint = `${room.version}:${Math.floor(Date.now() / 15000)}`;
        if (previous === fingerprint || closed) return;
        previous = fingerprint;
        controller.enqueue(encoder.encode(`id: ${room.streamCursor}\nevent: room\ndata: ${JSON.stringify(room)}\n\n`));
      };
      send(initial);
      timer = setInterval(() => {
        if (busy || closed) return; busy = true;
        void readSquadRoom(request, id, owner).then(send).catch(() => close()).finally(() => { busy = false; });
      }, 1000);
      end = setTimeout(close, 60000);
      request.signal.addEventListener('abort', close, { once: true });
      if (request.signal.aborted) close();
    },
    cancel() { close(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
