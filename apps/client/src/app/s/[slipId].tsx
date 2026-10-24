import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { publicSlipSchema, type PublicSlip } from '@gambo/core/sharing';
import { apiV1Request } from '../../api';
import { sharedSlipPath } from '../../links/shared-slip';

export default function SharedSlipScreen() {
  const { slipId } = useLocalSearchParams<{ slipId: string | string[] }>();
  const id = typeof slipId === 'string' ? slipId : '';
  const [state, setState] = useState<{ id: string; share?: PublicSlip; error?: string }>({ id: '' });
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        sharedSlipPath(id); // IDs, never arbitrary URLs or caller-provided payloads
        const result = await apiV1Request<{ share: unknown }>(`/api/v1/shares/${id}`, { signal: abort.signal });
        const share = publicSlipSchema.parse(result.share);
        if (share.id !== id) throw new Error('Share mismatch');
        if (!abort.signal.aborted) setState({ id, share });
      } catch {
        if (!abort.signal.aborted) setState({ id, error: 'This shared slip is unavailable. It may have been removed, or storage/network setup may be incomplete.' });
      }
    }
    void load();
    return () => abort.abort();
  }, [id]);
  const share = state.id === id ? state.share : undefined;
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
    <Link href="/" dismissTo>Back to Create</Link>
    <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '700' }}>Shared slip</Text>
    <Text>Public snapshot only—not a current quote, placed bet or fill. Opening this link never signs or spends money.</Text>
    {state.id === id && state.error ? <Text accessibilityRole="alert">{state.error}</Text> : !share ? <Text>Loading snapshot…</Text> : <>
      <Text>{share.mode === 'combo' ? 'Combo — combined settlement under the venue rules' : share.mode === 'basket' ? 'Basket — independent positions; partial execution possible' : 'Single'}</Text>
      <Text>Captured {share.capturedAt}. No stake, balance, odds or payout is shared.</Text>
      {share.legs.map((leg, index) => <Text selectable key={`${leg.marketId}:${leg.outcomeIndex}`}>
        {index + 1}. {leg.competition.toUpperCase()} · {leg.eventTitle}{'\n'}
        {leg.startsAt ? `Fixture start: ${leg.startsAt}\n` : ''}
        {leg.question}{'\n'}Selection: {leg.outcomeLabel}{'\n'}
        Type: {leg.marketType}{leg.groupTitle !== null ? `\nGroup: ${leg.groupTitle}` : ''}{leg.line !== null ? `\nLine: ${leg.line}` : ''}{'\n'}
        {share.mode === 'basket' ? `Weight: ${share.weightsBps![index]} basis points\n` : ''}
        Settlement rules: {leg.rules}
      </Text>)}
      <Text>Continuing preserves this snapshot as context only. Availability, eligibility and exact current rules must be checked again. Your own budget, fresh quote and explicit review are required.</Text>
      <Link href={{ pathname: '/', params: { sharedSlipId: share.id } }} dismissTo>Continue in Create</Link>
    </>}
  </ScrollView></SafeAreaView>;
}
