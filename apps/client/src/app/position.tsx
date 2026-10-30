import { ScrollView, Text } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { exitQuoteRequestSchema } from '@gambo/core/exits';
import { redemptionTargetSchema } from '@gambo/core/redemption';
import { FinancialActionPanel, type FinancialAction } from '../features/money/FinancialActionPanel';

export default function PositionScreen() {
  const params = useLocalSearchParams<{ action?: string; positionKey?: string; sizeUnits?: string; conditionId?: string; positionId?: string }>();
  let action: FinancialAction | null = null;
  if (params.action === 'sell') {
    const parsed = exitQuoteRequestSchema.safeParse({ positionKey: params.positionKey, sizeUnits: params.sizeUnits });
    if (parsed.success) action = { kind: 'sell', ...parsed.data };
  } else if (params.action === 'redeem' && !(params.conditionId && params.positionId)) {
    const parsed = redemptionTargetSchema.safeParse(params.conditionId ? { kind: 'condition', conditionId: params.conditionId } : { kind: 'combo', positionId: params.positionId });
    if (parsed.success) action = { kind: 'redeem', target: parsed.data };
  }
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={{ padding: 24, gap: 20 }}>
    <Link href="/bets" dismissTo>Back to My Bets</Link>
    {action ? <FinancialActionPanel action={action} /> : <Text accessibilityRole="alert">No valid exact position was specified. Nothing was substituted or authorized.</Text>}
    <Text>A link or restored position is not authorization. Fresh server-owned terms, your explicit review and the original personal signer are required.</Text>
  </ScrollView></SafeAreaView>;
}
