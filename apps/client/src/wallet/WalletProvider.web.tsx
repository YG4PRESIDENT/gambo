import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PrivyProvider, usePrivy, useWallets, useDepositFunds, useCreateWallet } from '@privy-io/react-auth';
import { polygon } from 'viem/chains';
import { requestReviewedSignature } from '@gambo/core/signing';
import { requestWalletLinkSignature } from '@gambo/core/account';
import { requestSellSignature } from '@gambo/core/sell-signing';
import { requestWalletActionSignature } from '@gambo/core/wallet-actions';
import { requestProvisioningSignature } from '@gambo/core/wallet-provisioning';
import { AdapterProvider, resolveOwnedFundingPlan, type WalletAdapter, type FundingAdapter, type FundingPlanResolver } from './context';

function WebBridge({ children, resolveFundingPlan, existingOnly = false }: { children: ReactNode; resolveFundingPlan?: FundingPlanResolver; existingOnly?: boolean }) {
  const privy = usePrivy();
  const { wallets, ready } = useWallets();
  const { depositFunds } = useDepositFunds();
  const { createWallet } = useCreateWallet();
  const embedded = wallets.find((wallet) => wallet.walletClientType === 'privy' && (wallet.walletIndex ?? 0) === 0);
  const [connected, setConnected] = useState<string | null>(null);
  const [recoveryRequired, setRecoveryRequired] = useState<string | null>(null);
  const identity = privy.user && embedded ? `${privy.user.id}:${embedded.address.toLowerCase()}` : null;
  const session = `${privy.user?.id ?? ''}:${embedded?.address.toLowerCase() ?? ''}`;
  const currentSession = useRef(session);
  useLayoutEffect(() => { currentSession.current = session; });
  function assertCurrentSession() { if (currentSession.current !== session) throw new Error('Personal account changed. Review again; no replacement is authorized.'); }
  async function providerForOwner() {
    assertCurrentSession();
    if (!privy.ready || !ready || !privy.authenticated || !embedded || !identity) throw new Error('Personal wallet is not ready.');
    try {
      const provider = await embedded.getEthereumProvider();
      const accounts = await provider.request({ method: 'eth_accounts' });
      assertCurrentSession();
      if (!Array.isArray(accounts) || !accounts.some((value) => typeof value === 'string' && value.toLowerCase() === embedded.address.toLowerCase())) throw new Error('Personal signing account is unavailable.');
      setConnected(identity); setRecoveryRequired(null);
      return provider;
    } catch { setConnected(null); setRecoveryRequired(identity); throw new Error('Recover or reconnect the existing personal wallet. A replacement wallet has not been created.'); }
  }
  const wallet: WalletAdapter = {
    configured: true, ready: privy.ready && ready, authenticated: privy.authenticated, userId: privy.user?.id ?? null, address: embedded?.address ?? null,
    signerStatus: !privy.ready || !ready ? 'initializing' : !privy.authenticated ? 'signed-out' : !embedded ? 'wallet-missing' : recoveryRequired === identity ? 'recovery-required' : connected === identity ? 'connected' : 'connection-required',
    async ensurePersonalWallet() { await providerForOwner(); },
    async createPersonalWallet() {
      if (existingOnly) throw new Error('Recover the original canary wallet; a replacement signer is forbidden.');
      if (!privy.ready || !ready || !privy.authenticated) throw new Error('Sign in before creating your personal wallet.');
      if (embedded) throw new Error('Recover the existing personal wallet; do not create another.');
      assertCurrentSession(); await createWallet();
    },
    async recoverPersonalWallet(method) {
      if (method) throw new Error('Native recovery methods cannot be used on web. Use the existing wallet provider recovery flow.');
      // The pinned web provider owns its recovery UI. No recovery share/key is sent to Gambo.
      await providerForOwner();
    },
    async signWalletLink(challenge, review) {
      const audience = process.env.EXPO_PUBLIC_WALLET_LINK_AUDIENCE;
      if (!audience || !embedded) throw new Error('Verified wallet-link audience is not configured.');
      const provider = await providerForOwner();
      return requestWalletLinkSignature(challenge, review, embedded.address, audience, (args) => provider.request(args));
    },
    async login() { privy.login(); }, async logout() { setConnected(null); setRecoveryRequired(null); await privy.logout(); }, getAccessToken: privy.getAccessToken,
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
      if (!privy.ready || !ready || !privy.authenticated || !embedded) throw new Error('Wallet is not ready');
      const plan = await resolveOwnedFundingPlan(planId, await privy.getAccessToken(), embedded.address, 'web', resolveFundingPlan);
      assertCurrentSession();
      await depositFunds({ destination: { wallet: plan.fundingAddress, chain: 'eip155:137', asset: 'usdc' }, fiat: {} });
    },
  };
  return <AdapterProvider wallet={wallet} funding={funding}>{children}</AdapterProvider>;
}
export function WalletProvider({ children, resolveFundingPlan, existingOnly = false }: { children: ReactNode; resolveFundingPlan?: FundingPlanResolver; existingOnly?: boolean }) {
  const appId = process.env.EXPO_PUBLIC_PRIVY_APP_ID;
  if (!appId) return <>{children}</>;
  return <PrivyProvider appId={appId} config={{ defaultChain: polygon, supportedChains: [polygon], embeddedWallets: { ethereum: { createOnLogin: existingOnly ? 'off' : 'users-without-wallets' }, showWalletUIs: false } }}><WebBridge resolveFundingPlan={resolveFundingPlan} existingOnly={existingOnly}>{children}</WebBridge></PrivyProvider>;
}
