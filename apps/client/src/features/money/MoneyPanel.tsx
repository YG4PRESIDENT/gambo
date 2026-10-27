import { useState } from 'react';
import { Button, Pressable, Text, View } from 'react-native';
import type { MoneyStatus } from '@gambo/core/funding';
import { assetAmount as amount } from '../../presentation/money';
export function MoneyPanel({ status, loading = false, error, onRefresh }: {
  status: MoneyStatus | null; loading?: boolean; error?: string; onRefresh?: () => void;
}) {
  const [details, setDetails] = useState(false);
  const plan = status?.plan;
  return <View style={{ gap: 16 }}>
    <Text accessibilityRole="header" style={{ fontSize: 27, fontWeight: '800', color: '#173c2e' }}>Your money.</Text>
    {error ? <Text accessibilityRole="alert">{error.replace(/\bpUSD\b/g, 'dollars')}</Text> : null}
    {onRefresh ? <Button title={loading ? 'Refreshing…' : 'Refresh balance'} disabled={loading} onPress={onRefresh} /> : null}
    {plan ? <View style={{ gap: 12, padding: 18, borderWidth: 1, borderColor: '#dfe8da', borderRadius: 16 }}>
      <Text style={{ fontWeight: '700' }}>{plan.kind === 'funding' ? 'Add funds' : 'Withdrawal'} · {amount(plan.maxDebitUnits, plan.debitAsset)}</Text>
      {plan.legs.map((leg) => <View key={leg.id} style={{ gap: 7 }}><Text>{leg.provider} · minimum delivery {amount(leg.minimumReceiveUnits, leg.outputAsset)}</Text>
        {leg.fees.map((fee, index) => <Text key={index}>{fee.label}: {amount(fee.units, fee.asset)}</Text>)}
        <Text>{status?.operation?.legs.find((item) => item.legId === leg.id)?.state.replaceAll('_', ' ') ?? 'Ready for review'}</Text>
      </View>)}
    </View> : null}
    <Pressable accessibilityRole="button" aria-expanded={details} accessibilityState={{ expanded: details }} onPress={() => setDetails(!details)}><Text style={{ color: '#6a8260', fontSize: 12 }}>Account details {details ? '−' : '+'}</Text></Pressable>
    {details ? <Text style={{ fontSize: 12, color: '#7e8a75' }}>{status?.readiness.blockers.map((text) => text.replace(/\bpUSD\b/g, 'dollars')).join('\n') ?? 'Connect your account to view available payment routes.'}</Text> : null}
  </View>;
}
