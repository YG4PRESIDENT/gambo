import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encodeEventTopics, encodeAbiParameters, erc20Abi, erc1155Abi } from 'viem';
import type { SupabaseClient } from '@supabase/supabase-js';
import { transferErc20 } from '@polymarket/client/actions';
import { createPublicClient } from '@polymarket/client';
import { positionRedeemedAbi } from '../src/lib/server/accounting/history-redemptions';
import { ownedPositionSchema } from '@gambo/core/portfolio';
import { createDraft, legKey } from '@gambo/core/bets';
import { requestWalletActionSignature, type WalletActionChallenge } from '@gambo/core/wallet-actions';
import { deriveDepositWalletCandidates } from '../src/lib/server/accounts/sdk-setup';
import { walletSetupRequirements } from '../src/lib/server/accounts/wallet';
import { createSDKSession } from '../src/lib/server/trading/sdk-signing';
import { inspectSDKCollateralReturn, prepareSDKMoneyOut, readSDKMoneyInventory, readSDKMoneyOutStatus, walletActionDigest,
  walletSubmissionEnvelope, verifySDKMoneyOutSignature, submitSDKMoneyOut } from '../src/lib/server/withdrawals/sdk';
import { walletActionRecord, type walletActionStore } from '../src/lib/server/withdrawals/journal';
import { createRuntimeWalletActions, type MoneyOutPolicyAdapter } from '../src/lib/server/withdrawals/runtime';
import { verifyWalletActionLogs, redemptionPayoutUnits } from '../src/lib/server/withdrawals/receipt';

// Actual official SDK HTTP/schema/typed-data generation, ephemeral EOA crypto and
// embedded Postgres. Provider deployment/account/status/receipt facts are EXPLICIT
// test doubles, not live account, eligibility, sponsorship or fill acceptance.
async function venue() {
  const signer = privateKeyToAccount(generatePrivateKey());
  const wallet = { id: crypto.randomUUID(), ownerId: crypto.randomUUID(), ownerEoa: signer.address,
    depositWallet: deriveDepositWalletCandidates(signer.address).candidates.beacon, ciphertext: 'fixture-credentials-only' };
  const credentials = { key: crypto.randomUUID(), secret: Buffer.from('fixture-api-secret').toString('base64'), passphrase: 'fixture-only' };
  const builder = { key: crypto.randomUUID(), secret: Buffer.from('fixture-builder-secret').toString('base64'), passphrase: 'fixture-only' };
  const providerRef = crypto.randomUUID(), hash = `0x${'a'.repeat(64)}`;
  const requests: Request[] = [], posts: unknown[] = [];
  let lost = false, deployed = true, confirmed = false;
  const positionId = BigInt(`0x03${'12'.repeat(16)}${'0'.repeat(28)}00`).toString();
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url); requests.push(request);
    const reply = (json: unknown) => Response.json(json);
    if (url.pathname === '/auth/api-keys') return reply({ apiKeys: [credentials.key] });
    if (url.pathname === '/deployed') {
      assert.equal(url.searchParams.get('address')?.toLowerCase(), wallet.depositWallet.toLowerCase());
      assert.equal(url.searchParams.get('type'), 'WALLET'); return reply({ deployed });
    }
    if (url.pathname === '/v1/account/transactions/params') {
      assert.equal(url.searchParams.get('type'), 'WALLET');
      assert.equal(url.searchParams.get('address')?.toLowerCase(), signer.address.toLowerCase());
      return reply({ address: walletSetupRequirements().derivation.depositWalletFactory, nonce: '7' });
    }
    if (url.pathname === '/submit') {
      assert.ok(request.headers.get('POLY_BUILDER_SIGNATURE'));
      posts.push(await request.clone().json());
      if (lost) throw new TypeError('Fixture transport dropped the acknowledgement');
      return reply({ state: 'STATE_NEW', transactionID: providerRef, transactionHash: null });
    }
    if (url.pathname === `/v1/account/transactions/${providerRef}`) return reply({ state: confirmed ? 'STATE_CONFIRMED' : 'STATE_NEW',
      transaction_id: providerRef, transaction_hash: confirmed ? hash : '', error_msg: null });
    if (url.pathname === '/data/orders') return reply({ data: [], next_cursor: 'LTE=', limit: 100, count: 0 });
    if (url.pathname === '/v2/positions' || url.pathname === '/v2/positions/combos') {
      assert.equal(url.searchParams.get('user')?.toLowerCase(), wallet.depositWallet.toLowerCase());
      return reply({ data: [], pagination: { limit: 100, offset: 0, next_cursor: null, has_more: false } });
    }
    if (url.pathname === '/v1/collateral-return/plan') return reply({ plan_hash: `0x${'b'.repeat(64)}`, chain_id: 137,
      wallet: wallet.depositWallet, block_number: '123', starting_pusd: '1', net_pusd_out: '2', final_pusd: '3',
      operations: [{ kind: 'redeem', position_id: positionId, condition_index: 0, amount: '2' }], operation_count: 1,
      truncated: true, estimated_cost: 1, required_pusd_input: '0', required_positions: [{ position_id: positionId, amount: '2' }],
      position_summary: { consumed: [{ position_id: positionId, amount: '2' }], created: [] }, candidate_position_ids: [positionId],
      router_call: { to: walletSetupRequirements().contracts.router, data: '0x1234' } });
    if (request.method === 'POST') {
      const body = await request.clone().json();
      if (body.method === 'eth_call') return reply({ jsonrpc: '2.0', id: body.id, result: `0x${(30000000n).toString(16).padStart(64, '0')}` });
    }
    throw new Error(`Unexpected fixture SDK path: ${request.method} ${url.pathname}`);
  };
  const session = (body?: string) => createSDKSession(signer.address, wallet.depositWallet, credentials, builder, { fetch: transport, walletSubmissionBody: body });
  return { signer, wallet, session, transport, requests, posts, providerRef, hash, positionId,
    drop: () => { lost = true; }, undeploy: () => { deployed = false; }, confirm: () => { confirmed = true; } };
}
async function transfer(v: Awaited<ReturnType<typeof venue>>, amount = '30000001') {
  return prepareSDKMoneyOut({ client: (await v.session()).client, wallet: v.wallet, id: crypto.randomUUID(), sponsorshipApprovalId: 'EXPLICIT-TEST-PROVIDER-APPROVAL-NOT-LIVE', terms: {
    kind: 'transfer_collateral_to_owner', asset: walletSetupRequirements().contracts.collateralToken, recipient: v.wallet.ownerEoa, amountUnits: amount } });
}

