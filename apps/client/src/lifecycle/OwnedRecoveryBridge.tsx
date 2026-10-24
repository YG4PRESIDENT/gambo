import { useLayoutEffect, useMemo, useRef } from 'react';
import { apiV1Request } from '../api';
import { clearQuote, useSlip } from '../state/slip';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { useForegroundRecovery } from './RecoveryProvider';

/** One stable owner-scoped read port, not one per quote. Registration and resume
 * invalidate review; neither refresh nor a successful read renews spending consent.
 */
export function OwnedRecoveryBridge() {
  const wallet = useGamboWallet();
  const slip = useSlip();
  const key = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`;
  const latest = useRef({ wallet, key });
  useLayoutEffect(() => { latest.current = { wallet, key }; });
  const challengeId = slip.pending?.challengeId;
  const port = useMemo(() => ({
    invalidateReview: clearQuote,
    async refreshOwnedStatus(signal: AbortSignal) {
      const token = await latest.current.wallet.getAccessToken();
      if (signal.aborted || latest.current.key !== key) throw new Error('Recovery scope changed.');
      if (!token) throw new Error('Sign in again to read owned status.');
      if (challengeId) {
        // Unknown/absent/awaiting-signature results never erase the durable marker.
        await apiV1Request(`/api/v1/operations/${challengeId}`, { token, signal });
      } else {
        await apiV1Request('/api/v1/wallet', { token, signal });
      }
      if (signal.aborted || latest.current.key !== key) throw new Error('Recovery scope changed.');
    },
  }), [key, challengeId]);
  useForegroundRecovery(port);
  return null;
}
