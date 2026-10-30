import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PhaseOneCompetition } from '@gambo/core/markets';
import { ActionButton } from '../components/ActionButton';
import { editSlip, useSlip } from '../state/slip';
import { useMarketCatalog } from '../features/markets/useMarketCatalog';
import { MarketBoard } from '../features/markets/MarketBoard';
import { LeagueTabs } from '../features/markets/LeagueTabs';
export default function MarketsScreen() {
  const router = useRouter(), slip = useSlip();
  const [league, setLeague] = useState<PhaseOneCompetition>('nfl'), [search, setSearch] = useState(''), [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0), [notice, setNotice] = useState('');
  const catalog = useMarketCatalog(league, query, attempt);
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f4f7f2' }}><ScrollView contentContainerStyle={{ padding: 22, gap: 19, maxWidth: 840, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
    <Link href="/" dismissTo style={{ color: '#087f50', fontWeight: '700' }}>← Your slip</Link>
    <Text accessibilityRole="header" style={{ fontSize: 32, color: '#173c2e', fontWeight: '900', letterSpacing: -1 }}>Pick your side.</Text>
    <LeagueTabs league={league} onChange={setLeague} />
    <TextInput accessibilityLabel="Search market catalog" value={search} placeholder="Search a team, player or market" maxLength={120} onChangeText={setSearch} onSubmitEditing={() => setQuery(search.trim())} style={{ padding: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e8db', borderRadius: 14, fontSize: 16 }} />
    <ActionButton title="Search markets" secondary onPress={() => setQuery(search.trim())} />
    <View style={{ flexDirection: 'row', gap: 10 }}>{(['single', 'combo'] as const).map((mode) => <Pressable key={mode} accessibilityRole="button" accessibilityLabel={`Build ${mode}`} accessibilityState={{ selected: slip.editor.mode === mode }} style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: slip.editor.mode === mode ? '#173c2e' : '#e7eee2' }} onPress={() => { void editSlip({ mode }); setNotice(''); }}><Text style={{ color: slip.editor.mode === mode ? '#fff' : '#65765f', fontWeight: '700' }}>{mode === 'single' ? 'Single' : 'Combo · all picks win'}</Text></Pressable>)}</View>
    {catalog.loading ? <ActivityIndicator accessibilityLabel="Loading markets" color="#087f50" /> : null}
    {catalog.error ? <><Text accessibilityRole="alert">{catalog.error}</Text><ActionButton title="Retry markets" secondary onPress={() => setAttempt(attempt + 1)} /></> : null}
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
    <MarketBoard markets={catalog.markets} events={catalog.events} onNotice={setNotice} />
    {!catalog.loading && !catalog.error && !catalog.markets.length ? <Text>No matches yet. Try a different team or league.</Text> : null}
  </ScrollView><View style={{ padding: 16, backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#e1e8db' }}><ActionButton title={`Review slip (${slip.editor.selections.length})`} onPress={() => router.dismissTo('/')} /></View></SafeAreaView>;
}
