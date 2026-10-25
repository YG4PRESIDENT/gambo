import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, ScrollView, Text, View } from 'react-native';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { draftRevisionSchema, type DraftRevision } from '@gambo/core/bets';
import { catalogEventSchema } from '@gambo/core/markets';
import { formatUnits } from '@gambo/core/money';
import { apiV1Request } from '../api';
import { useAccountBootstrap } from '../features/account/useAccountBootstrap';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { getSlip, restoreOwnedSlip, startBlankSlip, useSlip, type Selection } from '../state/slip';
import { ownedHistorySchema } from '../state/slip-model';

type Preview = { key: string; localVersion: number; history: ReturnType<typeof ownedHistorySchema.parse>; selections: Selection[] };
export default function SlipsScreen() {
  const wallet = useGamboWallet();
  const account = useAccountBootstrap(wallet);
  const router = useRouter();
  const slip = useSlip();
  const adapter = useRef(wallet);
  useLayoutEffect(() => { adapter.current = wallet; });
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<{ key: string; drafts: DraftRevision[] } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [blankVersion, setBlankVersion] = useState<number | null>(null);
  const inFlight = useRef(false);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    const key = account.key;
    if (account.state !== 'ready') return () => controller.abort();
    void (async () => {
      try {
        const token = await adapter.current.getAccessToken();
        if (!token) throw new Error('Sign in again to read your saved slips.');
        const result = await apiV1Request<{ drafts: unknown }>('/api/v1/drafts', { token, signal: controller.signal });
        const drafts = draftRevisionSchema.array().max(100).parse(result.drafts);
        if (new Set(drafts.map((draft) => draft.draftId)).size !== drafts.length) throw new Error('Saved-slip list is inconsistent.');
        if (!controller.signal.aborted && account.current.current === key) { setList({ key, drafts }); setMessage(''); }
      } catch (error) { if (!controller.signal.aborted && account.current.current === key) setMessage(error instanceof Error ? error.message : 'Saved slips are unavailable. Your local draft was retained.'); }
    })();
    return () => controller.abort();
    // Refresh explicitly reruns this owned read; adapter function identity is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.key, account.state, attempt]));
  async function reviewSaved(draft: DraftRevision) {
    if (inFlight.current || slip.pending || !slip.ready) return;
    inFlight.current = true; setBusy(true); setMessage(''); setPreview(null);
    const key = account.key, localVersion = getSlip().version;
    try {
      const token = await wallet.getAccessToken();
      if (!token) throw new Error('Sign in with the saved slip owner.');
      const history = ownedHistorySchema.parse(await apiV1Request(`/api/v1/drafts/${draft.draftId}/history`, { token }));
      if (history.blockingOperation) throw new Error('This slip has an unresolved purchase. Open My Bets and reconcile its original operation; no draft was replaced.');
      const latest = history.revisions.at(-1)!;
      if (latest.draftId !== draft.draftId || latest.ownerId !== draft.ownerId) throw new Error('Saved draft ownership changed. Nothing was restored.');
      const selections: Selection[] = [];
      for (const leg of latest.input.legs) {
        let label = `Saved selection: event ${leg.eventId}, market ${leg.marketId}, outcome ${leg.outcomeIndex}. Current catalog details unavailable.`;
        try {
          const result = await apiV1Request<{ event: unknown }>(`/api/v1/catalog?eventId=${leg.eventId}`);
          const event = catalogEventSchema.parse(result.event);
          const market = event.id === leg.eventId ? event.markets.find((item) => item.id === leg.marketId && item.eventId === event.id) : null;
          const outcome = market?.outcomes.find((item) => item.index === leg.outcomeIndex);
          if (market && outcome) label = `${event.title} · ${market.question} — ${outcome.label}${market.rules ? `\nRules: ${market.rules}` : '\nSettlement rules unavailable.'}`;
        } catch { /* Preserve exact IDs, not a similar live-market substitute. Fresh quoting rechecks availability. */ }
        selections.push({ leg, label, weight: latest.input.mode === 'basket' ? String(latest.input.weightsBps[selections.length]) : '0' });
      }
      if (account.current.current !== key || getSlip().version !== localVersion || getSlip().pending) throw new Error('Account or current slip changed. Review the saved draft again.');
      setPreview({ key, localVersion, history, selections });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'The saved draft is unavailable. Nothing was replaced.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function openReviewed() {
    if (!preview || preview.key !== account.key || inFlight.current) return;
    inFlight.current = true; setBusy(true); setMessage('');
    const chosen = preview;
    try {
      const token = await wallet.getAccessToken();
      if (!token) throw new Error('Sign in again before opening this owned draft.');
      const latest = chosen.history.revisions.at(-1)!;
      const fresh = ownedHistorySchema.parse(await apiV1Request(`/api/v1/drafts/${latest.draftId}/history`, { token }));
      if (fresh.revisions.at(-1)?.id !== latest.id) throw new Error('A newer revision was saved. Refresh and review it before replacing the local draft.');
      await restoreOwnedSlip(fresh, chosen.selections, () => account.current.current === chosen.key && getSlip().version === chosen.localVersion);
      router.dismissTo('/');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not restore the exact owned draft.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function newBlank() {
    if (blankVersion === null || inFlight.current || blankVersion !== slip.version || slip.pending) return;
    inFlight.current = true; setBusy(true); setMessage('');
    try { await startBlankSlip(blankVersion); router.dismissTo('/'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The current draft was retained.'); }
    finally { inFlight.current = false; setBusy(false); setBlankVersion(null); }
  }
  const currentPreview = preview?.key === account.key && preview.localVersion === slip.version ? preview : null;
  const drafts = list?.key === account.key ? list.drafts : null;
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
    <Link href="/" dismissTo>Back to Create</Link>
    <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '700' }}>Your slips</Text>
    <Text>A saved slip is not a bet. Opening one never fetches an executable quote, signs or submits.</Text>
    <Text style={{ fontSize: 20, fontWeight: '600' }}>On this device</Text>
    <Text accessibilityLabel="Current local take">{slip.editor.text || 'Your current draft has no take yet.'}</Text>
    <Text>{slip.revisions.length ? `Saved revision ${slip.revisions.at(-1)!.revision}` : 'Not yet saved as an immutable revision.'}</Text>
    {slip.pending ? <><Text accessibilityRole="alert">A purchase still needs reconciliation. Starting over cannot remove it.</Text><Link href="/account">Read and recover the original operation</Link></> : <>
      <Text>Starting blank removes this device’s current draft and local revision history. Previously synchronized drafts remain in your account. Unsynchronized edits have no other backup.</Text>
      <Button title="Review starting a blank slip" disabled={busy || !slip.ready || !!slip.error} onPress={() => setBlankVersion(slip.version)} />
      {blankVersion === slip.version ? <Button title="Discard this local draft and start blank" disabled={busy} onPress={() => void newBlank()} /> : null}
    </>}
    <Text style={{ fontSize: 20, fontWeight: '600' }}>Saved to your account</Text>
    {!wallet.authenticated ? <><Text>Sign in to read drafts saved from this or another device. Your local draft stays on this device.</Text><Link href="/account">Account</Link></> : account.state !== 'ready' ? <><Text>{account.message || 'Verifying account…'}</Text><Button title="Retry account verification" onPress={account.retry} /></> : <>
      <Button title="Refresh saved slips" disabled={busy} onPress={() => setAttempt((value) => value + 1)} />
      {!drafts && !message ? <ActivityIndicator accessibilityLabel="Loading saved slips" /> : null}
      {drafts?.length === 0 ? <Text>No synchronized drafts were returned for this account. Local-only drafts are not included.</Text> : null}
      {drafts?.map((draft) => <View key={draft.draftId} style={{ paddingVertical: 14, gap: 8, borderBottomWidth: 1, borderColor: '#ddd' }}>
        <Text style={{ fontWeight: '600' }}>{draft.input.text}</Text>
        <Text>{draft.input.mode} · {draft.input.legs.length} selection(s) · {formatUnits(BigInt(draft.input.budgetUnits))} pUSD draft cap</Text>
        <Text>Revision {draft.revision} · saved {draft.createdAt}</Text>
        <Button title="Review opening this saved slip" disabled={busy || !!slip.pending || !slip.ready} onPress={() => void reviewSaved(draft)} />
      </View>)}
      {drafts?.length === 100 ? <Text>Latest 100 saved slips shown; this is not an exhaustive account export.</Text> : null}
    </>}
    {currentPreview ? <View style={{ gap: 12, paddingVertical: 16 }}>
      <Text style={{ fontSize: 20, fontWeight: '600' }}>Review replacement</Text>
      <Text>{currentPreview.history.revisions.at(-1)!.input.text}</Text>
      {currentPreview.selections.map((selection, index) => <Text key={index} selectable>{selection.label}</Text>)}
      <Text>This replaces the current local draft with the exact owned revision above. Any local-only edits are discarded. Basket consent and all prices/signatures reset; request fresh terms yourself.</Text>
      <Button title="Replace local draft with this saved revision" disabled={busy || !!slip.pending} onPress={() => void openReviewed()} />
    </View> : null}
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </ScrollView></SafeAreaView>;
}
