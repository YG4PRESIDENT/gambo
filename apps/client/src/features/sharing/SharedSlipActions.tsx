import { useEffect, useRef, useState } from 'react';
import { Button, Share, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { catalogEventSchema, type CatalogEvent } from '@gambo/core/markets';
import { publicSlipSchema, type PublicSlip } from '@gambo/core/sharing';
import { apiV1Request } from '../../api';
import { sharedSlipPath, sharedSlipUrl, resolveSharedSelections } from '../../links/shared-slip';
import { editSlip, getSlip, sealSlip, synchronizeSlip, useSlip } from '../../state/slip';
import type { WalletAdapter } from '../../wallet/context';
import { ActionButton } from '../../components/ActionButton';

type Props = { wallet: WalletAdapter; account: { key: string; state: string; current: { current: string } } };
export function SharedSlipActions({ wallet, account }: Props) {
  const params = useLocalSearchParams<{ sharedSlipId?: string | string[] }>();
  const id = typeof params.sharedSlipId === 'string' ? params.sharedSlipId : '';
  const slip = useSlip();
  const [source, setSource] = useState<{ id: string; share: PublicSlip } | null>(null);
  const [published, setPublished] = useState<{ id: string; account: string; url: string } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  // Privacy consent applies only to the exact editor/account scope that was reviewed.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setConfirmed(false); }, [slip.editor, account.key]);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    void (async () => {
      try {
        sharedSlipPath(id);
        const result = await apiV1Request<{ share: unknown }>(`/api/v1/shares/${id}`, { signal: abort.signal });
        const share = publicSlipSchema.parse(result.share);
        if (share.id !== id) throw new Error('Shared selection reference changed.');
        if (!abort.signal.aborted) setSource({ id, share });
      } catch { if (!abort.signal.aborted) setMessage('Shared context is unavailable. Your own slip has not changed.'); }
    })();
    return () => abort.abort();
  }, [id]);
  const share = source?.id === id ? source.share : null;
  const origin = process.env.EXPO_PUBLIC_LINK_ORIGIN;
  let linkConfigured = false;
  try { sharedSlipUrl('00000000-0000-4000-8000-000000000001', origin); linkConfigured = true; } catch { /* No guessed public domain. */ }
  async function copySelections() {
    if (!share || inFlight.current || !slip.ready || slip.pending) return;
    inFlight.current = true; setBusy(true); setMessage('');
    const original = getSlip().editor;
    const epoch = getSlip().contextEpoch;
    const accountKey = account.key;
    try {
      const events: CatalogEvent[] = [];
      // At most ten exact public event reads. No fuzzy search or similar-line substitution.
      for (const eventId of new Set(share.legs.map((leg) => leg.eventId))) {
        const result = await apiV1Request<{ event: unknown }>(`/api/v1/catalog?eventId=${eventId}`);
        events.push(catalogEventSchema.parse(result.event));
      }
      const selections = resolveSharedSelections(share, events);
      if (getSlip().editor !== original || getSlip().contextEpoch !== epoch || account.current.current !== accountKey || getSlip().pending) throw new Error('Slip or account changed. Review the shared selections again.');
      await editSlip({ selections, mode: share.mode, basketConsent: false,
        text: original.text.trim() ? original.text : 'My selections from this shared slip' });
      setMessage('Exact selections copied, not a bet. Your own amount is unchanged. Review the mode and any Basket weights, then save a fresh owned revision.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Exact current terms are unavailable. Nothing was copied.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function publish() {
    if (!confirmed || !linkConfigured || inFlight.current || !wallet.authenticated || account.state !== 'ready' || slip.pending) return;
    inFlight.current = true; setBusy(true); setMessage('');
    const key = account.key, editor = getSlip().editor, epoch = getSlip().contextEpoch;
    const current = () => account.current.current === key && getSlip().editor === editor && getSlip().contextEpoch === epoch;
    try {
      const draft = await sealSlip();
      const token = await wallet.getAccessToken();
      if (!token || !current()) throw new Error('Sign in and review this selection again.');
      await synchronizeSlip(token, current);
      if (!current()) throw new Error('Selection context changed. No public link was requested.');
      const result = await apiV1Request<{ share: unknown }>('/api/v1/shares', { token,
        body: { draftId: draft.draftId, draftRevisionId: draft.id, confirmPublic: true } });
      const saved = publicSlipSchema.parse(result.share);
      if (current()) setPublished({ id: saved.id, account: key, url: sharedSlipUrl(saved.id, origin) });
    } catch (error) { setMessage(`${error instanceof Error ? error.message : 'Publication is unconfirmed.'} Do not automatically republish after a timeout; a public snapshot may already exist.`); }
    finally { inFlight.current = false; setBusy(false); setConfirmed(false); }
  }
  async function revoke() {
    if (!published || published.account !== account.key || inFlight.current) return;
    inFlight.current = true; setBusy(true);
    const key = account.key;
    try {
      const token = await wallet.getAccessToken();
      if (!token || account.current.current !== key) throw new Error('Sign in with the publisher account.');
      await apiV1Request(`/api/v1/shares/${published.id}`, { token, method: 'DELETE' });
      if (account.current.current === key) { setPublished(null); setMessage('Future reads revoked. Existing copies and screenshots cannot be recalled.'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Revocation is not confirmed.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <View style={{ gap: 12 }}>
    {share ? <>
      <Text style={{ fontWeight: '700' }}>Shared context — not yet your slip</Text>
      <Text>Copying replaces your current selections with this {share.mode}. Your own amount stays unchanged; no quote, signature or purchase is copied.</Text>
      {share.legs.map((leg, index) => <Text selectable key={`${leg.marketId}:${leg.outcomeIndex}`}>
        {leg.eventTitle} · {leg.question} · {leg.outcomeLabel}{'\n'}{leg.rules}
        {share.mode === 'basket' ? `\nWeight: ${share.weightsBps![index]} basis points; fresh independent-settlement consent required.` : ''}
      </Text>)}
      <Button title={`Recheck exact terms and copy as ${share.mode}`} disabled={busy || !slip.ready || !!slip.pending} onPress={() => void copySelections()} />
    </> : null}
    <ActionButton title={sharingOpen ? 'Hide sharing options' : 'Share selections'} secondary disabled={!slip.ready || !slip.editor.selections.length} onPress={() => setSharingOpen((value) => !value)} />
    {sharingOpen || published ? <><Text style={{ fontWeight: '700' }}>Share selections, not money</Text>
    <Text>Publishing makes the exact selection and rules visible to anyone with the link. Your take text, amount, account and wallet are omitted. Copies cannot be recalled.</Text>
    {!linkConfigured ? <Text>Public sharing needs an owner-configured, verified HTTPS link origin.</Text> : <>
      <Button title={confirmed ? '✓ Public disclosure reviewed' : 'I agree to publish these selection terms publicly'} disabled={busy || !wallet.authenticated || !slip.ready || !!slip.pending} onPress={() => setConfirmed((value) => !value)} />
      <Button title="Publish this immutable selection snapshot" disabled={busy || !confirmed || account.state !== 'ready'} onPress={() => void publish()} />
    </>}
    {published?.account === account.key ? <>
      <Text selectable>{published.url}</Text>
      <Button title="Share public link" disabled={busy} onPress={() => { void Share.share({ message: published.url, url: published.url }).catch(() => setMessage('Sharing was cancelled or unavailable. The published link still exists.')); }} />
      <Button title="Revoke future access to this link" disabled={busy} onPress={() => void revoke()} />
    </> : null}
    </> : null}
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </View>;
}
