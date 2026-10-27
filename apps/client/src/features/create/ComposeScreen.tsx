import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { legKey, type Leg } from '@gambo/core/bets';
import { formatUnits, parseUnits } from '@gambo/core/money';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { SharedSlipActions } from '../sharing/SharedSlipActions';
import { decodeInterpretation, type Interpretation, type InterpretationAnswers } from './interpretation';
import { acceptQuote, editSlip, getSlip, hydrateSlip, sealSlip, synchronizeSlip, useSlip, type Selection } from '../../state/slip';
import { getFinancialReference, useFinancialReference } from '../../state/financial';

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && 'issues' in error && Array.isArray(error.issues)) {
    const issue = error.issues[0] as { message?: unknown } | undefined;
    if (typeof issue?.message === 'string') return issue.message;
  }
  return error instanceof Error ? error.message : fallback;
}
export default function ComposeScreen() {
  const router = useRouter();
  const wallet = useGamboWallet();
  const account = useAccountBootstrap(wallet);
  const slip = useSlip();
  const editor = slip.editor;
  const financial = useFinancialReference();
  const ownedSaveIntent = useRef<{ revisionId: string; editor: typeof editor } | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [interpretation, setInterpretation] = useState<Interpretation | null>(null);
  const [answers, setAnswers] = useState<InterpretationAnswers>({});
  const [corrections, setCorrections] = useState<Record<string, string>>({});
  const interpretationEditor = useRef(editor);
  const locked = !slip.ready || busy || !!slip.pending;
  const hasSelections = editor.selections.length > 0;
  const saved = slip.revisions.at(-1);
  // Clause answers and corrections cannot survive a change to their exact source.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setInterpretation(null); setAnswers({}); setCorrections({}); }, [editor]);
  function change(patch: Parameters<typeof editSlip>[0]) {
    setNotice('');
    void editSlip(patch).catch((error: unknown) => setNotice(errorText(error, 'This slip was not saved.')));
  }
  async function save() {
    try { const draft = await sealSlip(); setNotice(`Saved revision ${draft.revision}. No quote or bet has been created.`); }
    catch (error) { setNotice(errorText(error, 'Check your exact selections and positive amount.')); }
  }
  async function saveOwned() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const key = account.key, originalEditor = getSlip().editor;
    try {
      const draft = await sealSlip();
      if (!wallet.authenticated) {
        ownedSaveIntent.current = { revisionId: draft.id, editor: getSlip().editor };
        await wallet.login();
        setNotice('Your exact slip is retained. Sign-in only saves ownership; it cannot authorize a bet.');
        return;
      }
      if (account.state !== 'ready') throw new Error('Finish account verification; your exact slip remains saved on this device.');
      const guard = () => account.current.current === key && getSlip().editor === originalEditor;
      const token = await wallet.getAccessToken();
      if (!token || !guard()) throw new Error('Account or slip changed. Nothing was replaced.');
      await synchronizeSlip(token, guard);
      if (guard()) setNotice(`Saved revision ${draft.revision} to your account. No quote or bet was created.`);
    } catch (error) { ownedSaveIntent.current = null; setNotice(errorText(error, 'Owned save is unavailable. Your local slip is retained.')); }
    finally { inFlight.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (!wallet.authenticated || account.state !== 'ready' || !ownedSaveIntent.current) return;
    const intent = ownedSaveIntent.current; ownedSaveIntent.current = null;
    const key = account.key;
    const guard = () => account.current.current === key && getSlip().editor === intent.editor && getSlip().revisions.at(-1)?.id === intent.revisionId;
    if (!guard()) { setNotice('The slip changed during sign-in. Review it before saving to your account.'); return; }
    inFlight.current = true; setBusy(true);
    void (async () => {
      try {
        const token = await wallet.getAccessToken();
        if (!token || !guard()) throw new Error('Account or exact slip changed during sign-in.');
        await synchronizeSlip(token, guard);
        if (guard()) setNotice('Your exact revision is saved to your account. Request fresh terms separately; nothing was purchased.');
      } catch (error) { if (account.current.current === key) setNotice(errorText(error, 'Your local slip remains saved; owned sync is unavailable.')); }
      finally { inFlight.current = false; setBusy(false); }
    })();
    // The explicit, in-memory Save intent is nonfinancial and cannot survive restart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.authenticated, account.state, account.key]);
  async function quote() {
    if (inFlight.current || slip.pending || !getFinancialReference().ready || getFinancialReference().marker) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const key = account.key, originalEditor = getSlip().editor, epoch = getSlip().contextEpoch;
    const guard = () => account.current.current === key && getSlip().editor === originalEditor && getSlip().contextEpoch === epoch;
    try {
      const draft = await sealSlip();
      if (!wallet.authenticated) {
        ownedSaveIntent.current = { revisionId: draft.id, editor: getSlip().editor };
        await wallet.login();
        setNotice('Your exact slip is retained. After sign-in, request fresh terms; login cannot place a bet.');
        return;
      }
      if (account.state !== 'ready') throw new Error('Verify your account first; your slip remains saved.');
      const token = await wallet.getAccessToken();
      if (!token || !guard()) throw new Error('Account changed. Sign in and request fresh terms.');
      await synchronizeSlip(token, guard);
      if (!guard()) throw new Error('Slip changed. Request a new quote.');
      const result = await apiV1Request<{ quote: unknown }>('/api/v1/quotes', { token, body: { draftId: draft.draftId, draftRevisionId: draft.id } });
      if (!guard()) throw new Error('Account or slip changed. This quote was discarded.');
      const fresh = acceptQuote(result.quote, draft);
      router.push({ pathname: '/review/[quoteId]', params: { quoteId: fresh.id } });
    } catch (error) { ownedSaveIntent.current = null; setNotice(`${errorText(error, 'Quote unavailable.')} No mode was changed and no bet was placed.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function interpret() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const original = getSlip().editor, key = account.key;
    interpretationEditor.current = original;
    try {
      const token = wallet.authenticated ? await wallet.getAccessToken() : null;
      const contextAnswers: InterpretationAnswers = { ...answers, budgetUnits: parseUnits(original.stake).toString(), mode: original.mode,
        ...(original.mode === 'basket' && !answers.weightsBps && original.selections.length >= 2 ? { weightsBps: original.selections.map((selection) => Number(selection.weight)) } : {}) };
      const result = await apiV1Request<unknown>('/api/v1/interpret', { token, body: { text: original.text, answers: contextAnswers } });
      if (getSlip().editor !== original || account.current.current !== key) throw new Error('Take or account changed; interpretation was discarded.');
      setInterpretation(decodeInterpretation(result));
    } catch (error) { setNotice(errorText(error, 'Choose exact markets manually while interpretation is unavailable.')); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function applyInterpretation() {
    if (interpretation?.status !== 'resolved' || !interpretation.proposal || interpretationEditor.current !== getSlip().editor) return;
    const proposal = interpretation.proposal;
    const selections: Selection[] = proposal.legs.map((leg: Leg, index: number) => {
      const candidate = interpretation.clauses.flatMap((clause) => clause.candidates).find((candidate) => candidate.leg && legKey(candidate.leg) === legKey(leg));
      return { leg, label: candidate?.exactTerms ?? `Event ${leg.eventId} · Market ${leg.marketId} · Outcome ${leg.outcomeIndex}`, weight: proposal.mode === 'basket' ? String(proposal.weightsBps[index]) : '0' };
    });
    change({ selections }); // Suggestions do not alter financial mode, amount or Basket consent.
  }
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.top}><Text style={styles.brand}>GAMBO</Text><Link href="/slips" style={styles.link}>Saved slips / start blank</Link></View>
    <Text accessibilityRole="header" style={styles.title}>Back your take.</Text>
    <Text style={styles.subtitle}>Your opinion first. Exact terms before any money moves.</Text>
    {!slip.ready ? <View style={styles.warning}><Text accessibilityRole="alert">{slip.error || 'Restoring your saved slip…'}</Text>{slip.error ? <ActionButton title="Retry restore (do not overwrite)" onPress={() => void hydrateSlip()} /> : <ActivityIndicator />}</View> : null}
    <View style={styles.card}>
      <Text style={styles.kicker}>01 / YOUR TAKE</Text>
      <TextInput style={styles.take} accessibilityLabel="Your sports take" placeholder="What do you think happens?" multiline maxLength={4000} editable={!locked} value={editor.text} onChangeText={(text) => change({ text })} />
      <ActionButton title={busy ? 'Checking exact terms…' : 'Find exact markets'} disabled={locked || !editor.text.trim()} onPress={() => void interpret()} />
      <Link href="/markets" style={styles.centerLink}>Or choose market outcomes yourself</Link>
    </View>
    {interpretation ? <View style={styles.card}>
      <Text style={styles.heading}>{interpretation.status === 'resolved' ? 'Review the suggested selections' : 'Let’s make that precise'}</Text>
      <Text accessibilityRole="alert">{interpretation.message}</Text><Text style={styles.muted}>{interpretation.coverage}</Text>
      {interpretation.questions.map((question, index) => <Text key={index}>{question}</Text>)}
      {interpretation.clauses.map((clause) => <View key={clause.id} style={styles.selection}>
        <Text>{clause.details}</Text>
        <TextInput style={styles.input} accessibilityLabel={`Exact correction for ${clause.sourceText}`} multiline editable={!locked} value={corrections[clause.id] ?? clause.sourceText} onChangeText={(text) => setCorrections({ ...corrections, [clause.id]: text })} />
        <ActionButton title="Use this explicit clause correction" secondary disabled={locked} onPress={() => setAnswers({ ...answers, corrections: [...(answers.corrections ?? []).filter((value) => value.clauseId !== clause.id), { clauseId: clause.id, sourceText: clause.originalText, text: corrections[clause.id] ?? clause.sourceText }], selections: (answers.selections ?? []).filter((value) => value.clauseId !== clause.id) })} />
        {clause.candidates.map((candidate) => <View key={candidate.id} style={styles.selection}><Text selectable>{candidate.exactTerms}</Text><Text style={styles.muted}>{candidate.details}</Text>
          <ActionButton title={(answers.selections ?? []).some((selection) => selection.candidateId === candidate.id && selection.clauseId === clause.id) ? 'Exact candidate terms accepted' : candidate.selectable ? 'Accept these exact terms as my manual selection' : 'Unavailable — missing canonical terms / rules'} secondary disabled={locked || !candidate.selectable} onPress={() => setAnswers({ ...answers, selections: [...(answers.selections ?? []).filter((value) => value.clauseId !== clause.id), { clauseId: clause.id, sourceText: clause.sourceText, candidateId: candidate.id, acceptExactTerms: true }] })} />
        </View>)}
      </View>)}
      {editor.mode === 'basket' && interpretation.clauses.length >= 2 ? <><Text>Proposal weights: positive basis points totaling 10000.</Text>{interpretation.clauses.map((clause, index) => <TextInput key={clause.id} style={styles.input} accessibilityLabel={`Proposal weight for ${clause.sourceText}`} keyboardType="number-pad" maxLength={5} editable={!locked} value={String(answers.weightsBps?.[index] ?? 0)} onChangeText={(weight) => { if (/^\d{0,5}$/.test(weight)) { const weightsBps = interpretation.clauses.map((_, i) => answers.weightsBps?.[i] ?? 0); weightsBps[index] = Number(weight); setAnswers({ ...answers, weightsBps }); } }} />)}</> : null}
      <ActionButton title="Send reviewed choices / clarification" disabled={locked} onPress={() => void interpret()} />
      {interpretation.status === 'resolved' && interpretation.proposal ? <><Text>Suggestions only—not a quote. Your mode and amount stay unchanged.</Text><ActionButton title="Apply suggested selections only" secondary disabled={locked} onPress={applyInterpretation} /></> : null}
    </View> : null}
    <View style={styles.card}>
      <View style={styles.top}><Text style={styles.kicker}>02 / YOUR SLIP</Text><Text style={styles.pill}>{editor.selections.length} {editor.selections.length === 1 ? 'selection' : 'selections'}</Text></View>
      <View style={styles.row}>{(['single', 'combo', 'basket'] as const).map((mode) => <Pressable key={mode} accessibilityRole="button" accessibilityState={{ selected: editor.mode === mode, disabled: locked }} disabled={locked} style={[styles.mode, editor.mode === mode && styles.modeSelected]} onPress={() => change({ mode })}><Text style={[styles.modeText, editor.mode === mode && styles.modeTextSelected]}>{mode === 'single' ? 'Single' : mode === 'combo' ? 'Combo' : 'Basket'}</Text></Pressable>)}</View>
      <Text style={styles.muted}>{editor.mode === 'single' ? 'One exact contract.' : editor.mode === 'combo' ? '2–10 compatible legs. All must win under the venue rules. Never automatically changed to a Basket.' : '2–10 independent positions. Each settles separately; partial execution is possible.'}</Text>
      {editor.selections.map((selection, index) => <View key={legKey(selection.leg)} style={styles.selection}>
        <Text selectable style={styles.selectionLabel}>{selection.label}</Text>
        <Pressable accessibilityRole="button" disabled={locked} onPress={() => change({ selections: editor.selections.filter((_, i) => i !== index) })}><Text style={styles.link}>Remove selection</Text></Pressable>
        {editor.mode === 'basket' ? <TextInput style={styles.input} accessibilityLabel={`Weight in basis points for selection ${index + 1}`} keyboardType="number-pad" maxLength={5} editable={!locked} value={selection.weight} onChangeText={(weight) => { if (/^\d*$/.test(weight)) change({ selections: editor.selections.map((value, i) => i === index ? { ...value, weight } : value) }); }} /> : null}
      </View>)}
      {!hasSelections ? <Text style={styles.empty}>No selections yet. Find exact terms above or browse the actual markets.</Text> : null}
      <Link href="/markets" style={styles.link}>{hasSelections ? 'Add or change selections' : 'Browse NFL, CFB and NBA markets'}</Link>
      {editor.mode === 'basket' ? <><Text>Weights total 10000 basis points. Fees stay inside each allocation.</Text><ActionButton title="Set equal weights (requires fresh consent)" secondary disabled={locked || editor.selections.length < 2} onPress={() => { const count = editor.selections.length, base = Math.floor(10000 / count); change({ selections: editor.selections.map((value, i) => ({ ...value, weight: String(base + (i < 10000 % count ? 1 : 0)) })) }); }} /><ActionButton title={editor.basketConsent ? 'Independent settlement and weights reviewed' : 'I reviewed these weights and independent settlement'} secondary disabled={locked} onPress={() => change({ basketConsent: !editor.basketConsent })} /></> : null}
      <Text style={styles.amountLabel}>Maximum amount · pUSD</Text>
      <TextInput style={styles.amount} accessibilityLabel="Maximum all-in trading amount" keyboardType="decimal-pad" maxLength={40} editable={!locked} value={editor.stake} onChangeText={(stake) => change({ stake })} />
      <Text style={styles.muted}>Your all-in cap, including disclosed trading fees. No funds move when you save.</Text>
      <ActionButton title="Save slip" secondary disabled={locked || !hasSelections || !editor.text.trim()} onPress={() => void save()} />
      <ActionButton title="Save to my account" secondary disabled={locked || !hasSelections || !editor.text.trim()} onPress={() => void saveOwned()} />
      <ActionButton title={wallet.authenticated ? 'Get a fresh quote' : 'Save slip & continue to sign in'} disabled={locked || !hasSelections || !editor.text.trim() || !financial.ready || !!financial.marker || (wallet.authenticated && account.state !== 'ready')} onPress={() => void quote()} />
    </View>
    {financial.marker ? <View style={styles.warning}><Text accessibilityRole="alert">Reconcile the original wallet action before another purchase. Editing and saving your take still moves no money.</Text><Link href="/money">Check original money-out operation</Link></View> : null}
    {slip.pending ? <View style={styles.warning}><Text accessibilityRole="alert">Your previous submission needs reconciliation. Do not buy another copy.</Text><Link href="/account" style={styles.link}>Check the original operation</Link></View> : null}
    {wallet.authenticated && account.state !== 'ready' ? <View style={styles.warning}><Text accessibilityRole="alert">{account.message || 'Verifying account…'}</Text><ActionButton title="Retry account verification" disabled={account.state === 'loading'} onPress={account.retry} /></View> : null}
    {notice ? <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text> : null}
    {slip.ready ? <Text style={styles.muted}>{slip.saving ? 'Saving on this device…' : slip.error ? `Not saved: ${slip.error}` : saved ? `Saved revision ${saved.revision} · ${formatUnits(BigInt(saved.input.budgetUnits))} pUSD cap. New edits need a new review.` : 'Saved on this device. Restoring never places a bet.'}</Text> : null}
    {slip.ready && slip.error ? <ActionButton title="Retry saving this slip" secondary onPress={() => change({})} /> : null}
    <SharedSlipActions wallet={wallet} account={account} />
  </ScrollView></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f3f5ef' }, screen: { padding: 20, paddingBottom: 32, gap: 16 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  brand: { fontSize: 18, fontWeight: '900', letterSpacing: 3, color: '#163c2e' }, title: { fontSize: 34, fontWeight: '800', color: '#10291f', letterSpacing: -1 },
  subtitle: { fontSize: 15, lineHeight: 22, color: '#53604f' }, card: { padding: 18, backgroundColor: '#fff', borderRadius: 18, gap: 14, borderWidth: 1, borderColor: '#e2e8de' },
  kicker: { fontSize: 11, letterSpacing: 1.5, fontWeight: '800', color: '#53604f' }, heading: { fontSize: 20, fontWeight: '700', color: '#163c2e' },
  take: { minHeight: 100, color: '#10291f', fontSize: 18, lineHeight: 25, textAlignVertical: 'top' },
  input: { borderWidth: 1, borderColor: '#ccd7c8', borderRadius: 10, padding: 12, color: '#10291f', backgroundColor: '#fff' },
  link: { color: '#235f46', fontSize: 13, fontWeight: '600', paddingVertical: 7 }, centerLink: { color: '#235f46', fontSize: 13, textAlign: 'center', paddingVertical: 5 },
  row: { flexDirection: 'row', gap: 8 }, mode: { flex: 1, borderWidth: 1, borderColor: '#dce4d8', paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  modeSelected: { backgroundColor: '#163c2e', borderColor: '#163c2e' }, modeText: { color: '#53604f', fontSize: 14, fontWeight: '600' }, modeTextSelected: { color: '#fff' },
  muted: { color: '#657160', fontSize: 12, lineHeight: 18 }, pill: { backgroundColor: '#edf3e4', color: '#235f46', fontSize: 11, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20 },
  selection: { gap: 10, paddingVertical: 12, borderTopWidth: 1, borderColor: '#e6ece2' }, selectionLabel: { color: '#163c2e', fontSize: 16, fontWeight: '600', lineHeight: 22 },
  empty: { fontSize: 14, lineHeight: 21, color: '#657160' }, amountLabel: { color: '#163c2e', fontWeight: '600', fontSize: 14 }, amount: { backgroundColor: '#f3f6ef', color: '#10291f', fontSize: 24, fontWeight: '600', borderRadius: 10, padding: 13 },
  warning: { padding: 16, gap: 10, borderRadius: 12, backgroundColor: '#fff0d2' }, notice: { color: '#163c2e', lineHeight: 22, padding: 12 },
});
