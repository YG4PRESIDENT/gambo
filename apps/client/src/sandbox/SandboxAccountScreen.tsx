import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { SandboxQuoteRequest } from '@gambo/core/sandbox';
import { ActionButton } from '../components/ActionButton';
import { dollars, consumerMessage } from '../presentation/money';
import { useSandbox } from './SandboxProvider';
import { SandboxActionSheet } from './SandboxActionSheet';

type Action = Exclude<SandboxQuoteRequest, { kind: 'buy' }>;
const labels = { buy: 'Bet placed', sell: 'Cashed out', redeem: 'Settled / redeemed', add_funds: 'Funds added', withdraw: 'Withdrawal', fuel_topup: 'Fuel top-up' };
export function SandboxAccountScreen() {
  const sandbox = useSandbox();
  const [action, setAction] = useState<Action | null>(null), [error, setError] = useState('');
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f4f7f2' }}><ScrollView contentContainerStyle={{ padding: 24, maxWidth: 680, width: '100%', alignSelf: 'center', gap: 22 }}>
    <Text accessibilityRole="header" style={{ color: '#173c2e', fontWeight: '900', fontSize: 34, letterSpacing: -1 }}>Your account.</Text>
    {!sandbox.authenticated ? <View style={{ padding: 26, gap: 18, backgroundColor: '#fff', borderRadius: 22 }}><Text style={{ fontSize: 22, fontWeight: '800', color: '#173c2e' }}>Make your take count.</Text><Text style={{ color: '#788a70' }}>Join the sandbox with $1,000 in practice funds.</Text><ActionButton title="Sign in" onPress={sandbox.openLogin} /></View> : <>
      <View style={{ padding: 25, borderRadius: 22, backgroundColor: '#173c2e', gap: 13 }}><Text style={{ color: '#b9d6ad', fontWeight: '700', fontSize: 11, letterSpacing: 1 }}>LOCAL PLAYER / PRACTICE BALANCE</Text><Text accessibilityLabel="Available balance" style={{ fontSize: 44, fontWeight: '900', color: '#c8f6a5', letterSpacing: -1 }}>{dollars(sandbox.account!.balanceUnits)}</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}><View style={{ flex: 1 }}><ActionButton title="Add Funds" disabled={!!sandbox.pending} onPress={() => setAction({ kind: 'add_funds', amountUnits: '100000000' })} /></View><View style={{ flex: 1 }}><ActionButton title="Withdraw" secondary disabled={!!sandbox.pending} onPress={() => setAction({ kind: 'withdraw', amountUnits: '100000000' })} /></View></View>
      </View>
      {sandbox.pending ? <View style={{ backgroundColor: '#fff', borderRadius: 17, padding: 18, gap: 12 }}><Text style={{ fontWeight: '700', color: '#173c2e' }}>Check your original order</Text><ActionButton title="Refresh order status" secondary onPress={() => void sandbox.refresh().catch((cause) => setError(consumerMessage(cause)))} /><ActionButton title="Cancel unused practice review" secondary onPress={() => void sandbox.cancelPending().catch((cause) => setError(consumerMessage(cause)))} /></View> : null}
      <Link href="/bets" style={{ fontWeight: '700', fontSize: 15, color: '#087f50' }}>My Bets ↗</Link>
      <Text style={{ fontSize: 21, fontWeight: '800', color: '#173c2e' }}>Recent activity</Text>
      {sandbox.account!.receipts.length === 0 ? <Text style={{ color: '#829078' }}>Your practice bankroll is ready. Back your first take.</Text> : null}
      {[...sandbox.account!.receipts].reverse().slice(0, 30).map((receipt) => <View key={receipt.id} style={{ padding: 17, borderRadius: 15, backgroundColor: '#fff', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><View style={{ gap: 6 }}><Text style={{ color: '#173c2e', fontWeight: '700' }}>{labels[receipt.kind]}</Text><Text style={{ fontSize: 11, color: '#91a087' }}>{new Date(receipt.createdAt).toLocaleString()} · Sandbox</Text></View><Text style={{ fontSize: 18, fontWeight: '800', color: '#087f50' }}>{receipt.kind === 'buy' || receipt.kind === 'withdraw' || receipt.kind === 'fuel_topup' ? '-' : '+'}{dollars(receipt.kind === 'buy' || receipt.kind === 'withdraw' || receipt.kind === 'fuel_topup' ? receipt.amountUnits : receipt.resultUnits)}</Text></View>)}
      <ActionButton title="Refresh balance" secondary onPress={() => void sandbox.refresh().catch((cause) => setError(consumerMessage(cause)))} />
      <ActionButton title="Sign out" secondary onPress={() => void sandbox.signOut().catch((cause) => setError(consumerMessage(cause)))} />
    </>}
    {error || sandbox.error ? <Text accessibilityRole="alert">{error || sandbox.error}</Text> : null}
    <Link href="/" style={{ color: '#087f50', fontWeight: '700' }}>← Build a take</Link>
  </ScrollView><SandboxActionSheet request={action} onClose={() => setAction(null)} /></SafeAreaView>;
}
