import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { squadRoomSchema, type SquadRoom } from '@gambo/core/squads';
import { useSandbox } from '../../sandbox/SandboxProvider';
export function useSquadRoom(id: string) {
  const sandbox = useSandbox(), adapter = useRef(sandbox);
  useLayoutEffect(() => { adapter.current = sandbox; });
  const scope = `${id}:${sandbox.account?.owner ?? 'guest'}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; room: SquadRoom } | null>(null), [status, setStatus] = useState('Connecting'), [error, setError] = useState('');
  const scopeRef = useRef(scope); useLayoutEffect(() => { scopeRef.current = scope; });
  const refresh = useCallback(async () => {
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid room link.');
    const value = await adapter.current.request<{ room: unknown }>(`rooms/${id}`);
    if (scopeRef.current === scope) { setSnapshot({ scope, room: squadRoomSchema.parse(value.room) }); setError(''); }
  }, [id, scope]);
  useFocusEffect(useCallback(() => {
    if (!sandbox.enabled || !sandbox.ready || !/^[\da-f-]{36}$/i.test(id)) return;
    const abort = new AbortController();
    const wait = (ms: number) => new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms); abort.signal.addEventListener('abort', done, { once: true });
      if (abort.signal.aborted) done();
    });
    const receive = (room: SquadRoom) => { if (!abort.signal.aborted && scopeRef.current === scope) { setSnapshot({ scope, room }); setStatus(Platform.OS === 'web' ? 'Live' : 'Live · polling'); setError(''); } };
    void (async () => {
      while (!abort.signal.aborted) {
        try {
          if (Platform.OS === 'web') await adapter.current.streamRoom(id, abort.signal, receive);
          else { const value = await adapter.current.request<{ room: unknown }>(`rooms/${id}`, undefined, abort.signal); receive(squadRoomSchema.parse(value.room)); await wait(1500); }
        } catch (cause) { if (!abort.signal.aborted) { setStatus('Reconnecting'); setError(cause instanceof Error ? cause.message : 'Room connection unavailable.'); } }
        if (Platform.OS === 'web') await wait(1500);
        else if (!abort.signal.aborted) await wait(250);
      }
    })();
    return () => abort.abort();
  }, [id, scope, sandbox.enabled, sandbox.ready]));
  return { room: snapshot?.scope === scope ? snapshot.room : null, status, error, refresh };
}
