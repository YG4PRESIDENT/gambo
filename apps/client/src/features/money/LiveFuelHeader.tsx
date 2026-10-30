import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { z } from '@gambo/core/validation';
import { fuelPurchaseSchema, FUEL_USDC } from '@gambo/core/fuel';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { apiV1Request } from '../../api';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import type { WalletAdapter } from '../../wallet/context';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { ActionButton } from '../../components/ActionButton';
import { consumerMessage } from '../../presentation/money';
import { observeLiveFuel } from './fuel-refresh';
import { FinancialActionPanel } from './FinancialActionPanel';
import { FundingPanel } from './FundingPanel';
const accountSchema = z.object({ balance: z.number().int().nonnegative(), purchase: fuelPurchaseSchema.nullable(), walletPurchaseId: z.uuid().nullable(),
  actions: z.array(z.object({ heading: z.string(), summary: z.string() })), receipts: z.array(z.object({ purchase_id: z.string(), transaction_hash: z.string() })) });
export function LiveFuelHeader() { const wallet = useGamboWallet(); return <LiveFuelContent key={`${wallet.userId}:${wallet.address}`} wallet={wallet} />; }
function LiveFuelContent({ wallet }: { wallet: WalletAdapter }) {
  const account = useAccountBootstrap(wallet), scope = `${wallet.userId}:${wallet.address}`, alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = useRef({ wallet, scope }); useLayoutEffect(() => { current.current = { wallet, scope }; });
  const [open, setOpen] = useState(false), [snapshot, setSnapshot] = useState<{ scope: string; data: z.infer<typeof accountSchema> } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [hash, setHash] = useState(''), [reviewing, setReviewing] = useState(false);
  const [asset, setAsset] = useState<typeof FUEL_USDC | typeof POLYGON_COLLATERAL>(FUEL_USDC), [showFunding, setShowFunding] = useState(false);
  const working = useRef(false), data = snapshot?.scope === scope ? snapshot.data : null;
  const check = useCallback(() => { if (!alive.current || current.current.scope !== scope) throw new Error('Original Fuel account changed.'); }, [scope]);
  const request = useCallback(async <T,>(body?: unknown, query = ''): Promise<T> => {
    check(); const token = await current.current.wallet.getAccessToken(); check(); if (!token) throw new Error('Sign in to your own Fuel account.');
    const value = await apiV1Request<T>(`/api/v1/fuel${query}`, { token, ...(body ? { body } : {}) }); check(); return value;
  }, [check]);
  const refresh = useCallback(async () => { const value = accountSchema.parse(await request()); check(); setSnapshot({ scope, data: value }); }, [request, check, scope]);
  useEffect(() => { if (account.state !== 'ready') return; let active = true; const update = () => { if (active) void refresh().catch(() => undefined); }; update();
    const unsubscribe = observeLiveFuel(update), timer = open ? setInterval(update, 15000) : undefined; return () => { active = false; unsubscribe(); clearInterval(timer); }; }, [account.state, refresh, open]);
  async function run(work: () => Promise<void>) { if (working.current) return; working.current = true; setBusy(true); setError(''); try { await work(); } catch (cause) { setError(consumerMessage(cause)); } finally { working.current = false; setBusy(false); } }
  const legacy = data?.purchase, platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
  return <><Pressable accessibilityRole="button" accessibilityLabel="Gambo Fuel" onPress={() => { setOpen(true); if (wallet.authenticated) void run(refresh); }} style={{ backgroundColor: '#f4efce', padding: 10, borderRadius: 16 }}><Text style={{ color: '#6a622e', fontSize: 11, fontWeight: '900' }}>⚡ {data?.balance ?? '—'} Fuel</Text></Pressable>
    <Modal visible={open} transparent animationType="none" onRequestClose={() => { if (!busy) setOpen(false); }}><View style={{ flex: 1, backgroundColor: '#12382acc', padding: 22, justifyContent: 'center', alignItems: 'center' }}><ScrollView style={{ maxHeight: '90%', width: '100%', maxWidth: 460, backgroundColor: '#fff', borderRadius: 24 }} contentContainerStyle={{ padding: 25, gap: 16 }}>
      <Text style={{ fontSize: 27, fontWeight: '900', color: '#173c2e' }}>Gambo Fuel</Text><Text>{data?.balance ?? 'Checking'} credits · $4.99 pack / +20 Fuel</Text>
      <Text>A separate exact USDC or pUSD payment from your own Polygon Deposit Wallet to the reviewed treasury. Gas sponsorship and this platform’s digital-goods billing acceptance must be independently verified. Fuel cannot place or hedge wagers.</Text>
      {legacy ? <><Text selectable>Historical EOA purchase {legacy.review.id} · {legacy.state}. Never pay another copy.</Text>
        {legacy.state === 'prepared' ? <ActionButton title="Revoke unused historical review" secondary disabled={busy} onPress={() => void run(async () => { await request({ action: 'revoke', id: legacy.review.id }); await refresh(); })} /> : <><TextInput accessibilityLabel="Original Fuel transaction hash" value={hash} onChangeText={setHash} autoCapitalize="none" maxLength={66} /><ActionButton title="Read original historical payment" secondary disabled={busy} onPress={() => void run(async () => { await request(hash ? { action: 'attach', id: legacy.review.id, transactionHash: hash } : { action: 'status', id: legacy.review.id }); await refresh(); })} /></>}</> : <>
        {!reviewing && !data?.walletPurchaseId ? <><View style={{ flexDirection: 'row', gap: 12 }}>{([FUEL_USDC, POLYGON_COLLATERAL] as const).map((token) => <ActionButton key={token} title={token === FUEL_USDC ? 'Native USDC' : 'pUSD collateral'} secondary disabled={asset === token} onPress={() => setAsset(token)} />)}</View><ActionButton title={wallet.authenticated ? '$4.99 Top Up Fuel' : 'Sign in to Fuel'} disabled={busy} onPress={() => void run(async () => { if (!wallet.authenticated) { await wallet.login(); return; } await refresh(); setReviewing(true); })} /></> : null}
        {reviewing || data?.walletPurchaseId ? <FinancialActionPanel action={{ kind: 'fuel', asset, platform, ...(data?.walletPurchaseId ? { operationId: data.walletPurchaseId } : {}) }} /> : null}
        <ActionButton title="Need funds? Review funding options first" secondary disabled={busy} onPress={() => setShowFunding(!showFunding)} />
        {showFunding ? <><Text>Funding never authorizes Fuel. After actual delivery, return for fresh terms and explicitly confirm the separate payment.</Text><FundingPanel purpose="fuel" asset={asset} /></> : null}
      </>}
      <ActionButton title="Refresh Fuel / original receipt" secondary disabled={busy || !wallet.authenticated} onPress={() => void run(refresh)} />
      {data?.actions.slice(0, 3).map((action, i) => <View key={i}><Text>{action.heading}</Text><Text>{action.summary}</Text></View>)}
      {data?.receipts.slice(0, 3).map((receipt) => <Text selectable key={receipt.purchase_id}>Verified Fuel receipt: {receipt.transaction_hash}</Text>)}
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}<ActionButton title="Back to the game" secondary disabled={busy} onPress={() => setOpen(false)} />
    </ScrollView></View></Modal></>;
}
