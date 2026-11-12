import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {decodeFunctionData,encodeAbiParameters,erc20Abi,erc1155Abi,parseAbi,toHex} from 'viem';
import {canaryManifestSchema,type CanaryRun,type CanaryOriginal} from '../packages/core/src/live-canary';
import {formatUnits} from '@gambo/core/money';
import {walletActionViewSchema} from '@gambo/core/wallet-actions';
import {POLYGON_USDCE} from '@gambo/core/collateral-offramp';
import {canaryHash} from '../src/lib/server/canary/journal';
import {createCanaryEvidence} from '../src/lib/server/canary/evidence';
import {liveCanaryReport} from '../src/lib/server/canary/report';
import {walletActionRecord,walletActionView} from '../src/lib/server/withdrawals/journal';
import {operationView} from '../src/lib/server/operations/journal';
import {sellRecord,sellOperationView} from '../src/lib/server/exits/runtime';
import {accountingJournalSchema} from '@gambo/core/ledger';
import {acceptanceFixture,closeAcceptanceDatabase,type Log} from './solo-acceptance-fixtures';
after(closeAcceptanceDatabase);

// These are explicit recorded RPC/indexer/finality facts, not actual chain or
// customer acceptance. The verifier itself is the production implementation;
// its evidence comes from actual SDK signatures/receipts and isolated SQL rows.
test('canary final verifier rereads canonical custody, Data API v2 and actual balanced FIFO journals; unproved/reorged/stale evidence cannot write a live pass',async()=>{
 const f=await acceptanceFixture(POLYGON_USDCE,{budgetUnits:'2000000',wrapUnits:'2000000'});
 try{
  const funded=await f.fundAndWrap(false),produced=await f.quote('single');assert.equal(produced.mode,'single');
  const c=await f.bridge.prepare(f.request,{quoteId:produced.quote.id}),signature=await f.signBuy(c);await f.bridge.execute(f.request,{challengeId:c.id,signature});await f.recover(c.id);
  const b=operationView(await f.getRecord(c.id)),quantity=b.fills.reduce((n,x)=>n+BigInt(x.quantityUnits),0n),debit=b.fills.reduce((n,x)=>n+BigInt(x.principalUnits)+BigInt(x.platformFeeUnits)+BigInt(x.builderFeeUnits),0n);
  const now=new Date().toISOString(),m=canaryManifestSchema.parse({version:1,runId:crypto.randomUUID(),ownerId:f.actor.id,ownerDid:f.actor.did,ownerEoa:f.signer.address,depositWallet:f.wallet.depositWallet,walletId:f.wallet.id,leg:{eventId:'101',marketId:'1001',outcomeIndex:0},protocolVersion:'v2',take:'RECORDED canary evidence only',budgetUnits:'2000000',sourceAsset:POLYGON_USDCE,wrapUnits:'2000000',withdrawalRecipient:f.signer.address,outputAsset:POLYGON_USDCE,allowanceUnits:'2000000'});
  const original=(key:CanaryOriginal['key'],id:string,review:Record<string,unknown>,result:Record<string,unknown>):CanaryOriginal=>({key,operationId:id,reviewHash:canaryHash(review),review,result,state:'observed',submissionAttempted:true,createdAt:now});
  const wrap=walletActionView(walletActionRecord((await f.db.query('select * from gambo_wallet_actions')).rows[0]));
  const run:CanaryRun={version:1,manifest:m,manifestHash:canaryHash(m),apiOrigin:'https://canary.operator.org',boundWalletId:f.wallet.id,walletReady:true,draft:null,quote:{...produced.quote},originals:[original('WRAP',wrap.id,{...wrap},{...wrap}),original('BUY',c.id,{...c},{...b})],pendingPreparation:null,pendingOriginal:null,buyInventoryProof:null,createdAt:now,updatedAt:now,verifiedAt:null};
  let fail:'none'|'reorg'|'wrong-custody'|'indexer'|'stale-row'|'ledger'|'gas'='none';
  const calls:string[]=[],h=(n:bigint)=>`0x${n.toString(16).padStart(64,'0')}`,time=()=>Math.floor(Date.now()/1000)-2;
  const txIndex=(tx:string)=>[...f.canonicalReceipts.keys()].indexOf(tx.toLowerCase()),blockFor=(tx:string)=>BigInt((txIndex(tx)+1)*200),tip=()=>BigInt(f.canonicalReceipts.size*200+128);
  const block=(n:bigint)=>({number:toHex(n),hash:h(n),parentHash:h(n-1n),timestamp:toHex(time()),transactions:[],uncles:[],nonce:'0x0000000000000000',difficulty:'0x0',totalDifficulty:'0x0',extraData:'0x',gasLimit:'0x100000',gasUsed:'0x1',size:'0x1',miner:`0x${'e'.repeat(40)}`,sha3Uncles:h(1n),logsBloom:`0x${'0'.repeat(512)}`,mixHash:h(2n),baseFeePerGas:'0x1'});
  const entry=(tx:string)=>{const logs=f.canonicalReceipts.get(tx.toLowerCase());assert.ok(logs);return {logs,n:blockFor(tx)};};
  const transport:typeof fetch=async(input,init)=>{const req=new Request(input,init),u=new URL(req.url);calls.push(`${req.method} ${u.pathname}`);
   if(u.hostname==='data-api.polymarket.com'){
    if(u.pathname==='/v2/status')return Response.json({data:{computed_at:new Date((time()+1)*1000).toISOString(),age_seconds:1,serving:{lag_seconds:0},ingestion:{network:'polygon',chain_id:137,min_synced_block:fail==='indexer'?1:Number(tip()),max_synced_block:Number(tip())}}});
    assert.equal(u.pathname,'/v2/positions');const closed=run.originals.some(s=>s.key==='SELL'),row={proxy_wallet:f.wallet.depositWallet,token_id:c.review.order.tokenId,condition_id:`0x${(BigInt(c.review.order.tokenId)>>8n).toString(16).padStart(64,'0')}`,current_size:closed?'0':formatUnits(quantity),avg_price:'0.5',entry_cost_usdc:'0',entry_fees_usdc:'0',total_cost_usdc:'0',current_price:'0.5',current_value:'0',total_size:formatUnits(quantity),realized_pnl:'0',unrealized_pnl:'0',total_pnl:'0',percent_pnl:'0',percent_realized_pnl:'0',status:closed?'CLOSED':'OPEN',redeemable:false,mergeable:false,negative_risk:false,archived:false,title:'Recorded only',slug:'recorded',icon:'',event_id:'101',event_slug:'recorded',outcome:'Yes',outcome_index:0,opposite_outcome:'No',opposite_token_id:'',end_date:'',last_event_at:fail==='stale-row'?1:time()+1,first_entry_at:time(),name:'',profile_image:'',verified:false};
    return Response.json({data:[row],pagination:{limit:100,offset:0,next_cursor:null,has_more:false}});
   }
   assert.equal(req.method,'POST');const body=await req.json() as {id:number;method:string;params:unknown[]};let result:unknown;
   if(body.method==='eth_chainId')result='0x89';
   else if(body.method==='eth_blockNumber')result=toHex(tip());
   else if(body.method==='eth_getBlockByNumber'){const n=['latest','finalized'].includes(String(body.params[0]))?tip():BigInt(String(body.params[0]));result={...block(n),...(fail==='reorg'?{hash:h(n+9999n)}:{})};}
   else if(body.method==='eth_getTransactionReceipt'){
    const tx=String(body.params[0]).toLowerCase(),{logs,n}=entry(tx);let selected:Log[]=logs;
    if(fail==='wrong-custody'&&tx===b.fills[0]!.transactionHash.toLowerCase())selected=logs.map(log=>log.logIndex===2?{...log,data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(c.review.order.tokenId),quantity+1n])}:log);
    result={transactionHash:tx,transactionIndex:'0x0',blockNumber:toHex(n),blockHash:h(n),from:`0x${'e'.repeat(40)}`,to:f.wallet.depositWallet,cumulativeGasUsed:'0x1',gasUsed:'0x1',effectiveGasPrice:'0x1',contractAddress:null,logsBloom:`0x${'0'.repeat(512)}`,status:'0x1',type:'0x2',logs:selected.map(log=>({...log,blockNumber:toHex(n),blockHash:h(n),transactionHash:tx,transactionIndex:'0x0',logIndex:toHex(log.logIndex),removed:false}))};
   }else if(body.method==='eth_getTransactionByHash'){const tx=String(body.params[0]).toLowerCase(),{n}=entry(tx);result={hash:tx,nonce:'0x1',blockHash:h(n),blockNumber:toHex(n),transactionIndex:'0x0',from:fail==='gas'?f.signer.address:`0x${'e'.repeat(40)}`,to:f.wallet.depositWallet,value:'0x0',gasPrice:'0x1',gas:'0x100000',input:'0x',type:'0x2',chainId:'0x89',maxFeePerGas:'0x1',maxPriorityFeePerGas:'0x1',accessList:[],v:'0x1',r:h(1n),s:h(2n),yParity:'0x1'};}
   else if(body.method==='eth_call'){const call=body.params[0] as {data:`0x${string}`},decoded=decodeFunctionData({abi:[...erc20Abi,...erc1155Abi,...parseAbi(['function nonce() view returns (uint256)'])],data:call.data});let value=0n;
    if(decoded.functionName==='nonce'){const n=BigInt(String(body.params[1])),withdraw=run.originals.find(s=>s.key==='WITHDRAW'),w=withdraw?walletActionViewSchema.parse(withdraw.result):null;value=w&&n>=blockFor(w.transactionHash!)?9n:8n;}
    else if(decoded.functionName==='balanceOf'&&decoded.args.length===2){const n=BigInt(String(body.params[1])),buyBlock=blockFor(b.fills[0]!.transactionHash),sell=run.originals.find(s=>s.key==='SELL'),sellHash=sell?String((sell.result!.fills as {transactionHash:string}[])[0]!.transactionHash):null;value=n>=buyBlock&&(!sellHash||n<blockFor(sellHash))?quantity:0n;}
    result=encodeAbiParameters([{type:'uint256'}],[value]);
   }else throw new Error(`Unrecorded ${body.method}`);
   return Response.json({jsonrpc:'2.0',id:body.id,result});
  };
  const api={async request(path:string){if(path==='/api/v1/portfolio?refresh=true')return {history:{state:'partial',originalTrackedLots:(await f.db.query('select buy_operation,remaining_units::text,remaining_basis_units::text from gambo_position_lots')).rows}};
   assert.ok(path.startsWith('/api/v1/ledger'));const rows=(await f.db.query('select * from ledger_entries order by event_key')).rows.map(row=>accountingJournalSchema.parse(JSON.parse(JSON.stringify(row))));return {journal:fail==='ledger'?rows.filter(r=>r.source_kind!=='SELL'):rows,nextJournalCursor:null};}};
  const evidence=createCanaryEvidence(api,{fetch:transport});assert.equal(await evidence.signatureValid('BUY',c,signature),true);run.buyInventoryProof=await evidence.inventory(run,b);
  const lot=(await f.lotRows())[0]!,sale=await f.sell(lot,BigInt(lot.remaining_units),true),sell=sellOperationView(sellRecord((await f.db.query('select * from gambo_sell_operations where id=$1',[sale.id])).rows[0]));run.originals.push(original('SELL',sell.id,{...sell},{...sell}));
  const remaining=funded-debit+sale.net;await f.unwrap(remaining,true);const actionRows=await f.db.query('select * from gambo_wallet_actions');const withdrawal=actionRows.rows.map(row=>walletActionView(walletActionRecord(row))).find(view=>view.challenge.review.terms.kind==='unwrap_collateral_to_usdce')!;run.originals.push(original('WITHDRAW',withdrawal.id,{...withdrawal},{...withdrawal}));
  const proof=await evidence.verify(run);assert.equal(proof.positionClosed,true);assert.equal(proof.balancedOriginalJournal,true);assert.equal(proof.wholeWalletHistoryComplete,false);assert.equal((proof.receipts as unknown[]).length,4);run.verifiedAt=new Date().toISOString();const report=liveCanaryReport(run,proof);assert.match(report,/VERIFIED CANONICAL OPERATION SCOPE/);assert.ok(report.includes(withdrawal.transactionHash!));assert.ok(!report.includes(f.actor.did));assert.ok(!report.includes(signature));assert.ok(calls.some(c=>c==='GET /v2/status'));
  for(const bad of ['reorg','wrong-custody','indexer','stale-row','ledger','gas'] as const){fail=bad;await assert.rejects(evidence.verify(run),/CANARY_/);}fail='none';
 }finally{await f.db.exec('reset role');}
});
