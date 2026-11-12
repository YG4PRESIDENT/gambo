import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { PrivyProvider, usePrivy, useLoginWithOAuth, useEmbeddedEthereumWallet, useRecoverEmbeddedWallet } from '@privy-io/expo';
import { PrivyElements, useFundWallet } from '@privy-io/expo/ui';
import * as AppleAuthentication from 'expo-apple-authentication';
import { polygon } from 'viem/chains';
import { requestReviewedSignature } from '@gambo/core/signing';
import { requestWalletLinkSignature } from '@gambo/core/account';
import { requestSellSignature } from '@gambo/core/sell-signing';
import { requestWalletActionSignature } from '@gambo/core/wallet-actions';
import { requestProvisioningSignature } from '@gambo/core/wallet-provisioning';
import { AdapterProvider, resolveOwnedFundingPlan, type WalletAdapter, type FundingAdapter, type FundingPlanResolver } from './context';

function NativeBridge({ children, resolveFundingPlan, existingOnly = false }: { children: ReactNode; resolveFundingPlan?: FundingPlanResolver; existingOnly?: boolean }) {
  const privy = usePrivy();
  const oauth = useLoginWithOAuth();
  const { wallets, create } = useEmbeddedEthereumWallet();
  const { recover } = useRecoverEmbeddedWallet();
  const { fundWallet } = useFundWallet();
  const embedded = wallets.find((value) => value.walletIndex === 0);
  const [connected, setConnected] = useState<string | null>(null);
  const [recoveryRequired, setRecoveryRequired] = useState<string | null>(null);
  const identity = privy.user && embedded ? `${privy.user.id}:${embedded.address.toLowerCase()}` : null;
  const session = `${privy.user?.id ?? ''}:${embedded?.address.toLowerCase() ?? ''}`;
  const currentSession = useRef(session);
  useLayoutEffect(() => { currentSession.current = session; });
  function assertCurrentSession() { if (currentSession.current !== session) throw new Error('Personal account changed. Review again; no replacement is authorized.'); }
  async function providerForOwner() {
    assertCurrentSession();
    if (!privy.isReady || !privy.user || !embedded || !identity) throw new Error('Personal wallet is not ready.');
    try {
      const provider = await embedded.getProvider();
      const accounts = await provider.request({ method: 'eth_accounts' });
      assertCurrentSession();
      if (!Array.isArray(accounts) || !accounts.some((value) => typeof value === 'string' && value.toLowerCase() === embedded.address.toLowerCase())) throw new Error('Personal signing account is unavailable.');
      setConnected(identity); setRecoveryRequired(null);
      return provider;
    } catch { setConnected(null); setRecoveryRequired(identity); throw new Error('Recover or reconnect the existing personal wallet. A replacement wallet has not been created.'); }
  }
  const wallet: WalletAdapter = {
    configured: true, ready: privy.isReady, authenticated: !!privy.user, userId: privy.user?.id ?? null, address: embedded?.address ?? null,
    signerStatus: !privy.isReady ? 'initializing' : !privy.user ? 'signed-out' : !embedded ? 'wallet-missing' : recoveryRequired === identity ? 'recovery-required' : connected === identity ? 'connected' : 'connection-required',
    async ensurePersonalWallet() { await providerForOwner(); },
    async createPersonalWallet() {
      if (existingOnly) throw new Error('Recover the original canary wallet; a replacement signer is forbidden.');
      if (!privy.isReady || !privy.user) throw new Error('Sign in before creating your personal wallet.');
      if (embedded) throw new Error('Recover the existing personal wallet; do not create another.');
      assertCurrentSession(); await create({ createAdditional: false });
    },
    async recoverPersonalWallet(method) {
      if (!privy.isReady || !privy.user || !embedded) throw new Error('Sign in to the existing wallet account first.');
      if (!method) throw new Error('Choose the existing wallet recovery method. Passcode/key recovery UI is not connected.');
      assertCurrentSession(); await recover({ recoveryMethod: method });
      assertCurrentSession(); await providerForOwner();
    },
    async signWalletLink(challenge, review) {
      const audience = process.env.EXPO_PUBLIC_WALLET_LINK_AUDIENCE;
      if (!audience || !embedded) throw new Error('Verified wallet-link audience is not configured.');
      const provider = await providerForOwner();
      return requestWalletLinkSignature(challenge, review, embedded.address, audience, (args) => provider.request(args));
    },
    async login(provider = Platform.OS === 'ios' ? 'apple' : 'google') {
      if (provider === 'apple' && !(await AppleAuthentication.isAvailableAsync())) throw new Error('Native Apple sign-in is not available on this device.');
      await oauth.login({ provider });
    },
    async logout() { setConnected(null); setRecoveryRequired(null); await privy.logout(); }, getAccessToken: privy.getAccessToken,
    async signReviewedTrade(raw, review) {
      if (!embedded) throw new Error('Wallet is not ready');
      const provider = await providerForOwner();
      return requestReviewedSignature(raw, review, embedded.address, (args) => provider.request(args));
    },
    async signReviewedSell(challenge, review) {
      if (!embedded) throw new Error('Wallet is not ready');
      const provider = await providerForOwner();
      return requestSellSignature(challenge, review, embedded.address, (args) => provider.request(args));
    },
    async signWalletProvisioning(challenge, review) {
      if (!embedded) throw new Error('Personal signing wallet unavailable.');
      const provider = await providerForOwner();
      const signature = await requestProvisioningSignature(challenge, review, embedded.address, (args) => provider.request(args));
      assertCurrentSession(); return signature;
    },
    async signWalletAction(challenge, review) {
      if (!embedded) throw new Error('Wallet is not ready');
      const provider = await providerForOwner();
      return requestWalletActionSignature(challenge, review, embedded.address, (args) => provider.request(args));
    },
  };
  const funding: FundingAdapter = {
    configured: !!resolveFundingPlan,
    async fund(planId) {
      if (!privy.isReady || !privy.user || !embedded) throw new Error('Wallet is not ready');
      const plan = await resolveOwnedFundingPlan(planId, await privy.getAccessToken(), embedded.address, 'native', resolveFundingPlan);
      // Source USDC is not silently assumed to already be spendable pUSD.
      // Only the backend can issue a verified conversion/destination plan.
      assertCurrentSession();
      await fundWallet({ address: plan.fundingAddress, chain: polygon, asset: 'USDC', amount: plan.amount });
    },
  };
  return <AdapterProvider wallet={wallet} funding={funding}>{children}<PrivyElements config={{ mfa: { enableMfaVerificationUIs: true } }} /></AdapterProvider>;
}
export function WalletProvider({ children, resolveFundingPlan, existingOnly = false }: { children: ReactNode; resolveFundingPlan?: FundingPlanResolver; existingOnly?: boolean }) {
  const appId = process.env.EXPO_PUBLIC_PRIVY_APP_ID;
  const clientId = process.env.EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID;
  if (!appId || !clientId) return <>{children}</>;
  return <PrivyProvider appId={appId} clientId={clientId} supportedChains={[polygon]} config={{ embedded: { ethereum: { createOnLogin: existingOnly ? 'off' : 'users-without-wallets' } } }}><NativeBridge resolveFundingPlan={resolveFundingPlan} existingOnly={existingOnly}>{children}</NativeBridge></PrivyProvider>;
}
