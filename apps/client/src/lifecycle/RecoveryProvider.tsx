import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { useWalletAdapter } from '../wallet/context';
import { createRecoveryController, type RecoveryPort, type RecoveryState } from './recovery';

type RecoveryContextValue = { state: RecoveryState; controller: ReturnType<typeof createRecoveryController>; authenticated: boolean };
const RecoveryContext = createContext<RecoveryContextValue | null>(null);
export function RecoveryProvider({ children }: { children: ReactNode }) {
  const wallet = useWalletAdapter();
  const [state, setState] = useState<RecoveryState>('idle');
  // Ownership change discards the old scope and aborts its in-flight reads.
  // The controller is an identity-scoped resource, not a memoized pure calculation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const controller = useMemo(() => createRecoveryController(setState), [wallet.authenticated, wallet.userId, wallet.address]);
  useEffect(() => {
    let foreground = AppState.currentState === 'active';
    let online = Platform.OS !== 'web' || globalThis.navigator?.onLine !== false;
    const sync = () => controller.setActive(foreground && online);
    const subscription = AppState.addEventListener('change', (value) => { foreground = value === 'active'; sync(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', () => { foreground = false; sync(); }) : null;
    const focus = Platform.OS === 'android' ? AppState.addEventListener('focus', () => { foreground = AppState.currentState === 'active'; sync(); }) : null;
    const becameOnline = () => { online = true; sync(); };
    const becameOffline = () => { online = false; sync(); };
    if (Platform.OS === 'web') {
      globalThis.addEventListener('online', becameOnline);
      globalThis.addEventListener('offline', becameOffline);
    }
    sync();
    return () => {
      subscription.remove();
      blur?.remove();
      focus?.remove();
      if (Platform.OS === 'web') {
        globalThis.removeEventListener('online', becameOnline);
        globalThis.removeEventListener('offline', becameOffline);
      }
      controller.setActive(false);
    };
  }, [controller]);
  return <RecoveryContext.Provider value={{ state, controller, authenticated: wallet.authenticated }}>
    <View style={{ flex: 1 }}>
      {children}
      {state !== 'idle' && state !== 'current' ? <View style={{ padding: 12, backgroundColor: '#fff3cd', gap: 8 }}>
        <Text accessibilityRole="alert">{state === 'refreshing' ? 'Refreshing owned status and review terms…' : 'Status or quote is stale/offline. Do not place another copy of an uncertain operation. Refresh before reviewing again.'}</Text>
        {state !== 'refreshing' ? <Pressable accessibilityRole="button" onPress={() => { void controller.retry(); }}><Text>Refresh status</Text></Pressable> : null}
      </View> : null}
    </View>
  </RecoveryContext.Provider>;
}
/** Memoize the port. All callbacks must be owner-scoped reads, respect abort signals,
 * and never sign/place/accept/replay. Quote refresh is not renewed spending consent.
 * Register from operation/review screens and make stale review non-executable.
 */
export function useForegroundRecovery(port: RecoveryPort | null): RecoveryState {
  const context = useContext(RecoveryContext);
  if (!context) throw new Error('RecoveryProvider is required.');
  const { controller, authenticated, state } = context;
  useEffect(() => {
    if (!authenticated || !port) return;
    return controller.register(port);
  }, [controller, authenticated, port]);
  return state;
}
