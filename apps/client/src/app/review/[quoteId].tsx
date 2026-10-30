import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Button, ScrollView, Text } from 'react-native';
import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatUnits } from '@gambo/core/money';
import { assertQuoteMatchesDraft, type BuyQuote, type DraftRevision } from '@gambo/core/bets';
import { validateReviewedChallenge, type SigningChallenge } from '@gambo/core/signing';
import { apiRequest, apiV1Request, prepareTrade } from '../../api';
import { clearQuote, getSlip, recordSubmission, useSlip } from '../../state/slip';
import { getFinancialReference, useFinancialReference } from '../../state/financial';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { LiveQuoteReferences } from '../../features/markets/LiveQuoteReferences';
import type { WalletAdapter } from '../../wallet/context';
import { validateReviewedBasket, signReviewedBasket, type BasketSigningChallenge } from '../../../../../packages/core/src/basket-signing';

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
  // Keep only this mounted review visible while persisting its identity clears
  // the reusable quote cache. Cold restores still fetch original status only.
  const [originalReview]=useState<BuyQuote|null>(()=>getSlip().quote?.id===quoteId?getSlip().quote:null);
  const financial = useFinancialReference();
  const [challenge, setChallenge] = useState<SigningChallenge | null>(null);
  const [basket, setBasket] = useState<BasketSigningChallenge | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const visible = useRef(true);
  const currentAddress = useRef(wallet.address);
  useLayoutEffect(() => { currentAddress.current = wallet.authenticated ? wallet.address : null; });
  const quote = slip.quote?.id === quoteId ? slip.quote : slip.pending?.quoteId===quoteId?originalReview:null;
  const draft = slip.revisions.at(-1);
  useFocusEffect(useCallback(() => {
    visible.current = true;
    return () => { visible.current = false; clearQuote(); setChallenge(null); setBasket(null); setReviewed(false); };
  }, []));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') { clearQuote(); setChallenge(null); setBasket(null); setReviewed(false); } });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  useEffect(() => {
    let active = true;
    // Remounts are keyed to quote and account; stale results are hidden when quote is absent.
    if (!wallet.authenticated || !wallet.ready || !wallet.address || !quote || !draft || !slip.synced || slip.pending || !financial.ready || financial.marker) return;
    const address = wallet.address;
    const ownerId = slip.synced.ownerId;
    void (async () => {
      try {
        assertQuoteMatchesDraft(quote, draft, { ownerId, walletId: quote.walletId });
        const token = await wallet.getAccessToken();
        if (!token) throw new Error('Sign in again to review this quote.');
        if (quote.mode === 'basket') {
          const result = await apiV1Request<{challenge:BasketSigningChallenge}>('/api/v1/baskets/prepare', {token,body:{quoteId}});
          const value = validateReviewedBasket(result.challenge,quote,address);
          if(value.budgetUnits!==draft.input.budgetUnits || draft.input.mode!=='basket' || JSON.stringify(value.weightsBps)!==JSON.stringify(draft.input.weightsBps)) throw new Error('Basket weights differ from your saved revision.');
          if(active&&visible.current&&currentAddress.current===address&&getSlip().quote?.id===quoteId)setBasket(value);
        } else {
          const value = await prepareTrade(quoteId, token);
          checkTerms(value, quote, draft, address);
          if (active && visible.current && currentAddress.current === address && getSlip().quote?.id === quoteId) setChallenge(value);
        }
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
      const epoch=getSlip().contextEpoch;
      const isCurrent = () => visible.current && !getSlip().contextLoading && getSlip().contextEpoch===epoch && currentAddress.current === address && getSlip().revisions.at(-1)?.id === draft.id
        && (journaled ? getSlip().pending?.quoteId===quote.id&&getSlip().pending?.challengeId===challenge.id : getSlip().quote?.id===quote.id&&!getSlip().pending)
        && getFinancialReference().ready && !getFinancialReference().marker;
      if (!isCurrent()) throw new Error('Account or quote changed. Request fresh terms.');
      checkTerms(challenge, quote, draft, address);
      // Persist the original identity BEFORE even the first signing prompt.
      await recordSubmission(quote.id,challenge.id);journaled=true;
      if(!isCurrent())throw new Error('Original context changed before signing. Retain its identity.');
      // Explicit reviewed action ONLY. Effects, restore, focus and link-open never sign.
      const signature = await wallet.signReviewedTrade(challenge, challenge.review);
      if (!isCurrent()) throw new Error('Account or quote changed during signing. Nothing was submitted.');
      checkTerms(challenge, quote, draft, address);
      const token = await wallet.getAccessToken();
      if (!token || !isCurrent()) throw new Error('Sign in and request fresh terms before submitting.');
      if (!isCurrent()) throw new Error('Interrupted before submission. Reconciliation is required.');
      checkTerms(challenge, quote, draft, address); // Persistence cannot extend actual provider expiry.
      const result = await apiRequest('/api/execute-supertake', { token, body: { challengeId: challenge.id, signature } });
      setMessage(`Execution state: ${typeof result.state === 'string' ? result.state : 'unconfirmed'}. Submission is not a confirmed fill. Check My Bets; do not place another copy.`);
    } catch (error) {
      setMessage(journaled || getSlip().pending ? 'Submission may exist. Do not buy another copy. Status reconciliation is required; this slip remains blocked across restart.' : error instanceof Error ? error.message : 'Execution is unavailable.');
    } finally { inFlight.current = false; setBusy(false); setReviewed(false); }
  }
  async function lockBasket() {
    if(!basket||!quote||!draft||!reviewed||inFlight.current||slip.pending||!wallet.address||!visible.current||!financial.ready||financial.marker)return;
    inFlight.current=true;setBusy(true);setMessage('');const address=wallet.address;
    let journaled=false;
    try {
      const epoch=getSlip().contextEpoch;
      const current=()=>visible.current&&!getSlip().contextLoading&&getSlip().contextEpoch===epoch&&currentAddress.current===address&&getSlip().revisions.at(-1)?.id===draft.id
        &&(journaled?getSlip().pending?.challengeId===basket.id&&getSlip().pending?.quoteId===quote.id:getSlip().quote?.id===quote.id&&!getSlip().pending)
        &&getFinancialReference().ready&&!getFinancialReference().marker;
      validateReviewedBasket(basket,quote,address);
      if(!current())throw new Error('Basket context changed.');
      // Identity-only durable original parent/children exist on Node before signing;
      // local original-parent marker precedes even the FIRST child wallet prompt.
      await recordSubmission(quote.id,basket.id);journaled=true;
      const signatures=await signReviewedBasket(basket,quote,address,c=>wallet.signReviewedTrade(c,c.review),current);
      const token=await wallet.getAccessToken();
      if(!token||!current())throw new Error('Basket signing interrupted.');
      validateReviewedBasket(basket,quote,address);
      const result=await apiV1Request<{operation:{state:string}}>(`/api/v1/baskets/${basket.id}`,{token,body:{signatures}});
      setMessage(`Basket: ${result.operation.state}. Each child settles independently. No automatic retries or unwind.`);
    } catch(error) {setMessage(journaled?'Original Basket reference retained. Check its original status; never sign or submit a replacement.':error instanceof Error?error.message:'Basket unavailable.');}
    finally{inFlight.current=false;setBusy(false);setReviewed(false);}
  }
  async function checkBasketStatus() {
    if(busy||!wallet.authenticated||!slip.pending)return;setBusy(true);
    try{const token=await wallet.getAccessToken();if(!token)throw new Error('Sign in to check original status.');
      const result=await apiV1Request<{operation:{state:string;lockedUnits:string;children:{id:string;state:string}[]}}>(`/api/v1/baskets/${slip.pending.challengeId}/reconcile`,{token,body:{}});
      setMessage(`Original Basket: ${result.operation.state}; locked pUSD ${formatUnits(BigInt(result.operation.lockedUnits))}. ${result.operation.children.map(c=>`${c.id}: ${c.state}`).join('; ')}. No replacement orders submitted.`);
    }catch(error){setMessage(error instanceof Error?error.message:'Original Basket remains unconfirmed.');}finally{setBusy(false);}
  }
  async function revokeUnusedBasket() {
    if(busy||!slip.pending)return;setBusy(true);
    try{const token=await wallet.getAccessToken();if(!token)throw new Error('Sign in to revoke an unused review.');
      const result=await apiV1Request<{operation:{state:string}}>(`/api/v1/baskets/${slip.pending.challengeId}`,{token,method:'DELETE'});
      setMessage(`Original Basket: ${result.operation.state}. Only unused local authorizations were revoked; no venue order was canceled. Keep the reference until terminal acknowledgement.`);
    }catch(error){setMessage(error instanceof Error?error.message:'Revocation unconfirmed. Retain the original reference.');}finally{setBusy(false);}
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
      {quote.mode === 'basket' ? <>{quote.allocations.map((allocation) => <Text key={allocation.legKey}>{allocation.legKey}: ${formatUnits(BigInt(allocation.cost.totalDebitUnits))}</Text>)}<Text>Every independently settling child requires its own exact venue order signature. Partial execution is possible; unknown children retain their debit cap. No automatic unwind.</Text></> : null}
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
    {basket && quote ? <>
      {basket.children.map((child,index)=><Text key={child.challenge.id}>{basket.weightsBps[index]! / 100}% · {child.challenge.review.labels[0]} · all-in allocation ${formatUnits(BigInt(child.allInCapUnits))} · maximum debit ${formatUnits(BigInt(child.challenge.review.totalDebitUnits))} · independent payout ${formatUnits(BigInt(child.challenge.review.order.takerAmount))} · original order digest {child.orderDigest}</Text>)}
      <Text selectable>Personal Deposit Wallet: {basket.depositWallet}</Text>
      <Button title={reviewed?'✓ All independent child orders reviewed':'I reviewed every allocation, order, fee and independent settlement'} disabled={busy||expired||!!slip.pending||!financial.ready||!!financial.marker} onPress={()=>setReviewed(v=>!v)}/>
      <Button title={busy?'Signing original child orders…':`Sign all ${basket.children.length} original orders / Lock In Basket`} disabled={busy||expired||!!slip.pending||!reviewed||!wallet.ready||!financial.ready||!!financial.marker} onPress={()=>void lockBasket()}/>
    </> : null}
    {slip.pending?.challengeId===slip.pending?.quoteId && slip.pending ? <><Button title="Check original Basket only — never resubmit" disabled={busy} onPress={()=>void checkBasketStatus()}/><Button title="Revoke only if no child was claimed" disabled={busy} onPress={()=>void revokeUnusedBasket()}/></> : null}
    {financial.marker ? <><Text accessibilityRole="alert">The original wallet action must be reconciled before another purchase.</Text><Link href="/money">Check original money-out status</Link></> : null}
    {slip.pending ? <Text accessibilityRole="alert">A submission marker is retained for challenge {slip.pending.challengeId}. A timeout is not failure. Reconcile status before any new purchase.</Text> : null}
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </ScrollView></SafeAreaView>;
}
