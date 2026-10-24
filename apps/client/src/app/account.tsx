import { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { walletLinkChallengeSchema, type WalletLinkChallenge } from '@gambo/core/account';
import { apiV1Request } from '../api';
import { Button, ScrollView, Text } from 'react-native';
import { Link } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useGamboWallet } from '../wallet/useGamboWallet';
import { useAccountBootstrap } from '../features/account/useAccountBootstrap';
import { clearQuote, flushSlip, getSlip, synchronizeSlip, useSlip } from '../state/slip';

export default function AccountScreen() {
  const wallet = useGamboWallet();
  const account = useAccountBootstrap(wallet);
  const slip = useSlip();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const latest = slip.revisions.at(-1);
  const [walletStatus, setWalletStatus] = useState<{ key: string; value: unknown } | null>(null);
  const [walletAttempt, setWalletAttempt] = useState(0);
  const [linkChallenge, setLinkChallenge] = useState<{ key: string; value: WalletLinkChallenge } | null>(null);
  const [linkReviewed, setLinkReviewed] = useState(false);
  const [operationStatus, setOperationStatus] = useState<{ key: string; value: unknown } | null>(null);
  const linking = useRef(false);
  // Revoke ownership-review consent immediately when the account scope changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setLinkChallenge(null); setLinkReviewed(false); setMessage(''); setOperationStatus(null); }, [account.key]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (account.state !== 'ready') return;
    const key = account.key;
    void (async () => {
      try {
        const token = await wallet.getAccessToken();
        if (!token) throw new Error('Sign in again to read your personal wallet status.');
        const result = await apiV1Request<{ wallet: unknown }>('/api/v1/wallet', { token, signal: controller.signal });
        if (active && account.current.current === key) setWalletStatus({ key, value: result.wallet });
      } catch (error) { if (active && account.current.current === key) setMessage(error instanceof Error ? error.message : 'Wallet status unavailable.'); }
    })();
    return () => { active = false; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.key, account.state, walletAttempt]);
  async function walletAction(action?: () => Promise<void>) {
    if (!action || linking.current) return;
    linking.current = true; setBusy(true); setMessage('');
    try { clearQuote(); setLinkChallenge(null); setLinkReviewed(false); await action(); setWalletAttempt((value) => value + 1); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Wallet action unavailable.'); }
    finally { linking.current = false; setBusy(false); }
  }
  async function prepareLink() {
    if (!wallet.address || account.state !== 'ready' || linking.current) return;
    linking.current = true; setBusy(true); setLinkReviewed(false); setLinkChallenge(null);
    const key = account.key;
    try {
      clearQuote();
      const token = await wallet.getAccessToken();
      if (!token) throw new Error('Sign in again before linking a wallet.');
      const result = await apiV1Request<{ challenge: unknown }>('/api/v1/wallet/setup/prepare', { token, body: { purpose: 'link-personal-wallet', ownerEoa: wallet.address, idempotencyKey: Crypto.randomUUID() } });
      if (account.current.current === key) setLinkChallenge({ key, value: walletLinkChallengeSchema.parse(result.challenge) });
    } catch (error) { if (account.current.current === key) setMessage(error instanceof Error ? error.message : 'Ownership review unavailable.'); }
    finally { linking.current = false; setBusy(false); }
  }
  async function signLink() {
    if (!linkChallenge || linkChallenge.key !== account.key || !linkReviewed || !wallet.signWalletLink || linking.current) return;
    linking.current = true; setBusy(true); setMessage('');
    const key = account.key;
    const challenge = linkChallenge.value;
    try {
      // Ownership-only signature; never trade/approval/transfer authority, never invoked in an effect.
      const challengeId = challenge.review.challengeId;
      if (!challengeId) throw new Error('Wallet challenge ID is unavailable. No signature was requested.');
      const signature = await wallet.signWalletLink(challenge, challenge.review);
      if (account.current.current !== key) throw new Error('Account changed; ownership proof was not submitted.');
      const token = await wallet.getAccessToken();
      if (!token || account.current.current !== key) throw new Error('Sign in again before submitting ownership proof.');
      await apiV1Request<unknown>('/api/v1/wallet/setup/execute', { token, body: { challengeId, signature } });
      if (account.current.current === key) { setMessage('Personal EOA ownership linked. Deposit Wallet deployment, approvals, credentials and venue readiness remain separate and unverified.'); setLinkChallenge(null); setWalletAttempt((value) => value + 1); }
    } catch (error) { if (account.current.current === key) setMessage(error instanceof Error ? error.message : 'Ownership linking unavailable.'); }
    finally { linking.current = false; setBusy(false); setLinkReviewed(false); }
  }
  async function refreshOperation() {
    if (!slip.pending || busy) return;
    setBusy(true);
    const key = account.key;
    try {
      const token = await wallet.getAccessToken();
      if (!token) throw new Error('Sign in with the operation owner to read status.');
      const result = await apiV1Request<{ operation: unknown }>(`/api/v1/operations/${slip.pending.challengeId}`, { token });
      if (account.current.current === key) setOperationStatus({ key, value: result.operation });
    } catch (error) { if (account.current.current === key) setMessage(error instanceof Error ? error.message : 'Operation status unavailable. No retry purchase was authorized.'); }
    finally { setBusy(false); }
  }
  async function syncSavedSlip() {
    if (active.current || !latest || account.state !== 'ready') return;
    active.current = true; setBusy(true);
    const key = account.key;
    const revisionId = latest.id;
    const epoch = getSlip().contextEpoch;
    try {
      await flushSlip();
      const token = await wallet.getAccessToken();
      if (!token) throw new Error('Sign in again to save your draft.');
      await synchronizeSlip(token, () => account.current.current === key && getSlip().contextEpoch === epoch && getSlip().revisions.at(-1)?.id === revisionId);
      if (account.current.current === key) setMessage('The exact saved revision is now bound to your verified account. Return to Create for fresh terms.');
    } catch (error) { if (account.current.current === key) setMessage(error instanceof Error ? error.message : 'Draft sync unavailable. The local slip was retained.'); }
    finally { active.current = false; setBusy(false); }
  }
  useEffect(() => {
    // Server synchronization is an external draft write, never a financial action.
    const timer = setTimeout(() => {
      if (slip.ready && latest && account.state === 'ready' && (slip.synced?.revision ?? 0) < latest.revision) void syncSavedSlip();
    }, 0);
    return () => clearTimeout(timer);
    // Synchronization is a draft write only, never authorization or quoting. Retry errors explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.key, account.state, slip.ready, latest?.id]);
  async function login() {
    setBusy(true); setMessage('');
    try { await flushSlip(); clearQuote(); await wallet.login(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sign in.'); }
    finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setMessage(''); clearQuote();
    try { await flushSlip(); await wallet.logout(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sign out.'); }
    finally { setBusy(false); }
  }
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
    <Link href="/" dismissTo>Back to your saved slip</Link>
    <Text style={{ fontSize: 24, fontWeight: '700' }}>Your account. Your wallet.</Text>
    {!wallet.configured ? <Text>Sign-in requires a configured Privy application and native/web clients. No provider account or approvals are assumed.</Text> : null}
    {wallet.authenticated ? <><Text selectable>{wallet.address ?? 'Your user-owned wallet is initializing.'}</Text><Text>{account.state === 'loading' ? 'Verifying your account with the backend…' : account.message}</Text><Button title="Retry account verification" disabled={account.state === 'loading' || busy} onPress={account.retry} /><Button title="Sign out" disabled={busy} onPress={() => void logout()} /></> : <Button title="Sign in" disabled={!wallet.configured || busy || !slip.ready} onPress={() => void login()} />}
    <Text>{slip.ready ? slip.saving ? 'Saving your slip on this device…' : slip.error ? `Local save error: ${slip.error}` : `Local slip retained${latest ? ` · immutable revision ${latest.revision}` : ''}.` : 'Slip restoration is required before sign-in.'}</Text>
    {wallet.authenticated && latest ? <Button title="Sync saved immutable revision" disabled={busy || account.state !== 'ready' || !slip.ready} onPress={() => void syncSavedSlip()} /> : null}
    {wallet.authenticated && account.state === 'ready' ? <>
      <Text style={{ fontSize: 19, fontWeight: '600' }}>Personal wallet setup</Text>
      <Button title="Refresh owned wallet readiness" disabled={busy} onPress={() => setWalletAttempt((value) => value + 1)} />
      {walletStatus?.key === account.key ? <Text selectable>{JSON.stringify(walletStatus.value, null, 2)}</Text> : <Text>Wallet readiness is not verified.</Text>}
      <Button title="Connect my existing signer" disabled={busy || !wallet.ensurePersonalWallet} onPress={() => void walletAction(wallet.ensurePersonalWallet?.bind(wallet))} />
      <Button title="Recover my existing signer" disabled={busy || !wallet.recoverPersonalWallet} onPress={() => void walletAction(wallet.recoverPersonalWallet?.bind(wallet))} />
      <Text>Creation is a separate explicit action. Connection or recovery errors never automatically replace a wallet.</Text>
      <Button title="Create a personal embedded wallet (only if none exists)" disabled={busy || !wallet.createPersonalWallet} onPress={() => void walletAction(wallet.createPersonalWallet?.bind(wallet))} />
      <Button title="Review personal EOA ownership link" disabled={busy || !wallet.address || !wallet.signWalletLink} onPress={() => void prepareLink()} />
      {linkChallenge?.key === account.key ? <><Text selectable>{JSON.stringify(linkChallenge.value.review, null, 2)}</Text><Text>This proves the displayed EOA belongs to your account. It authorizes no purchase, funding, approval, transfer or redemption.</Text><Button title={linkReviewed ? '✓ Ownership-only terms reviewed' : 'I reviewed these exact ownership-only terms'} disabled={busy} onPress={() => setLinkReviewed((value) => !value)} /><Button title="Sign and submit this ownership proof" disabled={busy || !linkReviewed} onPress={() => void signLink()} /></> : null}
      <Button title="Deposit Wallet deployment / approvals — provider route required" disabled onPress={() => undefined} />
    </> : null}
    <Text>Changing accounts does not transfer a previously owned draft. Owner conflicts keep the local revision intact and require resolving with the original account.</Text>
    {slip.pending ? <><Text accessibilityRole="alert">A trade submission may already exist. Do not buy another copy. Reconciliation is required before this slip can request another quote.</Text><Text selectable>Challenge {slip.pending.challengeId} · Quote {slip.pending.quoteId}</Text><Button title="Read owned submission status (never resubmit)" disabled={busy || account.state !== 'ready'} onPress={() => void refreshOperation()} />{operationStatus?.key === account.key ? <Text selectable>{JSON.stringify(operationStatus.value, null, 2)}</Text> : null}<Link href="/bets">My Bets / actual execution history</Link></> : null}
    <Text style={{ fontSize: 19, fontWeight: '600' }}>Money</Text>
    <Text>Spendable balance: not verified. No balance is inferred from login or a funding modal.</Text>
    <Button title="Add money — verified provider route required" disabled onPress={() => undefined} />
    <Button title="Withdraw — supported payout route required" disabled onPress={() => undefined} />
    <Link href="/money">Read funding / withdrawal prerequisites and status</Link>
    <Text>Funding stays unavailable until a server-owned destination, supported conversion into this personal Deposit Wallet and a money-out route are proven. External-wallet transfer is not bank/card payout.</Text>
    <Text>After signing in or returning from funding, return to Create and request a fresh quote. No signature or trade occurs during account recovery.</Text>
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </ScrollView></SafeAreaView>;
}
