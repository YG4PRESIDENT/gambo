import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Modal, Pressable, Text, View } from 'react-native';
import { hashMessage } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sandboxAccountSchema, sandboxQuoteSchema, sandboxReceiptSchema, type SandboxAccount, type SandboxQuote, type SandboxQuoteRequest, type SandboxReceipt } from '@gambo/core/sandbox';
import { apiBase, apiV1Request } from '../api';
import { z } from '@gambo/core/validation';
import { clientSandboxMode } from '@gambo/core/execution-env';
import { squadRoomSchema, type SquadRoom } from '@gambo/core/squads';
import { ActionButton } from '../components/ActionButton';
import { readSandboxStorage, writeSandboxStorage } from '../storage/sandbox';
import { streamFetch } from '../features/squads/stream';

const localSessionSchema = z.object({ privateKey: z.string().regex(/^0x[0-9a-f]{64}$/i).transform((v) => v as `0x${string}`).optional(),
  token: z.string().min(1).max(8192).optional(), source: z.enum(['live', 'practice']).optional(),
  pending: z.object({ id: z.uuid(), phase: z.enum(['signing', 'submitting']) }).strict().nullable().optional(),
  pendingAnalysis: z.object({ id: z.uuid(), fingerprint: z.string().regex(/^0x[0-9a-f]{64}$/) }).strict().nullable().optional(),
}).strict();
type LocalSession = z.infer<typeof localSessionSchema>;
type ContextValue = { enabled: boolean; ready: boolean; authenticated: boolean; account: SandboxAccount | null; pending: LocalSession['pending'];
  source: 'live' | 'practice'; setSource(source: 'live' | 'practice'): void; openLogin(): void; connectPractice(): Promise<void>; signOut(): Promise<void>; refresh(): Promise<void>;
  quote(request: SandboxQuoteRequest): Promise<{ quote: SandboxQuote; matchesPreview: boolean }>; execute(quote: SandboxQuote, options?: { simulateLostAcknowledgement: true }): Promise<SandboxReceipt>;
  cancelPending(): Promise<void>; request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T>;
  streamRoom(id: string, signal: AbortSignal, onRoom: (room: SquadRoom) => void): Promise<void>; error: string };
