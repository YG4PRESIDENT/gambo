import { useRef, useState } from 'react';
import { Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { DraftInput, Leg } from '@gambo/core/bets';
import { squadBindingSchema } from '@gambo/core/squads';
import type { SandboxQuoteRequest } from '@gambo/core/sandbox';
import { useSandbox } from '../../sandbox/SandboxProvider';
import { SandboxActionSheet } from '../../sandbox/SandboxActionSheet';
import { ActionButton } from '../../components/ActionButton';
import { useSquadRoom } from '../../features/squads/useSquadRoom';
import { useSquadClient } from '../../features/squads/useSquadClient';
import { ChatSimulator } from '../../features/debug/ChatSimulator';
import { ChatProposal } from '../../features/squads/ChatProposal';
import { useSlipUI } from '../../features/slip/SlipUi';
import { useMarketCatalog } from '../../features/markets/useMarketCatalog';
import { MarketBoard } from '../../features/markets/MarketBoard';
import { loadSquadSlip, getSlip, withSlipContextLoad, type Selection } from '../../state/slip';
import { consumerMessage, dollars, exactDollars, multiplier } from '../../presentation/money';
const signed = (value: string) => `${BigInt(value) < 0n ? '−' : '+'}${dollars(BigInt(value) < 0n ? -BigInt(value) : BigInt(value))}`;
type Action = Exclude<SandboxQuoteRequest, { kind: 'buy' }>;
export default function SquadRoomScreen() {
  const params = useLocalSearchParams<{ roomId: string | string[]; action?: string | string[] }>(), id = typeof params.roomId === 'string' ? params.roomId : '';
  const squadClient = useSquadClient(), sandbox = useSandbox(), { room, status, error, refresh } = useSquadRoom(id), ui = useSlipUI();
  const catalog = useMarketCatalog('nfl', '', 0, room?.draft.source);
  const [showChat, setShowChat] = useState(false);
  const [name, setName] = useState('Player'), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [showBoard, setShowBoard] = useState(false);
  const [action, setAction] = useState<Action | null>(null), [pickExit, setPickExit] = useState(false);
  const inFlight = useRef(false);
  async function run(work: () => Promise<void>) {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setNotice('');
    try { await work(); } catch (cause) { setNotice(consumerMessage(cause)); } finally { inFlight.current = false; setBusy(false); }
  }
  function join() {
    if (!squadClient.authenticated) { void Promise.resolve(squadClient.login()).catch((e) => setNotice(consumerMessage(e))); return; }
    void run(async () => { await squadClient.request(`rooms/${id}`, { action: 'join', displayName: name }); await refresh(); });
  }
  function copy(receiptId: string | null, fade: boolean) {
    if (!room?.me) { setNotice('Join the room before loading a personal take.'); return; }
    if (sandbox.pending) { setNotice('Check your original operation first.'); return; }
    void run(() => withSlipContextLoad(async (current) => {
      const value = await squadClient.request<{ input: DraftInput; selections: Selection[]; squad: unknown; source: 'live' | 'practice' }>(`rooms/${id}`, { action: 'copy', revision: room.revision, receiptId, fade });
      const input = value.input;
      await loadSquadSlip({ text: input.text, stake: getSlip().editor.stake, mode: input.mode, selections: value.selections, basketConsent: input.mode === 'basket' }, squadBindingSchema.parse(value.squad), current);
      if (sandbox.enabled) sandbox.setSource(value.source); ui.setExpanded(true);
      setNotice(fade ? 'Opposite legs loaded. Review your own price and stake below.' : 'Exact picks loaded. Your own Lock In is still required.');
    }));
  }
  function toggle(leg: Leg) { if (room) void run(async () => { await squadClient.request(`rooms/${id}`, { action: 'toggle', revision: room.revision, leg }); await refresh(); }); }
  const mine = sandbox.account?.positions.filter((p) => p.squad?.roomId === id && p.state === 'open') ?? [];
  const riding = room?.members.filter((m) => m.openPositions !== null && m.openPositions > 0 && m.stance === 'ride').length ?? 0;
  const fading = room?.members.filter((m) => m.openPositions !== null && m.openPositions > 0 && m.stance === 'fade').length ?? 0;
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f1f6ea' }}>
    <View style={{ padding: 17, gap: 10, backgroundColor: '#173c2e' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}><Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '900', color: '#efffe2' }}>{room?.title ?? 'Squad Room'}</Text><Text style={{ color: '#bdf394', fontSize: 10 }}>{status.toUpperCase()} · {room?.memberCount ?? room?.members.length ?? 0} MEMBERS</Text></View>
      <View style={{ flexDirection: 'row', gap: 15, alignItems: 'center', flexWrap: 'wrap' }}><Text accessibilityLabel="Squad Sweat Header" style={{ color: '#bdf394', fontSize: 19, fontWeight: '900' }}>{room?.realm === 'live' && room.members.some((m) => m.openPositions === null) ? 'Independent positions · confirmed receipts' : `🔥 ${riding} Riding · 💀 ${fading} Fading`}</Text><Text style={{ color: '#bdd7ab', fontSize: 11 }}>r{room?.revision ?? '—'} · {room?.locked ? 'LOCKED' : 'CO-DRAFTING'} · {room?.markSource === 'sandbox-model' ? 'model marks' : room?.markSource === 'venue-indicative' ? 'indicative venue marks' : 'marks unavailable'}</Text></View>
      {mine.length ? <ActionButton title="Cash Out My Share" disabled={!!sandbox.pending || busy} onPress={() => mine.length === 1 ? setAction({ kind: 'sell', positionId: mine[0]!.id }) : setPickExit(!pickExit)} /> : null}
      {room?.realm === 'live' && room.me ? <Link href="/bets" style={{ color: '#bdf394', paddingVertical: 12 }}>Review my owned positions / independent cash-out →</Link> : null}
      {pickExit ? mine.map((p) => <ActionButton key={p.id} title={`Exit only ${p.legs[0]!.label}`} secondary onPress={() => setAction({ kind: 'sell', positionId: p.id })} />) : null}
    </View>
    <ScrollView contentContainerStyle={{ padding: 20, gap: 18, maxWidth: 940, width: '100%', alignSelf: 'center', paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Link href="/" style={{ color: '#087f50' }}>← Solo studio</Link>{room ? <Pressable accessibilityRole="button" accessibilityLabel="Share Squad Room" onPress={() => void Clipboard.setStringAsync(room.shareUrl).then(() => { setNotice('Rich room link copied.'); void Share.share({ message: `Sweat this Supertake with me: ${room.shareUrl}`, url: room.shareUrl }).catch(() => undefined); })}><Text style={{ color: '#087f50', fontWeight: '800' }}>Share Room ↗</Text></Pressable> : null}</View>
      {!room ? <><Text accessibilityRole="alert">{error || 'Opening your room…'}</Text><ChatProposal id={id} onJoined={()=>void refresh()}/></> : <>
        {params.action==='tail'||params.action==='fade'?<View style={{padding:16,backgroundColor:'#ddedcf',borderRadius:14,gap:10}}><Text>{params.action==='fade'?'Legwise Fade':'Tail'} requested by the link. Opening it did not join, sign, lock or buy. Your own stake is retained.</Text>{room.me&&room.locked?<ActionButton title={`Load ${params.action==='fade'?'my opposite legs':'my Tail'} for personal review`} disabled={busy} onPress={()=>copy(null,params.action==='fade')}/>:<Text>Join explicitly; the creator must lock this exact draft first.</Text>}</View>:null}
        {!room.me ? <View style={{ backgroundColor: '#fff', borderRadius: 20, padding: 20, gap: 13 }}><Text style={{ color: '#173c2e', fontSize: 22, fontWeight: '900' }}>The group chat is going live.</Text><TextInput accessibilityLabel="Squad display name" value={name} maxLength={24} onChangeText={setName} placeholder="Your display name" style={{ backgroundColor: '#edf4e6', padding: 13, borderRadius: 11 }} /><ActionButton title={squadClient.authenticated ? 'Join Squad Room' : 'Sign in to join Squad'} disabled={busy} onPress={join} /></View> : null}
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>{room.members.filter(() => room.realm === 'sandbox' || !!room.me).map((member) => <View key={member.id} style={{ backgroundColor: member.id === room.me ? '#dff2cc' : '#fff', padding: 13, borderRadius: 15, minWidth: 125, gap: 6 }}><Text style={{ fontWeight: '800', color: '#173c2e' }}>{member.displayName}{member.id === room.me ? ' · you' : ''}</Text><Text style={{ color: '#56724c', fontSize: 11 }}>{member.positionStatus === 'EXITED' ? 'Exited Early' : member.positionStatus === 'SETTLED' ? 'Settled' : member.positionStatus === 'PARTIALLY_EXITED' ? 'Partially exited · independently owned' : member.openPositions === null ? 'Scope unavailable' : member.openPositions ? member.stance === 'fade' ? '💀 Fading' : '🔥 Riding' : BigInt(member.stakeUnits) > 0n ? 'Exited' : 'Drafting'}</Text><Text accessibilityLabel={`P&L ${member.displayName}`} style={{ fontWeight: '800', color: member.pnlUnits === null || BigInt(member.pnlUnits) >= 0n ? '#087f50' : '#a65c39' }}>{member.pnlUnits === null ? 'P&L unavailable' : signed(member.pnlUnits)} / {member.pnlUnits !== null && BigInt(member.stakeUnits) ? (Number(BigInt(member.pnlUnits) * 10000n / BigInt(member.stakeUnits)) / 100).toFixed(1) : member.pnlUnits === null ? '—' : '0.0'}%</Text>{room.realm === 'live' ? <><Text style={{ fontSize: 11, color: '#56724c' }}>Value {member.markUnits === null ? 'unavailable' : exactDollars(member.markUnits)} · indicative midpoint, not cash-out</Text><Text style={{ fontSize: 11, color: '#56724c' }}>Unrealized {member.unrealizedPnlUnits == null ? 'unavailable' : signed(member.unrealizedPnlUnits)} · Realized {member.realizedPnlUnits == null ? 'unattributed' : signed(member.realizedPnlUnits)}</Text></> : null}</View>)}</View>
        <View style={{ backgroundColor: '#fff', borderRadius: 22, padding: 21, gap: 13 }}><Text style={{ color: '#173c2e', fontSize: 23, fontWeight: '900' }}>The Squad Draft <Text style={{ color: '#7b9270', fontSize: 13 }}>revision {room.revision}</Text></Text>
          {room.draft.picks.map((pick, i) => <View key={legKeyFor(pick.leg)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Text style={{ flex: 1, lineHeight: 23, color: '#355430' }}>{i + 1}. {pick.label}</Text>{!room.locked && pick.addedBy === room.me ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove room pick ${i + 1}`} disabled={busy} onPress={() => toggle(pick.leg)}><Text style={{ padding: 12 }}>×</Text></Pressable> : null}</View>)}
          <Text style={{ color: '#66835c', fontSize: 12 }}>Reference {room.multiplierPpm ? multiplier(room.multiplierPpm) : 'unavailable'} · {room.draft.input.mode === 'basket' ? 'independent leg payouts' : room.draft.input.mode === 'combo' ? 'all picks must win' : 'one exact outcome'}</Text>
          {!room.locked && room.me ? <><ActionButton title={showBoard ? 'Hide co-draft matrix' : 'Add / toggle my picks'} secondary disabled={busy} onPress={() => setShowBoard(!showBoard)} />{room.me === room.creatorId ? <ActionButton title={`Lock Squad Draft (r${room.revision})`} disabled={busy} onPress={() => void run(async () => { await squadClient.request(`rooms/${id}`, { action: 'lock', revision: room.revision }); await refresh(); })} /> : <Text style={{ color: '#839578', fontSize: 12 }}>Your picks stay yours. The creator locks the shared revision.</Text>}</> : null}
          {room.locked && room.me ? <ActionButton title="Load My Personal Take (own stake)" secondary disabled={busy || !!sandbox.pending} onPress={() => copy(null, false)} /> : null}
        </View>
        {showBoard && !room.locked ? <MarketBoard markets={catalog.markets} events={catalog.events} onNotice={setNotice} selectedLegs={room.draft.input.legs} disabled={busy || !room.me} onPick={(market, index) => toggle({ eventId: market.eventId, marketId: market.id, outcomeIndex: index })} /> : null}
        {__DEV__?<><ActionButton title={showChat?'Hide Group Chat Bot preview':'💬 Preview Group Chat Bot'} secondary onPress={()=>setShowChat(!showChat)}/>{showChat?<ChatSimulator roomId={id}/>:null}</>:null}
        <Text style={{ color: '#173c2e', fontSize: 24, fontWeight: '900' }}>The sweat stream.</Text>
        {!room.events.some((event) => event.kind === 'buy') ? <Text style={{ color: '#768e68' }}>First take gets the room going. Every Lock In is personal.</Text> : null}
        {[...room.events].reverse().map((event) => <View key={event.id} style={{ backgroundColor: event.kind === 'buy' ? '#fff' : '#e8f0df', padding: 18, borderRadius: 20, gap: 11 }}>
          <Text style={{ color: '#173c2e', fontSize: 16, fontWeight: '900' }}>{event.displayName} {event.kind === 'buy' ? `locked in ${exactDollars(event.stakeUnits)} ${event.stance === 'fade' ? '💀' : '🔥'}` : event.kind === 'sell' ? event.proceedsAttributed === false ? 'closed tracked positions · proceeds unattributed' : event.positionStatus === 'EXITED' ? `Exited Early (${exactDollars(event.payoutUnits)})` : `cashed out ${exactDollars(event.payoutUnits)}` : event.kind === 'redeem' ? event.proceedsAttributed === false ? 'settled positions · proceeds unattributed' : `settled ${exactDollars(event.payoutUnits)}` : event.kind === 'joined' ? 'joined the room' : event.kind === 'locked' ? 'locked the Squad draft' : event.kind === 'marked' ? 'updated indicative marks' : 'updated their picks'}</Text>
          {event.kind === 'buy' ? <>{event.legs.map((pick) => <Text key={legKeyFor(pick.leg)} style={{ color: '#56724c', fontSize: 13 }}>{pick.label}</Text>)}<Text style={{ color: '#087f50', fontSize: 24, fontWeight: '900' }}>Potential {dollars(event.payoutUnits)}</Text><Text style={{ color: '#78946c', fontSize: 11 }}>{room.realm === 'sandbox' ? 'Sandbox receipt' : 'Confirmed venue fills'} · r{event.revision} · {event.mode === 'basket' ? 'all-hit total, independent positions' : 'settlement still required'}</Text><View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}><ActionButton title={`🔥 Tail Take (${exactDollars(event.stakeUnits)})`} disabled={!room.me || busy || !!sandbox.pending} onPress={() => copy(event.receiptId, false)} /><ActionButton title={`💀 Fade Take (${exactDollars(event.stakeUnits)})`} secondary disabled={!room.me || busy || !!sandbox.pending} onPress={() => copy(event.receiptId, true)} /></View></> : null}
        </View>)}
      </>}
      {notice || error ? <Text accessibilityRole="alert">{notice || error}</Text> : null}
    </ScrollView>
    <SandboxActionSheet request={action} onClose={() => { setAction(null); setPickExit(false); void refresh().catch(() => undefined); }} />
  </SafeAreaView>;
}
const legKeyFor = (leg: Leg) => `${leg.eventId}:${leg.marketId}:${leg.outcomeIndex}`;
