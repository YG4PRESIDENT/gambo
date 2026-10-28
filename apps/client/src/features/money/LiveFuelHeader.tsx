import { useCallback,useEffect,useLayoutEffect,useRef,useState } from 'react';
import { Modal,Platform,Pressable,ScrollView,Text,TextInput,View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { z } from '@gambo/core/validation';
import { fuelPurchaseSchema,type FuelPurchase } from '@gambo/core/fuel';
import { apiV1Request } from '../../api';
import { useGamboWallet } from '../../wallet/useGamboWallet';
import type { WalletAdapter } from '../../wallet/context';
import { useAccountBootstrap } from '../account/useAccountBootstrap';
import { ActionButton } from '../../components/ActionButton';
import { consumerMessage } from '../../presentation/money';
import { observeLiveFuel } from './fuel-refresh';
const accountSchema=z.object({balance:z.number().int().nonnegative(),purchase:fuelPurchaseSchema.nullable(),checkout:z.object({enabled:z.boolean(),merchant:z.string().nullable()}),actions:z.array(z.object({heading:z.string(),summary:z.string()})).optional(),receipts:z.array(z.object({purchase_id:z.string(),transaction_hash:z.string()})).optional()});
export function LiveFuelHeader(){const wallet=useGamboWallet();return <LiveFuelContent key={`${wallet.userId}:${wallet.address}`} wallet={wallet}/>;}
function LiveFuelContent({wallet}:{wallet:WalletAdapter}){
  const account=useAccountBootstrap(wallet),scope=`${wallet.userId}:${wallet.address}`,alive=useRef(true);
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const current=useRef({wallet,scope});useLayoutEffect(()=>{current.current={wallet,scope};});
  const [open,setOpen]=useState(false),[snapshot,setSnapshot]=useState<{scope:string;data:z.infer<typeof accountSchema>}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[hash,setHash]=useState('');
  const working=useRef(false),prepareId=useRef<string|null>(null);
  const data=snapshot?.scope===scope?snapshot.data:null,purchase=data?.purchase;
  const check=useCallback(()=>{if(!alive.current||current.current.scope!==scope)throw new Error('Personal account changed. Read the original Fuel purchase in its own account.');},[scope]);
  const request=useCallback(async<T,>(body?:unknown,query=''):Promise<T>=>{
    check();const token=await current.current.wallet.getAccessToken();check();if(!token)throw new Error('Sign in to your own Fuel account.');
    const value=await apiV1Request<T>(`/api/v1/fuel${query}`,{token,...(body?{body}:{})});check();return value;
  },[check]);
  const refresh=useCallback(async()=>{const value=accountSchema.parse(await request());check();setSnapshot({scope,data:value});},[request,check,scope]);
  useEffect(()=>{if(account.state!=='ready')return;let active=true;
    const update=()=>{if(active)void refresh().catch(()=>undefined);};update();const unsubscribe=observeLiveFuel(update);return()=>{active=false;unsubscribe();};
  },[account.state,refresh]);
  async function run(work:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(true);setError('');try{await work();}catch(cause){setError(consumerMessage(cause));}finally{working.current=false;setBusy(false);}}
  function showPurchase(value:unknown){const next=fuelPurchaseSchema.parse((value as {purchase:unknown}).purchase);check();setSnapshot((prior)=>prior?.scope===scope?{scope,data:{...prior.data,purchase:next}}:prior);return next;}
  async function topUp(){
    if(!wallet.authenticated){await wallet.login();return;}
    if(Platform.OS!=='web'||!wallet.payFuel)throw new Error('Native digital-goods/store and Apple Pay checkout are not approved or connected. No wallet payment was requested.');
    if(!data) {await refresh();return;}
    if(!purchase){prepareId.current??=randomUUID();showPurchase(await request({action:'prepare',id:prepareId.current,platform:'web'}));return;}
    if(purchase.state!=='prepared')throw new Error('The original payment cannot be repeated. Read its status or attach its original transaction hash.');
    const original:FuelPurchase=purchase;
    if(!wallet.address||wallet.address.toLowerCase()!==original.review.ownerEoa.toLowerCase())throw new Error('Recover the original personal EOA before paying. Its original status remains readable.');
    showPurchase(await request({action:'claim',id:original.review.id})); // durable sole winner BEFORE invoking Privy
    check();
    const transactionHash=await current.current.wallet.payFuel!(original.review);check();setHash(transactionHash);
    showPurchase(await request({action:'attach',id:original.review.id,transactionHash}));await refresh();
  }
  return <><Pressable accessibilityRole="button" accessibilityLabel="Gambo Fuel" onPress={()=>{setOpen(true);if(wallet.authenticated)void run(refresh);}} style={{backgroundColor:'#f4efce',padding:10,borderRadius:16}}><Text style={{color:'#6a622e',fontSize:11,fontWeight:'900'}}>⚡ {data?.balance??'—'} Fuel</Text></Pressable>
    <Modal visible={open} transparent animationType="none" onRequestClose={()=>{if(!busy)setOpen(false);}}><View style={{flex:1,backgroundColor:'#12382acc',padding:22,justifyContent:'center',alignItems:'center'}}><ScrollView style={{maxHeight:'90%',width:'100%',maxWidth:460,backgroundColor:'#fff',borderRadius:24}} contentContainerStyle={{padding:25,gap:16}}>
      <Text style={{fontSize:27,fontWeight:'900',color:'#173c2e'}}>Gambo Fuel</Text><Text>{data?.balance??'Checking'} credits · $4.99 pack / +20 Fuel</Text>
      <Text>Web checkout pays 4.99 native USDC on Polygon from your verified personal EOA. This is not wagering collateral, a deposit, or an approval to place bets. Polygon gas is separate and bounded in the review.</Text>
      {Platform.OS!=='web'?<Text>Native store/digital-goods and Apple Pay checkout are not connected. No external-payment bypass is enabled.</Text>:null}
      {purchase?<><Text selectable>Original purchase {purchase.review.id} · {purchase.state}</Text><Text selectable>Recipient {purchase.review.merchant}</Text><Text>4.99 USDC · +{purchase.review.credits} Fuel · chain 137</Text><Text selectable>Maximum gas: {purchase.review.gasLimit} × {purchase.review.maxFeePerGas} wei. Original nonce {purchase.review.nonce}.</Text>{purchase.transactionHash?<Text selectable>Original transaction {purchase.transactionHash}</Text>:null}
        {purchase.state==='prepared'?<ActionButton title="Revoke unused Fuel review" secondary disabled={busy} onPress={()=>void run(async()=>{await request({action:'revoke',id:purchase.review.id});prepareId.current=null;await refresh();})}/>:null}
        {purchase.state==='wallet_pending'?<><Text>No repeat wallet request is allowed, even after an error or rejection. Credit requires the exact finalized receipt.</Text><TextInput accessibilityLabel="Original Fuel transaction hash" value={hash} onChangeText={setHash} autoCapitalize="none" maxLength={66} style={{padding:12,backgroundColor:'#edf4e9'}}/><ActionButton title="Read original payment / verify receipt" secondary disabled={busy} onPress={()=>void run(async()=>{if(hash)showPurchase(await request({action:'attach',id:purchase.review.id,transactionHash:hash}));else showPurchase(await request(undefined,`?purchaseId=${purchase.review.id}`));await refresh();})}/></>:null}</>:null}
      <ActionButton title={!wallet.authenticated?'Sign in to Fuel':purchase?.state==='prepared'?'Pay 4.99 USDC · Receive 20 Fuel':'$4.99 Top Up Fuel'} disabled={busy||!!purchase&&purchase.state!=='prepared'||!!wallet.authenticated&&(Platform.OS!=='web'||!wallet.payFuel)} onPress={()=>void run(topUp)}/>
      <ActionButton title="Refresh Fuel / original purchase" secondary disabled={busy||!wallet.authenticated} onPress={()=>void run(refresh)}/>
      {data?.actions?.slice(0,2).map((action,i)=><View key={i}><Text>{action.heading}</Text><Text>{action.summary}</Text></View>)}
      {data?.receipts?.slice(0,2).map((receipt)=><Text selectable key={receipt.purchase_id}>Verified Fuel receipt: {receipt.transaction_hash}</Text>)}
      {error?<Text accessibilityRole="alert">{error}</Text>:null}<ActionButton title="Back to the game" secondary disabled={busy} onPress={()=>setOpen(false)}/>
    </ScrollView></View></Modal></>;
}
