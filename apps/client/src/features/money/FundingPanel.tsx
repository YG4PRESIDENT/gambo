import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import type { FuelWalletTerms } from '@gambo/core/fuel-wallet';
import { fundingDollarCap, storedFundingPlanSchema, type MoneyPlan } from '@gambo/core/funding';
import { parseUnits } from '@gambo/core/money';
import { apiV1Request } from '../../api';
import { assetAmount } from '../../presentation/money';
import { ActionButton } from '../../components/ActionButton';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import { useGamboFunding } from '../../wallet/useGamboFunding';
import { clearQuote } from '../../state/slip';

export function FundingPanel({ purpose = 'wagering', asset }: { purpose?: 'wagering' | 'fuel'; asset?: FuelWalletTerms['asset'] } = {}) {
  const wallet = useGamboWallet(), funding = useGamboFunding();
  const scope = `${wallet.authenticated}:${wallet.userId}:${wallet.address}`;
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; });
  const [amount, setAmount] = useState(purpose === 'fuel' ? '4.99' : '');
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
      const result = await apiV1Request<{ plan: unknown }>('/api/v1/funding', { token, body: { amountUnits: units, purpose, platform: Platform.OS === 'web' ? 'web' : 'native', ...(asset ? { asset } : {}) } });
      if (current.current !== key) return;
      const next = storedFundingPlanSchema.parse(result.plan);
      if (fundingDollarCap(next) !== units) throw new Error('The funding debit differs from your exact requested amount.');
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
      if (current.current === key) setNotice('Funding window closed. Verify actual asset delivery before requesting fresh terms. No Fuel purchase or bet was authorized.');
    } catch (error) { if (current.current === key) setNotice(error instanceof Error ? error.message : 'Provider outcome is not verified. Do not repeat an uncertain payment.'); }
    finally { setReview(null); inFlight.current = false; setBusy(false); }
  }
  return <View style={{ gap: 14, padding: 18, borderWidth: 1, borderColor: '#c9d7c7', borderRadius: 14 }}>
    <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '700' }}>Add money</Text>
    <Text>Choose an amount, then review your funding options.</Text>
    <TextInput accessibilityLabel="Maximum funding debit" keyboardType="decimal-pad" maxLength={40} value={amount} onChangeText={(value) => { setAmount(value); setReview(null); }} placeholder="Maximum amount" style={{ padding: 14, borderWidth: 1, borderColor: '#bbb', borderRadius: 8 }} />
    <ActionButton title={wallet.authenticated ? 'Check funding route (no payment)' : 'Sign in to check funding'} disabled={busy || wallet.authenticated && !amount.trim()} onPress={() => void check()} />
    {plan ? <><Text>Maximum debit: {assetAmount(plan.maxDebitUnits, plan.debitAsset)}</Text>
      <Text selectable>Personal destination: {plan.personalWallet}</Text>
      {plan.legs.map((leg) => <View key={leg.id} style={{ gap: 8 }}><Text>{leg.kind}: minimum delivery {assetAmount(leg.minimumReceiveUnits, leg.outputAsset)}.</Text>
        {leg.fees.map((fee, index) => <Text key={index}>{fee.label}: {assetAmount(fee.units, fee.asset)} · {fee.collection.replaceAll('_', ' ')}</Text>)}
        <Text>Required: {leg.requirements.join(', ').replaceAll('_', ' ') || 'No additional route requirements listed'}</Text>
      </View>)}
      <Text>Terms expire {plan.expiresAt}. Provider requirements and identity checks apply.</Text>
      <ActionButton title="Open approved funding provider" disabled={busy || !funding.configured || Date.parse(plan.expiresAt) <= now} onPress={() => void open()} />
    </> : null}
    {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
  </View>;
}
