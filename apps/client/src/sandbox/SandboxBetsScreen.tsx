import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { sandboxMark } from '@gambo/core/sandbox-marks';
import type { SandboxQuoteRequest } from '@gambo/core/sandbox';
import { ActionButton } from '../components/ActionButton';
import { dollars, exactDollars } from '../presentation/money';
import { getSlip, startBlankSlip } from '../state/slip';
import { editorInput } from '../state/slip-model';
import { useSandbox } from './SandboxProvider';
import { SandboxActionSheet } from './SandboxActionSheet';

type Action = Exclude<SandboxQuoteRequest, { kind: 'buy' }>;
export function SandboxBetsScreen() {
  const sandbox = useSandbox(), router = useRouter();
  const [action, setAction] = useState<Action | null>(null), [settle, setSettle] = useState<string | null>(null), [error, setError] = useState('');
  async function newSlip() {
    const slip = getSlip(), latest = slip.revisions.at(-1);
    try {
      if (latest && sandbox.account?.positions.some((position) => position.draftRevisionId === latest.id)
        && JSON.stringify(editorInput(slip.editor)) === JSON.stringify(latest.input)) {
        await startBlankSlip(slip.version); router.dismissTo('/');
      } else router.push('/');
    } catch { router.push('/'); }
  }
  const positions = sandbox.account?.positions ?? [];
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f4f7f2' }}><ScrollView contentContainerStyle={{ padding: 24, maxWidth: 780, width: '100%', alignSelf: 'center', gap: 21 }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text accessibilityRole="header" style={{ fontSize: 34, fontWeight: '900', color: '#173c2e', letterSpacing: -1 }}>My Bets</Text><Link href="/account" style={{ color: '#087f50', fontWeight: '700' }}>Account ↗</Link></View>
    {!sandbox.authenticated ? <View style={{ backgroundColor: '#fff', borderRadius: 20, padding: 25, gap: 18 }}><Text style={{ fontSize: 20, fontWeight: '700', color: '#173c2e' }}>Your picks, all in one place.</Text><ActionButton title="Sign in" onPress={sandbox.openLogin} /></View> : <>
      <View style={{ flexDirection: 'row', gap: 12 }}><View style={{ flex: 1, backgroundColor: '#eaf6e2', padding: 18, borderRadius: 17, gap: 8 }}><Text style={{ color: '#7a8e71', fontSize: 11 }}>AVAILABLE BALANCE</Text><Text style={{ color: '#173c2e', fontSize: 28, fontWeight: '900' }}>{dollars(sandbox.account!.balanceUnits)}</Text></View><View style={{ flex: 1, backgroundColor: '#fff', padding: 18, borderRadius: 17, gap: 8 }}><Text style={{ color: '#7a8e71', fontSize: 11 }}>OPEN BETS</Text><Text style={{ color: '#173c2e', fontSize: 28, fontWeight: '900' }}>{positions.filter((position) => position.state === 'open').length}</Text></View></View>
      {sandbox.pending ? <View style={{ gap: 12 }}><Text>Finishing your original order.</Text><ActionButton title="Check order status" secondary onPress={() => void sandbox.refresh().catch(() => setError('Couldn’t refresh. Try again.'))} /></View> : null}
      {positions.length === 0 ? <Text style={{ color: '#7d8c76', padding: 20 }}>Your first take belongs here. Pick a market to get started.</Text> : null}
      {[...positions].reverse().map((position) => <View key={position.id} style={{ backgroundColor: '#fff', borderRadius: 21, borderWidth: 1, borderColor: '#e1e9dc', padding: 21, gap: 15 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ fontWeight: '800', fontSize: 10, color: '#6b8566', letterSpacing: 1 }}>{position.mode.toUpperCase()}{position.mode === 'basket' ? ' · INDEPENDENT LEG' : ''}</Text><Text style={{ color: '#087f50', fontWeight: '700', fontSize: 12 }}>{position.state === 'open' ? '● Open' : position.state === 'cashed_out' ? 'Cashed out' : position.state === 'redeemed' ? 'Win · paid' : 'Loss'}</Text></View>
        {position.legs.map((leg, index) => <Text key={`${leg.marketId}:${leg.outcomeIndex}`} style={{ color: '#173c2e', fontSize: 17, lineHeight: 24, fontWeight: '700' }}>{position.legs.length > 1 ? `${index + 1}. ` : ''}{leg.label}</Text>)}
        <View style={{ flexDirection: 'row', gap: 20 }}><View style={{ flex: 1, gap: 5 }}><Text style={{ color: '#85907e', fontSize: 11 }}>Stake</Text><Text style={{ color: '#173c2e', fontWeight: '800', fontSize: 21 }}>{exactDollars(position.stakeUnits)}</Text></View><View style={{ flex: 1, alignItems: 'flex-end', gap: 5 }}><Text style={{ color: '#85907e', fontSize: 11 }}>{position.state === 'open' ? 'Potential payout' : 'Returned'}</Text><Text style={{ color: '#087f50', fontWeight: '900', fontSize: 23 }}>{dollars(position.state === 'open' ? position.payoutUnits : position.returnedUnits)}</Text></View></View>
        {position.state === 'open' ? <>
          <Text style={{ color: '#85907e', fontSize: 12 }}>Model cash-out estimate {dollars(sandboxMark(position) * 99n / 100n)}</Text>
          <ActionButton title="Cash Out Early (Sell)" disabled={!!sandbox.pending} onPress={() => setAction({ kind: 'sell', positionId: position.id })} />
          <ActionButton title="Settle / Redeem" secondary disabled={!!sandbox.pending} onPress={() => setSettle(settle === position.id ? null : position.id)} />
          {settle === position.id ? <View style={{ gap: 10, paddingTop: 5 }}><Text style={{ color: '#637a5d', fontSize: 12 }}>Choose a practice result{position.mode === 'combo' ? ' for all picks' : ''}.</Text><ActionButton title="Win + redeem" secondary onPress={() => setAction({ kind: 'redeem', positionId: position.id, outcome: 'win' })} /><ActionButton title="Loss + close" secondary onPress={() => setAction({ kind: 'redeem', positionId: position.id, outcome: 'loss' })} /></View> : null}
        </> : <Text style={{ color: '#8a9684', fontSize: 11 }}>Practice receipt · {position.quoteId.slice(0, 8)}</Text>}
      </View>)}
    </>}
    <ActionButton title="New slip" secondary onPress={() => void newSlip()} />
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
  </ScrollView><SandboxActionSheet request={action} onClose={() => { setAction(null); setSettle(null); }} /></SafeAreaView>;
}