test('SDK prepares owner WALLET batch without writes; portable v4 signature and original envelope match the official transfer SDK', async () => {
  const v = await venue(), now = Date.now(), clock = mock.method(Date, 'now', () => now);
  try {
    const challenge = await transfer(v);
    assert.equal(v.posts.length, 0);
    assert.equal(challenge.typedData.primaryType, 'Batch'); assert.equal(challenge.review.nonce, '7');
    const signature = await requestWalletActionSignature(challenge, challenge.review, v.signer.address,
      async ({ method, params }) => { assert.equal(method, 'eth_signTypedData_v4'); return v.signer.signTypedData(JSON.parse(params[1])); });
    assert.equal(await verifySDKMoneyOutSignature(challenge, signature), true);
    const body = JSON.stringify(walletSubmissionEnvelope(challenge, signature));
    await submitSDKMoneyOut((await v.session(body)).client, challenge, signature);
    assert.equal(v.posts.length, 1);
    const actual = v.posts[0];
    // Exercise the official high-level SDK with the same fixed signing time/nonce
    // only as a PARITY TEST. Production never invokes its automatic re-sign loop.
    const sdk = (await v.session(body)).client as unknown as { signer: { signTypedData: () => Promise<string> } };
    sdk.signer.signTypedData = async () => signature;
    await transferErc20(sdk as never, { amount: 30000001n, recipientAddress: v.wallet.ownerEoa,
      tokenAddress: walletSetupRequirements().contracts.collateralToken, metadata: `Gambo transfer_collateral_to_owner ${challenge.review.id}` });
    assert.deepEqual(v.posts[1], actual);
    const attempts = v.posts.length;
    await assert.rejects(submitSDKMoneyOut((await v.session()).client, challenge, signature));
    assert.equal(v.posts.length, attempts, 'prepare-only sessions cannot post a wallet action');
  } finally { clock.mock.restore(); }
});

