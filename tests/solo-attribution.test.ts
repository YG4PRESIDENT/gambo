import {test} from 'node:test';
import assert from 'node:assert/strict';
import {erc20Abi} from 'viem';
import {encodeEventTopics,canonicalFixture,historyWallet} from './solo-history-fixtures';
import {disposeFIFO,replayBasis,allocateRedemption} from '../packages/core/src/cost-basis';
import {canonicalHistoryFill} from '../src/lib/server/accounting/history-receipts';

test('fractional FIFO uses fee-inclusive pro-rata basis, final exit conserves exact remainder and unknown transfer stays unknown',()=>{
 const lots=[{id:'original',units:'3',basisUnits:'8'},{id:'offline',units:'4',basisUnits:'11'}];
 const a=disposeFIFO(lots,'1','4');assert.equal(a.basisUnits,'2');assert.equal(a.lots[0]!.basisUnits,'6');
 const b=disposeFIFO(a.lots,'1','4');assert.equal(b.basisUnits,'3');
 const final=disposeFIFO(b.lots,'5','20');assert.equal(final.basisUnits,'14');assert.equal(BigInt(a.basisUnits!)+BigInt(b.basisUnits!)+BigInt(final.basisUnits!),19n);assert.equal(final.lots.length,0);
 const unknown=disposeFIFO([{id:'gift',units:'3',basisUnits:null},{id:'buy',units:'2',basisUnits:'7'}],'4','10');
 assert.equal(unknown.basisUnits,null);assert.equal(unknown.disposals[0]!.basisUnits,null);assert.equal(unknown.knownBasisUnits,'3');assert.equal(unknown.lots[0]!.basisUnits,'4');
 assert.throws(()=>disposeFIFO([{id:'x',units:'1',basisUnits:((1n<<256n)).toString()}],'1','0'),/uint256/);
});

test('interleaved original/imported canonical events use chain order, overlap dedupes, conflicting evidence does not silently switch basis',()=>{
 const base={asset:'combo:7',transactionIndex:0,units:'3',cashUnits:'8'};
 const original={...base,id:'own:1',blockNumber:'100',logIndex:4,side:'BUY' as const};
 const imported={...base,id:'offline:2',blockNumber:'101',logIndex:1,side:'BUY' as const,cashUnits:'10'};
 const sell={...base,id:'sell:3',blockNumber:'102',logIndex:1,side:'SELL' as const,units:'4',cashUnits:'20'};
 const r=replayBasis([sell,imported,original,original]);assert.equal(r.exits[0]!.basisUnits,'11');assert.equal(r.lots.get('combo:7')![0]!.basisUnits,'7');
 assert.throws(()=>replayBasis([original,{...original,cashUnits:'9'}]),/Conflicting/);
 const transferred=replayBasis([{...original,id:'gift',side:'TRANSFER_IN'}]);assert.equal(transferred.lots.get('combo:7')![0]!.basisUnits,null);
});

test('multi-position redemption uses only exact per-position burns/payout sources, no unrelated transfer allocation',()=>{
 const burns=[{asset:'clob:1',units:'3'},{asset:'combo:2',units:'7'}];
 const allocations=allocateRedemption(burns,[{asset:'clob:1',burnedUnits:'3',payoutUnits:'2',evidenceId:'137:tx:module-log-4'},
  {asset:'combo:2',burnedUnits:'7',payoutUnits:'5',evidenceId:'137:tx:module-log-8'},
  {asset:'unrelated-transfer',burnedUnits:'0',payoutUnits:'999',evidenceId:'137:tx:erc20-log-10'}]);
 assert.deepEqual(allocations.map(a=>a.payoutUnits),['2','5']);
 assert.equal(allocateRedemption(burns,[])[0]!.payoutUnits,null);
 assert.throws(()=>allocateRedemption(burns,[{asset:'clob:1',burnedUnits:'4',payoutUnits:'2',evidenceId:'wrong'}]),/burn changed/);
});

test('offline canonical Combo BUY/SELL attribution requires exact original fill + transfers, fee-inclusive economics, no unrelated payment or reorg',()=>{
 const buy=canonicalHistoryFill(canonicalFixture());assert.equal(buy.side,'BUY');assert.equal(buy.cashUnits,'8');assert.equal(buy.units,'3');assert.match(buy.asset,/:combo:/);
 const sell=canonicalHistoryFill(canonicalFixture(1));assert.equal(sell.cashUnits,'6');assert.equal(sell.side,'SELL');
 const byAsset=new Map<string,bigint>();for(const p of buy.postings)byAsset.set(p.asset,(byAsset.get(p.asset)??0n)+BigInt(p.delta));assert.ok([...byAsset.values()].every(n=>n===0n));
 const fixture=canonicalFixture();assert.throws(()=>canonicalHistoryFill({...fixture,logs:[...fixture.logs,{...fixture.logs[0]!,logIndex:5}]}),/deltas differ/);
 assert.throws(()=>canonicalHistoryFill({...fixture,logs:fixture.logs.map((l,i)=>i===0?{...l,removed:true}:l)}),/Noncanonical/);
 assert.throws(()=>canonicalHistoryFill({...fixture,logs:[...fixture.logs,fixture.logs[0]!]}),/Duplicate/);
 const unrelated={...fixture.logs[0]!,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:'0x3333333333333333333333333333333333333333',to:historyWallet}})};
 assert.throws(()=>canonicalHistoryFill({...fixture,logs:[unrelated,...fixture.logs.slice(1)]}),/Unrelated/);
});
