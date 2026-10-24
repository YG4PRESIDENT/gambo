import { Button, StyleSheet, Text, View } from 'react-native';
import { UNCONFIGURED_MONEY_READINESS, type MoneyAsset, type MoneyStatus } from '@gambo/core/funding';
import { formatUnits } from '@gambo/core/money';

function amount(units: string, asset: MoneyAsset): string {
  return `${formatUnits(BigInt(units), asset.decimals)} ${asset.kind === 'crypto' ? asset.symbol : asset.currency}`;
}
export function MoneyPanel({ status, loading = false, error, onRefresh }: {
  status: MoneyStatus | null; loading?: boolean; error?: string; onRefresh?: () => void;
}) {
  const readiness = status?.readiness ?? UNCONFIGURED_MONEY_READINESS;
  const plan = status?.plan;
  return <View style={styles.panel}>
    <Text accessibilityRole="header" style={styles.heading}>Money</Text>
    <Text>Spendable pUSD balance: not verified here.</Text>
    <Text>Deposits and withdrawals are not enabled. No money is moved by this screen.</Text>
    {readiness.blockers.map((blocker) => <Text key={blocker}>• {blocker}</Text>)}
    <Text accessibilityRole="button" accessibilityState={{ disabled: true }} style={styles.unavailable}>Add money — unavailable</Text>
    <Text accessibilityRole="button" accessibilityState={{ disabled: true }} style={styles.unavailable}>Transfer crypto — unavailable</Text>
    <Text accessibilityRole="button" accessibilityState={{ disabled: true }} style={styles.unavailable}>Bank/card payout — unavailable</Text>
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    {onRefresh ? <Button title={loading ? 'Checking status…' : 'Refresh verified account status'} disabled={loading} onPress={onRefresh} /> : null}
    {plan ? <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.heading}>{plan.kind === 'funding' ? 'Funding plan' : plan.kind === 'fiat_payout' ? 'Bank/card payout plan' : 'Crypto transfer plan'}</Text>
      <Text selectable>Plan {plan.id}</Text>
      <Text>Maximum debit: {amount(plan.maxDebitUnits, plan.debitAsset)}</Text>
      <Text>Terms expire: {plan.expiresAt}. Expired terms cannot start a payment.</Text>
      {plan.legs.map((leg) => {
        const state = status?.operation?.legs.find((l) => l.legId === leg.id);
        return <View key={leg.id} style={styles.leg}>
          <Text style={styles.label}>{leg.kind.replaceAll('_', ' ')} · {state?.state.replaceAll('_', ' ') ?? 'not started'}</Text>
          <Text>Provider: {leg.provider}</Text>
          <Text>Input: {amount(leg.inputUnits, leg.inputAsset)} · route minimum: {amount(leg.minimumInputUnits, leg.inputAsset)}</Text>
          <Text>Minimum delivery: {amount(leg.minimumReceiveUnits, leg.outputAsset)}</Text>
          <Text selectable>Recipient: {leg.destination.kind === 'wallet' ? leg.destination.address : leg.destination.label}</Text>
          {leg.outputAsset.kind === 'crypto' ? <Text selectable>Polygon 137 · asset contract {leg.outputAsset.contract}</Text> : null}
          {leg.fees.map((fee, index) => <Text key={index}>{fee.label}: {amount(fee.units, fee.asset)} ({fee.collection.replaceAll('_', ' ')})</Text>)}
          {leg.requirements.length ? <Text>Required by route: {leg.requirements.join(', ').replaceAll('_', ' ')}</Text> : null}
          {state?.state === 'unknown' ? <Text accessibilityRole="alert">Outcome unknown. Do not repeat the payment; reconcile the original reference.</Text> : null}
          {state?.receivedUnits && state.state === 'confirmed' ? <Text>Independently confirmed delivery: {amount(state.receivedUnits, leg.outputAsset)}. This is not a fresh spendable balance.</Text> : null}
        </View>;
      })}
    </View> : null}
    <Text>A funding window closing or reporting success is not pUSD balance proof. USDC, conversion and pUSD delivery are separate steps.</Text>
    <Text>Selling a position, venue settlement, redemption, crypto transfer and bank/card payout are separate operations.</Text>
  </View>;
}
const styles = StyleSheet.create({
  panel: { gap: 14 }, heading: { fontSize: 24, fontWeight: '700' }, label: { fontWeight: '600' },
  leg: { gap: 8, padding: 14, borderWidth: 1, borderColor: '#aaa', borderRadius: 10 },
  unavailable: { padding: 14, borderRadius: 8, backgroundColor: '#e5e5e5', color: '#555' },
});
