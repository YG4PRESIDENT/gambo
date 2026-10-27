import { Stack, Link } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WalletProvider } from '../wallet/WalletProvider';
import { RecoveryProvider } from '../lifecycle/RecoveryProvider';
import { OwnedRecoveryBridge } from '../lifecycle/OwnedRecoveryBridge';
import { FinancialRecoveryBridge } from '../lifecycle/FinancialRecoveryBridge';
import { loadServerFundingPlan } from '../wallet/funding-plan';
export const unstable_settings = { anchor: 'index' };
export default function Layout() {
  return <SafeAreaProvider><SafeAreaView edges={['bottom']} style={{ flex: 1 }}><WalletProvider resolveFundingPlan={loadServerFundingPlan}><RecoveryProvider>
    <OwnedRecoveryBridge />
    <FinancialRecoveryBridge />
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" options={{ title: 'Create' }} />
      <Stack.Screen name="bets" options={{ title: 'My Bets' }} />
      <Stack.Screen name="slips" options={{ title: 'Your slips' }} />
      <Stack.Screen name="markets" options={{ title: 'Choose outcomes' }} />
      <Stack.Screen name="money" options={{ title: 'Money' }} />
      <Stack.Screen name="position" options={{ title: 'Review position action', presentation: 'modal' }} />
      <Stack.Screen name="account" options={{ title: 'Account', presentation: 'modal' }} />
      <Stack.Screen name="s/[slipId]" options={{ title: 'Shared slip', presentation: 'modal' }} />
      <Stack.Screen name="review/[quoteId]" options={{ title: 'Review your bet', presentation: 'modal' }} />
    </Stack>
    <View accessibilityRole="toolbar" style={{ flexDirection: 'row', justifyContent: 'space-around', padding: 16, borderTopWidth: 1, borderTopColor: '#ddd' }}>
      <Link href="/" accessibilityLabel="Create a slip">Create</Link>
      <Link href="/bets" accessibilityLabel="My Bets">My Bets</Link>
      <Link href="/account" accessibilityLabel="Your Account">Account</Link>
    </View>
  </RecoveryProvider></WalletProvider></SafeAreaView></SafeAreaProvider>;
}
