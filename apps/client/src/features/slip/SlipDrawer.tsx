import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { legKey } from '@gambo/core/bets';
import { basketWeights, equalBasketWeights, informationalReferenceLabel, type BasketStyle } from '@gambo/core/supertake';
import type { SandboxQuote } from '@gambo/core/sandbox';
import { squadRoomSchema } from '@gambo/core/squads';
import { parseUnits } from '@gambo/core/money';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { useFinancialReference } from '../../state/financial';
import { acceptQuote, detachSquadSlip, editSlip, getSlip, sealSlip, synchronizeSlip, useSlip } from '../../state/slip';
import { editorInput } from '../../state/slip-model';
import { consumerMessage, dollars, exactDollars, multiplier, stakeLabel } from '../../presentation/money';
import { useSlipUI } from './SlipUi';
import { useSquadClient } from '../squads/useSquadClient';
import { InformationalMarketReference } from '../markets/InformationalMarketReference';

export function SlipDrawer() {
  const ui = useSlipUI(), sandbox = useSandbox(), slip = useSlip(), router = useRouter(), wallet = useGamboWallet();
  const squadClient = useSquadClient(), account = useAccountBootstrap(wallet), financial = useFinancialReference(), { height, width } = useWindowDimensions();
  const editor = slip.editor, preview = ui.preview, selected = editor.selections.length;
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [fees, setFees] = useState(false);
  const [confirmation, setConfirmation] = useState<SandboxQuote | null>(null), [createOpen, setCreateOpen] = useState(false), [displayName, setDisplayName] = useState('Host');
  const inFlight = useRef(false), loginIntent = useRef<unknown>(null), createId = useRef<string | null>(null);
  const current = useRef({ sandbox, wallet }); current.current = { sandbox, wallet };
  const authenticated = sandbox.enabled ? sandbox.authenticated : wallet.authenticated;
  let validStake = false, placed = false;
  try {
    validStake = parseUnits(editor.stake) > 0n;
    const latest = slip.revisions.at(-1);
    placed = !!latest && JSON.stringify(editorInput(editor)) === JSON.stringify(latest.input) && !!sandbox.account?.positions.some((p) => p.draftRevisionId === latest.id);
  } catch { /* incomplete editor */ }
  const validMode = editor.mode === 'single' ? selected === 1 : selected >= 2 && selected <= 10;
  const selectedStyle = editor.mode === 'basket' && selected >= 2 && selected <= 10 ? (['equal', 'floor', 'heater'] as const).find((key) => {
    if (key !== 'equal' && !preview) return false;
    const weights = key === 'equal' ? equalBasketWeights(selected) : basketWeights(preview!.legs.map((leg) => leg.pricePpm), key);
    return weights.every((weight, i) => weight === Number(editor.selections[i]?.weight));
  }) : undefined;
  const locked = busy || !slip.ready || !!slip.pending || slip.contextLoading;
  function change(patch: Parameters<typeof editSlip>[0]) {
    setNotice('');
    void editSlip({ ...patch, ...(!slip.squad && editor.mode === 'basket' && !patch.mode && patch.basketConsent === undefined ? { basketConsent: editor.basketConsent } : {}) }).catch((e) => setNotice(consumerMessage(e)));
  }
  function chooseMode(mode: typeof editor.mode) {
    if (slip.squad) return;
    if (mode === 'basket') {
      if (selected < 2) { setNotice('Add at least two exact picks before choosing Basket.'); return; }
      const weights = equalBasketWeights(selected);
      change({ mode, selections: editor.selections.map((s, i) => ({ ...s, weight: String(weights[i]) })), basketConsent: true });
    } else change({ mode });
  }
  function weighting(next: BasketStyle) {
    if (slip.squad || selected < 2 || (next !== 'equal' && !preview)) return;
    const weights = next === 'equal' ? equalBasketWeights(selected) : basketWeights(preview!.legs.map((leg) => leg.pricePpm), next);
    change({ selections: editor.selections.map((s, i) => ({ ...s, weight: String(weights[i]) })), basketConsent: true });
  }
  async function finish(quote: SandboxQuote) {
    const reviewed = getSlip();
    if (reviewed.contextLoading || reviewed.revisions.at(-1)?.id !== quote.draftRevisionId || JSON.stringify(editorInput(reviewed.editor)) !== JSON.stringify(quote.preview?.input) || JSON.stringify(reviewed.squad ?? null) !== JSON.stringify(quote.squad ?? null)) throw new Error('The original reviewed context changed. Review the exact incoming slip before signing.');
    await current.current.sandbox.execute(quote); setConfirmation(null); ui.setExpanded(false);
    if (quote.squad) router.replace({ pathname: '/squad/[roomId]', params: { roomId: quote.squad.roomId } }); else router.push('/bets');
  }
  async function requestQuote(executeMatching: boolean) {
    if (!getSlip().editor.text.trim()) await editSlip({ text: 'Manual selections (no written take).' });
    const original = getSlip().editor, binding = getSlip().squad, epoch = getSlip().contextEpoch;
    const draft = await sealSlip(), guard = () => getSlip().editor === original && getSlip().squad === binding && getSlip().contextEpoch === epoch && !getSlip().contextLoading;
    if (sandbox.enabled) {
      const result = await current.current.sandbox.quote({ kind: 'buy', draftRevisionId: draft.id, input: draft.input,
        source: current.current.sandbox.source, previewFingerprint: preview?.fingerprint, ...(binding ? { squad: binding } : {}) });
      if (!guard()) throw new Error('Your picks changed. Review the updated slip.');
      if (executeMatching && result.matchesPreview) await finish(result.quote); else setConfirmation(result.quote);
      return;
    }
    const key = account.key, token = await current.current.wallet.getAccessToken();
    if (!token || account.state !== 'ready') throw new Error('Finish signing in, then continue.');
    const ownedGuard = () => guard() && account.current.current === key;
    await synchronizeSlip(token, ownedGuard);
    if (binding) await squadClient.request(`rooms/${binding.roomId}`, { action: 'bind', revision: binding.revision, ownedRevisionId: draft.id, binding });
    if (!ownedGuard()) throw new Error('Original personal or room context changed.');
    const result = await apiV1Request<{ quote: unknown }>('/api/v1/quotes', { token, body: { draftId: draft.draftId, draftRevisionId: draft.id } });
    if (!ownedGuard()) throw new Error('Your slip changed.');
    const fresh = acceptQuote(result.quote, draft); router.push({ pathname: '/review/[quoteId]', params: { quoteId: fresh.id } });
  }
  async function run(work: () => Promise<void>) {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setNotice('');
    try { await work(); } catch (cause) { setNotice(consumerMessage(cause)); } finally { inFlight.current = false; setBusy(false); }
  }
  function primary() {
    if (!authenticated) {
      loginIntent.current = getSlip().editor;
      if (sandbox.enabled) sandbox.openLogin();
      else void wallet.login().catch(() => { loginIntent.current = null; setNotice('Sign-in is not connected yet. Your picks are saved.'); });
      return;
    }
    void run(() => requestQuote(true));
  }
  useEffect(() => {
    if (!authenticated || !loginIntent.current || (!sandbox.enabled && account.state !== 'ready')) return;
    const intent = loginIntent.current; loginIntent.current = null;
    if (getSlip().editor !== intent) return;
    void run(() => requestQuote(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, account.state]);
  function startRoom() {
    if (!squadClient.authenticated) { void Promise.resolve(squadClient.login()).catch((e) => setNotice(consumerMessage(e))); return; }
    createId.current ??= randomUUID(); setCreateOpen(true);
  }
  async function createRoom() {
    await run(async () => {
      const result = await squadClient.request<{ room: unknown }>('rooms', { id: createId.current, displayName, title: 'Supertake Squad', input: editorInput(getSlip().editor), ...(sandbox.enabled ? { source: sandbox.source } : {}) });
      const room = squadRoomSchema.parse(result.room); setCreateOpen(false); createId.current = null; ui.setExpanded(false);
      router.push({ pathname: '/squad/[roomId]', params: { roomId: room.id } });
    });
  }
  const cta = placed ? 'Locked In · View My Bets' : !selected ? 'Select a Market Above to Build Slip' : `${authenticated ? 'Lock In Supertake' : 'Continue to Lock In'} (${stakeLabel(editor.stake)})`;
  const percent = preview?.combinedProbabilityPpm ? `${(Number(preview.combinedProbabilityPpm) / 10000).toFixed(1)}%` : '—';
  return <View style={[s.root, { maxHeight: Math.min(height * 0.60, 520) }]}>
    <View style={[s.body, { maxWidth: width >= 1000 ? 1100 : undefined }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={ui.expanded ? 'Collapse slip drawer' : 'Expand slip drawer'} aria-expanded={ui.expanded} onPress={() => ui.setExpanded(!ui.expanded)} style={s.top}>
        <View style={[s.row, { justifyContent: 'flex-start' }]}><Text style={s.badge}>{selected} {selected === 1 ? 'pick' : 'picks'}</Text><Text style={s.title}>Your Supertake</Text>{slip.squad ? <Text style={s.small}>Squad · r{slip.squad.revision}</Text> : null}</View>
        <View style={s.row}><Text style={s.small}>{editor.mode === 'basket' ? 'Avg. implied hit' : 'Implied probability'} {percent}</Text><Text style={s.payout}>{preview ? dollars(preview.payoutUnits) : '—'}</Text><Text style={s.small}>{ui.expanded ? '⌄' : '⌃'}</Text></View>
      </Pressable>
      {ui.expanded ? <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 13, paddingBottom: 10 }} keyboardShouldPersistTaps="handled">
        <View style={s.row}>{(['single', 'combo', 'basket'] as const).map((mode) => <Pressable key={mode} accessibilityRole="button" accessibilityLabel={mode === 'single' ? 'Single' : mode === 'combo' ? 'Combo' : 'Basket'} accessibilityState={{ selected: editor.mode === mode }} disabled={locked || !!slip.squad} onPress={() => chooseMode(mode)} style={[s.mode, editor.mode === mode && s.active]}><Text style={{ color: editor.mode === mode ? '#fff' : '#687c69', fontWeight: '800' }}>{mode[0]!.toUpperCase() + mode.slice(1)}</Text></Pressable>)}</View>
        {editor.selections.map((selection, i) => <View key={legKey(selection.leg)} style={{ gap: 5 }}><View style={s.row}><Text style={{ color: '#087f50', fontWeight: '900' }}>{i + 1}.</Text><Text style={{ color: '#173c2e', fontWeight: '600', flex: 1 }}>{selection.label}</Text>{!slip.squad ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove selection ${i + 1}`} disabled={locked} onPress={() => change({ selections: editor.selections.filter((_, index) => index !== i) })}><Text style={{ padding: 7 }}>×</Text></Pressable> : null}</View>
          {editor.mode === 'basket' && !editor.basketConsent ? <Text style={s.small}>{Number(selection.weight) / 100}% independent allocation</Text> : null}
          {preview?.allocations?.[i] ? <Text style={s.small}>{exactDollars(preview.allocations[i]!.stakeUnits)} allocated · all-hit leg payout {dollars(preview.allocations[i]!.payoutUnits)}</Text> : null}
          {!sandbox.enabled ? <InformationalMarketReference leg={selection.leg} /> : preview?.edges?.[i]?.source === 'kalshi' && preview.edges[i]!.referenceAskPpm ? <Text style={s.small}>{informationalReferenceLabel(preview.edges[i]!.referenceAskPpm!)}</Text> : (preview?.edges?.[i]?.improvementBps ?? 0) > 0 ? <Text style={s.edge}>⚡ +{(preview!.edges![i]!.improvementBps! / 100).toFixed(1)}% Simulated Sharp Edge · model reference</Text> : null}
        </View>)}
        {editor.mode === 'basket' ? <><Text style={s.small}>Independent positions. All-hit payout shown; there is no guaranteed floor.</Text><View accessibilityLabel="Basket weighting" style={s.row}>{([['floor', 'Safe Floor'], ['equal', 'Equal Split'], ['heater', 'Max Heater']] as const).map(([key, label]) => <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: selectedStyle === key }} disabled={locked || !!slip.squad || selected < 2 || (key !== 'equal' && !preview)} onPress={() => weighting(key)} style={[s.weight, selectedStyle === key && { backgroundColor: '#d9f4c8' }]}><Text style={{ color: '#173c2e', fontSize: 12, fontWeight: '700' }}>{label}</Text></Pressable>)}</View>{!editor.basketConsent ? <ActionButton title="Review these independent Basket weights" secondary disabled={locked} onPress={() => change({ basketConsent: true })} /> : null}</> : editor.mode === 'combo' ? <Text style={s.small}>All picks must win.</Text> : null}
        {slip.squad?.stance === 'fade' ? <Text style={s.small}>Opposite outcomes on every leg — not the whole-Combo inverse. Mixed results can lose both Combos.</Text> : null}
        {slip.squad ? <Pressable accessibilityRole="button" onPress={() => void detachSquadSlip().catch((e) => setNotice(consumerMessage(e)))}><Text style={s.small}>Detach from room and edit as a personal slip</Text></Pressable> : null}
        <View style={s.row}><Text style={s.small}>Stake ($)</Text><TextInput accessibilityLabel="Stake ($)" value={editor.stake} keyboardType="decimal-pad" maxLength={40} editable={!locked} onChangeText={(stake) => change({ stake })} style={s.amount} /><Text accessibilityLabel="Estimated payout" style={s.payout}>{preview ? dollars(preview.payoutUnits) : '—'}</Text></View>
        <Pressable accessibilityRole="button" aria-expanded={fees} onPress={() => setFees(!fees)} style={s.row}><Text style={s.small}>Implied Spread & Builder Fee</Text><Text style={s.small}>{fees ? '−' : '+'}</Text></Pressable>
        {fees ? <Text style={s.small}>{preview ? `Spread ${exactDollars(preview.spreadUnits)} · Builder ${exactDollars(preview.builderFeeUnits)} · Sandbox model` : 'Final fees are reviewed before signing.'}</Text> : null}
        <View style={s.row}><ActionButton title="Start Squad Room" secondary disabled={locked || !selected || !validMode} onPress={startRoom} /><ActionButton title="Share Slip" secondary disabled={locked || !selected || !validMode} onPress={startRoom} /></View>
      </ScrollView> : null}
      {preview?.edgeSavedUnits && BigInt(preview.edgeSavedUnits) > 0n ? <Text accessibilityLabel="Slip Edge Saved" style={s.edge}>Slip Edge Saved · +{dollars(preview.edgeSavedUnits)} {preview.edges?.some((e) => e.source === 'model') ? 'modeled payout advantage' : 'gross leg-price advantage'}{editor.mode === 'combo' ? ' · legwise comparison, not a Kalshi Combo quote' : ''}</Text> : null}
      <View style={[s.row, { flexWrap: width < 600 ? 'wrap' : 'nowrap' }]}>{ui.expanded || width >= 600 ? <View style={[s.row, { flex: width < 600 ? undefined : 1 }]}>{[10, 25, 50, 100].map((amount) => <Pressable key={amount} accessibilityRole="button" accessibilityLabel={`$${amount}`} accessibilityState={{ selected: editor.stake === String(amount) }} disabled={locked} onPress={() => change({ stake: String(amount) })} style={[s.chip, editor.stake === String(amount) && { backgroundColor: '#daf4c9' }]}><Text style={{ color: '#173c2e', fontWeight: '800' }}>${amount}</Text></Pressable>)}</View> : null}
        <View style={{ flex: 1, minWidth: width < 600 ? '100%' : 300 }}><ActionButton title={busy ? 'Locking in…' : cta} disabled={locked || (!placed && (!selected || !validStake || !validMode || (sandbox.enabled ? !sandbox.ready || !!sandbox.pending || (!!authenticated && !preview) : !financial.ready || !!financial.marker)))} onPress={placed ? () => router.push('/bets') : primary} /></View></View>
      {sandbox.pending || (!sandbox.enabled && (slip.pending || financial.marker)) ? <Link href="/account" style={s.small}>Check pending order →</Link> : null}
      {notice || (selected && ui.error) ? <Text accessibilityRole="alert" style={s.small}>{notice || ui.error}</Text> : null}
    </View>
    <Modal visible={!!confirmation} transparent animationType="none" onRequestClose={() => { if (!busy) setConfirmation(null); }}><View style={s.overlay}><View style={s.sheet}><Text style={s.title}>Ready to back it?</Text>{confirmation?.preview?.legs.map((leg) => <Text key={legKey(leg)}>{leg.label}</Text>)}<Text>Stake {confirmation ? exactDollars(confirmation.amountUnits) : ''} · {confirmation?.preview ? multiplier(confirmation.preview.oddsPpm) : ''}</Text><Text style={s.payout}>Potential {confirmation ? dollars(confirmation.resultUnits) : ''}</Text><ActionButton title={busy ? 'Locking in…' : `Lock In Supertake (${confirmation ? exactDollars(confirmation.amountUnits) : ''})`} disabled={busy || slip.contextLoading} onPress={() => confirmation && void run(() => finish(confirmation))} /><ActionButton title="Keep editing" secondary disabled={busy} onPress={() => setConfirmation(null)} />{notice ? <Text accessibilityRole="alert">{notice}</Text> : null}</View></View></Modal>
    <Modal visible={createOpen} transparent animationType="none" onRequestClose={() => { if (!busy) setCreateOpen(false); }}><View style={s.overlay}><View style={s.sheet}><Text style={s.title}>Make it a Squad take.</Text><Text>Share these picks with anyone holding the room invite. Everyone funds and owns their own position.</Text><TextInput accessibilityLabel="Your squad display name" value={displayName} maxLength={24} onChangeText={setDisplayName} style={s.amount} /><ActionButton title="Create Squad Room" disabled={busy || !displayName.trim()} onPress={() => void createRoom()} /><ActionButton title="Keep it solo" secondary disabled={busy} onPress={() => setCreateOpen(false)} />{notice ? <Text accessibilityRole="alert">{notice}</Text> : null}</View></View></Modal>
  </View>;
}
const s = StyleSheet.create({ root: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#fff', borderTopLeftRadius: 25, borderTopRightRadius: 25, borderWidth: 1, borderColor: '#c9dfc5', boxShadow: '0 -8px 32px #163c2e15', paddingHorizontal: 17, paddingVertical: 12 },
  body: { width: '100%', alignSelf: 'center', gap: 10, flexShrink: 1 }, top: { gap: 8, paddingVertical: 4 }, row: { flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 19, color: '#173c2e', fontWeight: '900' }, badge: { borderRadius: 11, backgroundColor: '#173c2e', color: '#bdf394', fontWeight: '900', paddingHorizontal: 11, paddingVertical: 6 }, small: { color: '#70836b', fontSize: 11, lineHeight: 17 },
  payout: { fontSize: 24, fontWeight: '900', color: '#087f50' }, edge: { color: '#15733e', backgroundColor: '#eaf8d8', fontSize: 11, fontWeight: '800', padding: 5, borderRadius: 6 },
  mode: { flex: 1, alignItems: 'center', borderRadius: 10, padding: 10, backgroundColor: '#edf3e9' }, active: { backgroundColor: '#173c2e' }, weight: { flex: 1, minHeight: 44, padding: 8, borderRadius: 12, backgroundColor: '#f0f4eb', justifyContent: 'center', alignItems: 'center' },
  amount: { flex: 1, minWidth: 80, padding: 12, borderRadius: 10, backgroundColor: '#edf4e9', fontSize: 21, fontWeight: '800', color: '#173c2e' }, chip: { padding: 12, minWidth: 54, minHeight: 44, borderRadius: 11, backgroundColor: '#eef4e9', alignItems: 'center' },
  overlay: { flex: 1, backgroundColor: '#0e271fcc', justifyContent: 'center', alignItems: 'center', padding: 20 }, sheet: { width: '100%', maxWidth: 440, padding: 25, gap: 18, borderRadius: 24, backgroundColor: '#fff' } });
