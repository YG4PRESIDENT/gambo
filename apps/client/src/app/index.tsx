import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Leg, legKey } from '@gambo/core/bets';
import { formatUnits, parseUnits } from '@gambo/core/money';
import { catalogMarketSchema, type CatalogMarket } from '@gambo/core/markets';
import { apiRequest, apiV1Request } from '../api';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { useAccountBootstrap } from '../features/account/useAccountBootstrap';
import { decodeInterpretation, type Interpretation, type InterpretationAnswers } from '../features/create/interpretation';
import { SharedSlipActions } from '../features/sharing/SharedSlipActions';
import { acceptQuote, editSlip, getSlip, hydrateSlip, sealSlip, synchronizeSlip, useSlip, type Selection } from '../state/slip';

export default function CreateScreen() {
  const router = useRouter();
  const wallet = useGamboWallet();
  const account = useAccountBootstrap(wallet);
  const slip = useSlip();
  const editor = slip.editor;
  const [league, setLeague] = useState<'nfl' | 'cfb' | 'nba'>('nfl');
  const [markets, setMarkets] = useState<CatalogMarket[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [interpretation, setInterpretation] = useState<Interpretation | null>(null);
  const [answers, setAnswers] = useState<InterpretationAnswers>({});
  const [corrections, setCorrections] = useState<Record<string, string>>({});
  const interpretationEditor = useRef(editor);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const locked = !slip.ready || busy;
  useEffect(() => {
    const controller = new AbortController();
    // Clear the previous competition before its replacement inventory arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true); setMarkets([]); setCatalogError('');
    apiRequest(`/api/catalog?competition=${league}&limit=25`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setMarkets(catalogMarketSchema.array().parse(data.markets)); })
      .catch((error: unknown) => { if (!controller.signal.aborted) setCatalogError(error instanceof Error ? error.message : 'Catalog unavailable.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [league, catalogAttempt]);
  // Answers reference exact source clauses and cannot survive an editor change.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setInterpretation(null); setAnswers({}); setCorrections({}); }, [editor]);
  function change(patch: Parameters<typeof editSlip>[0]) {
    setNotice('');
    void editSlip(patch).catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Slip not saved.'));
  }
  function select(market: CatalogMarket, outcomeIndex: number) {
    const selections = editor.selections.filter((selection) => selection.leg.marketId !== market.id);
    if (!editor.selections.some((selection) => selection.leg.marketId === market.id && selection.leg.outcomeIndex === outcomeIndex)) {
      if (selections.length >= 10) { setNotice('This builder supports up to 10 legs.'); return; }
      const outcome = market.outcomes.find((value) => value.index === outcomeIndex);
      selections.push({ leg: { eventId: market.eventId, marketId: market.id, outcomeIndex }, label: `${market.question} — ${outcome?.label ?? outcomeIndex}`, weight: '0' });
    }
    change({ selections });
  }
  async function save() {
    try { const draft = await sealSlip(); setNotice(`Saved immutable revision ${draft.revision}. No price or bet has been created.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Check your take, exact selections and positive amount.'); }
  }
  async function quote() {
    if (inFlight.current || slip.pending) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const key = account.key;
    const originalEditor = getSlip().editor;
    const epoch = getSlip().contextEpoch;
    const guard = () => account.current.current === key && getSlip().editor === originalEditor && getSlip().contextEpoch === epoch;
    try {
      const draft = await sealSlip();
      if (!wallet.authenticated) { router.push('/account'); return; }
      if (account.state !== 'ready') throw new Error('Verify your account in Account first; your slip remains saved.');
      const token = await wallet.getAccessToken();
      if (!token || !guard()) throw new Error('Account changed. Sign in and request fresh terms.');
      await synchronizeSlip(token, guard);
      if (!guard()) throw new Error('Slip changed. Request a new quote.');
      const result = await apiV1Request<{ quote: unknown }>('/api/v1/quotes', { token, body: { draftId: draft.draftId, draftRevisionId: draft.id } });
      if (!guard()) throw new Error('Account or slip changed. This quote was discarded.');
      const fresh = acceptQuote(result.quote, draft);
      router.push({ pathname: '/review/[quoteId]', params: { quoteId: fresh.id } });
    } catch (error) { setNotice(`${error instanceof Error ? error.message : 'Quote unavailable.'} No mode was changed and no bet was placed. Request fresh terms when available.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function interpret() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const original = getSlip().editor;
    interpretationEditor.current = original;
    const key = account.key;
    try {
      const token = wallet.authenticated ? await wallet.getAccessToken() : null;
      const contextAnswers: InterpretationAnswers = { ...answers, budgetUnits: parseUnits(original.stake).toString(), mode: original.mode,
        ...(original.mode === 'basket' && !answers.weightsBps && original.selections.length >= 2 ? { weightsBps: original.selections.map((selection) => Number(selection.weight)) } : {}) };
      const result = await apiV1Request<unknown>('/api/v1/interpret', { token, body: { text: original.text, answers: contextAnswers } });
      if (getSlip().editor !== original || account.current.current !== key) throw new Error('Take or account changed; interpretation was discarded.');
      setInterpretation(decodeInterpretation(result));
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Interpretation unavailable. Select exact markets manually.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function applyInterpretation() {
    if (interpretation?.status !== 'resolved' || !interpretation.proposal || interpretationEditor.current !== getSlip().editor) return;
    const proposal = interpretation.proposal;
    const selections: Selection[] = proposal.legs.map((leg: Leg, index: number) => {
      const candidate = interpretation.clauses.flatMap((clause) => clause.candidates).find((candidate) => candidate.leg && legKey(candidate.leg) === legKey(leg));
      return { leg, label: candidate?.exactTerms ?? `Event ${leg.eventId} · Market ${leg.marketId} · Outcome ${leg.outcomeIndex}`, weight: proposal.mode === 'basket' ? String(proposal.weightsBps[index]) : '0' };
    });
    // Suggestions change selections only. Mode, max debit and Basket consent remain the user's choices.
    change({ selections });
  }
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.top}><Text style={styles.title}>Back your take.</Text><Link href="/account">Account</Link></View>
    {!slip.ready ? <><Text accessibilityRole="alert">{slip.error || 'Restoring your saved slip…'}</Text>{slip.error ? <Button title="Retry restore (do not overwrite)" onPress={() => void hydrateSlip()} /> : <ActivityIndicator />}</> : null}
    {slip.ready ? <Text>{slip.saving ? 'Saving on this device…' : slip.error ? `Not saved: ${slip.error}` : 'Slip saved on this device. Restoring never places a bet.'}</Text> : null}
    {slip.ready && slip.error ? <Button title="Retry saving this slip" onPress={() => change({})} /> : null}
    <TextInput style={styles.input} accessibilityLabel="Your sports take" placeholder="What exactly do you think happens?" multiline maxLength={4000} editable={!locked} value={editor.text} onChangeText={(text) => change({ text })} />
    <Button title="Interpret take / choose exact terms" disabled={locked || !editor.text.trim()} onPress={() => void interpret()} />
    {interpretation ? <View style={styles.card}><Text accessibilityRole="alert">{interpretation.status}: {interpretation.message}</Text><Text selectable>{interpretation.coverage}</Text>{interpretation.questions.map((question, index) => <Text key={index} selectable>{question}</Text>)}
      {interpretation.clauses.map((clause) => <View key={clause.id} style={styles.card}><Text selectable>{clause.details}</Text>
        <TextInput style={styles.input} accessibilityLabel={`Exact correction for ${clause.sourceText}`} multiline editable={!locked} value={corrections[clause.id] ?? clause.sourceText} onChangeText={(text) => setCorrections({ ...corrections, [clause.id]: text })} />
        <Button title="Use this explicit clause correction" disabled={locked} onPress={() => setAnswers({ ...answers, corrections: [...(answers.corrections ?? []).filter((value) => value.clauseId !== clause.id), { clauseId: clause.id, sourceText: clause.originalText, text: corrections[clause.id] ?? clause.sourceText }], selections: (answers.selections ?? []).filter((value) => value.clauseId !== clause.id) })} />
        {clause.candidates.map((candidate) => <View key={candidate.id} style={styles.card}><Text selectable>{candidate.exactTerms}</Text><Text selectable>{candidate.details}</Text><Button title={(answers.selections ?? []).some((selection) => selection.candidateId === candidate.id && selection.clauseId === clause.id) ? '✓ Exact candidate terms accepted' : candidate.selectable ? 'Accept these exact terms as my manual selection' : 'Unavailable — missing canonical terms / rules'} disabled={locked || !candidate.selectable} onPress={() => setAnswers({ ...answers, selections: [...(answers.selections ?? []).filter((value) => value.clauseId !== clause.id), { clauseId: clause.id, sourceText: clause.sourceText, candidateId: candidate.id, acceptExactTerms: true }] })} /></View>)}
      </View>)}
      {editor.mode === 'basket' && interpretation.clauses.length >= 2 ? <><Text>Explicit proposal weights (basis points, total 10000):</Text>{interpretation.clauses.map((clause, index) => <TextInput key={clause.id} style={styles.input} accessibilityLabel={`Proposal weight for ${clause.sourceText}`} keyboardType="number-pad" maxLength={5} editable={!locked} value={String(answers.weightsBps?.[index] ?? 0)} onChangeText={(weight) => { if (/^\d{0,5}$/.test(weight)) { const weightsBps = interpretation.clauses.map((_, i) => answers.weightsBps?.[i] ?? 0); weightsBps[index] = Number(weight); setAnswers({ ...answers, weightsBps }); } }} />)}</> : null}
      <Button title="Send reviewed choices / clarification" disabled={locked} onPress={() => void interpret()} />
      {interpretation.status === 'resolved' && interpretation.proposal ? <><Text>Resolved proposal — still not a quote. Mode and amount remain your explicit choices below.</Text>{interpretation.proposal.legs.map((leg) => <Text key={legKey(leg)}>Event {leg.eventId} · Market {leg.marketId} · Outcome {leg.outcomeIndex}</Text>)}<Button title="Apply suggested selections only" disabled={locked} onPress={applyInterpretation} /></> : null}
    </View> : null}
    <View style={styles.top}><Text style={styles.heading}>Your slip</Text><Link href="/slips">Saved slips / start blank</Link></View>
    <View style={styles.row}>{(['single', 'combo', 'basket'] as const).map((mode) => <Button key={mode} title={mode === 'single' ? 'Single' : mode === 'combo' ? 'Combo / Parlay' : 'Independent Basket'} disabled={locked || editor.mode === mode} onPress={() => change({ mode })} />)}</View>
    <Text>{editor.mode === 'single' ? 'One exact contract.' : editor.mode === 'combo' ? '2–10 compatible legs in one actual Combo. All must win under venue rules. A failed Combo never becomes a Basket.' : '2–10 separately settling positions. Partial execution is possible; batching/FOK does not make the Basket atomic.'}</Text>
    {editor.selections.map((selection, index) => <View style={styles.card} key={legKey(selection.leg)}><Text selectable>{selection.label}</Text><Text selectable>{legKey(selection.leg)}</Text><Button title="Remove selection" disabled={locked} onPress={() => change({ selections: editor.selections.filter((_, i) => i !== index) })} />{editor.mode === 'basket' ? <TextInput style={styles.input} accessibilityLabel={`Weight in basis points for selection ${index + 1}`} keyboardType="number-pad" maxLength={5} editable={!locked} value={selection.weight} onChangeText={(weight) => { if (/^\d*$/.test(weight)) change({ selections: editor.selections.map((value, i) => i === index ? { ...value, weight } : value) }); }} /> : null}</View>)}
    {!editor.selections.length ? <Text>No selections yet. Choose exact outcomes below.</Text> : null}
    {editor.mode === 'basket' ? <><Text>Weights are basis points; every leg must have a positive weight and the total must be 10000. Fees are included within each budget cap.</Text><Button title="Set equal weights (requires fresh consent)" disabled={locked || editor.selections.length < 2} onPress={() => { const count = editor.selections.length; const base = Math.floor(10000 / count); change({ selections: editor.selections.map((value, i) => ({ ...value, weight: String(base + (i < 10000 % count ? 1 : 0)) })) }); }} /><Button title={editor.basketConsent ? '✓ Independent settlement and weights reviewed' : 'I reviewed these weights and independent settlement'} disabled={locked} onPress={() => change({ basketConsent: !editor.basketConsent })} /></> : null}
    <Text>Maximum all-in trading debit (pUSD), including disclosed fees:</Text>
    <TextInput style={styles.input} accessibilityLabel="Maximum all-in trading amount" keyboardType="decimal-pad" maxLength={40} editable={!locked} value={editor.stake} onChangeText={(stake) => change({ stake })} />
    <Button title="Save immutable revision" disabled={locked} onPress={() => void save()} />
    {slip.revisions.at(-1) ? <Text>Revision {slip.revisions.at(-1)!.revision} · {formatUnits(BigInt(slip.revisions.at(-1)!.input.budgetUnits))} pUSD cap. Editing requires a new reviewed revision.</Text> : null}
    {slip.pending ? <><Text accessibilityRole="alert">A previous submission needs reconciliation. Do not buy another copy. Marker: {slip.pending.challengeId}</Text><Link href="/account">Account and recovery</Link></> : null}
    {wallet.authenticated && account.state !== 'ready' ? <><Text accessibilityRole="alert">{account.message || 'Verifying account…'}</Text><Button title="Retry account verification" disabled={account.state === 'loading'} onPress={account.retry} /></> : null}
    <Button title={busy ? 'Checking…' : wallet.authenticated ? 'Request fresh quote / check provider availability' : 'Save slip & continue to sign in'} disabled={locked || !!slip.pending || (wallet.authenticated && account.state !== 'ready')} onPress={() => void quote()} />
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
    <Text>Provider-required states are not executable prices. Funding completion alone is not proof of spendable pUSD.</Text>
    <SharedSlipActions wallet={wallet} account={account} />
    <Text style={styles.heading}>Choose exact market outcomes</Text>
    <View style={styles.row}>{(['nfl', 'cfb', 'nba'] as const).map((id) => <Button key={id} title={id.toUpperCase()} disabled={league === id || locked} onPress={() => setLeague(id)} />)}</View>
    <Text>Catalog marks are indicative, not executable odds. Inventory is bounded and not exhaustive.</Text>
    {loading ? <ActivityIndicator accessibilityLabel="Loading real market data" /> : null}
    {catalogError ? <><Text accessibilityRole="alert">{catalogError}</Text><Button title="Retry catalog" onPress={() => setCatalogAttempt((value) => value + 1)} /></> : null}
    {!loading && !catalogError && !markets.length ? <Text>No matching catalog inventory is available. Your saved selections have not changed.</Text> : null}
    {markets.map((market) => <View key={market.id} style={styles.card}><Text style={styles.heading}>{market.question}</Text><Text>{market.marketType} · CLOB {market.clobStatus} · Combo {market.comboStatus}</Text><View style={styles.row}>{market.outcomes.map((outcome) => <Pressable key={outcome.index} disabled={locked} style={[styles.option, editor.selections.some((selection) => selection.leg.marketId === market.id && selection.leg.outcomeIndex === outcome.index) && styles.selected]} onPress={() => select(market, outcome.index)} accessibilityRole="button" accessibilityLabel={`${market.question}: ${outcome.label}`}><Text>{outcome.label}</Text></Pressable>)}</View></View>)}
  </ScrollView></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fafafa' }, screen: { padding: 18, gap: 12, paddingBottom: 50 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, title: { fontSize: 27, fontWeight: '700' }, heading: { fontSize: 17, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: '#bfc3c7', borderRadius: 8, padding: 12, backgroundColor: '#fff' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, card: { paddingVertical: 12, gap: 8, borderBottomWidth: 1, borderColor: '#ddd' },
  option: { padding: 10, borderWidth: 1, borderColor: '#aaa', borderRadius: 8 }, selected: { backgroundColor: '#cfebdc' },
});
