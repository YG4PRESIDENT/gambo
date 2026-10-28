import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import { Text,View } from 'react-native';
import { z } from '@gambo/core/validation';
import { sharpEdgeSchema } from '@gambo/core/supertake';
import type { WalletAdapter } from '../../wallet/context';
import { apiV1Request } from '../../api';
const schema=z.object({references:z.array(sharpEdgeSchema),reason:z.string()});
export function LiveQuoteReferences({quoteId,wallet,now}:{quoteId:string;wallet:WalletAdapter;now:number}){
  const adapter=useRef(wallet);useLayoutEffect(()=>{adapter.current=wallet;});
  const [result,setResult]=useState<z.infer<typeof schema>|null>(null);
  useEffect(()=>{const abort=new AbortController();void(async()=>{
    const token=await adapter.current.getAccessToken();if(!token||abort.signal.aborted)return;
    const next=schema.parse(await apiV1Request(`/api/v1/reference?quoteId=${encodeURIComponent(quoteId)}`,{token,signal:abort.signal}));if(!abort.signal.aborted)setResult(next);
  })().catch(()=>undefined);return()=>abort.abort();},[quoteId,wallet.userId,wallet.address]);
  if(!result)return <Text>Checking same-settlement reference prices… no edge assumed.</Text>;
  return <View style={{gap:8}}>{result.references.filter((e)=>e.source==='kalshi'&&e.termsVerified&&(e.improvementBps??0)>0&&now-Date.parse(e.observedAt)<=15000&&now>=Date.parse(e.observedAt)).map((edge)=><Text key={edge.legKey} style={{color:'#087f50',fontWeight:'800'}}>⚡ +{((edge.improvementBps??0)/100).toFixed(2)}% Sharp Edge vs. Kalshi · gross leg-price reference, not guaranteed arbitrage</Text>)}<Text>{result.reason}</Text><Text>Reference fees, final availability and settlement risk remain separate. This comparison cannot change or authorize your quote.</Text></View>;
}
