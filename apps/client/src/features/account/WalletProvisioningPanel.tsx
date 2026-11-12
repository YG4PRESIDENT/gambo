import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { parseUnits } from '@gambo/core/money';
import { provisioningViewSchema, setupApprovalOperators, type ProvisioningView } from '@gambo/core/wallet-provisioning';
import type { WalletAdapter } from '../../wallet/context';
import { apiV1Request } from '../../api';
import { clearQuote } from '../../state/slip';
import { useFinancialReference } from '../../state/financial';
import { hydrateProvisionReference, useProvisionReference, getProvisionReference, rememberProvisionReference, dismissProvisionReference, type ProvisionReference } from '../../state/provisioning';
import { exactDollars, consumerMessage } from '../../presentation/money';
/** Each phase is a separate reviewed personal action. Login/restoration/funding never executes it. */
export function WalletProvisioningPanel({ wallet }: { wallet: WalletAdapter }) {
 const saved=useProvisionReference(),financial=useFinancialReference(),scope=`${wallet.userId}:${wallet.address?.toLowerCase()}`,live=useRef(scope);useLayoutEffect(()=>{live.current=scope;});
 const [result,setResult]=useState<{scope:string;value:ProvisioningView}|null>(null),[cap,setCap]=useState('20'),[consent,setConsent]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const lock=useRef(false),prepareId=useRef<string|null>(null),marker=saved.marker,view=result?.scope===scope?result.value:null,operation=view?.operation;
 const belongs=!marker||marker.ownerDid===wallet.userId;
 const identity=operation?`${scope}:${operation.id}`:'';
 useEffect(()=>{void hydrateProvisionReference();},[]);
 async function request(body:unknown){const token=await wallet.getAccessToken();if(!token||live.current!==scope)throw new Error('Original account changed.');const value=provisioningViewSchema.parse(await apiV1Request('/api/v1/wallet/ensure-ready',{token,body}));if(live.current!==scope||value.operation&&value.operation.challenge.review.ownerDid!==wallet.userId)throw new Error('Original provisioning owner changed.');setResult({scope,value});return value;}
 useEffect(()=>{let active=true;if(!saved.ready||!marker||marker.ownerDid!==wallet.userId)return;void(async()=>{try{const token=await wallet.getAccessToken();if(!token||!active)return;const value=provisioningViewSchema.parse(await apiV1Request('/api/v1/wallet/ensure-ready',{token,body:{action:'status',operationId:marker.operationId}}));if(active&&live.current===scope&&value.operation?.id===marker.operationId&&value.walletId===marker.walletId)setResult({scope,value});}catch{/* Original reference retained. Explicit refresh/recovery remains available. */}})();return()=>{active=false;};
 // Identity-only SQL read; never a signature, deploy, approval or credential request.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[saved.ready,marker?.operationId,wallet.userId,scope]);
 async function run(work:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setNotice('');try{await work();}catch(error){setNotice(consumerMessage(error));}finally{lock.current=false;setBusy(false);}}
 const reference=(value:ProvisioningView):ProvisionReference=>{const r=value.operation!.challenge.review;return {ownerId:r.ownerId,ownerDid:r.ownerDid,walletId:r.walletId,operationId:r.id,phase:r.phase,stage:'reviewed'};};
 async function prepare(){if(!saved.ready||marker||!wallet.address||!financial.ready||financial.marker)throw new Error('Resolve the original financial/setup reference first.');clearQuote();prepareId.current??=randomUUID();const value=await request({action:'prepare',ownerEoa:wallet.address,allowanceUnits:parseUnits(cap).toString(),idempotencyKey:prepareId.current,...(view?.state==='READY'?{renewApprovals:true}:{})});if(value.operation){await rememberProvisionReference(reference(value));}prepareId.current=null;setConsent('');}
 async function execute(){
  const original=getProvisionReference().marker;if(!operation||!original||operation.id!==original.operationId||original.stage!=='reviewed'||consent!==identity)throw new Error('Fresh original setup review required.');
  if(financial.marker||!financial.ready)throw new Error('Resolve the original financial operation first.');
  const r=operation.challenge.review;if(!wallet.address||r.ownerEoa.toLowerCase()!==wallet.address.toLowerCase())throw new Error('Recover the original signing wallet.');
  const signing={...original,stage:'signing' as const};await rememberProvisionReference(signing);let signature:string|undefined;
  if(r.phase!=='DEPLOY'){if(!wallet.signWalletProvisioning)throw new Error('Personal setup signer unavailable.');signature=await wallet.signWalletProvisioning(operation.challenge,r);}
  if(live.current!==scope||getProvisionReference().marker?.operationId!==original.operationId)throw new Error('Original account/reference changed; nothing submitted.');
  await rememberProvisionReference({...original,stage:'submitting'});
  await request({action:'execute',operationId:original.operationId,confirmSetup:true,acknowledgement:r.acknowledgement,...(signature?{signature}:{})});setConsent('');
 }
 async function refresh(reconcile=false){const original=getProvisionReference().marker;if(!original||original.ownerDid!==wallet.userId)throw new Error('Original owner required.');await request({action:reconcile?'reconcile':'status',operationId:original.operationId});}
 async function acknowledge(){const original=getProvisionReference().marker;if(!original)throw new Error('Original setup required.');const fresh=await request({action:'status',operationId:original.operationId});if(fresh.operation?.id!==original.operationId||fresh.walletId!==original.walletId||!['verified','revoked'].includes(fresh.operation.state))throw new Error('Pending/unknown setup cannot be dismissed.');await dismissProvisionReference(original);setResult(null);setConsent('');}
 async function revoke(){if(!marker)throw new Error('Original setup required.');await request({action:'revoke',operationId:marker.operationId,confirmRevokeUnused:true});setConsent('');}
 return <View style={{gap:11,padding:15,borderRadius:16,backgroundColor:'#edf4e9'}}>
  <Text style={{fontWeight:'800'}}>Personal Deposit Wallet setup</Text><Text>UNPROVISIONED → DEPLOYED → APPROVED → READY. Setup never authorizes a bet or payment. Provider/customer/sponsorship acceptance is checked independently.</Text>
  <Text>Maximum pUSD allowance per displayed spender ($)</Text><TextInput accessibilityLabel="Setup allowance cap ($)" value={cap} onChangeText={setCap} editable={!busy&&!marker} keyboardType="decimal-pad" style={{padding:12,backgroundColor:'white',borderRadius:8}} />
  {!belongs?<Text>Another original account owns the saved setup. Sign in to that account; do not replace it.</Text>:null}
  {!marker?<Button title={view?.state==='READY'?'Review fresh bounded approvals (existing wallet only)':'Review my next wallet setup step'} disabled={busy||!saved.ready||!wallet.address||!financial.ready||!!financial.marker} onPress={()=>void run(prepare)}/>:null}
  {view?<Text>Verified milestone: {view.state} · existing reviewed cap {exactDollars(view.allowanceUnits)} per spender{view.setupVerifiedAt?` · ${view.setupVerifiedAt}`:''}. Changing the input alone changes no allowance.</Text>:null}
  {operation?<><Text style={{fontWeight:'700'}}>{operation.challenge.review.phase} · {operation.state}</Text><Text selectable>Signer {operation.challenge.review.ownerEoa}{'\n'}Deposit Wallet {operation.challenge.review.depositWallet}</Text><Text>Bounded pUSD cap {exactDollars(operation.challenge.review.allowanceUnits)} per displayed spender. No unlimited token approval, AutoRedeemer or perps access.</Text>
   {operation.challenge.review.calls.map((call,i)=><Text selectable key={i} style={{fontSize:11}}>Approval {i+1}: {call.target}{'\n'}{call.data}</Text>)}
   {operation.challenge.review.phase==='APPROVALS'?setupApprovalOperators(operation.challenge.review.approvalVersion).map(({token,operator})=><Text selectable key={`${token}:${operator}`}>ERC1155 operator {operator} can transfer ALL of your positions in token contract {token}. The pUSD cap does not bound this authority.</Text>):null}
   <Text>{operation.challenge.review.acknowledgement}</Text><Text>Gas sponsorship must be independently accepted. A timeout is not failure. No signature/request is repeated automatically.</Text>
   {marker?.stage==='reviewed'&&operation.state==='awaiting_authorization'?<><Button title={consent===identity?'✓ Exact setup terms reviewed':'I reviewed this exact setup step'} disabled={busy} onPress={()=>setConsent(consent===identity?'':identity)}/><Button title={operation.challenge.review.phase==='DEPLOY'?'Deploy my personal wallet (sponsored)':'Sign and submit this setup step'} disabled={busy||consent!==identity||!!financial.marker} onPress={()=>void run(execute)}/></>:null}
  </>:null}
  {marker&&belongs?<><Button title="Read original setup status" disabled={busy} onPress={()=>void run(()=>refresh())}/><Button title="Reconcile original setup (never resubmit)" disabled={busy} onPress={()=>void run(()=>refresh(true))}/>{operation?.state==='awaiting_authorization'?<><Text>Unused revocation stops server submission, not an already issued on-chain signature. Its original deadline must pass before a new approval review.</Text><Button title="Revoke only this unused setup authorization" disabled={busy} onPress={()=>void run(revoke)}/></>:null}{operation&&['verified','revoked'].includes(operation.state)?<Button title="Acknowledge verified / unused-revoked original step" disabled={busy} onPress={()=>void run(acknowledge)}/>:null}</>:null}
  {saved.error||notice?<Text accessibilityRole="alert">{saved.error||notice}</Text>:null}
 </View>;
}
