import {useEffect,useState} from 'react';
import {Text,View} from 'react-native';
import {visualSlipSchema,type VisualSlip,chatAmount} from '@gambo/core/chat';
import {apiV1Request} from '../../api';
import {useWalletAdapter} from '../../wallet/context';
import {ActionButton} from '../../components/ActionButton';
export function ChatProposal({id,onJoined}:{id:string;onJoined:()=>void}){
 const wallet=useWalletAdapter(),[slip,setSlip]=useState<VisualSlip|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;void apiV1Request<{slip:unknown}>(`/api/v1/messaging/proposals/${id}`).then((r)=>{if(active)setSlip(visualSlipSchema.parse(r.slip));}).catch(()=>undefined);return()=>{active=false;};},[id]);
 async function join(){if(busy||!slip?.input)return;setBusy(true);setNotice('');try{if(!wallet.authenticated){await wallet.login();return;}const token=await wallet.getAccessToken();if(!token)throw new Error('Verified personal session required.');await apiV1Request('/api/v1/messaging/claim',{token,body:{slipId:id,displayName:'Chat member',shareOwnReceipts:true}});onJoined();}catch(e){setNotice(e instanceof Error?e.message:'Original context unavailable.');}finally{setBusy(false);}}
 if(!slip)return null;
 return <View style={{backgroundColor:'white',padding:18,gap:12,borderRadius:18}}><Text style={{fontSize:23,fontWeight:'900'}}>Group chat take · context only</Text>{slip.legs.map((leg,i)=><Text key={i}>{i+1}. {leg.label}</Text>)}<Text>Author's proposed stake {slip.stakeUnits?chatAmount(slip.stakeUnits):'unspecified'} · your stake stays personal. No executable Combo payout or spending authority was supplied by the message.</Text><Text>{slip.questions.join(' ')}</Text><Text>Joining explicitly opts only your own public receipt cards into this linked group. The creator still locks the draft; each member reviews and signs independently.</Text>{slip.realm==='live'?<ActionButton title={wallet.authenticated?'Join context & share my own receipt cards':'Sign in to join this context'} disabled={busy||!slip.input} onPress={()=>void join()}/>:null}{notice?<Text accessibilityRole="alert">{notice}</Text>:null}</View>;
}
