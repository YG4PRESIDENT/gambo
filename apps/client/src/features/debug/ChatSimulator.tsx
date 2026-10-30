import {useEffect,useRef,useState} from 'react';
import {Animated,Image,Text,TextInput,View,Pressable} from 'react-native';
import {Link} from 'expo-router';
import {randomUUID} from 'expo-crypto';
import {chatAmount,type ChatChannel,type ChatTranscript,type VisualSlip} from '@gambo/core/chat';
import {squadBindingSchema} from '@gambo/core/squads';
import type {DraftInput} from '@gambo/core/bets';
import {useSandbox} from '../../sandbox/SandboxProvider';
import {apiBase} from '../../api';
import {getSlip,loadSquadSlip,withSlipContextLoad,type Selection} from '../../state/slip';
import {useSlipUI} from '../slip/SlipUi';
import {ActionButton} from '../../components/ActionButton';
function SlipCard({slip,busy,onLoad}:{slip:VisualSlip;busy:boolean;onLoad:(s:VisualSlip,fade:boolean)=>Promise<void>}){return <View style={{gap:10}}><Image accessibilityLabel="Visual Slip Card" source={{uri:`${apiBase()}/api/og/slip/${slip.id}.png`}} style={{width:340,maxWidth:'100%',height:180,borderRadius:14}}/><Text style={{fontSize:11,color:'#466455'}}>Actual persisted card · {slip.id} · modeled {slip.input?.mode??'clarification'}</Text>{slip.roomId?<><Link accessibilityLabel="Open chat Squad Room" href={{pathname:'/squad/[roomId]',params:{roomId:slip.roomId}}} style={{padding:12,color:'#09693d',fontWeight:'800'}}>Open Squad Room → co-draft / creator lock</Link><View style={{flexDirection:'row',gap:10,flexWrap:'wrap'}}><ActionButton title="🔥 Tail · load for my review" secondary disabled={busy} onPress={()=>void onLoad(slip,false)}/><ActionButton title="💀 Fade · load opposite legs" secondary disabled={busy} onPress={()=>void onLoad(slip,true)}/></View></>:<Text>{slip.questions.join(' ')}</Text>}</View>;}
export function ChatSimulator({roomId,initialConversationId}:{roomId?:string;initialConversationId?:string}){
 const sb=useSandbox(),ui=useSlipUI();const [channel,setChannel]=useState<ChatChannel>('imessage'),[text,setText]=useState('@Gambo Lakers ML + LeBron 25+ pts for $20');
 const [loaded,setTranscript]=useState<ChatTranscript|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[submitted,setSubmitted]=useState(''),[hasPending,setHasPending]=useState(false);const lock=useRef(false),pending=useRef<{id:string;text:string;channel:ChatChannel;conversationId?:string}|null>(null);
 const [pulse]=useState(()=>new Animated.Value(.35)),[confetti]=useState(()=>new Animated.Value(0)),lastReceipt=useRef('');
 const [threads,setThreads]=useState<Partial<Record<ChatChannel,string>>>(()=>initialConversationId?{imessage:initialConversationId}:{});
 const transcript=loaded?.viewer===sb.account?.owner?loaded:null;
 const foreign=!!loaded&&loaded.viewer!==sb.account?.owner;
 const activeId=transcript?.channel===channel?transcript.id:foreign?undefined:threads[channel];
 useEffect(()=>{if(!foreign)return;const timer=setTimeout(()=>{setTranscript(null);setThreads({});},0);return()=>clearTimeout(timer);},[foreign]);
 useEffect(()=>{if(activeId||!sb.authenticated)return;let active=true;void sb.request<{id:string|null}>(`debug/chat-latest/${channel}${roomId?'/'+roomId:''}`).then((r)=>{if(active&&r.id)setThreads((v)=>({...v,[channel]:r.id!}));}).catch(()=>undefined);return()=>{active=false;};
 // Read-only identity/channel restoration; never opens a payment/provider window.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[activeId,channel,roomId,sb.account?.owner,sb.authenticated]);
 useEffect(()=>{if(!busy)return;const animation=Animated.loop(Animated.sequence([Animated.timing(pulse,{toValue:1,duration:550,useNativeDriver:false}),Animated.timing(pulse,{toValue:.3,duration:550,useNativeDriver:false})]));animation.start();return()=>animation.stop();},[busy,pulse]);
 useEffect(()=>{const receipt=transcript?.messages.filter((m)=>m.kind==='receipt'&&m.payload.effect==='confetti').at(-1);if(!receipt||receipt.id===lastReceipt.current)return;lastReceipt.current=receipt.id;confetti.setValue(1);Animated.timing(confetti,{toValue:0,duration:2200,useNativeDriver:false}).start();},[transcript,confetti]);
 useEffect(()=>{if(!activeId||!sb.authenticated)return;let active=true;const read=async()=>{try{const value=await sb.request<ChatTranscript>(`debug/chat/${activeId}`);if(active)setTranscript(value);}catch{/* Explicit original refresh remains available. */}};void read();const timer=setInterval(()=>void read(),2000);return()=>{active=false;clearInterval(timer);};
 // Identity-scoped read only; never a send/signature or account creation.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[activeId,sb.account?.owner,sb.authenticated]);
 async function send(){if(lock.current)return;lock.current=true;setBusy(true);setNotice('');try{await sb.connectPractice();
  if(pending.current&&(pending.current.text!==text||pending.current.channel!==channel))throw new Error('The original chat send is unresolved. Restore its text/channel and refresh; do not replace it.');
  pending.current??={id:randomUUID(),text,channel,...(activeId?{conversationId:activeId}:{})};setHasPending(true);const original=pending.current;setSubmitted(original.text);
  const result=await sb.request<ChatTranscript>('debug/chat',{channel:original.channel,text:original.text,eventId:original.id,...(original.conversationId?{conversationId:original.conversationId}:{}),...(roomId?{roomId}:{})});setTranscript(result);setThreads((v)=>({...v,[result.channel]:result.id}));pending.current=null;setHasPending(false);setSubmitted('');
 }catch(e){setNotice(e instanceof Error?e.message:'Original message unconfirmed.');}finally{lock.current=false;setBusy(false);}}
 async function load(slip:VisualSlip,fade:boolean){if(lock.current||!slip.roomId)return;lock.current=true;setBusy(true);setNotice('');try{await withSlipContextLoad(async(current)=>{await sb.connectPractice();if(sb.pending)throw new Error('Reconcile the original financial operation first.');await sb.request(`rooms/${slip.roomId}`,{action:'join',displayName:'Chat player'});
  const r=await sb.request<{room:{locked:boolean;revision:number}}>(`rooms/${slip.roomId}`);if(!r.room.locked){setNotice('The creator must explicitly lock this co-draft first. Opening a card never locks or buys.');return;}
  const c=await sb.request<{input:DraftInput;selections:Selection[];squad:unknown}>(`rooms/${slip.roomId}`,{action:'copy',revision:r.room.revision,receiptId:null,fade});const ownStake=getSlip().editor.stake;
  await loadSquadSlip({text:c.input.text,stake:ownStake,mode:c.input.mode,selections:c.selections,basketConsent:false},squadBindingSchema.parse(c.squad),current);sb.setSource('practice');ui.setExpanded(true);setNotice(`${fade?'Legwise Fade':'Tail'} loaded. Your personal stake stays $${ownStake}. Review and Lock In separately.`);});
 }catch(e){setNotice(e instanceof Error?e.message:'Could not load exact context.');}finally{lock.current=false;setBusy(false);}}
 if(!__DEV__||!sb.enabled)return null;
 return <View style={{gap:14,backgroundColor:'#edf3f9',padding:18,borderRadius:22,borderWidth:1,borderColor:'#c8d9e5'}}>
  <View style={{flexDirection:'row',justifyContent:'space-between',flexWrap:'wrap',gap:12}}><Text style={{fontSize:22,fontWeight:'900',color:'#163c31'}}>💬 Group Chat Simulator</Text><Text style={{color:'#6c6408',fontSize:12}}>LOCAL TRANSCRIPT · NO PHONE MESSAGES</Text></View>
  <Text style={{color:'#546574'}}>Type a take, see the exact modeled card, open its real local Squad row, then review your own Tail/Fade. A message or link never buys a bet.</Text>
  <View style={{flexDirection:'row',gap:8,flexWrap:'wrap'}}>{(['imessage','whatsapp','telegram']as const).map((c)=><Pressable key={c} accessibilityRole="button" accessibilityLabel={`Simulate ${c}`} disabled={busy||hasPending} onPress={()=>{setChannel(c);setTranscript(null);setNotice('');}} style={{minHeight:46,padding:12,borderRadius:18,backgroundColor:channel===c?'#196bd8':'white'}}><Text style={{color:channel===c?'white':'#173c2e',fontWeight:'800'}}>{c==='imessage'?'iMessage':c==='whatsapp'?'WhatsApp':'Telegram'}</Text></Pressable>)}</View>
  <Text style={{fontSize:11,color:'#616a72'}}>{transcript?.groupSupport??'Real groups are documented by Flow only on dedicated iMessage. Group typing/tapbacks are not supported by that provider; this local animation previews the requested UX.'}</Text>
  <View accessibilityLabel="Group chat transcript" style={{minHeight:190,gap:12,backgroundColor:channel==='whatsapp'?'#e4eee3':'#f9fbff',padding:14,borderRadius:16}}>
   {!transcript?.messages.length?<Text style={{color:'#718393'}}>Your locally persisted transcript appears here.</Text>:null}
   {transcript?.messages.map((m)=>m.kind==='typing'?null:<View key={m.id} style={{alignSelf:m.direction==='in'?'flex-end':'flex-start',maxWidth:'100%',gap:8,padding:13,borderRadius:17,backgroundColor:m.direction==='in'?'#1674eb':m.kind==='receipt'?'#daf3d4':'#e5eaf0'}}>
    <Text style={{color:m.direction==='in'?'white':'#183c31',fontWeight:m.kind==='receipt'?'800':'400'}}>{m.kind==='reaction'?'👍 Gambo reacted':m.payload.text??'Gambo context'}{m.payload.effect==='confetti'?' 🎉':''}{m.payload.stakeUnits?` · ${chatAmount(m.payload.stakeUnits)}`:''}{m.kind==='receipt'&&m.payload.payoutUnits?` · ${m.payload.receiptKind==='buy'?'potential':'proceeds'} ${chatAmount(m.payload.payoutUnits)}`:''}</Text>
    {m.kind==='card'?transcript.slips.filter((s)=>s.id===m.payload.slipId).map((slip)=><SlipCard key={slip.id} slip={slip} busy={busy} onLoad={load}/>):null}
    <Text style={{fontSize:9,color:m.direction==='in'?'#d7edff':'#6c7b87'}}>DB {m.id.slice(0,8)} · {m.state==='simulated'?'simulated, not delivered':m.state}</Text>
   </View>)}
   {busy?<><Text style={{alignSelf:'flex-end',backgroundColor:'#1674eb',color:'white',padding:12,borderRadius:15}}>{submitted||'Loading my exact personal context…'}</Text><Animated.Text accessibilityLabel="Gambo typing indicator" style={{opacity:pulse,color:'#1366d0',fontWeight:'800'}}>● ● ● Gambo is typing</Animated.Text></>:null}
   <Animated.Text pointerEvents="none" style={{opacity:confetti,fontSize:34,textAlign:'center'}}>🎉 ✨ 🎊 ✨ 🎉</Animated.Text>
  </View>
  <TextInput accessibilityLabel="Group chat message" value={text} onChangeText={setText} multiline maxLength={4000} editable={!busy} style={{padding:14,minHeight:65,backgroundColor:'white',borderRadius:14,color:'#173c2e'}}/>
  <ActionButton title={busy?'Working with actual local rows…':hasPending?'Read / finish original local message':'Send @Gambo (local simulation)'} disabled={busy||!sb.ready} onPress={()=>void send()}/>
  {notice?<Text accessibilityRole="alert" style={{color:'#355c40'}}>{notice}</Text>:null}
  {activeId?<Text selectable style={{fontSize:10,color:'#687783'}}>Conversation {activeId} · polling actual SQL every 2s. No Flow delivery credentials enter this client.</Text>:null}
 </View>;
}
