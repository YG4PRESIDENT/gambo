import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Button, ScrollView, Text, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { moneyOperationSchema, moneyPlanSchema, UNCONFIGURED_MONEY_READINESS, type MoneyStatus } from '@gambo/core/funding';
import { apiV1Request } from '../api';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { MoneyPanel } from '../features/money/MoneyPanel';
import { FinancialActionPanel } from '../features/money/FinancialActionPanel';
import { useSandbox } from '../sandbox/SandboxProvider';
import { SandboxAccountScreen } from '../sandbox/SandboxAccountScreen';
import { FundingPanel } from '../features/money/FundingPanel';
import { POLYGON_NATIVE_USDC } from '@gambo/core/collateral-wrap';
import { POLYGON_USDCE } from '@gambo/core/collateral-offramp';
import { useFinancialReference } from '../state/financial';

export default function MoneyScreen() { return useSandbox().enabled ? <SandboxAccountScreen /> : <LiveMoneyScreen />; }
function LiveMoneyScreen() {
  const wallet = useGamboWallet(), originalFinancial=useFinancialReference();
  const [conversionSource,setConversionSource]=useState<string|null>(null);
  const adapter = useRef(wallet);
  useLayoutEffect(() => { adapter.current = wallet; });
  const sessionKey = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`;
  const params = useLocalSearchParams<{ kind?: string; planId?: string; operationId?: string }>();
  const [status, setStatus] = useState<MoneyStatus | null>(null);
  const [statusOwner, setStatusOwner] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((v) => v + 1), []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setStatus(null);
      if (state === 'active') setRefreshKey((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // Never show prior-account or prior-plan data while a new read is pending.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus(null); setError(''); setLoading(false);
    if (!wallet.authenticated) return () => controller.abort();
    setLoading(true);
    void (async () => {
      try {
        const token = await adapter.current.getAccessToken();
        if (controller.signal.aborted) return;
        if (!token) throw new Error('Sign in to check your own money status.');
        const query = new URLSearchParams();
        if (typeof params.planId === 'string') query.set('planId', params.planId);
        if (typeof params.operationId === 'string') query.set('operationId', params.operationId);
        const path = params.kind === 'withdrawal' ? '/api/v1/withdrawals' : '/api/v1/funding';
        const response = await apiV1Request<MoneyStatus>(`${path}${query.size ? `?${query}` : ''}`, { token, signal: controller.signal });
        if (!controller.signal.aborted) { setStatusOwner(sessionKey); setStatus({
          // No response flag can enable actions until reviewed adapters are wired.
          readiness: UNCONFIGURED_MONEY_READINESS,
          plan: response.plan ? moneyPlanSchema.parse(response.plan) : null,
          operation: response.operation ? moneyOperationSchema.parse(response.operation) : null,
        }); }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Money status is unavailable.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [sessionKey, wallet.authenticated, params.kind, params.planId, params.operationId, refreshKey]);
  return <SafeAreaView style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={{ padding: 24, gap: 20 }}>
      <Link href="/account">Back to account</Link>
      {!wallet.authenticated ? <Text>Sign in from Account to read your personal money status. No financial action runs on opening this page.</Text> : null}
      <MoneyPanel status={wallet.authenticated && statusOwner === sessionKey ? status : null} loading={loading} error={error}
        onRefresh={wallet.authenticated ? refresh : undefined} />
      <FundingPanel />
      <View style={{gap:10}}><Text>Funding is not a wager. Separately review conversion only after source funds arrive.</Text>
        <Button title="Convert received native USDC to pUSD" disabled={!originalFinancial.ready||!!originalFinancial.marker} onPress={()=>setConversionSource(POLYGON_NATIVE_USDC)}/>
        <Button title="Convert received USDC.e to pUSD" disabled={!originalFinancial.ready||!!originalFinancial.marker} onPress={()=>setConversionSource(POLYGON_USDCE)}/>
        {conversionSource?<Button title="Return to withdrawal" disabled={!!originalFinancial.marker} onPress={()=>setConversionSource(null)}/>:null}
      </View>
      <FinancialActionPanel action={conversionSource?{kind:'wrap',sourceAsset:conversionSource}:undefined} />
    </ScrollView>
  </SafeAreaView>;
}
