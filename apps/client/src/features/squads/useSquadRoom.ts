import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { squadRoomSchema, type SquadRoom } from '@gambo/core/squads';
import { useSquadClient } from './useSquadClient';
export function useSquadRoom(id: string) {
  const client = useSquadClient(), adapter = useRef(client);
  useLayoutEffect(() => { adapter.current = client; });
  const scope = `${id}:${client.scope}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; room: SquadRoom } | null>(null), [status, setStatus] = useState('Connecting'), [error, setError] = useState('');
  const scopeRef = useRef(scope); useLayoutEffect(() => { scopeRef.current = scope; });
  const refresh = useCallback(async () => {
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid room link.');
    const value = await adapter.current.request<{ room: unknown }>(`rooms/${id}`);
    if (scopeRef.current === scope) { setSnapshot({ scope, room: squadRoomSchema.parse(value.room) }); setError(''); }
  }, [id, scope]);
  const member = snapshot?.scope === scope && !!snapshot.room.me;
  useFocusEffect(useCallback(() => {
    if (!client.ready || !/^[\da-f-]{36}$/i.test(id)) return;
    const abort = new AbortController(); let cleanup = () => {};
    const wait = () => new Promise<void>((resolve) => { const done = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', done); resolve(); }; const timer = setTimeout(done, 1500); abort.signal.addEventListener('abort', done, { once: true }); if (abort.signal.aborted) done(); });
    const receive = (room: SquadRoom) => { if (!abort.signal.aborted && scopeRef.current === scope) { setSnapshot({ scope, room }); setStatus('Live · SSE'); setError(''); } };
    if (member) void adapter.current.subscribe(id, abort.signal, () => { void refresh().catch(() => undefined); }).then((close) => { if (abort.signal.aborted) close(); else cleanup = close; }).catch(() => { /* Node SSE remains authoritative if hosted Broadcast is unavailable. */ });
    void (async () => {
      while (!abort.signal.aborted) {
        try { await adapter.current.stream(id, abort.signal, receive); }
        catch (cause) { if (!abort.signal.aborted) { setStatus('Reconnecting'); setError(cause instanceof Error ? cause.message : 'Room stream unavailable.'); } }
        await wait();
      }
    })();
    return () => { abort.abort(); cleanup(); };
  }, [id, scope, client.ready, member, refresh]));
  return { room: snapshot?.scope === scope ? snapshot.room : null, status, error, refresh };
}
