import { useEffect, useRef, useState } from 'react';
import { Modal, Text, TextInput, View } from 'react-native';
import { parseUnits } from '@gambo/core/money';
import type { SandboxQuote, SandboxQuoteRequest, SandboxReceipt } from '@gambo/core/sandbox';
import { ActionButton } from '../components/ActionButton';
import { consumerMessage, dollars, exactDollars } from '../presentation/money';
import { useSandbox } from './SandboxProvider';

type Request = Exclude<SandboxQuoteRequest, { kind: 'buy' }>;
export function SandboxActionSheet({ request, onClose }: { request: Request | null; onClose(): void }) {
  const sandbox = useSandbox(), adapter = useRef(sandbox);
  useEffect(() => { adapter.current = sandbox; });
  const [quote, setQuote] = useState<SandboxQuote | null>(null), [receipt, setReceipt] = useState<SandboxReceipt | null>(null);
  const [amount, setAmount] = useState('100'), [recipient, setRecipient] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const owner = sandbox.account?.owner;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuote(null); setReceipt(null); setError(''); setAmount('100'); setRecipient('');
    if (!request || request.kind === 'add_funds' || request.kind === 'withdraw') return;
    let active = true;
    setBusy(true);
    void adapter.current.quote(request).then((value) => { if (active) setQuote(value.quote); }).catch((cause) => { if (active) setError(consumerMessage(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [request, owner]);
  async function review() {
    if (!request || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const next: Request = request.kind === 'add_funds' ? { kind: 'add_funds', amountUnits: parseUnits(amount).toString() }
        : request.kind === 'withdraw' ? { kind: 'withdraw', amountUnits: parseUnits(amount).toString(), ...(recipient.trim() ? { recipient: recipient.trim() } : {}) }
        : request;
      setQuote((await adapter.current.quote(next)).quote);
    } catch (cause) { setError(consumerMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function confirm() {
    if (!quote || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try { setReceipt(await adapter.current.execute(quote)); }
    catch (cause) { setError(consumerMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const title = request?.kind === 'sell' ? 'Cash out your bet' : request?.kind === 'redeem' ? 'Simulate settlement' : request?.kind === 'withdraw' ? 'Withdraw funds' : 'Add practice funds';
  const success = receipt?.kind === 'sell' ? 'Cashed out.' : receipt?.kind === 'redeem' ? 'Bet settled.' : receipt?.kind === 'withdraw' ? 'Withdrawal complete.' : 'You’re funded.';
  return <Modal visible={!!request} transparent animationType="none" onRequestClose={() => { if (!busy) onClose(); }}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#0e271f99' }}><View style={{ width: '100%', maxWidth: 420, padding: 27, backgroundColor: '#fff', borderRadius: 24, gap: 19 }}>
    <Text style={{ fontSize: 10, color: '#148354', fontWeight: '800', letterSpacing: 2 }}>GAMBO / SANDBOX</Text>
    <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '900', color: '#173c2e', letterSpacing: -0.7 }}>{receipt ? success : title}</Text>
    {receipt ? <>
      <Text style={{ fontSize: 39, fontWeight: '900', color: '#087f50' }}>{dollars(receipt.kind === 'buy' ? receipt.amountUnits : receipt.resultUnits)}</Text>
      <Text>Available balance {dollars(receipt.balanceAfterUnits)}</Text><Text style={{ color: '#83907e', fontSize: 11 }}>Practice receipt · {receipt.id.slice(0, 8)}</Text>
      <ActionButton title="Done" onPress={onClose} />
    </> : quote ? <>
      <Text style={{ color: '#789075' }}>{quote.kind === 'sell' ? 'You receive' : quote.kind === 'redeem' ? quote.outcome === 'win' ? 'Win + redeem' : 'Loss · close bet' : quote.kind === 'withdraw' ? 'Withdrawal amount' : 'Top-up amount'}</Text>
      <Text style={{ fontSize: 39, fontWeight: '900', color: '#087f50' }}>{exactDollars(quote.resultUnits)}</Text>
      {quote.recipient ? <Text selectable style={{ color: '#71836d', fontSize: 11 }}>Destination {quote.recipient}</Text> : null}
      <ActionButton title={busy ? 'Finishing…' : `${quote.kind === 'sell' ? 'Confirm Cash Out' : quote.kind === 'redeem' ? 'Settle & Redeem' : quote.kind === 'withdraw' ? 'Confirm Withdraw' : 'Add Funds'} (${exactDollars(quote.resultUnits)})`} disabled={busy} onPress={() => void confirm()} />
      <ActionButton title="Back" secondary disabled={busy} onPress={() => { if (request?.kind === 'withdraw' || request?.kind === 'add_funds') setQuote(null); else onClose(); }} />
    </> : request?.kind === 'add_funds' || request?.kind === 'withdraw' ? <>
      <Text style={{ color: '#7b8a75' }}>{request.kind === 'withdraw' ? `Available ${dollars(sandbox.account?.balanceUnits ?? '0')}` : 'Choose your practice top-up.'}</Text>
      <TextInput accessibilityLabel={request.kind === 'withdraw' ? 'Withdrawal amount ($)' : 'Add funds amount ($)'} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" maxLength={30} style={{ fontSize: 29, fontWeight: '800', padding: 16, backgroundColor: '#f3f7ef', borderRadius: 13 }} />
      {request.kind === 'withdraw' ? <TextInput accessibilityLabel="Recipient address (optional)" value={recipient} onChangeText={setRecipient} autoCapitalize="none" placeholder="Recipient address (optional)" maxLength={42} style={{ padding: 14, borderWidth: 1, borderColor: '#dfe9d8', borderRadius: 11 }} /> : null}
      <ActionButton title={busy ? 'Getting your review…' : 'Continue'} disabled={busy} onPress={() => void review()} />
      <ActionButton title="Cancel" secondary disabled={busy} onPress={onClose} />
    </> : <Text>{busy ? 'Getting your price…' : 'Your review is loading.'}</Text>}
    {error ? <><Text accessibilityRole="alert">{error}</Text>{!receipt ? <ActionButton title="Close" secondary onPress={onClose} /> : null}</> : null}
  </View></View></Modal>;
}
