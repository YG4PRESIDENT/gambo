import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Link } from 'expo-router';
import { sellOperationViewSchema } from '@gambo/core/sell-signing';
import { walletActionViewSchema } from '@gambo/core/wallet-actions';
import { apiV1Request } from '../api';
import { hydrateFinancialReference, useFinancialReference } from '../state/financial';
import { useWalletAdapter } from '../wallet/context';
import { useForegroundRecovery } from './RecoveryProvider';

/** Foregrounding reads the original journal only. Never prepares, signs, posts,
 * credits funds, forgets uncertainty, or requests a replacement nonce. */
export function FinancialRecoveryBridge() {
  const wallet = useWalletAdapter(), adapter = useRef(wallet);
  const reference = useFinancialReference();
  const [status, setStatus] = useState<{ scope: string; id: string; state: string } | null>(null);
  const scope = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`, current = useRef(scope);
  useLayoutEffect(() => { adapter.current = wallet; current.current = scope; });
  useEffect(() => { void hydrateFinancialReference(); }, []);
  const marker = reference.marker;
  const belongs = !!marker && wallet.authenticated && marker.ownerDid === wallet.userId;
  const port = useMemo(() => !marker || !belongs ? null : {
    invalidateReview() { setStatus(null); },
    async refreshOwnedStatus(signal: AbortSignal) {
      const key = current.current, token = await adapter.current.getAccessToken();
      if (!token || signal.aborted || current.current !== key) throw new Error('Original account status is unavailable.');
      const raw = await apiV1Request<unknown>(`/api/v1/${marker.kind === 'sell' ? 'exits' : 'wallet/actions'}?operationId=${encodeURIComponent(marker.operationId)}`, { token, signal });
      const view = marker.kind === 'sell' ? sellOperationViewSchema.parse(raw) : walletActionViewSchema.parse(raw);
      if (view.id !== marker.operationId || view.ownerId !== marker.ownerId || view.walletId !== marker.walletId) throw new Error('Original money operation mismatch.');
      if (!signal.aborted && current.current === key) setStatus({ scope: key, id: marker.operationId, state: view.state });
    },
    // Reference phase changes do not create a new recovery resource.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, belongs, marker?.operationId, marker?.kind]);
  useForegroundRecovery(port);
  if (!reference.ready && reference.error) return <Text accessibilityRole="alert">{reference.error}</Text>;
  if (!marker) return null;
  const visible = belongs && status?.scope === scope && status.id === marker.operationId ? status : null;
  return <View style={{ padding: 12, gap: 6, backgroundColor: '#fff0d2' }}>
    <Text accessibilityRole="alert">{visible ? `Original wallet operation: ${visible.state.replaceAll('_', ' ')}.` : 'An original wallet operation is saved for its personal account.'} It cannot be reset or automatically repeated.</Text>
    <Link href="/money">Review original wallet operation</Link>
  </View>;
}
