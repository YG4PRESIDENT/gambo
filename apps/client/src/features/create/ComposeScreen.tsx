import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { legKey } from '@gambo/core/bets';
import { parseUnits } from '@gambo/core/money';
import type { PhaseOneCompetition } from '@gambo/core/markets';
import type { SandboxQuote } from '@gambo/core/sandbox';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { MarketBoard } from '../markets/MarketBoard';
import { LeagueTabs } from '../markets/LeagueTabs';
import { useMarketCatalog } from '../markets/useMarketCatalog';
import { decodeInterpretation, type InterpretationAnswers } from './interpretation';
import { acceptQuote, editSlip, getSlip, hydrateSlip, sealSlip, synchronizeSlip, useSlip, type Selection } from '../../state/slip';
import { getFinancialReference, useFinancialReference } from '../../state/financial';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { consumerMessage, dollars, exactDollars, multiplier, stakeLabel } from '../../presentation/money';
import { useSlipPreview } from './useSlipPreview';
import { SharedSlipActions } from '../sharing/SharedSlipActions';

export default function ComposeScreen() {
  const router = useRouter(), wallet = useGamboWallet(), account = useAccountBootstrap(wallet), sandbox = useSandbox();
  const slip = useSlip(), editor = slip.editor, financial = useFinancialReference();
  const wide = useWindowDimensions().width >= 900;
  const [league, setLeague] = useState<PhaseOneCompetition>('nfl');
  const catalog = useMarketCatalog(league);
  const { preview, error: previewError } = useSlipPreview(editor);
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [feeOpen, setFeeOpen] = useState(false);
  const [questions, setQuestions] = useState<string[]>([]), [answers] = useState<InterpretationAnswers>({});
  const [confirmation, setConfirmation] = useState<SandboxQuote | null>(null);
  const inFlight = useRef(false), loginIntent = useRef<{ editor: typeof editor } | null>(null);
  const current = useRef({ sandbox, wallet });
  useEffect(() => { current.current = { sandbox, wallet }; });
  const authenticated = sandbox.enabled ? sandbox.authenticated : wallet.authenticated;
  const selected = editor.selections.length;
  const locked = !slip.ready || busy || (!sandbox.enabled && !!slip.pending);
  let validStake = false;
  try { validStake = parseUnits(editor.stake) > 0n; } catch { /* incomplete custom input */ }
  const validMode = editor.mode === 'single' ? selected === 1 : editor.mode === 'combo' && selected >= 2 && selected <= 10;
  function change(patch: Parameters<typeof editSlip>[0]) {
    setNotice(''); setQuestions([]);
    void editSlip(patch).catch(() => setNotice('Couldn’t save your changes. Try again.'));
  }
  async function execute(quote: SandboxQuote) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice('');
    try {
      await sandbox.execute(quote); setConfirmation(null); router.push('/bets');
    } catch (error) { setNotice(consumerMessage(error)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function requestQuote(executeMatching: boolean) {
    if (!getSlip().editor.text.trim()) await editSlip({ text: 'Manual selections (no written take).' });
    const original = getSlip().editor;
    const guard = () => getSlip().editor === original;
    const draft = await sealSlip();
    if (sandbox.enabled) {
      const result = await current.current.sandbox.quote({ kind: 'buy', draftRevisionId: draft.id, input: draft.input,
        source: current.current.sandbox.source, previewFingerprint: preview?.fingerprint });
      if (!guard()) throw new Error('Your picks changed. Review the updated slip.');
      if (executeMatching && result.matchesPreview) {
        await current.current.sandbox.execute(result.quote); router.push('/bets');
      } else setConfirmation(result.quote);
      return;
    }
    const key = account.key, token = await current.current.wallet.getAccessToken();
    if (!token || account.state !== 'ready') throw new Error('Finish signing in, then continue.');
    const ownedGuard = () => guard() && account.current.current === key;
    await synchronizeSlip(token, ownedGuard);
    const result = await apiV1Request<{ quote: unknown }>('/api/v1/quotes', { token, body: { draftId: draft.draftId, draftRevisionId: draft.id } });
    if (!ownedGuard()) throw new Error('Your slip changed. Review the latest picks.');
    const fresh = acceptQuote(result.quote, draft);
    router.push({ pathname: '/review/[quoteId]', params: { quoteId: fresh.id } });
  }
  async function primary() {
    if (inFlight.current || !selected) return;
    if (!authenticated) {
      loginIntent.current = { editor: getSlip().editor };
      if (sandbox.enabled) sandbox.openLogin();
      else { try { await wallet.login(); } catch { loginIntent.current = null; setNotice('Sign-in is not connected yet. Your picks are saved.'); } }
      return;
    }
    inFlight.current = true; setBusy(true); setNotice('');
    try { await requestQuote(true); }
    catch (error) {
      if (error instanceof Error && error.message.includes('already in My Bets')) router.push('/bets');
      else setNotice(consumerMessage(error));
    } finally { inFlight.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (!authenticated || !loginIntent.current || (!sandbox.enabled && account.state !== 'ready')) return;
    const intent = loginIntent.current; loginIntent.current = null;
    if (getSlip().editor !== intent.editor) { setNotice('Your picks changed. Review your slip.'); return; }
    inFlight.current = true; setBusy(true);
    // Signing in opens a fresh final confirmation, never signs or purchases by itself.
    void requestQuote(false).catch((error) => setNotice(consumerMessage(error))).finally(() => { inFlight.current = false; setBusy(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, account.state]);
  async function build() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice(''); setQuestions([]);
    const original = getSlip().editor;
    try {
      if (sandbox.enabled) {
        const result = await apiV1Request<{ selections: Selection[]; questions: string[]; mentionedAmount: string | null }>('/api/v1/sandbox/interpret', { body: { text: original.text, source: sandbox.source } });
        if (getSlip().editor !== original) return;
        if (result.questions.length) { setQuestions(result.questions); return; }
        if (!result.selections.length) { setQuestions(['Choose the team and game you want to back.']); return; }
        await editSlip({ selections: result.selections, ...(result.mentionedAmount ? { stake: result.mentionedAmount } : {}) });
        if (result.selections.length > 1 && original.mode === 'single') setNotice('Picks matched. Choose Combo to combine them.');
      } else {
        const result = decodeInterpretation(await apiV1Request('/api/v1/interpret', { body: { text: original.text, answers: { ...answers, budgetUnits: parseUnits(original.stake).toString(), mode: original.mode } } }));
        if (getSlip().editor !== original) return;
        if (result.status === 'resolved' && result.proposal) {
          const selections = result.proposal.legs.map((leg) => {
            const candidate = result.clauses.flatMap((clause) => clause.candidates).find((candidate) => candidate.leg && legKey(candidate.leg) === legKey(leg));
            return { leg, label: candidate?.exactTerms.split(' | ').slice(0, 3).join(' · ') ?? `Market ${leg.marketId}`, weight: '0' };
          });
          await editSlip({ selections });
        } else setQuestions(['Pick the exact outcome below to finish this take.']);
      }
    } catch { setNotice('Couldn’t match that take. Pick a market below.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const price = !sandbox.enabled && selected === 1 ? catalog.markets.find((market) => market.id === editor.selections[0]!.leg.marketId)?.outcomes.find((outcome) => outcome.index === editor.selections[0]!.leg.outcomeIndex)?.referencePrice : null;
  const liveEstimate = validStake && price && Number(price) > 0 ? Number(editor.stake) / Number(price) : null;
  const cta = !selected ? 'Select a Market Above to Build Slip' : `${authenticated ? 'Lock In Supertake' : 'Continue to Lock In'} (${stakeLabel(editor.stake)})`;
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.hero}><View style={styles.row}><Text style={styles.eyebrow}>YOUR OPINION. YOUR EDGE.</Text><Link href="/slips" style={styles.link}>Your slips ↗</Link></View>
      <Text accessibilityRole="header" style={styles.title}>Back your take.</Text><Text style={styles.subtitle}>Drop your sports take. AI builds the slip.</Text></View>
    <SharedSlipActions wallet={wallet} account={account} incomingOnly />
    <View style={[styles.columns, !wide && { flexDirection: 'column' }]}>
      <View style={{ flex: 1, gap: 22 }}>
        <View style={styles.card}><Text style={styles.kicker}>01 / YOUR TAKE</Text>
          <TextInput style={styles.take} accessibilityLabel="Your sports take" placeholder="Broncos win. Lakers too. What’s your take?" multiline maxLength={4000} editable={!locked} value={editor.text} onChangeText={(text) => change({ text })} />
          <ActionButton title={busy ? 'Building your slip…' : 'Find exact markets'} disabled={locked || !editor.text.trim()} onPress={() => void build()} />
          <Link href="/markets" style={styles.centerLink}>Or choose market outcomes yourself</Link>
        </View>
        {questions.length ? <View style={styles.note}>{questions.map((question) => <Text key={question}>{question}</Text>)}</View> : null}
        <View style={{ gap: 14 }}><View style={styles.row}><Text style={styles.section}>Pick your side</Text><Link href="/markets" style={styles.link}>View all ↗</Link></View>
          <LeagueTabs league={league} onChange={setLeague} />
          {catalog.loading ? <ActivityIndicator accessibilityLabel="Loading markets" color="#087f50" /> : null}
          {catalog.error ? <Text accessibilityRole="alert">{catalog.error}</Text> : null}
          <MarketBoard markets={catalog.markets.slice(0, 4)} events={catalog.events} onNotice={setNotice} />
        </View>
      </View>
      <View style={[styles.slip, wide ? { width: 365 } : { width: '100%' }]}>
        <View style={styles.row}><Text style={styles.kicker}>02 / YOUR SLIP</Text><Text style={styles.badge}>{selected} {selected === 1 ? 'pick' : 'picks'}</Text></View>
        <View style={styles.modes}>{(['single', 'combo'] as const).map((mode) => <Pressable key={mode} accessibilityRole="button" accessibilityLabel={mode === 'single' ? 'Single' : 'Combo'} accessibilityState={{ selected: editor.mode === mode }} disabled={locked} onPress={() => change({ mode })} style={[styles.mode, editor.mode === mode && styles.activeMode]}><Text style={[styles.modeText, editor.mode === mode && { color: '#fff' }]}>{mode === 'single' ? 'Single' : 'Combo'}</Text></Pressable>)}</View>
        {selected ? <View style={{ gap: 12 }}>{editor.selections.map((selection, index) => <View key={legKey(selection.leg)} style={styles.selection}><View style={styles.selectionDot}><Text style={{ color: '#148354', fontWeight: '800' }}>{index + 1}</Text></View><Text style={styles.pickLabel}>{selection.label}</Text><Pressable accessibilityRole="button" accessibilityLabel={`Remove selection ${index + 1}`} onPress={() => change({ selections: editor.selections.filter((_, i) => i !== index) })}><Text style={styles.remove}>×</Text></Pressable></View>)}</View> : <View style={styles.empty}><Text style={{ fontSize: 28 }}>↗</Text><Text style={styles.emptyText}>A good take starts with a pick.</Text></View>}
        {editor.mode === 'combo' ? <Text style={styles.small}>All picks must win.</Text> : null}
        <Text style={styles.amountLabel}>Stake ($)</Text><View style={styles.presets}>{[10, 25, 50, 100].map((amount) => <Pressable key={amount} accessibilityRole="button" accessibilityLabel={`$${amount}`} accessibilityState={{ selected: editor.stake === String(amount) }} disabled={locked} style={[styles.chip, editor.stake === String(amount) && styles.activeChip]} onPress={() => change({ stake: String(amount) })}><Text style={{ fontWeight: '700', color: '#173c2e' }}>${amount}</Text></Pressable>)}</View>
        <View style={styles.amountWrap}><Text style={styles.dollarSign}>$</Text><TextInput style={styles.amount} accessibilityLabel="Stake ($)" keyboardType="decimal-pad" maxLength={40} editable={!locked} value={editor.stake} onChangeText={(stake) => change({ stake })} /></View>
        {selected ? <View style={styles.estimate}><View><Text style={styles.small}>{sandbox.enabled ? 'Multiplier' : 'Implied odds'}</Text><Text style={styles.odds}>{preview ? multiplier(preview.oddsPpm) : liveEstimate ? `${(1 / Number(price)).toFixed(2)}×` : '—'}</Text></View><View style={{ alignItems: 'flex-end' }}><Text style={styles.small}>Estimated Payout</Text><Text accessibilityLabel="Estimated payout" style={styles.payout}>{preview ? dollars(preview.payoutUnits) : liveEstimate ? `$${liveEstimate.toFixed(2)}` : '—'}</Text></View></View> : null}
        <Pressable accessibilityRole="button" aria-expanded={feeOpen} accessibilityState={{ expanded: feeOpen }} onPress={() => setFeeOpen(!feeOpen)} style={styles.feeRow}><Text style={styles.small}>Implied Spread & Builder Fee</Text><Text style={styles.small}>{feeOpen ? '−' : '+'}</Text></Pressable>
        {feeOpen ? <Text style={styles.small}>{preview ? `Spread ${dollars(preview.spreadUnits)} · Builder ${dollars(preview.builderFeeUnits)}${preview.pricingSource === 'sandbox-joint-model' ? ' · Sandbox joint model' : ' · Sandbox quote'}` : 'Final pricing and fees are shown at confirmation.'}</Text> : null}
        {selected && !validMode ? <Text style={styles.small}>Choose {selected > 1 ? 'Combo for multiple picks.' : 'Single for one pick.'}</Text> : null}
        {selected && previewError && sandbox.enabled && validMode ? <Text style={styles.small}>{consumerMessage(new Error(previewError))}</Text> : null}
        <View style={styles.actions}><View style={{ flex: 1 }}><ActionButton title={busy ? 'Locking in…' : cta} disabled={locked || !selected || !validStake || !validMode || (sandbox.enabled ? !sandbox.ready || !!sandbox.pending || (!!authenticated && !preview) : !financial.ready || !!financial.marker)} onPress={() => void primary()} /></View>
          <Pressable accessibilityRole="button" accessibilityLabel="Share selections" disabled={!selected} style={styles.share} onPress={() => { void Clipboard.setStringAsync(editor.selections.map((selection) => selection.label).join('\n')).then(() => setNotice('Selections copied.')); }}><Text style={{ fontSize: 23, color: '#173c2e' }}>↗</Text></Pressable>
        </View>
        {sandbox.pending || (!sandbox.enabled && (slip.pending || getFinancialReference().marker)) ? <Link href="/account" style={styles.link}>Check pending order →</Link> : null}
      </View>
    </View>
    {!slip.ready ? <Text accessibilityRole="alert">{slip.error ? 'Couldn’t restore your draft.' : 'Loading your slip…'}</Text> : null}
    {slip.error ? <ActionButton title="Restore draft" secondary onPress={() => void hydrateSlip()} /> : null}
    {notice ? <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text> : null}
  </ScrollView>
  <Modal visible={!!confirmation} transparent animationType="none" onRequestClose={() => { if (!busy) setConfirmation(null); }}><View style={styles.overlay}><View style={styles.sheet}>
    <Text style={styles.section}>Ready to back it?</Text>{confirmation?.preview?.legs.map((leg) => <Text key={legKey(leg)} style={styles.pickLabel}>{leg.label}</Text>)}
    {confirmation?.preview ? <><View style={styles.row}><Text>Stake</Text><Text style={styles.bold}>{exactDollars(confirmation.amountUnits)}</Text></View><View style={styles.row}><Text>Multiplier</Text><Text style={styles.bold}>{multiplier(confirmation.preview.oddsPpm)}</Text></View><View style={styles.row}><Text>Estimated payout</Text><Text style={styles.payout}>{dollars(confirmation.resultUnits)}</Text></View><Text style={styles.small}>Builder {dollars(confirmation.preview.builderFeeUnits)} · Spread {dollars(confirmation.preview.spreadUnits)} · Sandbox</Text></> : null}
    <ActionButton title={busy ? 'Locking in…' : `Lock In Supertake (${confirmation ? exactDollars(confirmation.amountUnits) : ''})`} disabled={busy} onPress={() => confirmation && void execute(confirmation)} />
    <ActionButton title="Keep editing" secondary disabled={busy} onPress={() => setConfirmation(null)} />
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
  </View></View></Modal></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f4f7f2' }, screen: { padding: 22, paddingBottom: 34, gap: 24, maxWidth: 1160, width: '100%', alignSelf: 'center' },
  hero: { gap: 9 }, eyebrow: { fontSize: 10, letterSpacing: 2, color: '#718571', fontWeight: '800' }, title: { fontSize: 40, fontWeight: '900', letterSpacing: -1.5, color: '#14382a' }, subtitle: { fontSize: 16, color: '#718072' },
  columns: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' }, card: { backgroundColor: '#fff', borderRadius: 22, padding: 22, gap: 16, borderWidth: 1, borderColor: '#e5ebe3' },
  kicker: { fontSize: 11, fontWeight: '800', letterSpacing: 1.7, color: '#82907f' }, take: { minHeight: 96, fontSize: 21, lineHeight: 29, color: '#183e2b', textAlignVertical: 'top' }, centerLink: { color: '#557862', fontSize: 12, textAlign: 'center', padding: 3 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }, section: { fontSize: 23, fontWeight: '800', color: '#173c2e', letterSpacing: -0.6 }, link: { color: '#087f50', fontSize: 12, fontWeight: '700', paddingVertical: 7 },
  slip: { gap: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: '#dae6d7', padding: 20, borderRadius: 22 }, badge: { color: '#148354', backgroundColor: '#edf7e8', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, fontSize: 11, fontWeight: '700' },
  modes: { flexDirection: 'row', padding: 4, backgroundColor: '#f2f5ef', borderRadius: 12, gap: 4 }, mode: { flex: 1, alignItems: 'center', padding: 10, borderRadius: 9 }, activeMode: { backgroundColor: '#173c2e' }, modeText: { color: '#81907e', fontSize: 13, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 18, gap: 10 }, emptyText: { color: '#95a190', fontSize: 13 }, selection: { flexDirection: 'row', alignItems: 'center', gap: 10 }, selectionDot: { width: 26, height: 26, borderRadius: 9, backgroundColor: '#edf7e8', alignItems: 'center', justifyContent: 'center' }, pickLabel: { flex: 1, color: '#244333', fontSize: 14, fontWeight: '600', lineHeight: 21 }, remove: { fontSize: 24, color: '#8a9889', padding: 6 },
  amountLabel: { fontSize: 13, fontWeight: '700', color: '#455b48' }, presets: { flexDirection: 'row', gap: 7 }, chip: { flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 10, backgroundColor: '#f5f7f2', borderWidth: 1, borderColor: '#e4eade' }, activeChip: { backgroundColor: '#e6f6e2', borderColor: '#63b779' },
  amountWrap: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, backgroundColor: '#f3f6ee', borderRadius: 13 }, dollarSign: { fontSize: 24, color: '#789174', fontWeight: '600' }, amount: { flex: 1, padding: 13, fontSize: 26, color: '#173c2e', fontWeight: '800' },
  estimate: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#f0f9e9', borderRadius: 14, padding: 15 }, small: { fontSize: 11, lineHeight: 17, color: '#84907e' }, odds: { fontSize: 25, fontWeight: '800', color: '#173c2e', marginTop: 5 }, payout: { fontSize: 27, fontWeight: '900', color: '#11814c', marginTop: 4 },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }, actions: { flexDirection: 'row', gap: 9 }, share: { width: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#dce6d8', borderRadius: 12 },
  notice: { color: '#455b48', padding: 10, fontSize: 13 }, note: { gap: 8, padding: 16, backgroundColor: '#edf4e9', borderRadius: 14 }, overlay: { flex: 1, backgroundColor: '#10291faa', justifyContent: 'center', alignItems: 'center', padding: 22 }, sheet: { width: '100%', maxWidth: 440, backgroundColor: '#fff', padding: 26, borderRadius: 24, gap: 20 }, bold: { fontWeight: '800', color: '#173c2e' },
});
