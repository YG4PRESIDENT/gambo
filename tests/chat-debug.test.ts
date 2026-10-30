import {test} from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {verifyFlowSignature,FlowMessagingAdapter,flowReceiptMessage} from '../src/lib/server/messaging/flow';
import {normalizeChatTake} from '../src/lib/server/messaging/runtime';
import {copilotTake} from '../src/lib/server/sandbox/copilot';
import {migrationManifest} from '../tools/lib/migrations.mjs';
import {newSandboxAccount} from '@gambo/core/sandbox';
import {slipSvg} from '../src/lib/server/messaging/slip-image';
import {visualSlipSchema} from '@gambo/core/chat';
test('Flow verifies exact raw-body t.timestamp HMAC, bounded rotation, freshness and changed bodies without a bearer/cookie downgrade',()=>{
 const now=Date.now(),t=String(Math.floor(now/1000)),secret='whsec_EXPLICIT_FIXTURE_NOT_PROVIDER_ACCESS_123456789',raw=Buffer.from('{"type":"message.received","text":"@Gambo"}'),sig=createHmac('sha256',secret).update(`t.${t}.`).update(raw).digest('hex');
 assert.equal(verifyFlowSignature(raw,`t=${t},v1=${sig}`,secret,now),true);assert.equal(verifyFlowSignature(raw,`t=${t},v1=${'0'.repeat(64)},v1=${sig}`,secret,now),true);
 for(const header of[null,`t=${t},t=${t},v1=${sig}`,`t=${t},v1=wrong`,`t=${Number(t)-301},v1=${sig}`])assert.equal(verifyFlowSignature(raw,header,secret,now),false);
 assert.equal(verifyFlowSignature(Buffer.from('{}'),`t=${t},v1=${sig}`,secret,now),false);assert.equal(verifyFlowSignature(raw,`t=${t},v1=${sig}`,undefined,now),false);
});
test('Flow adapter uses the actual REST path/body/key and single original send; unsupported confetti is never sent to WhatsApp/Telegram',async()=>{
 const calls:Request[]=[];const transport:typeof fetch=async(input,init)=>{calls.push(new Request(input,init));return Response.json({id:'msg_fixture'});};const adapter=new FlowMessagingAdapter('fk_test_EXPLICIT_FIXTURE',transport);
 assert.equal(await adapter.send('conv_fixture',flowReceiptMessage('imessage','Independent lock-in',true),'fixture-original'),'msg_fixture');assert.equal(calls.length,1);assert.equal(calls[0]!.url,'https://api.flow.engineer/v0/conversations/conv_fixture/effect');assert.equal(calls[0]!.redirect,'error');assert.equal(calls[0]!.headers.get('Idempotency-Key'),'fixture-original');assert.equal(calls[0]!.headers.get('Flow-Version'),'2026-11-01');assert.deepEqual(await calls[0]!.json(),{text:'Independent lock-in',effect:'confetti'});
 for(const channel of['telegram','whatsapp']as const)assert.equal(flowReceiptMessage(channel,'🎉 Independent lock-in',true).kind,'basic');
 let attempts=0;await assert.rejects(new FlowMessagingAdapter('fixture',async()=>{attempts++;throw Error('Lost provider acknowledgement');}).send('conv_fixture',{kind:'typing',body:{}},'fixture-unknown'));assert.equal(attempts,1);
});
test('group takes preserve exact amounts/statistics, ask on ambiguous TDs, and SVG escapes content without inventing a live Combo return',async()=>{
 const text=normalizeChatTake('@Gambo Lakers ML + LeBron 25+ pts for $20');const result=await copilotTake(text,'practice');assert.equal(result.questions.length,0);assert.equal(result.selections.length,2);assert.equal(result.mentionedAmount,'20');assert.equal((await copilotTake(normalizeChatTake('@Gambo Lakers ML+LeBron 25+ pts for $20'),'practice')).selections.length,2);
 const ambiguous=await copilotTake(normalizeChatTake('@Gambo Broncos win + Nix 2+ TDs for $25'),'practice');assert.ok(ambiguous.questions.some((q)=>/passing/i.test(q)));
 const input={text,mode:'combo',budgetUnits:'20000000',legs:result.selections.map((s)=>s.leg)};const slip=visualSlipSchema.parse({id:crypto.randomUUID(),roomId:null,realm:'live',input,legs:[{label:'<script>unsafe & text</script>',pricePpm:'450001'}],stakeUnits:'20000000',payoutUnits:null,pricingSource:'indicative-public',questions:[],benchmark:'Rules differ',authorization:'none'});const svg=slipSvg(slip);assert.ok(svg.includes('&lt;script&gt;'));assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('45.0001¢'));assert.ok(svg.includes('Fresh personal quote required'));
});
test('actual SQL persists chat dedupe/once-only send claims, blocks unsupported group tapbacks, journals Fuel, and emits receipts independently per opted-in channel',async()=>{
 const db=new PGlite();try{await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');for(const m of await migrationManifest())await db.exec(m.sql);await db.exec(await readFile('tools/sandbox-schema.sql','utf8'));await db.exec(await readFile('tools/sandbox-debug-schema.sql','utf8'));
 assert.equal((await db.query<{v:number}>('select gambo_chat_collect_receipts() v')).rows[0]!.v,0);
 const conversation={id:crypto.randomUUID(),externalKey:'app_fixture:conv_fixture',channel:'imessage',providerConversation:'conv_fixture',deliveryMode:'local',conversationType:'group'},event={key:'app_fixture:evt_fixture',fingerprint:'a'.repeat(64),text:'@Gambo Broncos win for $25',messageId:'msg_fixture'};
 const accept=async(value=event)=>(await db.query<{v:boolean}>('select gambo_chat_accept($1::jsonb,$2::jsonb) v',[JSON.stringify(conversation),JSON.stringify(value)])).rows[0]!.v;
 assert.equal(await accept(),true);assert.equal(await accept(),false);await assert.rejects(accept({...event,fingerprint:'b'.repeat(64)}),/changed/);
 const unsupported=await db.query<{state:string}>("select state from gambo_chat_messages where kind in ('typing','reaction')");assert.ok(unsupported.rows.every((r)=>r.state==='failed'));
 const direct=crypto.randomUUID();await db.query("insert into gambo_chat_messages(id,conversation_id,dedupe_key,direction,kind,payload,state)values($1,$2,'once','out','basic','{}','queued')",[direct,conversation.id]);assert.equal((await db.query<{v:boolean}>('select gambo_chat_claim_send($1) v',[direct])).rows[0]!.v,true);assert.equal((await db.query<{v:boolean}>('select gambo_chat_claim_send($1) v',[direct])).rows[0]!.v,false);
 const owner='0x1111111111111111111111111111111111111111',other='0x2222222222222222222222222222222222222222',room=crypto.randomUUID(),op=crypto.randomUUID();
 for(const o of[owner,other])await db.query('insert into gambo_sandbox_accounts(owner_eoa,payload)values($1,$2::jsonb)',[o,JSON.stringify(newSandboxAccount(o))]);
 await db.query("insert into gambo_sandbox_operations(owner_eoa,id,fingerprint,result)values($1,$2,'fixture',$3::jsonb)",[owner,op,JSON.stringify({realm:'sandbox',id:op,kind:'fuel_topup',amountUnits:'4990000',resultUnits:'0',fuelCredits:20})]);
 const ledger=(await db.query<{postings:{asset:string;delta:string}[]}>('select postings from gambo_sandbox_ledger_entries where id=$1',[op])).rows[0]!.postings;assert.equal(ledger.find((p)=>p.asset==='gambo:sandbox:fuel'&&p.delta==='20')?.delta,'20');assert.equal((await db.query<{v:boolean}>('select gambo_balanced_postings($1::jsonb) v',[JSON.stringify(ledger)])).rows[0]!.v,true);await assert.rejects(db.query("update gambo_sandbox_ledger_entries set kind='changed'"),/immutable/);
 await db.query("insert into gambo_sandbox_rooms(id,creator_eoa,title,draft)values($1,$2,'Multi-channel fixture','{}')",[room,owner]);
 const ids=[];for(const channel of['imessage','whatsapp','telegram']){const id=crypto.randomUUID();ids.push(id);await db.query("insert into gambo_chat_conversations(id,external_key,channel,realm,delivery_mode,owner_scope)values($1,$2,$3,'sandbox','local',$4)",[id,'local:'+id,channel,owner]);await db.query("insert into gambo_chat_links values($1,$2,'sandbox',$3,true)",[id,room,owner]);}
 for(const [o,n]of[[owner,'Owner'],[other,'Other']])await db.query("insert into gambo_sandbox_room_events(room_id,owner_eoa,kind,revision,body)values($1,$2,'buy',1,$3::jsonb)",[room,o,JSON.stringify({displayName:n,stakeUnits:'25000000',payoutUnits:'30000000'})]);
 const announcements=(await db.query<{payload:{text:string;receiptKind:string};state:string}>("select payload,state from gambo_chat_messages where kind='receipt'")).rows;assert.equal(announcements.length,3);assert.ok(announcements.every((a)=>a.payload.text.includes('Owner')&&!a.payload.text.includes('Other')&&a.payload.receiptKind==='buy'&&a.state==='simulated'));
 await db.exec('set role anon');await assert.rejects(db.query('select * from gambo_chat_messages'),/permission denied/);await assert.rejects(db.query('select * from gambo_sandbox_ledger_entries'),/permission denied/);
 }finally{await db.close();}
});
