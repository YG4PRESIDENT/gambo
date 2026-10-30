import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import { Text,View } from 'react-native';
import { z } from '@gambo/core/validation';
import { sharpEdgeSchema, informationalReferenceLabel } from '@gambo/core/supertake';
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
  if(!result)return <Text>Optional informational reference… your execution review is unchanged.</Text>;
  return <View style={{gap:8}}>{result.references.filter((e)=>e.source==='kalshi'&&e.referenceAskPpm&&now-Date.parse(e.observedAt)<=15000&&now>=Date.parse(e.observedAt)).map((reference)=><Text key={reference.legKey} style={{color:'#526958'}}>{informationalReferenceLabel(reference.referenceAskPpm!)}</Text>)}<Text>{result.reason}</Text><Text>Informational Reference Price (Different Venue Rules Apply). Not an executable quote, hedge, guaranteed return or arbitrage. Fees and available depth remain separate.</Text></View>;
}
