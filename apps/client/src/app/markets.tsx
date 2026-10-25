import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { catalogEventSchema, catalogMarketSchema, type CatalogEvent, type CatalogMarket } from '@gambo/core/markets';
import { apiRequest } from '../api';
import { ActionButton } from '../components/ActionButton';
import { editSlip, useSlip } from '../state/slip';

type EventSummary = Omit<CatalogEvent, 'markets'>;
export default function MarketsScreen() {
  const router = useRouter();
  const slip = useSlip();
  const [league, setLeague] = useState<'nfl' | 'cfb' | 'nba'>('nfl');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [markets, setMarkets] = useState<CatalogMarket[]>([]);
  const [events, setEvents] = useState<Record<string, EventSummary>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rules, setRules] = useState<string | null>(null);
  const locked = !slip.ready || slip.saving || !!slip.pending;
  useEffect(() => {
    const abort = new AbortController();
    // Never leave another competition's inventory visible while its replacement loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true); setMarkets([]); setEvents({}); setError('');
    void apiRequest(`/api/catalog?competition=${league}&limit=25${query ? `&q=${encodeURIComponent(query)}` : ''}`, { signal: abort.signal })
      .then((data) => {
        const parsed = catalogMarketSchema.array().parse(data.markets);
        const summaries = catalogEventSchema.omit({ markets: true }).array().parse(data.events ?? []);
        if (!abort.signal.aborted) { setMarkets(parsed); setEvents(Object.fromEntries(summaries.map((event) => [event.id, event]))); }
      })
      .catch((cause: unknown) => { if (!abort.signal.aborted) setError(cause instanceof Error && 'issues' in cause ? 'The catalog returned incomplete terms. Nothing was substituted; try again.' : cause instanceof Error ? cause.message : 'Catalog unavailable. Your slip was retained.'); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [league, query, attempt]);
  function choose(market: CatalogMarket, index: number) {
    if (locked) return;
    const outcome = market.outcomes.find((item) => item.index === index);
    if (!outcome) { setNotice('This exact outcome is unavailable. Nothing was substituted.'); return; }
    const existing = slip.editor.selections;
    const selections = existing.filter((selection) => selection.leg.marketId !== market.id);
    if (!existing.some((selection) => selection.leg.marketId === market.id && selection.leg.outcomeIndex === index)) {
      if (slip.editor.mode === 'single' && selections.length > 0) { setNotice('Single means one contract. Choose Combo or Basket explicitly before adding another market.'); return; }
      if (selections.length >= 10) { setNotice('Choose up to 10 legs for this slip.'); return; }
      const fixture = events[market.eventId]?.title;
      selections.push({ leg: { eventId: market.eventId, marketId: market.id, outcomeIndex: index },
        label: `${fixture && fixture !== market.question ? `${fixture} · ` : ''}${market.question} — ${outcome.label}`, weight: '0' });
    }
    setNotice('');
    // An explicit manual choice is enough to make a slip; never invent a written opinion
    // or replace an existing take. Exact selections remain the authoritative terms.
    void editSlip({ selections, ...(!slip.editor.text.trim() && selections.length ? { text: 'Manual selections (no written take).' } : {}) })
      .catch((cause: unknown) => setNotice(cause instanceof Error ? cause.message : 'Selection was not saved.'));
  }
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.top}><Link href="/" dismissTo style={styles.link}>Back to your slip</Link><Text style={styles.count}>{slip.editor.selections.length} selected</Text></View>
    <Text accessibilityRole="header" style={styles.title}>Choose exact outcomes.</Text>
    <Text style={styles.muted}>Real catalog, not executable odds. Prices, fees and availability are checked again before you confirm.</Text>
    <View style={styles.row}>{(['nfl', 'cfb', 'nba'] as const).map((value) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: league === value }} style={[styles.league, league === value && styles.active]} onPress={() => setLeague(value)}><Text style={[styles.leagueText, league === value && styles.activeText]}>{value.toUpperCase()}</Text></Pressable>)}</View>
    <TextInput accessibilityLabel="Search market catalog" placeholder="Search a team, player or market" style={styles.input} maxLength={120} value={search} onChangeText={setSearch} onSubmitEditing={() => { setQuery(search.trim()); setAttempt((value) => value + 1); }} />
    <ActionButton title="Search catalog" secondary onPress={() => { setQuery(search.trim()); setAttempt((value) => value + 1); }} />
    <View style={styles.row}>{(['single', 'combo', 'basket'] as const).map((mode) => <Pressable key={mode} accessibilityRole="button" accessibilityLabel={`Build ${mode}`} accessibilityState={{ selected: slip.editor.mode === mode, disabled: locked }} disabled={locked} style={[styles.league, slip.editor.mode === mode && styles.active]} onPress={() => { setNotice(''); void editSlip({ mode }).catch((cause: unknown) => setNotice(cause instanceof Error ? cause.message : 'Mode was not saved.')); }}><Text style={[styles.leagueText, slip.editor.mode === mode && styles.activeText]}>{mode === 'single' ? 'Single' : mode === 'combo' ? 'Combo' : 'Basket'}</Text></Pressable>)}</View>
    <Text style={styles.muted}>{slip.editor.mode === 'single' ? 'One contract.' : slip.editor.mode === 'combo' ? '2–10 compatible legs in one all-must-hit Combo. Never silently replaced with a Basket.' : '2–10 independent positions. Weights and partial-execution risk need a separate review.'}</Text>
    {loading ? <ActivityIndicator accessibilityLabel="Loading real market data" /> : null}
    {error ? <View style={styles.warning}><Text accessibilityRole="alert">{error}</Text><ActionButton title="Retry catalog" secondary onPress={() => setAttempt((value) => value + 1)} /></View> : null}
    {notice ? <Text accessibilityRole="alert" style={styles.warning}>{notice}</Text> : null}
    {slip.pending ? <Text accessibilityRole="alert" style={styles.warning}>An earlier submission needs reconciliation. Browsing cannot authorize a replacement.</Text> : null}
    {!loading && !error && markets.length === 0 ? <Text>No matching inventory was returned. This bounded catalog is not exhaustive; no substitute was selected.</Text> : null}
    {markets.map((market) => {
      const event = events[market.eventId];
      const unavailable = market.clobStatus !== 'open' && market.comboStatus !== 'enabled';
      return <View key={market.id} style={styles.card}>
        {event ? <Text style={styles.fixture}>{event.title}{event.startsAt ? ` · ${new Date(event.startsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} local time` : ' · start time unavailable'}</Text> : null}
        <Text style={styles.question}>{market.question}</Text>
        {market.groupTitle ? <Text style={styles.muted}>{market.groupTitle}</Text> : null}
        {unavailable ? <Text>Currently unavailable; not executable.</Text> : null}
        <View style={styles.row}>{market.outcomes.map((outcome) => {
          const selected = slip.editor.selections.some((selection) => selection.leg.marketId === market.id && selection.leg.outcomeIndex === outcome.index);
          return <Pressable key={outcome.index} accessibilityRole="button" accessibilityLabel={`${market.question}: ${outcome.label}`} accessibilityState={{ selected, disabled: locked || unavailable }} disabled={locked || unavailable} style={[styles.outcome, selected && styles.active]} onPress={() => choose(market, outcome.index)}><Text style={[styles.outcomeText, selected && styles.activeText]}>{outcome.label}{selected ? ' ✓' : ''}</Text></Pressable>;
        })}</View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Settlement rules for ${market.question}`} onPress={() => setRules((current) => current === market.id ? null : market.id)}><Text style={styles.link}>{rules === market.id ? 'Hide settlement rules' : 'Read settlement rules'}</Text></Pressable>
        {rules === market.id ? <Text selectable style={styles.rules}>{market.rules ?? 'Exact rules are unavailable. This cannot become an executable quote without them.'}</Text> : null}
      </View>;
    })}
    <Text style={styles.muted}>Bounded inventory. Switching leagues does not change the selections already on your slip. Combo compatibility is not guaranteed by discovery.</Text>
  </ScrollView><View style={styles.footer}><ActionButton title={`Review slip (${slip.editor.selections.length})`} onPress={() => router.dismissTo('/')} /></View></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f3f5ef' }, screen: { padding: 20, paddingBottom: 24, gap: 14 }, top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 28, fontWeight: '800', color: '#10291f', letterSpacing: -0.5 }, muted: { fontSize: 12, lineHeight: 18, color: '#657160' }, link: { fontSize: 13, color: '#235f46', fontWeight: '600', paddingVertical: 8 },
  count: { fontSize: 12, color: '#235f46' }, row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' }, league: { flex: 1, alignItems: 'center', padding: 12, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#dce4d8' },
  leagueText: { color: '#53604f', fontWeight: '600', fontSize: 13 }, active: { backgroundColor: '#163c2e', borderColor: '#163c2e' }, activeText: { color: '#fff' },
  input: { backgroundColor: '#fff', borderColor: '#dce4d8', borderWidth: 1, padding: 13, borderRadius: 10, color: '#10291f' }, card: { backgroundColor: '#fff', borderRadius: 16, padding: 16, gap: 12, borderWidth: 1, borderColor: '#e2e8de' },
  fixture: { color: '#657160', fontSize: 11, lineHeight: 17 }, question: { color: '#10291f', fontWeight: '700', fontSize: 17, lineHeight: 23 },
  outcome: { minHeight: 46, flexGrow: 1, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', borderWidth: 1, borderColor: '#dce4d8', borderRadius: 10, backgroundColor: '#f3f6ef' }, outcomeText: { fontWeight: '600', fontSize: 14, color: '#163c2e' },
  rules: { fontSize: 12, lineHeight: 19, color: '#53604f' }, warning: { backgroundColor: '#fff0d2', padding: 12, gap: 10, borderRadius: 10 }, footer: { padding: 14, borderTopWidth: 1, borderColor: '#dce4d8', backgroundColor: '#fff' },
});
