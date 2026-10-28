import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { Link } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { SafeAreaView } from 'react-native-safe-area-context';
import { legKey } from '@gambo/core/bets';
import { copilotResultSchema, type CopilotResult } from '@gambo/core/supertake';
import type { PhaseOneCompetition } from '@gambo/core/markets';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { MarketBoard } from '../markets/MarketBoard';
import { LeagueTabs } from '../markets/LeagueTabs';
import { useMarketCatalog } from '../markets/useMarketCatalog';
import { editSlip, getSlip, hydrateSlip, useSlip } from '../../state/slip';
import { editorInput } from '../../state/slip-model';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { consumerMessage } from '../../presentation/money';
import { SharedSlipActions } from '../sharing/SharedSlipActions';
import { useSlipUI } from '../slip/SlipUi';
import { invalidateLiveFuel } from '../money/fuel-refresh';

const prompts = [['tnf', 'Give me a $25 TNF Heater'], ['fade_favorite', 'Fade the public favorite'], ['safe_parlay', 'Build a 3-leg safe parlay']] as const;
export default function ComposeScreen() {
  const { width } = useWindowDimensions(), stream = useRef<ScrollViewInstance>(null), scrollReply = useRef(false);
  const wallet = useGamboWallet(), account = useAccountBootstrap(wallet), sandbox = useSandbox(), slip = useSlip(), ui = useSlipUI();
  const [league, setLeague] = useState<PhaseOneCompetition>('nfl'), catalog = useMarketCatalog(league);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [reply, setReply] = useState<CopilotResult | null>(null);
  const [analysis, setAnalysis] = useState<{ heading: string; summary: string } | null>(null);
  const [reference, setReference] = useState<{ available: boolean; count: number } | null>(null);
  useEffect(() => { const abort = new AbortController(); void apiV1Request<{ feed: { available: boolean; count: number } }>('/api/v1/reference', { signal: abort.signal }).then((value) => { if (!abort.signal.aborted) setReference(value.feed); }).catch(() => undefined); return () => abort.abort(); }, []);
  const inFlight = useRef(false), analysisId = useRef<string | null>(null), activeOwner = useRef(wallet.userId);
  useLayoutEffect(() => { if (activeOwner.current !== wallet.userId) analysisId.current = null; activeOwner.current = wallet.userId; });
  async function apply(result: CopilotResult, alternative?: CopilotResult['alternatives'][number]) {
    if (getSlip().squad) throw new Error('Detach the Squad slip before replacing its picks.');
    const selections = alternative ? [...result.selections.filter((s) => s.leg.marketId !== alternative.selection.leg.marketId), alternative.selection] : result.selections;
    await editSlip({ selections, mode: selections.length > 1 ? 'combo' : 'single', ...(result.mentionedAmount ? { stake: result.mentionedAmount } : {}) });
    ui.setExpanded(width >= 900);
  }
  async function build(quick?: typeof prompts[number][0], passingConfirmed = false) {
    if (inFlight.current) return;
    inFlight.current = true; scrollReply.current = true; setBusy(true); setNotice(''); setAnalysis(null);
    try {
      if (quick) await editSlip({ text: prompts.find(([id]) => id === quick)![1] });
      const original = getSlip().editor;
      if (sandbox.enabled) {
        const result = copilotResultSchema.parse(await apiV1Request('/api/v1/sandbox/copilot', { body: { text: original.text, source: sandbox.source, ...(quick ? { quick } : {}), passingConfirmed } }));
        if (getSlip().editor !== original) return;
        setReply(result);
        if (!result.questions.length && result.selections.length) await apply(result);
      } else {
        const result = copilotResultSchema.parse(await apiV1Request('/api/v1/copilot', { body: { text: original.text, ...(quick ? { quick } : {}), passingConfirmed } }));
        if (getSlip().editor !== original) return;
        setReply(result);
        if (!result.questions.length && result.selections.length) await apply(result);
      }
    } catch (cause) { setNotice(consumerMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function scan(kind: 'deep_scan' | 'hedge') {
    if (sandbox.enabled ? !sandbox.authenticated : !wallet.authenticated) { if (sandbox.enabled) sandbox.openLogin(); else await wallet.login(); return; }
    if (inFlight.current || sandbox.pending) return;
    inFlight.current = true; setBusy(true); setNotice(''); analysisId.current ??= randomUUID();
    try {
      const input = editorInput(getSlip().editor);
      const token = sandbox.enabled ? null : await wallet.getAccessToken();
      if (!sandbox.enabled && activeOwner.current !== wallet.userId) return;
      const result = sandbox.enabled ? await sandbox.request<{ action: { heading: string; summary: string } }>('fuel', { id: analysisId.current, kind, input, source: sandbox.source })
        : await apiV1Request<{ action: { heading: string; summary: string } }>('/api/v1/fuel/actions', { token, body: { id: analysisId.current, kind, input } });
      if (getSlip().editor !== slip.editor || (!sandbox.enabled && activeOwner.current !== wallet.userId)) return;
      setAnalysis(result.action); analysisId.current = null; invalidateLiveFuel();
    } catch (cause) { setNotice(consumerMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function type(text: string) { setReply(null); setAnalysis(null); void editSlip({ text }).catch((e) => setNotice(consumerMessage(e))); }
  return <SafeAreaView style={s.safe}><ScrollView ref={stream} contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
    <View style={s.row}><Text style={s.eyebrow}>THE GROUP CHAT HAS ODDS NOW.</Text><Link href="/slips" style={s.link}>Your slips ↗</Link></View>
    <View style={{ gap: 8 }}><Text accessibilityRole="header" style={s.hero}>Talk your game.</Text><Text style={s.subtitle}>One take. Your edge. A whole room sweating it.</Text></View>
    <SharedSlipActions wallet={wallet} account={account} incomingOnly />
    <View style={s.composer}><Text style={s.label}>YOUR TAKE ↗</Text><TextInput accessibilityLabel="Your sports take" value={slip.editor.text} multiline maxLength={4000} editable={!busy && slip.ready} onChangeText={type} placeholder="Broncos roll. Bo Nix 2+ TD passes. Chiefs under 20. Put $30 on it." style={s.input} />
      <View style={s.row}><Link href="/markets" style={s.link}>Or choose market outcomes yourself</Link><ActionButton title={busy ? 'Reading the field…' : 'Find exact markets'} disabled={busy || !slip.ready || !slip.editor.text.trim()} onPress={() => void build()} /></View>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9 }}>{prompts.map(([id, label]) => <Pressable key={id} accessibilityRole="button" disabled={busy} onPress={() => void build(id)} style={s.prompt}><Text style={{ color: '#28533b', fontSize: 12, fontWeight: '700' }}>{label} ↗</Text></Pressable>)}</ScrollView>
    {busy ? <View style={s.thinking}><ActivityIndicator color="#aaf281" /><Text style={{ color: '#d9f2ca' }}>Reading the field. Checking the exact terms.</Text></View> : null}
    {reply ? <View accessibilityLabel="Gambo Co-Pilot Response" onLayout={(e) => { if (scrollReply.current) { scrollReply.current = false; stream.current?.scrollTo({ y: e.nativeEvent.layout.y - 15, animated: true }); } }} style={s.reply}><View style={s.row}><Text style={s.replyLabel}>✦ GAMBO CO-PILOT</Text><Text style={{ color: '#a8c59b', fontSize: 10 }}>{reply.engine === 'catalog-copilot' ? `CATALOG INTELLIGENCE${sandbox.enabled ? ' · LOCAL' : ''}` : `STRUCTURED ${reply.engine.toUpperCase()} · REVIEW REQUIRED`}</Text></View><Text style={s.replyTitle}>{reply.headline}</Text>
      {reply.selections.map((item) => <Text key={legKey(item.leg)} style={s.replyText}>✓ {item.label}</Text>)}
      <Text style={s.replyText}>{reply.explanation}</Text><Text style={s.replyText}>Suggested settlement: {reply.recommendedMode.toUpperCase()}. Your reviewed mode stays in the slip; no spending is authorized.</Text>
      {reply.questions.map((question) => <Text key={question} style={{ color: '#fff2ba', lineHeight: 21 }}>{question}</Text>)}
      {reply.questions.some((q) => q.includes('passing touchdowns')) ? <ActionButton title="Yes — passing touchdowns" secondary disabled={busy} onPress={() => void build(undefined, true)} /> : null}
      {reply.alternatives.map((alternative) => <View key={alternative.id} style={{ gap: 9, borderTopWidth: 1, borderColor: '#496b46', paddingTop: 12 }}><Text style={s.replyText}>{alternative.explanation}</Text><ActionButton title={`Apply different bet: ${alternative.selection.label}`} secondary disabled={busy || reply.questions.some((q) => !q.startsWith('Opponent under'))} onPress={() => void apply(reply, alternative).then(() => setReply({ ...reply, questions: [], alternatives: [], explanation: 'You explicitly selected a different winning condition. Review the new revision in your slip.' })).catch((e) => setNotice(consumerMessage(e)))} /></View>)}
      {!reply.questions.length && reply.selections.length ? <View style={s.row}><Text style={{ color: '#bdf394', fontWeight: '800' }}>Added to your persistent slip ↓</Text><Pressable accessibilityRole="button" onPress={() => ui.setExpanded(true)}><Text style={{ color: '#fff', padding: 10 }}>Open slip ↗</Text></Pressable></View> : null}
    </View> : null}
    {slip.editor.selections.length ? <View style={s.row}><ActionButton title="AI Deep Edge Scan · 1 Fuel" secondary disabled={busy || !!sandbox.pending} onPress={() => void scan('deep_scan')} /><ActionButton title="Auto-Hedge Calculator · 1 Fuel" secondary disabled={busy || !!sandbox.pending} onPress={() => void scan('hedge')} /></View> : null}
    {analysis ? <View style={s.analysis}><Text style={{ fontSize: 19, fontWeight: '800', color: '#173c2e' }}>⚡ {analysis.heading}</Text><Text style={{ color: '#4d6c4e', lineHeight: 23 }}>{analysis.summary}</Text></View> : null}
    <View style={s.row}><View style={{ gap: 5 }}><Text style={s.section}>The market matrix.</Text><Text style={{ color: '#6b8761', fontSize: 10 }}>{reference?.available ? `Kalshi public feed connected · ${reference.count} markets inspected · exact-pair review required` : 'Kalshi reference offline / checking · simulated edges labeled separately'}</Text></View><Link href="/markets" style={s.link}>Full board ↗</Link></View>
    <LeagueTabs league={league} onChange={setLeague} />
    {catalog.loading ? <ActivityIndicator accessibilityLabel="Loading markets" color="#087f50" /> : null}
    {catalog.error ? <Text accessibilityRole="alert">{catalog.error}</Text> : null}
    <MarketBoard markets={catalog.markets.slice(0, 6)} events={catalog.events} onNotice={setNotice} />
    {!slip.ready ? <Text accessibilityRole="alert">{slip.error || 'Restoring your slip…'}</Text> : null}
    {slip.error ? <ActionButton title="Restore draft" secondary onPress={() => void hydrateSlip()} /> : null}
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
  </ScrollView></SafeAreaView>;
}
const s = StyleSheet.create({ safe: { flex: 1, backgroundColor: '#f4f7ef' }, screen: { padding: 22, paddingBottom: 240, gap: 19, maxWidth: 1040, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }, eyebrow: { color: '#778b6a', fontSize: 10, letterSpacing: 1.8, fontWeight: '800' },
  hero: { fontSize: 46, lineHeight: 53, letterSpacing: -2, fontWeight: '900', color: '#12382a' }, subtitle: { fontSize: 16, color: '#73866a' }, link: { color: '#087f50', fontSize: 12, paddingVertical: 8, fontWeight: '700' },
  composer: { borderRadius: 24, padding: 22, backgroundColor: '#fff', borderWidth: 1, borderColor: '#dfebd5', gap: 14 }, label: { color: '#7b9372', fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  input: { minHeight: 90, textAlignVertical: 'top', fontSize: 22, lineHeight: 31, color: '#173c2e' }, prompt: { borderRadius: 20, borderWidth: 1, borderColor: '#d8e6ce', backgroundColor: '#ecf3e6', padding: 13, minHeight: 46 },
  thinking: { padding: 20, borderRadius: 20, backgroundColor: '#173c2e', flexDirection: 'row', gap: 14, alignItems: 'center' }, reply: { padding: 23, borderRadius: 24, backgroundColor: '#173c2e', gap: 15 },
  replyLabel: { color: '#b5ed8c', fontSize: 11, fontWeight: '900', letterSpacing: 1.5 }, replyTitle: { color: '#eeffe3', fontSize: 25, fontWeight: '900', letterSpacing: -0.6 }, replyText: { color: '#cce0bf', fontSize: 14, lineHeight: 23 },
  section: { color: '#173c2e', fontSize: 26, fontWeight: '900', letterSpacing: -0.8 }, analysis: { padding: 19, gap: 10, borderRadius: 19, backgroundColor: '#e7f4d9' } });
