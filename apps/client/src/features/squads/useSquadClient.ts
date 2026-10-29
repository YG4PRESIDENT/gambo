import { useLayoutEffect, useRef } from 'react';
import { createClient } from '@supabase/supabase-js';
import { squadRoomSchema, type SquadRoom } from '@gambo/core/squads';
import { apiBase, apiV1Request } from '../../api';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { streamFetch } from './stream';
export function useSquadClient() {
  const sandbox = useSandbox(), wallet = useGamboWallet(), scope = sandbox.enabled ? `sandbox:${sandbox.account?.owner ?? 'guest'}` : `live:${wallet.userId ?? 'guest'}`;
  const current = useRef({ sandbox, wallet, scope }); useLayoutEffect(() => { current.current = { sandbox, wallet, scope }; });
  const assertScope = () => { if (current.current.scope !== scope) throw new Error('Original room account changed.'); };
  async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    assertScope(); const original = current.current;
    const result = original.sandbox.enabled ? await original.sandbox.request<T>(path, body, signal)
      : await apiV1Request<T>(`/api/v1/squads/${path}`, { token: await original.wallet.getAccessToken(), body, signal });
    assertScope(); return result;
  }
  async function stream(id: string, signal: AbortSignal, onRoom: (room: SquadRoom) => void) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid room ID.');
    assertScope(); const original = current.current;
    if (original.sandbox.enabled) return original.sandbox.streamRoom(id, signal, onRoom);
    const token = await original.wallet.getAccessToken(); assertScope();
    const response = await streamFetch(`${apiBase()}/api/v1/squads/rooms/${id}/stream`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, redirect: 'error', signal });
    if (!response.ok || !response.body) throw new Error('Room stream unavailable.');
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read(); if (done) break; assertScope(); buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 1000000) throw new Error('Room stream exceeds bounds.');
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) { const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2); const line = frame.split('\n').find((v) => v.startsWith('data: '));
          if (line && !signal.aborted) { assertScope(); onRoom(squadRoomSchema.parse(JSON.parse(line.slice(6)))); } }
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  async function subscribe(id: string, signal: AbortSignal, invalidate: () => void) {
    if (sandbox.enabled || !wallet.authenticated) return () => {};
    type Credentials = { url: string; publicKey: string; token: string; topic: string; expiresAt: string };
    const credentials = await request<Credentials>(`rooms/${id}/realtime`, undefined, signal); assertScope();
    const db = createClient(credentials.url, credentials.publicKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, accessToken: async () => credentials.token });
    await db.realtime.setAuth(credentials.token);
    const channel = db.channel(credentials.topic, { config: { private: true } }).on('broadcast', { event: 'changed' }, () => { if (!signal.aborted && current.current.scope === scope) invalidate(); }).subscribe();
    const renewal = setInterval(() => { void request<Credentials>(`rooms/${id}/realtime`, undefined, signal).then(async (next) => { assertScope(); credentials.token = next.token; await db.realtime.setAuth(next.token); }).catch(() => { void db.removeChannel(channel); }); }, 45000);
    const close = () => { clearInterval(renewal); void db.removeChannel(channel); signal.removeEventListener('abort', close); };
    signal.addEventListener('abort', close, { once: true }); if (signal.aborted) close(); return close;
  }
  return { scope, ready: sandbox.enabled ? sandbox.ready : !wallet.configured || wallet.ready, enabled: true, authenticated: sandbox.enabled ? sandbox.authenticated : wallet.authenticated,
    login: () => sandbox.enabled ? sandbox.openLogin() : wallet.login(), request, stream, subscribe };
}
