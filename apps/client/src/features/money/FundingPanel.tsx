import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { storedFundingPlanSchema, type MoneyPlan } from '@gambo/core/funding';
import { formatUnits, parseUnits } from '@gambo/core/money';
import { apiV1Request } from '../../api';
import { ActionButton } from '../../components/ActionButton';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useGamboFunding } from '../../wallet/useGamboFunding';
import { clearQuote } from '../../state/slip';

export function FundingPanel() {
  const wallet = useGamboWallet(), funding = useGamboFunding();
  const scope = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`;
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; });
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState<{ scope: string; plan: MoneyPlan } | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const plan = wallet.authenticated && review?.scope === scope ? review.plan : null;
  useEffect(() => {
    if (!plan) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [plan]);
  async function check() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice(''); setReview(null);
    const key = scope;
    try {
      if (!wallet.authenticated) { await wallet.login(); return; }
      const units = parseUnits(amount).toString(), token = await wallet.getAccessToken();
      if (!token || current.current !== key) throw new Error('Sign in again to review your personal funding route.');
      const result = await apiV1Request<{ plan: unknown }>('/api/v1/funding', { token, body: { amountUnits: units } });
      if (current.current !== key) return;
      const next = storedFundingPlanSchema.parse(result.plan);
      if (next.maxDebitUnits !== units) throw new Error('The funding debit differs from your exact requested amount.');
      setNow(Date.now()); setReview({ scope: key, plan: next });
    } catch (error) { if (current.current === key) setNotice(error instanceof Error ? error.message : 'Funding is not ready. No provider was opened.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function open() {
    if (inFlight.current || !plan) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const key = scope;
    try {
      if (Date.parse(plan.expiresAt) <= Date.now() || current.current !== key) throw new Error('Review a fresh owned funding plan.');
      // Each platform adapter independently re-fetches the owned plan before
      // useDepositFunds/web or useFundWallet/native. No arbitrary address input.
      clearQuote(); // Funding interrupts review; a callback cannot revive purchase consent.
      await funding.fund(plan.id);
      if (current.current === key) setNotice('Funding window closed. Verify actual collateral delivery before requesting fresh bet terms. No bet was authorized.');
    } catch (error) { if (current.current === key) setNotice(error instanceof Error ? error.message : 'Provider outcome is not verified. Do not repeat an uncertain payment.'); }
    finally { setReview(null); inFlight.current = false; setBusy(false); }
  }
  return <View style={{ gap: 14, padding: 18, borderWidth: 1, borderColor: '#c9d7c7', borderRadius: 14 }}>
    <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '700' }}>Add money</Text>
    <Text>Deposits stay blocked until a supported money-out route and exact USDC → spendable pUSD delivery are verified. Checking does not open a payment provider or authorize a bet.</Text>
    <TextInput accessibilityLabel="Maximum funding debit" keyboardType="decimal-pad" maxLength={40} value={amount} onChangeText={(value) => { setAmount(value); setReview(null); }} placeholder="Maximum amount" style={{ padding: 14, borderWidth: 1, borderColor: '#bbb', borderRadius: 8 }} />
    <ActionButton title={wallet.authenticated ? 'Check funding route (no payment)' : 'Sign in to check funding'} disabled={busy || wallet.authenticated && !amount.trim()} onPress={() => void check()} />
    {plan ? <><Text>Maximum debit: {formatUnits(BigInt(plan.maxDebitUnits), plan.debitAsset.decimals)} {plan.debitAsset.kind === 'crypto' ? plan.debitAsset.symbol : plan.debitAsset.currency}</Text>
      <Text selectable>Personal destination: {plan.personalWallet}</Text>
      {plan.legs.map((leg) => <View key={leg.id} style={{ gap: 8 }}><Text>{leg.kind}: minimum delivery {formatUnits(BigInt(leg.minimumReceiveUnits), leg.outputAsset.decimals)} {leg.outputAsset.kind === 'crypto' ? leg.outputAsset.symbol : leg.outputAsset.currency}.</Text>
        {leg.fees.map((fee, index) => <Text key={index}>{fee.label}: {formatUnits(BigInt(fee.units), fee.asset.decimals)} {fee.asset.kind === 'crypto' ? fee.asset.symbol : fee.asset.currency} · {fee.collection.replaceAll('_', ' ')}</Text>)}
        <Text>Required: {leg.requirements.join(', ').replaceAll('_', ' ') || 'No additional route requirements listed'}</Text>
      </View>)}
      <Text>Terms expire {plan.expiresAt}. Provider requirements and identity checks apply.</Text>
      <ActionButton title="Open approved funding provider" disabled={busy || !funding.configured || Date.parse(plan.expiresAt) <= now} onPress={() => void open()} />
    </> : null}
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
  </View>;
}