const enabled = clientSandboxMode(process.env.EXPO_PUBLIC_EXECUTION_ENV, process.env.EXPO_PUBLIC_SANDBOX_EXECUTION_MODE);
const unavailable = async (): Promise<never> => { throw new Error('The sandbox is not active.'); };
const Context = createContext<ContextValue>({ enabled, ready: false, authenticated: false, account: null, pending: null, source: 'live', setSource() {}, openLogin() {}, connectPractice: unavailable, signOut: unavailable, refresh: unavailable, quote: unavailable, execute: unavailable, cancelPending: unavailable, request: unavailable, streamRoom: unavailable, error: '' });
export const useSandbox = () => useContext(Context);
export function SandboxProvider({ children }: { children: ReactNode }) {
  const session = useRef<LocalSession>({});
  const [ready, setReady] = useState(!enabled), [account, setAccount] = useState<SandboxAccount | null>(null);
  const [source, changeSource] = useState<'live' | 'practice'>('live');
  const [pending, setPending] = useState<LocalSession['pending']>(null);
  const [loginVisible, setLoginVisible] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const executing = useRef(false), storageWrites = useRef(Promise.resolve());
  const save = useCallback((patch: Partial<LocalSession>) => {
    session.current = { ...session.current, ...patch };
    const bytes = JSON.stringify(session.current);
    const next = storageWrites.current.catch(() => undefined).then(() => writeSandboxStorage(bytes));
    storageWrites.current = next; return next;
  }, []);
  const refresh = useCallback(async () => {
    const token = session.current.token;
    if (!token) return;
    const value = await apiV1Request<{ account: unknown }>('/api/v1/sandbox/state', { token });
    if (session.current.token !== token) return;
    const next = sandboxAccountSchema.parse(value.account);
    if (!session.current.privateKey || privateKeyToAccount(session.current.privateKey).address.toLowerCase() !== next.owner.toLowerCase()) throw new Error('Original practice account changed.');
    setAccount(next);
    if (session.current.pendingAnalysis && next.fuelActions.some((action) => action.id === session.current.pendingAnalysis!.id)) await save({ pendingAnalysis: null });
    const original = session.current.pending;
    if (original && next.receipts.some((receipt) => receipt.id === original.id)) { await save({ pending: null }); setPending(null); }
  }, [save]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      try {
        await apiV1Request('/api/v1/sandbox/config');
        const bytes = await readSandboxStorage();
        const stored = bytes ? localSessionSchema.parse(JSON.parse(bytes)) : {};
        session.current = stored;
        if (active) { changeSource(stored.source === 'practice' ? 'practice' : 'live'); setPending(stored.pending ?? null); }
        if (stored.token) { try { await refresh(); } catch { session.current.token = undefined; } }
        if (active) setReady(true);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : 'Restart the local sandbox.'); }
    })();
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh().catch(() => undefined); });
    return () => { active = false; listener.remove(); };
  }, [refresh]);
  async function signIn() {
    if (busy) return; setBusy(true); setError('');
    try {
      if (!session.current.privateKey) await save({ privateKey: generatePrivateKey() });
      const signer = privateKeyToAccount(session.current.privateKey!);
      const challenge = await apiV1Request<{ challenge: string; message: string }>('/api/v1/sandbox/challenge', { body: { address: signer.address } });
      const signature = await signer.signMessage({ message: challenge.message });
      const result = await apiV1Request<{ token: string; account: unknown }>('/api/v1/sandbox/login', { body: { challenge: challenge.challenge, signature } });
      const value = sandboxAccountSchema.parse(result.account);
      if (value.owner.toLowerCase() !== signer.address.toLowerCase()) throw new Error('Practice account changed.');
      await save({ token: result.token }); setAccount(value); setLoginVisible(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not sign in.'); }
    finally { setBusy(false); }
  }
  async function quote(request: SandboxQuoteRequest) {
    if (!session.current.token) throw new Error('Sign in to continue.');
    if (session.current.pending) throw new Error('Check your pending order first.');
    const value = await apiV1Request<{ quote: unknown; matchesPreview: boolean }>('/api/v1/sandbox/quote', { token: session.current.token, body: request });
    return { quote: sandboxQuoteSchema.parse(value.quote), matchesPreview: value.matchesPreview };
  }
  async function execute(raw: SandboxQuote, options?: { simulateLostAcknowledgement: true }) {
    if (executing.current || session.current.pending) throw new Error('Check your original order first.');
    executing.current = true;
    const quote = sandboxQuoteSchema.parse(raw), token = session.current.token;
    try {
      if (!token || !session.current.privateKey) throw new Error('Sign in to continue.');
      const signer = privateKeyToAccount(session.current.privateKey);
      const { typedData, ...terms } = quote;
      if (typedData.message.operationId !== hashMessage(quote.id) || typedData.message.quoteHash !== hashMessage(JSON.stringify(terms))) throw new Error('Your review changed. Check the original order.');
      if (quote.owner.toLowerCase() !== signer.address.toLowerCase() || Date.parse(quote.expiresAt) <= Date.now()) throw new Error('Price updated. Review again.');
      await save({ pending: { id: quote.id, phase: 'signing' } }); setPending({ id: quote.id, phase: 'signing' });
      // Actual secp256k1 EIP-712 signature, isolated to the chain-31337 SandboxAction domain.
      const signature = await signer.signTypedData(quote.typedData as never);
      if (session.current.token !== token) throw new Error('Account changed. Check your original order.');
      await save({ pending: { id: quote.id, phase: 'submitting' } }); setPending({ id: quote.id, phase: 'submitting' });
      const result = await apiV1Request<{ account: unknown; receipt: unknown }>('/api/v1/sandbox/execute', { token, body: { quoteId: quote.id, signature } });
      if (__DEV__ && enabled && options?.simulateLostAcknowledgement) throw new Error('Simulated lost acknowledgement. The original reference is retained; refresh status, never buy again.');
      if (session.current.token !== token) throw new Error('Account changed.');
      const next = sandboxAccountSchema.parse(result.account), receipt = sandboxReceiptSchema.parse(result.receipt);
      if (next.owner.toLowerCase() !== quote.owner.toLowerCase() || receipt.id !== quote.id || !next.receipts.some((item) => item.id === receipt.id)) throw new Error('Check the original receipt.');
      setAccount(next); await save({ pending: null }); setPending(null); return receipt;
    } finally { executing.current = false; }
  }
  async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    if (!/^[a-zA-Z0-9/?=&%_.-]+$/.test(path) || path.includes('..')) throw new Error('Invalid sandbox action.');
    const token = session.current.token;
    if (path === 'fuel' && body && typeof body === 'object' && 'id' in body) {
      const { id, ...input } = body;
      const fingerprint = hashMessage(JSON.stringify(input)), original = session.current.pendingAnalysis;
      if (original && original.fingerprint !== fingerprint) throw new Error('Recover the original analysis before changing its inputs.');
      const operationId = original?.id ?? String(id);
      await save({ pendingAnalysis: { id: operationId, fingerprint } });
      body = { id: operationId, ...input };
    }
    const result = await apiV1Request<T>(`/api/v1/sandbox/${path}`, { token, ...(body === undefined ? {} : { body }), signal });
    if (session.current.token !== token) throw new Error('Your account changed. Refresh the original view.');
    if (result && typeof result === 'object' && 'account' in result) {
      const next = sandboxAccountSchema.parse(result.account);
      if (!session.current.privateKey || privateKeyToAccount(session.current.privateKey).address.toLowerCase() !== next.owner.toLowerCase()) throw new Error('Original account changed.');
      setAccount(next);
      if (path === 'fuel' && session.current.pendingAnalysis && next.fuelActions.some((a) => a.id === session.current.pendingAnalysis!.id)) await save({ pendingAnalysis: null });
    }
    return result;
  }
  async function streamRoom(id: string, signal: AbortSignal, onRoom: (room: SquadRoom) => void) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid room ID.');
    const token = session.current.token;
    const response = await streamFetch(`${apiBase()}/api/v1/sandbox/rooms/${id}/stream`, { redirect: 'error', signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok || !response.body) throw new Error('Room stream unavailable.');
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    try {
      while (!signal.aborted && session.current.token === token) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 1000000) throw new Error('Room stream exceeds safe bounds.');
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const data = frame.split('\n').find((line) => line.startsWith('data: '));
          if (data && !signal.aborted && session.current.token === token) onRoom(squadRoomSchema.parse(JSON.parse(data.slice(6))));
        }
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  async function cancelPending() {
    const original = session.current.pending, token = session.current.token;
    if (!original || !token || executing.current) return;
    await apiV1Request('/api/v1/sandbox/cancel', { token, body: { quoteId: original.id } });
    await refresh(); await save({ pending: null }); setPending(null);
  }
  const value: ContextValue = { enabled, ready, authenticated: !!account, account, pending, source, error,
    setSource(next) { changeSource(next); void save({ source: next }).catch(() => setError('Could not save market preference.')); },
    openLogin() { setError(''); setLoginVisible(true); }, async signOut() { if (session.current.pending) throw new Error('Check the pending order first.'); await save({ token: undefined }); setAccount(null); },
    async connectPractice() { if (!enabled || !__DEV__) throw new Error('Local Sandbox only.'); if (session.current.token) return; await signIn(); if (!session.current.token) throw new Error('Practice sign-in was not confirmed.'); },
    quote, execute, refresh, cancelPending, request, streamRoom };
  return <Context.Provider value={value}>{children}
    <Modal visible={enabled && loginVisible} transparent animationType="none" onRequestClose={() => { if (!busy) setLoginVisible(false); }}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#071b18aa', padding: 24 }}><View style={{ width: '100%', maxWidth: 420, padding: 28, gap: 18, borderRadius: 24, backgroundColor: '#fff' }}>
        <Text style={{ color: '#146c43', fontWeight: '800', fontSize: 12, letterSpacing: 2 }}>GAMBO / SANDBOX</Text>
        <Text style={{ fontSize: 29, fontWeight: '800', color: '#10291f' }}>Your take. Your game.</Text>
        <Text style={{ color: '#64706a', lineHeight: 23 }}>Start with $1,000 in practice funds. Play the complete flow with a local test account.</Text>
        <ActionButton title={busy ? 'Signing in…' : 'Continue in sandbox'} disabled={busy} onPress={() => void signIn()} />
        <Pressable accessibilityRole="button" disabled={busy} style={{ padding: 12, alignItems: 'center' }} onPress={() => setLoginVisible(false)}><Text>Keep browsing</Text></Pressable>
        {error ? <Text accessibilityRole="alert">{error}</Text> : null}
      </View></View>
    </Modal>
  </Context.Provider>;
}
