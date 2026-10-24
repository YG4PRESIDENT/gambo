import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { WalletAdapter } from '../../wallet/context';
import { apiV1Request } from '../../api';
import { clearQuote } from '../../state/slip';

let observedSession: string | null = null;
/** Bootstrap response is deliberately opaque here: no undocumented balance/wallet fields. */
export function useAccountBootstrap(wallet: WalletAdapter) {
  const key = wallet.authenticated ? `${wallet.userId ?? 'initializing'}:${wallet.address?.toLowerCase() ?? 'no-signer'}` : 'guest';
  const current = useRef(key);
  useLayoutEffect(() => { current.current = key; }, [key]);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; state: 'loading' | 'ready' | 'error'; message: string } | null>(null);
  useEffect(() => {
    if (observedSession !== key) { clearQuote(); observedSession = key; }
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') clearQuote(); });
    return () => subscription.remove();
  }, [key]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    // DID bootstrap/read access must not depend on a recovered signer or venue readiness.
    if (!wallet.authenticated) return;
    // This loading state belongs to the new verified identity, not the prior account.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResult({ key, state: 'loading', message: '' });
    void (async () => {
      try {
        const token = await wallet.getAccessToken();
        if (!token) throw new Error('Sign in again to verify your account.');
        await apiV1Request<unknown>('/api/v1/account/bootstrap', { token, body: {}, signal: controller.signal });
        if (active && current.current === key) setResult({ key, state: 'ready', message: 'Account verified by the server. Funding and trading have separate provider checks.' });
      } catch (error) {
        if (active && current.current === key) setResult({ key, state: 'error', message: error instanceof Error ? error.message : 'Account verification unavailable.' });
      }
    })();
    return () => { active = false; controller.abort(); };
    // SDK adapter function identities may change on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wallet.ready, wallet.authenticated, attempt]);
  return { key, current, state: result?.key === key ? result.state : wallet.authenticated ? 'loading' as const : 'guest' as const,
    message: result?.key === key ? result.message : '', retry: () => retry((value) => value + 1) };
}
