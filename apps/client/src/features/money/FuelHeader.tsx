import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import type { SandboxQuote } from '@gambo/core/sandbox';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { SandboxActionSheet } from '../../sandbox/SandboxActionSheet';
import { ActionButton } from '../../components/ActionButton';
import { LiveFuelHeader } from './LiveFuelHeader';
import { consumerMessage, exactDollars } from '../../presentation/money';
export function FuelHeader() {
  const sandbox = useSandbox(), adapter = useRef(sandbox);
  useLayoutEffect(() => { adapter.current = sandbox; });
  const [open, setOpen] = useState(false), [revenue, setRevenue] = useState(false), [fees, setFees] = useState('0');
  const [quote, setQuote] = useState<SandboxQuote | null>(null), [fund, setFund] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const working = useRef(false);
  useEffect(() => {
    if (!sandbox.enabled || !sandbox.authenticated) return;
    let active = true;
    void adapter.current.request<{ feeUnits: string }>('telemetry', {}).then((value) => { if (active) setFees(value.feeUnits); }).catch(() => undefined);
    return () => { active = false; };
  }, [sandbox.enabled, sandbox.authenticated, sandbox.account?.owner, sandbox.account?.receipts.length]);
  async function topUp() {
    if (!sandbox.authenticated) { sandbox.openLogin(); return; }
    if (working.current || sandbox.pending) return;
    working.current = true; setBusy(true); setError('');
    try {
      if (!quote) setQuote((await sandbox.quote({ kind: 'fuel_topup' })).quote);
      else { await sandbox.execute(quote); setQuote(null); setOpen(false); }
    } catch (cause) { setError(consumerMessage(cause)); }
    finally { working.current = false; setBusy(false); }
  }
  if (!sandbox.enabled) return <LiveFuelHeader />;
  return <><View style={{ flexDirection: 'row', gap: 7, alignItems: 'center' }}>
    <Pressable accessibilityRole="button" accessibilityLabel="Gambo Fuel" onPress={() => setOpen(true)} style={{ backgroundColor: '#f4efce', borderRadius: 16, paddingVertical: 9, paddingHorizontal: 10 }}><Text style={{ color: '#6a622e', fontSize: 11, fontWeight: '900' }}>⚡ {sandbox.account?.fuel ?? 5} {sandbox.account && (sandbox.account.fuelActions.length || sandbox.account.receipts.some((r) => r.kind === 'fuel_topup')) ? 'Fuel' : 'Free Fuel'}</Text></Pressable>
    {sandbox.authenticated ? <Pressable accessibilityRole="button" accessibilityLabel="Founder Revenue" onPress={() => setRevenue(true)} style={{ padding: 6 }}><Text style={{ color: '#4c7b48', fontSize: 10 }}>Founder · {exactDollars(fees)} Dev fees</Text></Pressable> : null}
  </View>
  <Modal visible={open} transparent animationType="none" onRequestClose={() => { if (!busy) setOpen(false); }}><View style={{ flex: 1, backgroundColor: '#12382acc', padding: 22, alignItems: 'center', justifyContent: 'center' }}><ScrollView style={{ backgroundColor: '#fff', width: '100%', maxWidth: 420, maxHeight: '90%', borderRadius: 26 }} contentContainerStyle={{ padding: 27, gap: 19 }}>
    <Text style={{ color: '#6f8a5e', letterSpacing: 2, fontSize: 11, fontWeight: '800' }}>GAMBO FUEL / SANDBOX</Text><Text style={{ color: '#173c2e', fontSize: 33, fontWeight: '900' }}>Keep your edge lit.</Text>
    <Text style={{ color: '#4d6947', lineHeight: 22 }}>{sandbox.account?.fuel ?? 5} Fuel left. Deep Edge Scan and the read-only Hedge Calculator each use 1 Fuel.</Text>
    <Text style={{ color: '#6e8064', fontSize: 12 }}>{quote?.fuelCredits ?? 20} Fuel · $4.99 from your virtual Sandbox balance. Real App Store/Play or web purchase billing is not enabled.</Text>
    {sandbox.account?.fuelActions.slice(-2).reverse().map((action) => <View key={action.id} style={{ gap: 5 }}><Text style={{ color: '#173c2e', fontWeight: '800', fontSize: 12 }}>{action.heading}</Text><Text numberOfLines={3} style={{ color: '#76876c', fontSize: 11 }}>{action.summary}</Text></View>)}
    <ActionButton title="Refresh Fuel / recover last analysis" secondary disabled={busy} onPress={() => void sandbox.refresh().catch((e) => setError(consumerMessage(e)))} />
    <ActionButton title={busy ? 'Finishing…' : quote ? 'Confirm Fuel Top Up ($4.99)' : '$4.99 Top Up Fuel'} disabled={busy || !!sandbox.pending} onPress={() => void topUp()} />
    {error ? <><Text accessibilityRole="alert">{error}</Text><ActionButton title="Add practice funds" secondary onPress={() => { setOpen(false); setFund(true); }} /></> : null}
    <ActionButton title="Back to the game" secondary disabled={busy} onPress={() => { setOpen(false); setQuote(null); }} />
  </ScrollView></View></Modal>
  <Modal visible={revenue} transparent animationType="none" onRequestClose={() => setRevenue(false)}><View style={{ flex: 1, backgroundColor: '#12382acc', padding: 22, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: '100%', maxWidth: 440, maxHeight: 600, padding: 25, gap: 15, borderRadius: 24, backgroundColor: '#fff' }}>
    <Text style={{ color: '#173c2e', fontSize: 25, fontWeight: '900' }}>Founder receipt telemetry</Text><Text>Known local fees: {exactDollars(fees)} · at most 200 receipts.</Text><Text style={{ fontSize: 12, color: '#71846a' }}>Virtual-dollar charges, not captured USDC or claimable venue revenue. Actual builder attribution uses the registered bytes32 Builder Code, not a guessed EOA address.</Text>
    <ScrollView contentContainerStyle={{ gap: 12 }}>{sandbox.account?.receipts.filter((receipt) => receipt.kind === 'buy').slice(-10).reverse().map((receipt) => <Text key={receipt.id}>Trade {receipt.id.slice(0, 8)} · {receipt.builderFeeUnits === undefined ? 'Fee not recorded' : exactDollars(receipt.builderFeeUnits)} virtual builder fee</Text>)}</ScrollView>
    <ActionButton title="Done" secondary onPress={() => setRevenue(false)} />
  </View></View></Modal>
  <SandboxActionSheet request={fund ? { kind: 'add_funds', amountUnits: '100000000' } : null} onClose={() => setFund(false)} />
  </>;
}
