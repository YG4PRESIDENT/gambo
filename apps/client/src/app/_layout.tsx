import { Stack, Link } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WalletProvider } from '../wallet/WalletProvider';
import { RecoveryProvider } from '../lifecycle/RecoveryProvider';
import { OwnedRecoveryBridge } from '../lifecycle/OwnedRecoveryBridge';
import { FinancialRecoveryBridge } from '../lifecycle/FinancialRecoveryBridge';
import { loadServerFundingPlan } from '../wallet/funding-plan';
import { SandboxProvider, useSandbox } from '../sandbox/SandboxProvider';
import { dollars } from '../presentation/money';
export const unstable_settings = { anchor: 'index' };
function AppFrame() {
  const sandbox = useSandbox();
  return <SafeAreaView edges={['bottom', 'top']} style={{ flex: 1, backgroundColor: '#f4f7f2' }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 24, height: 60, borderBottomWidth: 1, borderColor: '#e4eae1', backgroundColor: '#fff' }}>
      <Link href="/" style={{ color: '#173c2e', fontSize: 21, fontWeight: '900', letterSpacing: 3 }}>GAMBO<Text style={{ color: '#3dc96c' }}> ●</Text></Link>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>{sandbox.enabled ? <Text style={{ fontSize: 10, color: '#28734c', backgroundColor: '#eaf7e7', paddingVertical: 5, paddingHorizontal: 9, borderRadius: 12, fontWeight: '800' }}>SANDBOX · VIRTUAL $</Text> : null}
        {sandbox.account ? <Link href="/account" style={{ color: '#173c2e', fontSize: 15, fontWeight: '800' }}>{dollars(sandbox.account.balanceUnits)}</Link> : null}</View>
    </View>
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" options={{ title: 'Create' }} /><Stack.Screen name="bets" options={{ title: 'My Bets' }} />
      <Stack.Screen name="slips" options={{ title: 'Your slips' }} /><Stack.Screen name="markets" options={{ title: 'Markets' }} />
      <Stack.Screen name="money" options={{ title: 'Money' }} /><Stack.Screen name="position" options={{ title: 'Position', presentation: 'modal' }} />
      <Stack.Screen name="account" options={{ title: 'Account' }} /><Stack.Screen name="s/[slipId]" options={{ title: 'Shared slip', presentation: 'modal' }} />
      <Stack.Screen name="review/[quoteId]" options={{ title: 'Confirm your bet', presentation: 'modal' }} />
    </Stack>
    <View accessibilityRole="toolbar" style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 17, borderTopWidth: 1, borderTopColor: '#e1e8dc', backgroundColor: '#fff' }}>
      <Link href="/" accessibilityLabel="Create a slip" style={{ color: '#173c2e', fontWeight: '700' }}>↗ Create</Link>
      <Link href="/bets" accessibilityLabel="My Bets" style={{ color: '#173c2e', fontWeight: '700' }}>◉ My Bets</Link>
      <Link href="/account" accessibilityLabel="Your Account" style={{ color: '#173c2e', fontWeight: '700' }}>◎ Account</Link>
    </View>
  </SafeAreaView>;
}
function ModeShell() {
  const sandbox = useSandbox();
  if (sandbox.enabled) return <AppFrame />;
  return <WalletProvider resolveFundingPlan={loadServerFundingPlan}><RecoveryProvider><OwnedRecoveryBridge /><FinancialRecoveryBridge /><AppFrame /></RecoveryProvider></WalletProvider>;
}
export default function Layout() { return <SafeAreaProvider><SandboxProvider><ModeShell /></SandboxProvider></SafeAreaProvider>; }
