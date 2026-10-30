import {useEffect,useRef,useState} from 'react';
import {ScrollView,Text,View} from 'react-native';
import {Link} from 'expo-router';
import {apiV1Request} from '../api';
import {useSandbox} from '../sandbox/SandboxProvider';
import {ActionButton} from '../components/ActionButton';
import {ChatSimulator} from '../features/debug/ChatSimulator';
import {runSmoke,type SmokeStep,type SmokeResult} from '../features/debug/smoke';
type Status={systems:{id:string;label:string;state:string;payload:unknown;latencyMs:number;checkedAt:string}[];checkedAt:string};
const labels=['Test 1: AI Take → Quote + Kalshi Benchmark','Test 2: Full Solo Money Loop ($10 Lock In → Position → Cash Out → Unwrap Withdraw)','Test 3: Uncertain Submission Double-Charge Lock & Reconciliation','Test 4: Squad Room Co-Draft + 🔥 Tail + 💀 Fade + Marks + Independent Exit','Test 5: $4.99 → +20 Gambo Fuel Checkout & Double-Entry Ledger Check'];
export default function DebugScreen(){
 const sb=useSandbox(),[tab,setTab]=useState<'smoke'|'chat'>('smoke'),[status,setStatus]=useState<Status|null>(null),[refreshing,setRefreshing]=useState(false),[busy,setBusy]=useState<number|null>(null),[steps,setSteps]=useState<SmokeStep[]>([]),[result,setResult]=useState<SmokeResult|null>(null),[error,setError]=useState('');const lock=useRef(false);
 async function refresh(){setRefreshing(true);try{setStatus(await apiV1Request('/api/v1/sandbox/debug/status'));}catch(e){setError(e instanceof Error?e.message:'Local status unavailable.');}finally{setRefreshing(false);}}
 useEffect(()=>{const timer=setTimeout(()=>void refresh(),0);return()=>clearTimeout(timer);},[]);
 async function run(test:number){if(lock.current)return;lock.current=true;setBusy(test);setSteps([]);setResult(null);setError('');try{setResult(await runSmoke(test,sb,(step)=>setSteps((v)=>[...v,step])));}catch(e){setError(e instanceof Error?e.message:'Check the original local operation.');}finally{lock.current=false;setBusy(null);}}
 if(!__DEV__)return <Text>Local development verification only.</Text>;
 return <ScrollView style={{flex:1,backgroundColor:'#f1f6ef'}} contentContainerStyle={{padding:22,gap:19,maxWidth:1150,width:'100%',alignSelf:'center',paddingBottom:35}}>
  <View style={{gap:9}}><Text accessibilityRole="header" style={{fontSize:32,fontWeight:'900',color:'#173c2e'}}>Live Verification & Smoke-Test Dashboard</Text><Text style={{fontSize:14,color:'#436344'}}>Actual local Postgres rows. Real browser signatures in the isolated Sandbox. Never real USDC, wagers, provider signup or live billing.</Text><Text style={{color:'#78620e',backgroundColor:'#fff4c7',padding:14,borderRadius:12}}>🟡 Financial tests are SANDBOX / VIRTUAL $. Unwrap is a modeled route, not an on-chain USDC.e transfer. A green public GET means read-only reachability, not trading or customer permission. Paid DeepSeek/GLM calls are not made in Sandbox.</Text></View>
  <View style={{flexDirection:'row',gap:10,flexWrap:'wrap'}}><ActionButton title="Subsystems & five smoke tests" secondary onPress={()=>setTab('smoke')}/><ActionButton title="💬 Group Chat Simulator" secondary onPress={()=>setTab('chat')}/><Link href="/" style={{padding:14,color:'#096b40',fontWeight:'800'}}>Back to Create →</Link></View>
  {tab==='chat'?<ChatSimulator initialConversationId={result?.chatId}/>:<>
   <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:10}}><Text style={{fontSize:23,fontWeight:'800',color:'#173c2e'}}>Subsystem Status Grid</Text><ActionButton title={refreshing?'Probing…':'Refresh read-only probes'} secondary disabled={refreshing} onPress={()=>void refresh()}/></View>
   <View style={{flexDirection:'row',gap:13,flexWrap:'wrap'}}>{status?.systems.map((s)=><View key={s.id} style={{minWidth:260,flexGrow:1,flexBasis:300,backgroundColor:'white',borderWidth:1,borderColor:'#d7e4d4',borderRadius:18,padding:16,gap:9}}>
    <Text style={{fontSize:17,fontWeight:'800',color:'#173c2e'}}>{s.label}</Text><Text style={{fontWeight:'800',color:s.state==='LIVE'?'#087c40':s.state==='SANDBOX'?'#8e6a0c':'#a44729'}}>{s.state==='LIVE'?'🟢 LIVE · read-only':s.state==='SANDBOX'?'🟡 SANDBOX':'⚪ UNAVAILABLE'} · {s.latencyMs} ms</Text><Text style={{fontSize:10,color:'#6b7e6e'}}>Checked {s.checkedAt}</Text><Text selectable style={{fontFamily:'monospace',fontSize:10,color:'#35543b'}}>{JSON.stringify(s.payload,null,2)}</Text>
   </View>)??<Text>Reading actual local status…</Text>}</View>
   <Text style={{fontSize:23,fontWeight:'800',color:'#173c2e'}}>Run in this browser</Text><Text style={{color:'#526b56'}}>Each click explicitly authorizes the displayed virtual-only diagnostic. No real wallet is invoked. Test 4 creates two extra ephemeral practice signers in this browser; their money and exits stay independent.</Text>
   {labels.map((label,i)=><ActionButton key={i} title={busy===i+1?'Running against actual local SQL…':label} disabled={busy!==null||!sb.ready} secondary onPress={()=>void run(i+1)}/>)}
   {steps.length?<View style={{padding:18,backgroundColor:'white',borderRadius:16,gap:13}}><Text style={{fontWeight:'800',fontSize:20,color:'#173c2e'}}>Step-by-step evidence</Text>{steps.map((s,i)=><View key={i} style={{gap:4}}><Text style={{fontWeight:'800',color:'#136a43'}}>✓ {i+1}. {s.label}</Text><Text selectable style={{fontSize:12,color:'#48664c'}}>{s.detail}</Text></View>)}</View>:null}
   {error?<Text accessibilityRole="alert" style={{backgroundColor:'#fff0df',padding:15,color:'#923c23',borderRadius:14}}>{error} Nothing was silently retried or cleared.</Text>:null}
   {result?<View style={{padding:18,backgroundColor:'#deefd8',borderRadius:16,gap:12}}><Text accessibilityLabel="Smoke test completed" style={{fontSize:21,fontWeight:'900',color:'#14683b'}}>✓ Test {result.test} · SANDBOX verified</Text><Text selectable>Saved debug run: {result.id}</Text><Text style={{fontWeight:'800'}}>Double-entry check: {result.invariant.balanced?'balanced per asset':'FAILED'} · selected operation coverage {result.invariant.completeForSelectedOperations?'complete':'incomplete'}</Text><Text style={{fontSize:18,fontWeight:'800'}}>Real DB rows (owned scope)</Text><Text selectable style={{fontSize:10,fontFamily:'monospace',color:'#183f2b'}}>{JSON.stringify(result.tables,null,2)}</Text>
    {result.room?<><Link href={{pathname:'/squad/[roomId]',params:{roomId:result.room.id}}} style={{color:'#126f43',padding:12,fontWeight:'800'}}>Open the actual Squad Room →</Link><Text selectable style={{fontSize:10,fontFamily:'monospace'}}>{JSON.stringify(result.room,null,2)}</Text></>:null}{result.chatId?<ActionButton title="Watch the group transcript / confetti receipts" secondary onPress={()=>setTab('chat')}/>:null}
   </View>:null}
  </>}
 </ScrollView>;
}