test('wallet signing rejects changed nonce, deadline, receiver, amount, owner and a trade payload before RPC', async () => {
  const v = await venue(), challenge = await transfer(v);
  let calls = 0;
  const rpc = async () => { calls++; return '0x'; };
  for (const raw of [
    { ...challenge, typedData: { ...challenge.typedData, message: { ...challenge.typedData.message, nonce: '8' } } },
    { ...challenge, typedData: { ...challenge.typedData, message: { ...challenge.typedData.message, deadline: String(BigInt(challenge.review.deadline) + 1n) } } },
    { ...challenge, review: { ...challenge.review, terms: { ...challenge.review.terms, recipient: `0x${'4'.repeat(40)}` } } },
    { ...challenge, review: { ...challenge.review, terms: { ...challenge.review.terms, amountUnits: '1' } } },
    { ...challenge, typedData: { ...challenge.typedData, primaryType: 'TypedDataSign' } },
  ]) await assert.rejects(requestWalletActionSignature(raw, challenge.review, v.signer.address, rpc));
  await assert.rejects(requestWalletActionSignature(challenge, challenge.review, `0x${'5'.repeat(40)}`, rpc));
  assert.equal(calls, 0);
  v.undeploy(); await assert.rejects(transfer(v), /cannot provision|cannot.*deploy|not deployed|CLIENT_SIGNATURE|only.*claimed/i);
  assert.equal(v.posts.length, 0);
});

test('SDK redemption binds the exact owned position/units; collateral-return preview discloses impacts and cannot auto-execute truncated plans', async () => {
  const v = await venue(), observedAt = new Date().toISOString();
  const position = ownedPositionSchema.parse({ key: `combo:${v.positionId}`, ownerId: v.wallet.ownerId, walletId: v.wallet.id,
    depositWallet: v.wallet.depositWallet, asset: { kind: 'combo', positionId: v.positionId }, label: 'Explicit resolved fixture position',
    mode: 'combo', draftRevisionId: null, ownedUnits: '30000000', reservedUnits: '0', availableUnits: '30000000',
    costBasisUnits: null, costBasisMethod: 'unknown', indicativeValueUnits: null, observedAt,
    resolution: { state: 'resolved', sourceRef: 'fixture-resolution-proof', observedAt } });
  const sdk = await v.session();
  const challenge = await prepareSDKMoneyOut({ client: sdk.client, wallet: v.wallet, id: crypto.randomUUID(), sponsorshipApprovalId: 'EXPLICIT-TEST-PROVIDER-APPROVAL-NOT-LIVE', positions: [position], terms: {
    kind: 'redeem_positions', target: { kind: 'combo', positionId: v.positionId }, positionKeys: [position.key],
    balances: [{ positionKey: position.key, units: '30000000' }], balanceObservedAt: observedAt } });
  assert.equal(challenge.review.calls.length, 1); assert.equal(v.posts.length, 0);
  const burnTopics=encodeEventTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:walletSetupRequirements().contracts.router,from:v.wallet.depositWallet,to:`0x${'0'.repeat(40)}`}})
    .map((value)=>{if(typeof value!=='string')throw new Error('Exact burn topic required');return value;});
  const burn={address:walletSetupRequirements().contracts.positionManager,topics:burnTopics,
    data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(v.positionId),30000000n]),logIndex:0};
  assert.throws(()=>verifyWalletActionLogs(challenge,[burn]),/Unreviewed redemption position movement/,'a legacy direct burn is not V2 module payout evidence');
  const c=walletSetupRequirements().contracts,module='0x30000034706C7d8e12009DAB006Be20000c031A8' as const;
  const topicStrings=(values:ReturnType<typeof encodeEventTopics>)=>values.map(value=>{if(typeof value!=='string')throw new Error('Exact event topic required');return value;});
  const movement=(from:`0x${string}`,to:`0x${string}`,logIndex:number)=>({...burn,topics:topicStrings(encodeEventTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:c.router,from,to}})),logIndex});
  const moved=movement(v.wallet.depositWallet,module,0),moduleBurn=movement(module,`0x${'0'.repeat(40)}`,1);
  const payoutTopics=(from:`0x${string}`)=>topicStrings(encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from,to:v.wallet.depositWallet}}));
  const payout={address:c.collateralToken,topics:payoutTopics(`0x${'0'.repeat(40)}`),data:encodeAbiParameters([{type:'uint256'}],[1234567n]),logIndex:2};
  const attribution={address:module,topics:topicStrings(encodeEventTopics({abi:positionRedeemedAbi,eventName:'PositionRedeemed',args:{initiator:c.router,positionId:BigInt(v.positionId),recipient:v.wallet.depositWallet}})),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[30000000n,1234567n]),logIndex:3};
  const evidence=[moved,moduleBurn,payout,attribution];assert.doesNotThrow(()=>verifyWalletActionLogs(challenge,evidence));
  assert.equal(redemptionPayoutUnits(challenge,evidence),1234567n);
  assert.equal(redemptionPayoutUnits(challenge,[...evidence,{...payout,topics:payoutTopics(v.wallet.ownerEoa),logIndex:4}]),1234567n,'unrelated cash is never allocated as a position payout');
  assert.throws(()=>verifyWalletActionLogs(challenge,[...evidence,{...burn,address:c.conditionalTokens,logIndex:4}]),/Unreviewed legacy/);
  assert.throws(()=>verifyWalletActionLogs(challenge,evidence.map(l=>l.logIndex===0?{...moved,data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[BigInt(v.positionId),30000001n])}:l)),/missing/);
  await assert.rejects(prepareSDKMoneyOut({ client: sdk.client, wallet: v.wallet, id: crypto.randomUUID(), sponsorshipApprovalId: 'EXPLICIT-TEST-PROVIDER-APPROVAL-NOT-LIVE', positions: [{ ...position, ownedUnits: '29999999' }], terms: challenge.review.terms }), /balances changed/);
  const plan = await inspectSDKCollateralReturn(sdk.client, v.wallet);
  assert.equal(plan.netReturnUnits, '2000000'); assert.equal(plan.truncated, true); assert.equal(plan.signingAvailable, false);
  assert.equal(plan.consumed[0]!.positionId, v.positionId); assert.equal(v.posts.length, 0);
  const inventory = await readSDKMoneyInventory(v.wallet, v.transport);
  assert.equal(inventory.authority, 'indicative_only');
  assert.ok(v.requests.some((request) => new URL(request.url).pathname === '/v2/positions'));
  assert.ok(v.requests.some((request) => new URL(request.url).pathname === '/v2/positions/combos'));
});

