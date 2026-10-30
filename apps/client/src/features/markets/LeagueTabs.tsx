import { Pressable, Text, View } from 'react-native';
import type { PhaseOneCompetition } from '@gambo/core/markets';
import { useSandbox } from '../../sandbox/SandboxProvider';
export function LeagueTabs({ league, onChange }: { league: PhaseOneCompetition; onChange(value: PhaseOneCompetition): void }) {
  const sandbox = useSandbox();
  return <View style={{ gap: 12 }}><View style={{ flexDirection: 'row', gap: 8 }}>{(['nfl', 'cfb', 'nba'] as const).map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={value.toUpperCase()} accessibilityState={{ selected: value === league }} onPress={() => onChange(value)} style={{ paddingVertical: 11, paddingHorizontal: 22, borderRadius: 22, backgroundColor: value === league ? '#173c2e' : '#eaf0e8' }}><Text style={{ fontWeight: '700', color: value === league ? '#fff' : '#627464' }}>{value.toUpperCase()}</Text></Pressable>)}</View>
    {sandbox.enabled ? <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}><Text style={{ fontSize: 11, color: '#78847c' }}>MARKETS</Text>{(['live', 'practice'] as const).map((source) => <Pressable key={source} accessibilityRole="button" accessibilityLabel={source === 'live' ? 'Live markets' : 'Practice markets'} accessibilityState={{ selected: sandbox.source === source }} onPress={() => sandbox.setSource(source)} style={{ paddingVertical: 7 }}><Text style={{ fontSize: 12, color: sandbox.source === source ? '#087f50' : '#78847c', fontWeight: sandbox.source === source ? '800' : '500' }}>{source === 'live' ? '● Live' : 'Practice fixtures'}</Text></Pressable>)}</View> : null}
  </View>;
}
