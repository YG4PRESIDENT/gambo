import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Button, ScrollView, Text, View } from 'react-native';
import { Link, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PortfolioView } from '@gambo/core/portfolio';
import type { RedemptionHistory } from '@gambo/core/redemption';
import { formatUnits } from '@gambo/core/money';
import { apiV1Request } from '../api';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { useSandbox } from '../sandbox/SandboxProvider';
import { SandboxBetsScreen } from '../sandbox/SandboxBetsScreen';

export default function BetsScreen() { return useSandbox().enabled ? <SandboxBetsScreen /> : <LiveBetsScreen />; }
function LiveBetsScreen() {
  const wallet = useGamboWallet();
  const adapter = useRef(wallet);
  useLayoutEffect(() => { adapter.current = wallet; });
  const sessionKey = `${wallet.authenticated}:${wallet.userId ?? ''}:${wallet.address ?? ''}`;
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ sessionKey: string; view: PortfolioView; redemptions: RedemptionHistory | null; redemptionError?: string } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setResult(null);
      if (state === 'active') setRefresh((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    let active = true;
    setResult(null); setError('');
    if (!adapter.current.authenticated || !adapter.current.ready) { setLoading(false); return () => controller.abort(); }
    setLoading(true);
    void (async () => {
      try {
        const token = await adapter.current.getAccessToken();
        if (!active) return;
        if (!token) throw new Error('Sign in again to read your own bets.');
        const view = await apiV1Request<PortfolioView>('/api/v1/portfolio?refresh=true', { token, signal: controller.signal });
        if (active) setResult({ sessionKey, view, redemptions: null });
        if (active && view.snapshot) {
          try {
            const redemptions = await apiV1Request<RedemptionHistory>('/api/v1/redemptions', { token, signal: controller.signal });
            if (active) setResult({ sessionKey, view, redemptions });
          } catch {
            if (active) setResult({ sessionKey, view, redemptions: null, redemptionError: 'Redemption history is unavailable; no collection or payout is implied.' });
          }
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Your bets could not be loaded. This is not a zero balance.');
      } finally { if (active) setLoading(false); }
    })();
    // Blur/sign-out prevents an old owner response remaining on screen.
    return () => { active = false; controller.abort(); };
    // Readiness/manual refresh deliberately rerun the owner-scoped read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, wallet.ready, refresh]));
  const view = wallet.authenticated && result?.sessionKey === sessionKey ? result.view : null;
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f6f7f9' }}>
    <ScrollView contentContainerStyle={{ padding: 24, gap: 18 }}>
      <Link href="/" dismissTo>Back to Create</Link>
      <Text accessibilityRole="header" style={{ fontSize: 30, fontWeight: '700' }}>My Bets</Text>
      <Text>Your picks. Your positions.</Text>
      {!wallet.authenticated ? <View style={{ gap: 12 }}>
        <Text>{wallet.configured ? 'Sign in to see your actual orders and owned positions.' : 'Account services are not configured. No account, wallet or positions are assumed to exist.'}</Text>
        <Link href="/account">Go to Account</Link>
      </View> : <>
        <Button title={loading ? 'Refreshing…' : 'Refresh owned bets'} disabled={loading || !wallet.ready} onPress={() => setRefresh((value) => value + 1)} />
        {loading ? <ActivityIndicator accessibilityLabel="Loading your owned bets" /> : null}
        {error ? <Text accessibilityRole="alert">{error}</Text> : null}
        {view ? <>
          <Text style={{ fontWeight: '700' }}>Read status: {view.state.replaceAll('_', ' ')}</Text>
          <Text>{view.message}</Text>
          {view.state === 'setup_required' ? <Link href="/account">Finish personal wallet setup</Link> : null}
          {view.pending.length ? <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600' }}>Pending reconciliation</Text>
            {view.pending.map((operation) => <View key={operation.id} style={{ padding: 14, backgroundColor: '#fff', gap: 6 }}>
              <Text selectable>Operation {operation.id}</Text>
              <Text>{operation.state === 'unknown' ? 'Outcome unknown — do not place another copy.' : `${operation.state} — not proof of a fill.`}</Text>
            </View>)}
            {view.pendingTruncated ? <Text>Only the latest 50 pending submissions are shown.</Text> : null}
          </View> : null}
          {view.snapshot ? <>
            <Text selectable>Wallet {view.snapshot.depositWallet}</Text>
            <Text>Observed {view.snapshot.observedAt}{!view.snapshot.complete ? ' · partial wallet read' : ''}</Text>
            {view.snapshot.positions.length === 0 ? <Text>{view.snapshot.complete ? 'No holdings in this reconciled snapshot.' : 'No holdings in this partial read. Other holdings may exist.'}</Text> : null}
            {view.snapshot.positions.map((position) => <View key={position.key} style={{ backgroundColor: '#fff', padding: 16, gap: 8, borderRadius: 12 }}>
              <Text style={{ fontWeight: '700', fontSize: 18 }}>{position.label}</Text>
              <Text>{position.mode === 'basket' ? 'Basket leg · settles independently' : position.mode === 'combo' ? 'True Combo position' : position.mode === 'single' ? 'Single position' : 'Unattributed wallet holding'}</Text>
              <Text>Owned: {formatUnits(BigInt(position.ownedUnits))} shares</Text>
              <Text>Unreserved at last reconciliation: {position.availableUnits === null ? 'not reconciled' : `${formatUnits(BigInt(position.availableUnits))} shares`}</Text>
              <Text>Remaining cost basis: {position.costBasisUnits === null ? 'unknown' : `$${formatUnits(BigInt(position.costBasisUnits))}`}</Text>
              <Text>Indicative value: {position.indicativeValueUnits === null ? 'unavailable' : `$${formatUnits(BigInt(position.indicativeValueUnits))} estimate`}</Text>
              <Text>Venue resolution: {position.resolution.state}. Final score alone does not settle this contract.</Text>
              {position.resolution.state !== 'resolved' && BigInt(position.ownedUnits) > 0n ? <Link href={{ pathname: '/position', params: { action: 'sell', positionKey: position.key, sizeUnits: position.availableUnits ?? position.ownedUnits } }}>Request fresh cash-out terms</Link> : <Text>Cash-out requires fresh unreserved owned units.</Text>}
              <Text>{position.asset.kind === 'combo' ? 'Requires an available SELL RFQ with actual net proceeds.' : 'Requires fresh owned units and executable bid liquidity. Basket legs sell independently.'}</Text>
              {position.resolution.state === 'resolved' ? <><Link href={{ pathname: '/position', params: position.asset.kind === 'clob' ? { action: 'redeem', conditionId: position.asset.conditionId } : { action: 'redeem', positionId: position.asset.positionId } }}>Request exact redemption review</Link><Text>Only supported amount-bounded redemption is executable. Resolution alone is not a payout.</Text></> : null}
            </View>)}
          </> : null}
          {result?.redemptionError ? <Text>{result.redemptionError}</Text> : null}
          {result?.redemptions ? <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600' }}>Venue collections</Text>
            <Text>{result.redemptions.message}</Text>
            {result.redemptions.receipts.length === 0 ? <Text>No confirmed redemption receipts recorded. This does not prove that no external redemption occurred.</Text> : null}
            {result.redemptions.receipts.map((receipt) => <View key={`${receipt.transactionHash}:${receipt.logIndex}`} style={{ padding: 14, backgroundColor: '#fff', gap: 6 }}>
              <Text>Confirmed collateral receipt: {receipt.receivedUnits} base units of asset</Text>
              <Text selectable>{receipt.collateralAsset}</Text>
              <Text selectable>Transaction {receipt.transactionHash} · event {receipt.logIndex}</Text>
              <Text>One wallet receipt, not separate credit to every take. Not a bank/card payout.</Text>
            </View>)}
            {result.redemptions.receiptsTruncated ? <Text>Only the latest 100 receipts are shown.</Text> : null}
          </View> : null}
        </> : null}
      </>}
      <Link href="/account">Account and money route status</Link>
    </ScrollView>
  </SafeAreaView>;
}
