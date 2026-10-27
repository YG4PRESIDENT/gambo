import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { exitQuoteSchema } from '@gambo/core/exits';
import { financialMarkerBelongsTo, signAndSubmitOriginalFinancialAction, type FinancialMarker } from '@gambo/core/financial-recovery';
import { formatUnits, parseUnits } from '@gambo/core/money';
import { sellOperationViewSchema, validateSellChallenge, type SellOperationView } from '@gambo/core/sell-signing';
import { walletActionViewSchema, validateWalletActionChallenge, type WalletActionView } from '@gambo/core/wallet-actions';
import type { RedemptionTarget } from '@gambo/core/redemption';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useForegroundRecovery } from '../../lifecycle/RecoveryProvider';
import { dismissFinancialReference, getFinancialReference, hydrateFinancialReference, rememberFinancialReference, useFinancialReference } from '../../state/financial';
import { useGamboWallet } from '../../wallet/useGamboWallet';

type RecordView = { kind: 'sell'; value: SellOperationView } | { kind: 'wallet'; value: WalletActionView };
export type FinancialAction = { kind: 'sell'; positionKey: string; sizeUnits: string } | { kind: 'redeem'; target: RedemptionTarget };
function endpoint(kind: FinancialMarker['kind']) { return kind === 'sell' ? '/api/v1/exits' : '/api/v1/wallet/actions'; }
function parseView(kind: FinancialMarker['kind'], raw: unknown): RecordView {
  return kind === 'sell' ? { kind, value: sellOperationViewSchema.parse(raw) } : { kind, value: walletActionViewSchema.parse(raw) };
}
function originalView(record: RecordView, marker: FinancialMarker): void {
  const value = record.value;
  const eoa = record.kind === 'sell' ? record.value.challenge.ownerEoa : record.value.challenge.review.ownerEoa;
  if (record.kind !== marker.kind || value.id !== marker.operationId || value.ownerId !== marker.ownerId
    || value.walletId !== marker.walletId || eoa.toLowerCase() !== marker.ownerEoa.toLowerCase()) throw new Error('Original operation account or identity changed. Nothing was authorized.');
}
function terminal(record: RecordView): boolean {
  return record.kind === 'sell' ? ['filled', 'revoked'].includes(record.value.state) : ['confirmed', 'revoked'].includes(record.value.state);
}
function fingerprint(record: RecordView): string { return JSON.stringify(record.value.challenge); }
export function FinancialActionPanel({ action }: { action?: FinancialAction }) {
  const wallet = useGamboWallet(), adapter = useRef(wallet);
  const reference = useFinancialReference();
  const [record, setRecord] = useState<RecordView | null>(null);
  const [amount, setAmount] = useState('');
  const [consent, setConsent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false), epoch = useRef(0);
  const scope = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`;
  const currentScope = useRef(scope);
  useLayoutEffect(() => { adapter.current = wallet; currentScope.current = scope; });
  useEffect(() => { void hydrateFinancialReference(); }, []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const marker = reference.marker;
  const belongs = !!marker && wallet.authenticated && marker.ownerDid === wallet.userId;
  const signerMatches = !!marker && financialMarkerBelongsTo(marker, wallet.userId, wallet.address);
  const recovery = useMemo(() => !marker || !belongs ? null : {
    invalidateReview() { epoch.current++; setRecord(null); setConsent(null); },
    async refreshOwnedStatus(signal: AbortSignal) {
      const key = currentScope.current, original = getFinancialReference().marker;
      if (!original) return;
      const token = await adapter.current.getAccessToken();
      if (!token || signal.aborted || key !== currentScope.current) throw new Error('Sign in to the original account.');
      const raw = await apiV1Request<unknown>(`${endpoint(original.kind)}?operationId=${encodeURIComponent(original.operationId)}`, { token, signal });
      const value = parseView(original.kind, raw); originalView(value, original);
      if (!signal.aborted && key === currentScope.current && getFinancialReference().marker?.operationId === original.operationId) setRecord(value);
    },
    // Phase advances MUST NOT recreate this port while a signing prompt is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, belongs, marker?.kind, marker?.operationId]);
  const recoveryState = useForegroundRecovery(recovery);
  async function run(work: (token: string, guard: () => void) => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    const key = scope, generation = epoch.current;
    const guard = () => { if (currentScope.current !== key || epoch.current !== generation || !adapter.current.authenticated) throw new Error('Account or foreground context changed. Keep the original operation; no replacement is authorized.'); };
    try {
      if (!adapter.current.authenticated) { await adapter.current.login(); return; }
      const token = await adapter.current.getAccessToken(); guard();
      if (!token) throw new Error('Sign in again to your personal account.');
      await work(token, guard);
    } catch (cause) { if (currentScope.current === key) setError(cause instanceof Error ? cause.message : 'Status unavailable. Keep the original operation.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function prepare() { return run(async (token, guard) => {
    await hydrateFinancialReference(); guard();
    if (!getFinancialReference().ready || getFinancialReference().marker) throw new Error('Restore and reconcile the original wallet operation first.');
    let next: RecordView;
    if (action?.kind === 'sell') {
      const result = await apiV1Request<{ quote: unknown }>('/api/v1/exits', { token, body: { action: 'quote', positionKey: action.positionKey, sizeUnits: action.sizeUnits } }); guard();
      const quote = exitQuoteSchema.parse(result.quote);
      if (quote.positionKey !== action.positionKey || quote.sizeUnits !== action.sizeUnits) throw new Error('Exact requested position or units changed. No smaller or replacement sale is accepted.');
      const raw = await apiV1Request<unknown>('/api/v1/exits', { token, body: { action: 'prepare', quoteId: quote.id } }); guard();
      next = parseView('sell', raw);
      if (next.kind !== 'sell' || JSON.stringify(next.value.challenge.quote) !== JSON.stringify(quote)) throw new Error('Original SELL review changed.');
    } else {
      const body = action?.kind === 'redeem'
        ? { action: 'prepare', kind: 'redeem_positions', target: action.target, idempotencyKey: randomUUID() }
        : { action: 'prepare', kind: 'transfer_collateral_to_owner', amountUnits: parseUnits(amount).toString(), idempotencyKey: randomUUID() };
      next = parseView('wallet', await apiV1Request<unknown>('/api/v1/wallet/actions', { token, body })); guard();
    }
    if (!adapter.current.userId || !adapter.current.address) throw new Error('Your verified personal signer is required.');
    const eoa = next.kind === 'sell' ? next.value.challenge.ownerEoa : next.value.challenge.review.ownerEoa;
    if (eoa.toLowerCase() !== adapter.current.address.toLowerCase()) throw new Error('Signing review belongs to another personal wallet.');
    await rememberFinancialReference({ kind: next.kind, operationId: next.value.id, ownerId: next.value.ownerId, walletId: next.value.walletId,
      ownerDid: adapter.current.userId, ownerEoa: eoa, phase: 'reviewed' });
    guard(); setRecord(next); setConsent(null);
  }); }
  function sign() { return run(async (token, guard) => {
    const original = getFinancialReference().marker;
    if (!original || !record || original.phase !== 'reviewed' || consent !== fingerprint(record) || record.value.state !== 'awaiting_signature') throw new Error('Fresh explicit review is required; a signing attempt is never automatically repeated.');
    originalView(record, original);
    if (!financialMarkerBelongsTo(original, adapter.current.userId, adapter.current.address)) throw new Error('Recover the original personal signer. Status reads do not require a replacement wallet.');
    const raw = await signAndSubmitOriginalFinancialAction(original, {
      current: () => getFinancialReference().marker, persist: rememberFinancialReference, guard,
      assertReview() {
        if (!adapter.current.address) throw new Error('Original signer changed.');
        if (record.kind === 'sell') validateSellChallenge(record.value.challenge, record.value.challenge.quote, adapter.current.address);
        else validateWalletActionChallenge(record.value.challenge, record.value.challenge.review, adapter.current.address);
      },
      sign: () => record.kind === 'sell'
        ? adapter.current.signReviewedSell(record.value.challenge, record.value.challenge.quote)
        : adapter.current.signWalletAction(record.value.challenge, record.value.challenge.review),
      submit(signature) {
        setConsent(null);
        return apiV1Request<unknown>(endpoint(original.kind), { token, body: { action: 'execute', operationId: original.operationId, signature } });
      },
    });
    guard(); const next = parseView(original.kind, raw); originalView(next, original); setRecord(next);
  }); }
  function refresh() { return run(async (token, guard) => {
    const original = getFinancialReference().marker;
    if (!original) return;
    const next = parseView(original.kind, await apiV1Request<unknown>(`${endpoint(original.kind)}?operationId=${encodeURIComponent(original.operationId)}`, { token }));
    guard(); originalView(next, original); setRecord(next); setConsent(null);
  }); }
  function revoke() { return run(async (token, guard) => {
    const original = getFinancialReference().marker;
    if (!original) return;
    const next = parseView(original.kind, await apiV1Request<unknown>(endpoint(original.kind), { token, body: { action: 'revoke', operationId: original.operationId, confirmRevokeUnused: true } }));
    guard(); originalView(next, original); setRecord(next); setConsent(null);
  }); }
  function dismiss() { return run(async (token, guard) => {
    const original = getFinancialReference().marker;
    if (!original) return;
    const next = parseView(original.kind, await apiV1Request<unknown>(`${endpoint(original.kind)}?operationId=${encodeURIComponent(original.operationId)}`, { token }));
    guard(); originalView(next, original);
    if (!terminal(next)) throw new Error('Pending, unknown and partial operations cannot be dismissed or replaced.');
    await dismissFinancialReference(original); guard(); setRecord(null); setConsent(null);
  }); }
  const visible = belongs && record && marker && record.value.id === marker.operationId ? record : null;
  const expiresAt = visible ? visible.kind === 'sell' ? visible.value.challenge.quote.expiresAt : visible.value.challenge.review.expiresAt : null;
  const seconds = expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000)) : 0;
  return <View style={{ gap: 14, borderWidth: 1, borderColor: '#c9d7c7', borderRadius: 14, padding: 18 }}>
    <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '700' }}>{action?.kind === 'sell' ? 'Review cash-out' : action?.kind === 'redeem' ? 'Review venue redemption' : 'Crypto withdrawal'}</Text>
    {!reference.ready ? <><Text accessibilityRole="alert">{reference.error || 'Restoring the original financial reference…'}</Text>{reference.error ? <ActionButton title="Retry original reference restore (do not overwrite)" secondary onPress={() => void hydrateFinancialReference()} /> : null}</> : null}
    {marker && !belongs ? <Text accessibilityRole="alert">Sign back in to the original personal wallet to recover its operation. Another account cannot replace it.</Text> : null}
    {!marker ? <>
      {!action ? <><Text>Current supported transfer: pUSD on Polygon → your verified personal EOA only. This is not USDC, an exchange deposit, an arbitrary-address route or bank/card payout.</Text>
        <Text selectable>Recipient: {wallet.address ?? 'Sign in to verify your personal address'}</Text>
        <TextInput accessibilityLabel="Withdrawal amount in pUSD" keyboardType="decimal-pad" maxLength={40} value={amount} onChangeText={setAmount} placeholder="Amount in pUSD" style={{ padding: 14, borderWidth: 1, borderColor: '#bbb', borderRadius: 8 }} />
      </> : action.kind === 'sell' ? <><Text selectable>{action.positionKey}</Text><Text>Requested sale: {formatUnits(BigInt(action.sizeUnits))} shares. No automatic downsize or replacement.</Text></> : <Text selectable>Target: {action.target.kind === 'combo' ? action.target.positionId : action.target.conditionId}</Text>}
      <ActionButton title={wallet.authenticated ? 'Request exact money-out review' : 'Sign in to review money-out'} disabled={!reference.ready || busy || (!action && wallet.authenticated && !amount.trim())} onPress={() => void prepare()} />
      <Text>Requesting a review does not sign or submit. Provider, eligibility, sponsorship, fresh owned funds and supported contracts are checked by the server.</Text>
    </> : null}
    {belongs ? <><Text selectable>Original {marker!.kind} operation {marker!.operationId}</Text><Text>Local phase: {marker!.phase}. Never automatically re-signed or resubmitted.</Text>
      <ActionButton title="Refresh original operation" secondary disabled={busy} onPress={() => void refresh()} />
    </> : null}
    {visible ? <>
      <Text style={{ fontWeight: '700' }}>Status: {visible.value.state.replaceAll('_', ' ')}</Text>
      {visible.kind === 'sell' ? <>
        <Text selectable>Exact position: {visible.value.challenge.quote.positionKey}</Text>
        <Text selectable>Personal Deposit Wallet: {visible.value.challenge.quote.depositWallet}</Text>
        <Text>Route: {visible.value.challenge.quote.route === 'combo_sell_rfq' ? 'Actual Combo SELL RFQ' : 'CLOB FOK sale'}. This is not a purchase.</Text>
        <Text>Sell {formatUnits(BigInt(visible.value.challenge.quote.sizeUnits))} shares</Text>
        <Text>Gross: {formatUnits(BigInt(visible.value.challenge.quote.grossReceiveUnits))} pUSD</Text>
        <Text>Venue fee {visible.value.challenge.quote.feeTerms === 'caps' ? 'cap' : ''}: {formatUnits(BigInt(visible.value.challenge.quote.venueFeeUnits))} pUSD · builder fee: {formatUnits(BigInt(visible.value.challenge.quote.builderFeeUnits))} pUSD</Text>
        <Text>{visible.value.challenge.quote.feeTerms === 'caps' ? 'Minimum net' : 'Quoted net'}: {formatUnits(BigInt(visible.value.challenge.quote.netReceiveUnits))} pUSD. Liquidity is not guaranteed.</Text>
        {visible.value.fills.map((fill) => <Text selectable key={fill.id}>Confirmed sale: {formatUnits(BigInt(fill.quantityUnits))} shares · {formatUnits(BigInt(fill.netReceiveUnits))} pUSD net · {fill.transactionHash}</Text>)}
      </> : <>
        <Text selectable>Personal Deposit Wallet {visible.value.challenge.review.depositWallet}</Text>
        {visible.value.challenge.review.terms.kind === 'transfer_collateral_to_owner' ? <><Text>Exact debit: {formatUnits(BigInt(visible.value.challenge.review.terms.amountUnits))} pUSD · Polygon 137</Text><Text selectable>Recipient: {visible.value.challenge.review.terms.recipient}</Text></> : visible.value.challenge.review.terms.balances.map((balance) => <Text key={balance.positionKey}>{balance.positionKey}: redeem exactly {formatUnits(BigInt(balance.units))} shares</Text>)}
        <Text>Gas sponsorship: separately verified for this review. No bank payout or local balance credit.</Text>
        {visible.value.transactionHash ? <Text selectable>Original transaction {visible.value.transactionHash}</Text> : null}
      </>}
      {visible.value.state === 'awaiting_signature' ? <>
        <Text>Review expires in {seconds}s. Expiry never authorizes a new operation.</Text>
        {marker?.phase === 'reviewed' ? <><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent === fingerprint(visible), disabled: busy || seconds === 0 }} disabled={busy || seconds === 0} style={{ paddingVertical: 14 }} onPress={() => setConsent(consent ? null : fingerprint(visible))}><Text>{consent ? '☑' : '☐'} I reviewed this exact {visible.kind === 'sell' ? 'sale and minimum net' : 'wallet action, debit and recipient'}.</Text></Pressable>
          <ActionButton title={visible.kind === 'sell' ? 'Sign and submit this sale once' : 'Sign and submit this wallet action once'} disabled={busy || seconds === 0 || consent !== fingerprint(visible) || !signerMatches || recoveryState !== 'current'} onPress={() => void sign()} />
        </> : <Text accessibilityRole="alert">A signing attempt already began. Read or revoke the original unused authorization; do not sign another copy.</Text>}
        <ActionButton title="Revoke unused server authorization" secondary disabled={busy} onPress={() => void revoke()} /><Text>Unused revocation is not venue cancellation or on-chain signature invalidation. A claimed or unknown action cannot be reset.</Text>
      </> : !terminal(visible) ? <Text accessibilityRole="alert">Keep this original identity. Unknown or partial results are not permission to repeat the sale or withdrawal. No balance was credited here.</Text> : <ActionButton title="Acknowledge verified terminal result" secondary disabled={busy} onPress={() => void dismiss()} />}
    </> : null}
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
  </View>;
}
