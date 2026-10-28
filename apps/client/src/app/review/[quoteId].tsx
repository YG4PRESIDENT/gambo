import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Button, ScrollView, Text } from 'react-native';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatUnits } from '@gambo/core/money';
import { assertQuoteMatchesDraft, type BuyQuote, type DraftRevision } from '@gambo/core/bets';
import { validateReviewedChallenge, type SigningChallenge } from '@gambo/core/signing';
import { apiRequest, prepareTrade } from '../../api';
import { clearQuote, getSlip, recordSubmission, useSlip } from '../../state/slip';
import { getFinancialReference, useFinancialReference } from '../../state/financial';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { LiveQuoteReferences } from '../../features/markets/LiveQuoteReferences';
import type { WalletAdapter } from '../../wallet/context';

export default function ReviewScreen() {
  const params = useLocalSearchParams<{ quoteId: string }>();
  const wallet = useGamboWallet();
  const quoteId = typeof params.quoteId === 'string' ? params.quoteId : '';
  return <ReviewContent key={`${quoteId}:${wallet.userId}:${wallet.authenticated ? wallet.address : 'signed-out'}`} quoteId={quoteId} wallet={wallet} />;
}
function checkTerms(challenge: SigningChallenge, quote: BuyQuote, draft: DraftRevision, address: string): void {
  validateReviewedChallenge(challenge, challenge.review, address);
  const review = challenge.review;
  if (quote.mode === 'basket') throw new Error('Reviewed Basket signing is not available. No independent orders were authorized.');
  if (review.quoteId !== quote.id || review.draftRevisionId !== draft.id || review.mode !== quote.mode || review.budgetUnits !== draft.input.budgetUnits
    || review.totalDebitUnits !== quote.cost.totalDebitUnits || review.platformFeeUnits !== quote.cost.platformFeeUnits || review.builderFeeUnits !== quote.cost.builderFeeUnits
    || review.order.makerAmount !== quote.cost.principalUnits || review.order.builder.toLowerCase() !== quote.builderCode.toLowerCase() || review.expiresAt !== quote.expiresAt) throw new Error('Signing terms differ from the saved revision and quote. Request fresh terms.');
}
function ReviewContent({ quoteId, wallet }: { quoteId: string; wallet: WalletAdapter }) {
  const slip = useSlip();
  const financial = useFinancialReference();
  const [challenge, setChallenge] = useState<SigningChallenge | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const visible = useRef(true);
  const currentAddress = useRef(wallet.address);
  useLayoutEffect(() => { currentAddress.current = wallet.authenticated ? wallet.address : null; });
  const quote = slip.quote?.id === quoteId ? slip.quote : null;
  const draft = slip.revisions.at(-1);
  useFocusEffect(useCallback(() => {
    visible.current = true;
    return () => { visible.current = false; clearQuote(); setChallenge(null); setReviewed(false); };
  }, []));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') { clearQuote(); setChallenge(null); setReviewed(false); } });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  useEffect(() => {
    let active = true;
    // Remounts are keyed to quote and account; stale results are hidden when quote is absent.
    if (!wallet.authenticated || !wallet.ready || !wallet.address || !quote || !draft || !slip.synced || slip.pending || !financial.ready || financial.marker || quote.mode === 'basket') return;
    const address = wallet.address;
    const ownerId = slip.synced.ownerId;
    void (async () => {
      try {
        assertQuoteMatchesDraft(quote, draft, { ownerId, walletId: quote.walletId });
        const token = await wallet.getAccessToken();
        if (!token) throw new Error('Sign in again to review this quote.');
        const value = await prepareTrade(quoteId, token);
        checkTerms(value, quote, draft, address);
        if (active && visible.current && currentAddress.current === address && getSlip().quote?.id === quoteId) setChallenge(value);
      } catch (error) { if (active) setMessage(error instanceof Error ? error.message : 'Quote unavailable.'); }
    })();
    return () => { active = false; };
    // Ephemeral adapter function identity is not financial context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.authenticated, wallet.userId, wallet.ready, wallet.address, quoteId, quote, draft, slip.synced?.ownerId, slip.pending, financial.ready, financial.marker]);
  async function lockIn() {
    if (!challenge || !quote || !draft || !reviewed || inFlight.current || slip.pending || !getFinancialReference().ready || getFinancialReference().marker || !wallet.address || !visible.current) return;
    inFlight.current = true; setBusy(true); setMessage('');
    const address = wallet.address;
    let journaled = false;
    try {
      const isCurrent = () => visible.current && currentAddress.current === address && getSlip().quote?.id === quote.id && getSlip().revisions.at(-1)?.id === draft.id && !getSlip().pending && getFinancialReference().ready && !getFinancialReference().marker;
      if (!isCurrent()) throw new Error('Account or quote changed. Request fresh terms.');
      checkTerms(challenge, quote, draft, address);
      // Explicit reviewed action ONLY. Effects, restore, focus and link-open never sign.
      const signature = await wallet.signReviewedTrade(challenge, challenge.review);
      if (!isCurrent()) throw new Error('Account or quote changed during signing. Nothing was submitted.');
      checkTerms(challenge, quote, draft, address);
      const token = await wallet.getAccessToken();
      if (!token || !isCurrent()) throw new Error('Sign in and request fresh terms before submitting.');
      // Durable marker BEFORE the first submission request; persistence failure stops submission.
      await recordSubmission(quote.id, challenge.id);
      journaled = true;
      if (!visible.current || currentAddress.current !== address) throw new Error('Interrupted before submission. Reconciliation is required.');
      checkTerms(challenge, quote, draft, address); // Persistence cannot extend actual provider expiry.
      const result = await apiRequest('/api/execute-supertake', { token, body: { challengeId: challenge.id, signature } });
      setMessage(`Execution state: ${typeof result.state === 'string' ? result.state : 'unconfirmed'}. Submission is not a confirmed fill. Check My Bets; do not place another copy.`);
    } catch (error) {
      setMessage(journaled || getSlip().pending ? 'Submission may exist. Do not buy another copy. Status reconciliation is required; this slip remains blocked across restart.' : error instanceof Error ? error.message : 'Execution is unavailable.');
    } finally { inFlight.current = false; setBusy(false); setReviewed(false); }
  }
  const expired = !quote || Date.parse(quote.expiresAt) <= now || (challenge !== null && Date.parse(challenge.expiresAt) <= now);
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
    <Link href="/" dismissTo>Back to Create / request fresh terms</Link>
    <Text style={{ fontSize: 24, fontWeight: '700' }}>Ready to back it?</Text>
    {!wallet.authenticated ? <><Text>Sign in before reviewing your own executable quote.</Text><Link href="/account">Account</Link></> : null}
    {!quote ? <Text accessibilityRole="alert">No current reviewed quote is available. Restarts, account changes, funding interruptions and backgrounding require a fresh quote. Opening a link never authorizes a purchase.</Text> : null}
    {quote && draft ? <>
      <Text>{quote.mode === 'combo' ? 'Actual Combo — all selected legs must win under venue settlement/void rules.' : quote.mode === 'basket' ? 'Independent weighted Basket — each leg settles separately; partial execution is possible.' : 'Single contract'}</Text>
      {slip.editor.selections.map((selection, index) => <Text key={index}>{selection.label}</Text>)}
      <Text selectable>Immutable revision: {draft.id}</Text>
      <Text>Stake: ${formatUnits(BigInt(draft.input.budgetUnits))}</Text>
      <Text>Bet amount: ${formatUnits(BigInt(quote.cost.principalUnits))}</Text>
      <Text>Total up to: ${formatUnits(BigInt(quote.cost.totalDebitUnits))}</Text>
      <Text>Platform fee up to: ${formatUnits(BigInt(quote.cost.platformFeeUnits))} · builder fee up to: ${formatUnits(BigInt(quote.cost.builderFeeUnits))}</Text>
      <Text>Maker pricing is included in the quote; a separate numeric spread is not available.</Text>
      <LiveQuoteReferences key={`${quote.id}:${wallet.userId}`} quoteId={quote.id} wallet={wallet} now={now} />
      <Link href="/money">Need collateral? Check a supported funding route separately</Link>
      <Text>Opening funding invalidates these quote terms. Returning or closing a funding window never places this bet.</Text>
      {quote.mode === 'basket' ? <>{quote.allocations.map((allocation) => <Text key={allocation.legKey}>{allocation.legKey}: ${formatUnits(BigInt(allocation.cost.totalDebitUnits))}</Text>)}<Text accessibilityRole="alert">Basket execution requires a purpose-specific multi-order signing/review route. The existing Single/Combo Lock In cannot authorize a Basket.</Text><Button title="Basket Lock In — provider signing route required" disabled onPress={() => undefined} /></> : null}
      <Text>Actual quote expiry: {quote.expiresAt} · {Math.max(0, Math.ceil((Date.parse(quote.expiresAt) - now) / 1000))}s remaining</Text>
      {expired ? <Text accessibilityRole="alert">Quote expired. Return to Create for fresh terms. No automatic requote or purchase.</Text> : null}
    </> : null}
    {challenge && quote ? <>
      {challenge.review.labels.map((label, index) => <Text key={index}>{label}</Text>)}
      <Text>Potential payout: ${formatUnits(BigInt(challenge.review.order.takerAmount))}</Text>
      <Text selectable>Personal Deposit Wallet: {challenge.review.depositWallet}</Text>
      <Button title={reviewed ? '✓ Exact terms reviewed' : 'I reviewed this revision, fees, debit and expiry'} disabled={busy || expired || !!slip.pending || !financial.ready || !!financial.marker} onPress={() => setReviewed((value) => !value)} />
      <Button title={busy ? 'Signing/submitting…' : 'Lock In'} disabled={busy || expired || !!slip.pending || !financial.ready || !!financial.marker || !reviewed || !wallet.ready} onPress={() => void lockIn()} />
    </> : null}
    {financial.marker ? <><Text accessibilityRole="alert">The original wallet action must be reconciled before another purchase.</Text><Link href="/money">Check original money-out status</Link></> : null}
    {slip.pending ? <Text accessibilityRole="alert">A submission marker is retained for challenge {slip.pending.challengeId}. A timeout is not failure. Reconcile status before any new purchase.</Text> : null}
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </ScrollView></SafeAreaView>;
}
