import { useRef, useState } from 'react';
import { Button, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { executionOperationSchema, terminalExecutionStates, type ExecutionOperation } from '@gambo/core/operations';
import { basketStatusSchema, type BasketStatus } from '@gambo/core/basket-signing';
import { formatUnits } from '@gambo/core/money';
import { apiV1Request } from '../../api';
import { acknowledgeTerminal, getSlip, useSlip } from '../../state/slip';
import type { WalletAdapter } from '../../wallet/context';

type OwnedOperation = ExecutionOperation | BasketStatus;
type Props = { wallet: WalletAdapter; account: { key: string; state: string; current: { current: string } }; disabled?: boolean };
const terminal = (operation: OwnedOperation) => operation.mode === 'basket' ? operation.complete : terminalExecutionStates.has(operation.state);
function description(operation: OwnedOperation) {
  if (operation.mode === 'basket') return operation.complete
    ? `Independent Basket terminal: ${operation.state}. Confirmed children remain separate owned positions; this is not an all-filled Combo.`
    : 'Original Basket children are pending or unknown. Retain every original identity; no new signatures, retries or automatic unwind.';
  return ({ awaiting_signature: 'No submission claim recorded. Revoke this unused authorization before starting over.',
    submitting: 'Submission may be in flight. Do not place another copy.', submitted: 'The venue acknowledged submission. This is not proof of a fill.',
    unknown: 'Outcome unknown. Keep this operation and wait for authoritative reconciliation.', partially_filled: 'Some owned units are confirmed; the remaining outcome still needs reconciliation.',
    filled: 'The operation is recorded as filled. Your position belongs in My Bets.', failed: 'The operation is recorded as finally failed. This does not itself authorize another purchase.',
    canceled: 'The operation is terminal/canceled. Any confirmed partial holdings remain yours.' })[operation.state];
}
export function OperationRecoveryPanel({ wallet, account, disabled = false }: Props) {
  const slip = useSlip(), [result,setResult] = useState<{key:string;operation:OwnedOperation;observedAt:string}|null>(null);
  const [busy,setBusy] = useState(false), [message,setMessage] = useState(''), inFlight = useRef(false);
  const pending = slip.pending;
  async function act(action:'read'|'revoke'|'acknowledge'|'reconcile') {
    if(!pending||inFlight.current||account.state!=='ready')return;
    inFlight.current=true;setBusy(true);setMessage('');const key=account.key;
    const current=()=>account.current.current===key&&getSlip().pending?.challengeId===pending.challengeId;
    try {
      const token=await wallet.getAccessToken();if(!token||!current())throw new Error('Sign in with the original operation owner.');
      const basket=pending.challengeId===pending.quoteId;
      const url=basket?`/api/v1/baskets/${pending.challengeId}${action==='reconcile'?'/reconcile':''}`:`/api/v1/operations/${pending.challengeId}${action==='revoke'?'/revoke':''}`;
      const response=await apiV1Request<{operation:unknown}>(url,{token,...(action==='revoke'?(basket?{method:'DELETE' as const}:{body:{confirmRevokeUnused:true}}):action==='reconcile'&&basket?{body:{}}:{})});
      const operation:OwnedOperation=basket?basketStatusSchema.parse(response.operation):executionOperationSchema.parse(response.operation);
      if(!current()||operation.id!==pending.challengeId||operation.quoteId!==pending.quoteId||operation.draftRevisionId!==pending.draftRevisionId||operation.ownerId!==getSlip().synced?.ownerId)throw new Error('The owned operation context changed. Nothing was cleared.');
      if(action==='acknowledge') {
        // Fresh authenticated status, never a cached client success flag.
        await acknowledgeTerminal(operation,current);setResult(null);
        setMessage('The terminal operation was acknowledged. No purchase was retried. Review My Bets, or explicitly start a new blank slip.');
      } else {setResult({key,operation,observedAt:new Date().toISOString()});if(action==='revoke')setMessage('Only unused signing authorization was revoked. This was not a venue cancellation or refund. Acknowledge its terminal result separately.');}
    } catch(error){setMessage(error instanceof Error?error.message:'Status is unavailable. Keep the original operation; do not submit another copy.');}
    finally{inFlight.current=false;setBusy(false);}
  }
  const operation=result?.key===account.key&&result.operation.id===pending?.challengeId?result.operation:null;
  return <View style={{gap:12}}><Text style={{fontSize:20,fontWeight:'600'}}>Your previous submission</Text>
    {pending?<><Text accessibilityRole="alert">This slip is blocked until its original submission is resolved. A timeout or restart is not proof that it failed.</Text><Text selectable>Operation {pending.challengeId}</Text>
      <Button title={busy?'Checking original operation…':'Check original submission status'} disabled={busy||disabled||account.state!=='ready'} onPress={()=>void act('read')}/>
      {pending.challengeId===pending.quoteId?<Button title="Reconcile original Basket children — never resubmit" disabled={busy||disabled} onPress={()=>void act('reconcile')}/>:null}
      {operation?<><Text style={{fontWeight:'600'}}>{description(operation)}</Text><Text>Last read: {result!.observedAt}</Text>
        {operation.mode==='basket'?<><Text>Independent child receipts; no aggregate synthetic position.</Text>{operation.children.map(c=><Text selectable key={c.id}>{c.legKey} · {c.state} · original {c.id} · consumed ${formatUnits(BigInt(c.consumedUnits))}</Text>)}<Text>Retained cap: ${formatUnits(BigInt(operation.lockedUnits))} · released unused cap: ${formatUnits(BigInt(operation.releasedUnits))}</Text></>:operation.labels.map((label,index)=><Text key={index}>{label}</Text>)}
        <Text>Reviewed maximum debit: ${formatUnits(BigInt(operation.maxDebitUnits))}</Text>
        <Text>Confirmed fill receipts recorded: {operation.mode==='basket'?operation.children.reduce((n,c)=>n+c.fills.length,0):operation.fills.length}. No balance is credited by this screen.</Text>
        {operation.state==='awaiting_signature'?<><Text>Revoke only unused signing authorization. Claimed/unknown submissions cannot be revoked or replaced.</Text><Button title="Revoke unused authorization — never a venue order" disabled={busy||disabled} onPress={()=>void act('revoke')}/></>:null}
        {terminal(operation)?<Button title="Acknowledge confirmed terminal status" disabled={busy||disabled} onPress={()=>void act('acknowledge')}/>:null}</>:null}
    </>:slip.terminal?<><Text>Previous operation acknowledged: {slip.terminal.state}. This receipt grants no new spending permission.</Text><Text selectable>Operation {slip.terminal.operationId}</Text><Link href="/slips">Review starting another blank slip</Link></>:<Text>No unresolved submission marker is stored on this device. This is not proof that no external order exists.</Text>}
    <Link href="/bets">My Bets / owned positions and receipts</Link>{message?<Text accessibilityRole="alert">{message}</Text>:null}
  </View>;
}