function sqlStore(db: PGlite): ReturnType<typeof walletActionStore> {
  const record = async (sql: string, params: unknown[]) => {
    const rows = await db.query<Record<string, unknown>>(sql, params);return rows.rows[0] ? walletActionRecord(rows.rows[0]) : null;
  };
  return {
    get: (owner, id) => record('select * from public.gambo_wallet_actions where owner_id=$1 and id=$2', [owner, id]),
    find: (owner, key) => record('select * from public.gambo_wallet_actions where owner_id=$1 and idempotency_key=$2', [owner, key]),
    async put(key, request, challenge) {
      const r = await db.query<{ value: unknown }>('select public.gambo_store_wallet_action($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) as value',
        [challenge.review.id,challenge.review.ownerId,challenge.review.walletId,key,JSON.stringify(request),JSON.stringify(challenge),walletActionDigest(challenge)]);
      return walletActionRecord(r.rows[0]!.value);
    },
    async claim(owner, id) { return (await db.query<{ value: boolean }>('select public.gambo_claim_wallet_action($1,$2) as value', [id,owner])).rows[0]!.value; },
    async revoke(owner, id) { return (await db.query<{ value: boolean }>('select public.gambo_revoke_wallet_action($1,$2) as value', [id,owner])).rows[0]!.value; },
    async finish(owner,id,state,ref,hash,receipt=null,evidence=null) { await db.query('select public.gambo_finish_wallet_action_accounted($1,$2,$3,$4,$5,$6,$7::jsonb)', [id,owner,state,ref,hash,receipt,evidence===null?null:JSON.stringify(evidence)]); },
  };
}
test('real SDK + PostgreSQL wallet-action journal broadcasts once, preserves unknown identity, arbitrates revoke/claim and never credits a balance', async () => {
  const v = await venue(), db = new PGlite();
  const actor = { id: v.wallet.ownerId, did: 'did:privy:money-out-fixture' };
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    const dir = new URL('../supabase/migrations/', import.meta.url);
    for (const name of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(name, dir), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)', [actor.id,actor.did]);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')", [v.wallet.id,actor.id,v.wallet.ownerEoa.toLowerCase(),v.wallet.depositWallet.toLowerCase()]);
    const link = crypto.randomUUID();
    await db.query("insert into public.gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at) values($1,$2,$3,$4,'{}','linked',clock_timestamp()+interval '5 minutes')", [link,actor.id,v.wallet.ownerEoa.toLowerCase(),crypto.randomUUID()]);
    await db.query('insert into public.gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id) values($1,$2,$3)', [actor.id,v.wallet.ownerEoa.toLowerCase(),link]);
    await db.exec('set role service_role');
    const store = sqlStore(db), policy: MoneyOutPolicyAdapter = { async assess({ action }) { const now = Date.now(); return {
      evidence: { ownerId: actor.id, action, decision: 'allow', checkedAt: now, expiresAt: now+60000, source: 'server-policy-adapter' },
      sponsorshipApprovalId: 'EXPLICIT-TEST-PROVIDER-APPROVAL-NOT-LIVE', minimumConfirmations: 128 }; } };
    const request = new Request('http://localhost/api/v1/wallet/actions');
    const api = createRuntimeWalletActions(request, { actor, db: {} as SupabaseClient }, { store, wallet: async () => v.wallet,
      policy, session: async (_wallet, body) => v.session(body), receipt: async () => 'fixture-independent-receipt',
      status: (ref) => readSDKMoneyOutStatus(createPublicClient({ fetch: v.transport }), ref) });
    const key = crypto.randomUUID(), input = { action: 'prepare', kind: 'transfer_collateral_to_owner', amountUnits: '1000000', idempotencyKey: key };
    const first = await api.act(input) as { id: string; challenge: WalletActionChallenge };
    const canceled=await transfer(v,'9000000');
    await store.put(crypto.randomUUID(),{},canceled);assert.equal(await store.revoke(actor.id,canceled.review.id),true);
    const replacement={...canceled,review:{...canceled.review,id:crypto.randomUUID()}};
    await store.put(crypto.randomUUID(),{},replacement);
    assert.equal(await store.claim(actor.id,replacement.review.id),false,'A revoked old signature digest cannot authorize a replacement operation');
    assert.equal((await api.act(input) as { id: string }).id, first.id);
    await assert.rejects(api.act({ ...input, amountUnits: '2' }), /different original/);
    const signature = await requestWalletActionSignature(first.challenge, first.challenge.review, v.signer.address,
      async ({ params }) => v.signer.signTypedData(JSON.parse(params[1])));
    const body = { action: 'execute', operationId: first.id, signature };
    await Promise.all([api.act(body),api.act(body)]);
    assert.equal(v.posts.length, 1);
    assert.equal((await api.read(first.id)).state, 'submitted'); assert.equal((await api.read(first.id)).balanceCredited, false);
    await api.act(body); assert.equal(v.posts.length, 1);
    // A provider acknowledgement/confirmation alone is not confirmation of funds.
    v.confirm();
    const noReceipt = createRuntimeWalletActions(request,{actor,db:{} as SupabaseClient},{store,wallet:async()=> { throw new Error('Reconciliation must not require current wallet readiness'); },policy,
      session: async () => { throw new Error('Reconciliation must not reinitialize a signer or credentials'); }, receipt: async () => null,
      status: (ref) => readSDKMoneyOutStatus(createPublicClient({ fetch: v.transport }), ref) });
    assert.equal((await noReceipt.act({ action: 'reconcile', operationId: first.id }) as { state: string }).state, 'submitted');
    const reconciled = await Promise.all([api.act({action:'reconcile',operationId:first.id}),api.act({action:'reconcile',operationId:first.id})]);
    assert.ok(reconciled.every((result) => (result as {state:string}).state==='confirmed'));
    // SQL-only BUY intent fixtures; never venue orders or signing authorities.
    const draft = createDraft({text:'Explicit SQL lock fixture',mode:'single',budgetUnits:'1000000',legs:[{eventId:'1',marketId:'2',outcomeIndex:0}]},actor.id);
    await db.query('select public.gambo_append_draft_revision($1,$2,0,$3,$4::jsonb)',[actor.id,draft.draftId,draft.id,JSON.stringify(draft.input)]);
    async function buyChallenge() {
      const id=crypto.randomUUID(), quoteId=crypto.randomUUID(), expiry=new Date(Date.now()+120000).toISOString();
      const cost={principalUnits:'1000000',platformFeeUnits:'0',builderFeeUnits:'0',totalDebitUnits:'1000000'};
      const quote={id:quoteId,ownerId:actor.id,walletId:v.wallet.id,draftRevisionId:draft.id,mode:'single',issuedAt:new Date().toISOString(),expiresAt:expiry,builderCode:`0x${'a'.repeat(64)}`,legKeys:draft.input.legs.map(legKey),cost};
      const execution={id:quoteId,ownerId:actor.id,walletId:v.wallet.id,draftRevisionId:draft.id,mode:'single',labels:['SQL fixture only'],budgetUnits:'1000000',...cost,expiresAt:expiry,plan:{route:'clob',kind:'market',request:{}}};
      await db.query('select public.gambo_persist_buy_quote($1::jsonb,$2::jsonb,$3)',[JSON.stringify(quote),JSON.stringify([execution]),draft.draftId]);
      await db.query('insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values($1,$2,$3,$4,$5::jsonb,$6)',[id,quoteId,actor.id,v.wallet.id,'{"fixture":true}',expiry]);
      return id;
    }
    const buyA=await buyChallenge(),buyB=await buyChallenge();
    const claimBuy=async(id:string)=>(await db.query<{value:boolean}>('select public.gambo_claim_signature($1,$2) as value',[id,actor.id])).rows[0]!.value;
    assert.equal(await claimBuy(buyA),true);
    const second = await api.act({ ...input, idempotencyKey: crypto.randomUUID(), amountUnits: '2000000' }) as typeof first;
    assert.equal(await store.claim(actor.id,second.id),false,'A pending BUY blocks a wallet debit');
    // Explicit authoritative-observer fixture, NOT an HTTP timeout classification.
    await db.query('select public.gambo_finish_signature($1,$2,$3,$4::jsonb)',[buyA,actor.id,'failed','{"fills":[]}']);
    const secondSig = await requestWalletActionSignature(second.challenge,second.challenge.review,v.signer.address,
      async({params})=>v.signer.signTypedData(JSON.parse(params[1])));
    v.drop(); await api.act({ action:'execute',operationId:second.id,signature:secondSig });
    assert.equal((await api.read(second.id)).state, 'unknown'); const attempts=v.posts.length;
    assert.equal(await claimBuy(buyB),false,'An unknown wallet debit blocks a BUY, including a different quote');
    await api.act({ action:'execute',operationId:second.id,signature:secondSig });assert.equal(v.posts.length,attempts);
    await assert.rejects(api.act({ action:'revoke',operationId:second.id,confirmRevokeUnused:true }), /already exist/);
    const third = await api.act({ ...input, idempotencyKey: crypto.randomUUID(), amountUnits:'3000000' }) as typeof first;
    assert.equal(await store.claim(actor.id,third.id),false,'Unknown original action blocks another wallet debit');
    const outcomes=await Promise.all([store.claim(actor.id,third.id),store.revoke(actor.id,third.id)]);
    assert.deepEqual(outcomes,[false,true]);
    await assert.rejects(db.query('update public.gambo_wallet_actions set payload=$1 where id=$2', ['{}',first.id]), /immutable/);
    await assert.rejects(db.query("update public.gambo_wallet_actions set state='awaiting_signature' where id=$1",[second.id]), /transition/);
    const missingPolicy = createRuntimeWalletActions(request,{actor,db:{} as SupabaseClient},{store,wallet:async()=>v.wallet});
    await assert.rejects(missingPolicy.act({ ...input, idempotencyKey:crypto.randomUUID() }),/verified policy/);
    for(const role of ['anon','authenticated']) {
      await db.exec(`reset role;set role ${role}`);
      await assert.rejects(db.query('select * from public.gambo_wallet_actions'),/permission denied/);
      await assert.rejects(db.query('select public.gambo_claim_wallet_action($1,$2)',[third.id,actor.id]),/permission denied/);
    }
  } finally { await db.close(); }
});

test('independent collateral receipt validation rejects wrong recipient, extra debit and duplicated events', async () => {
  const topics = (from: `0x${string}`, to: `0x${string}`) => encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } })
    .map((value) => { if (typeof value !== 'string') throw new Error('Exact receipt topic required.'); return value; });
  const v = await venue(), challenge = await transfer(v,'1000000');
  const log = { address:walletSetupRequirements().contracts.collateralToken,
    topics:topics(v.wallet.depositWallet,v.wallet.ownerEoa),
    data:encodeAbiParameters([{type:'uint256'}],[1000000n]),logIndex:0 };
  assert.doesNotThrow(()=>verifyWalletActionLogs(challenge,[log]));
  assert.throws(()=>verifyWalletActionLogs(challenge,[log,{...log,logIndex:1}]),/unconfirmed/);
  assert.throws(()=>verifyWalletActionLogs(challenge,[log,log]),/Duplicate/);
  assert.throws(()=>verifyWalletActionLogs(challenge,[{...log,topics:topics(v.wallet.depositWallet,`0x${'4'.repeat(40)}`)}]),/Unreviewed/);
});
