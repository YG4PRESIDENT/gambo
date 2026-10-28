import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { basketWeights } from '@gambo/core/supertake';
import type { Leg } from '@gambo/core/bets';
import type { CatalogMarket } from '@gambo/core/markets';
import { editSlip, useSlip } from '../../state/slip';

export function MarketBoard({ markets, events, onNotice, onPick, selectedLegs, disabled = false }: { markets: CatalogMarket[]; events: { id: string; title: string; startsAt: string | null }[]; onNotice(message: string): void;
  onPick?(market: CatalogMarket, index: number): void; selectedLegs?: readonly Leg[]; disabled?: boolean }) {
  const slip = useSlip();
  const [details, setDetails] = useState<string | null>(null);
  function pick(market: CatalogMarket, index: number) {
    if (disabled) return;
    if (onPick) { onPick(market, index); return; }
    if (!slip.ready || slip.pending) return;
    const outcome = market.outcomes.find((outcome) => outcome.index === index);
    if (!outcome) return;
    const selected = slip.editor.selections.some((selection) => selection.leg.marketId === market.id && selection.leg.outcomeIndex === index);
    const selections = slip.editor.selections.filter((selection) => selection.leg.marketId !== market.id);
    if (!selected) {
      if (slip.editor.mode === 'single' && selections.length) { onNotice('Switch to Combo to add another pick.'); return; }
      if (selections.length >= 10) { onNotice('Your slip can hold up to 10 picks.'); return; }
      selections.push({ leg: { eventId: market.eventId, marketId: market.id, outcomeIndex: index }, label: `${market.question} — ${outcome.label}`, weight: '0' });
    }
    onNotice('');
    const weights = slip.editor.mode === 'basket' && selections.length >= 2 ? basketWeights(selections.map(() => '500000'), 'equal') : null;
    void editSlip({ selections: weights ? selections.map((s, i) => ({ ...s, weight: String(weights[i]) })) : selections, basketConsent: slip.editor.mode === 'basket' && slip.editor.basketConsent, ...(!slip.editor.text.trim() && selections.length ? { text: 'Manual selections (no written take).' } : {}) }).catch(() => onNotice('Couldn’t save this pick. Try again.'));
  }
  return <View style={{ gap: 12 }}>{markets.map((market) => {
    const event = events.find((event) => event.id === market.eventId);
    const unavailable = market.clobStatus !== 'open' && market.comboStatus !== 'enabled';
    return <View key={market.id} style={styles.card}>
      <View style={styles.row}><Text style={styles.fixture}>{event?.startsAt ? new Date(event.startsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Upcoming'}</Text><Text style={styles.tag}>{market.marketType.replaceAll('_', ' ').toUpperCase()}</Text></View>
      <Text style={styles.question}>{market.question}</Text>
      <View style={styles.row}>{market.outcomes.map((outcome) => {
        const selected = (selectedLegs ?? slip.editor.selections.map((s) => s.leg)).some((leg) => leg.marketId === market.id && leg.outcomeIndex === outcome.index);
        const price = outcome.referencePrice ? Number(outcome.referencePrice) : 0;
        const odds = price > 0 && price < 1 ? `${(1 / price).toFixed(2)}×` : '—';
        return <Pressable key={outcome.index} accessibilityRole="button" accessibilityLabel={`${market.question}: ${outcome.label}`} accessibilityState={{ selected, disabled: disabled || unavailable || !slip.ready || !!slip.pending }}
          disabled={disabled || unavailable || !slip.ready || !!slip.pending} onPress={() => pick(market, outcome.index)} style={[styles.pick, selected && styles.selected]}>
          <Text style={[styles.team, selected && styles.selectedText]}>{outcome.label}{selected ? ' ✓' : ''}</Text><Text style={[styles.odds, selected && styles.selectedText]}>{odds}</Text>
        </Pressable>;
      })}</View>
      <Pressable accessibilityRole="button" aria-expanded={details === market.id} accessibilityLabel={`Settlement rules for ${market.question}`} onPress={() => setDetails(details === market.id ? null : market.id)}><Text style={{ color: '#80917a', fontSize: 11 }}>Details {details === market.id ? '−' : '+'}</Text></Pressable>
      {details === market.id ? <Text style={{ color: '#71816c', fontSize: 12, lineHeight: 19 }}>{market.rules?.replace(/\bpUSD\b/g, '$') ?? 'Rules will be shown at confirmation.'}</Text> : null}
    </View>;
  })}</View>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5ebe6', padding: 17, borderRadius: 18, gap: 12 }, row: { flexDirection: 'row', gap: 10, justifyContent: 'space-between', alignItems: 'center' },
  fixture: { color: '#77827a', fontSize: 11 }, tag: { fontSize: 9, color: '#698173', fontWeight: '700', letterSpacing: 1 }, question: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: '#173c2e' },
  pick: { flex: 1, minHeight: 56, paddingVertical: 12, paddingHorizontal: 13, borderRadius: 12, backgroundColor: '#f5f8f4', borderWidth: 1, borderColor: '#e3eae0', gap: 7 },
  team: { color: '#293e32', fontSize: 13, fontWeight: '600' }, odds: { color: '#148354', fontSize: 18, fontWeight: '800' }, selected: { backgroundColor: '#087f50', borderColor: '#087f50' }, selectedText: { color: '#fff' },
});
