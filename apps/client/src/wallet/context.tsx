import { createContext, useContext, type ReactNode } from 'react';
import { validateFundingPlan, type FundingPlan, type SigningChallenge, type TradeReview } from '@gambo/core/signing';
import type { WalletLinkChallenge, WalletLinkReview } from '@gambo/core/account';
import type { SellChallenge } from '@gambo/core/sell-signing';
import type { FuelReview } from '@gambo/core/fuel';
import type { ExitQuote } from '@gambo/core/exits';
import type { WalletActionChallenge, WalletActionReview } from '@gambo/core/wallet-actions';

export type SignerStatus = 'initializing' | 'signed-out' | 'wallet-missing' | 'connection-required' | 'connected' | 'recovery-required';
export type RecoveryMethod = 'privy' | 'google-drive' | 'icloud';
/** Trusted application wiring only: fetch an authenticated, owned, enabled Agent 09 plan by ID.
 * The server must prove platform-specific funding/conversion AND money-out before returning it. */
export type FundingPlanResolver = (id: string, accessToken: string, platform: 'native' | 'web') => Promise<FundingPlan>;
export async function resolveOwnedFundingPlan(id: string, token: string | null, ownerEoa: string, platform: 'native' | 'web', resolve?: FundingPlanResolver): Promise<FundingPlan> {
  if (typeof id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) throw new Error('A server-owned funding plan ID is required.');
  if (!resolve) throw new Error('Verified funding, conversion and money-out routes are not connected.');
  if (!token) throw new Error('Sign in again before adding money.');
  const plan = validateFundingPlan(await resolve(id, token, platform), ownerEoa);
  if (plan.id !== id || /^0(?:\.0+)?$/.test(plan.amount)) throw new Error('Funding plan ID or amount does not match.');
  return plan;
}

export type WalletAdapter = {
  configured: boolean; ready: boolean; authenticated: boolean; userId: string | null; address: string | null;
  login(provider?: 'apple' | 'google'): Promise<void>;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  signReviewedTrade(challenge: SigningChallenge, review: TradeReview): Promise<string>;
  signReviewedSell(challenge: SellChallenge, review: ExitQuote): Promise<string>;
  signWalletAction(challenge: WalletActionChallenge, review: WalletActionReview): Promise<string>;
  /** Approved web digital-goods USDC checkout only; not a wagering deposit or native store bypass. */
  payFuel?(review: FuelReview): Promise<string>;
  signerStatus: SignerStatus;
  ensurePersonalWallet(): Promise<void>;
  createPersonalWallet(): Promise<void>;
  recoverPersonalWallet(method?: RecoveryMethod): Promise<void>;
  signWalletLink(challenge: WalletLinkChallenge, review: WalletLinkReview): Promise<string>;
};
export type FundingAdapter = { configured: boolean; fund(planId: string): Promise<void> };
const unavailable = async (): Promise<never> => { throw new Error('Privy is not configured. Create the application and native client first.'); };
const WalletContext = createContext<WalletAdapter>({ configured: false, ready: false, authenticated: false, userId: null, address: null, login: unavailable, logout: unavailable, getAccessToken: async () => null, signReviewedTrade: unavailable, signReviewedSell: unavailable, signWalletAction: unavailable, signerStatus: 'initializing', ensurePersonalWallet: unavailable, createPersonalWallet: unavailable, recoverPersonalWallet: unavailable, signWalletLink: unavailable });
const FundingContext = createContext<FundingAdapter>({ configured: false, fund: unavailable });
export function AdapterProvider({ wallet, funding, children }: { wallet: WalletAdapter; funding: FundingAdapter; children: ReactNode }) {
  return <WalletContext.Provider value={wallet}><FundingContext.Provider value={funding}>{children}</FundingContext.Provider></WalletContext.Provider>;
}
export const useWalletAdapter = () => useContext(WalletContext);
export const useFundingAdapter = () => useContext(FundingContext);
