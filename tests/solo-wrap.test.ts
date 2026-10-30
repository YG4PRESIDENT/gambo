import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { decodeFunctionData, encodeFunctionResult, encodeEventTopics, encodeAbiParameters, erc20Abi, parseAbi } from 'viem';
import { collateralWrapCalls, collateralWrapTermsSchema, COLLATERAL_ONRAMP, POLYGON_NATIVE_USDC, requestWalletActionSignature,
  validateWalletActionChallenge, type WalletActionChallenge, type CollateralWrapTerms } from '@gambo/core/wallet-actions';
import { POLYGON_COLLATERAL, POLYGON_USDCE } from '@gambo/core/collateral-offramp';
import { deriveDepositWalletCandidates } from '../src/lib/server/accounts/sdk-setup';
import { walletSetupRequirements } from '../src/lib/server/accounts/wallet';
import { createSDKSession } from '../src/lib/server/trading/sdk-signing';
import { walletActionDigest, walletSubmissionEnvelope, refreshSDKConversionBalance } from '../src/lib/server/withdrawals/sdk';
import { walletActionRecord, type walletActionStore } from '../src/lib/server/withdrawals/journal';
import { createRuntimeWalletActions, type MoneyOutPolicyAdapter } from '../src/lib/server/withdrawals/runtime';
import { verifyWalletActionLogs, type WalletReceiptAccounting } from '../src/lib/server/withdrawals/receipt';
import { readVerifiedCollateralWrap } from '../src/lib/server/funding/wrap';

const other = `0x${'9'.repeat(40)}` as const;
const implementation = '0xCe84E053301A82937F90ee2C2c1889cAb1db25dE';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const word = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}`;
const configAbi = parseAbi(['function COLLATERAL_TOKEN() view returns (address)', 'function USDCE() view returns (address)',
  'function USDC() view returns (address)', 'function VAULT() view returns (address)', 'function rolesOf(address) view returns (uint256)',
  'function paused(address) view returns (bool)', 'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)', 'function decimals() view returns (uint8)']);

// Only recorded transport; no real chain/provider calls or customer acceptance.
test('both pinned source getters/configurations: recorded RPC, independent addresses, wrong getter/paused/code/proxy/role/decimals/balance/allowance/reorg rejection', async () => {
  const now = Math.floor(Date.now() / 1000) * 1000;
  for (const source of [POLYGON_USDCE, POLYGON_NATIVE_USDC]) {
    let fault = '', blockReads = 0;
    const calls: { method: string; to?: string; fn?: string }[] = [];
    const transport: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const body = await request.json() as { id: number; method: string; params: unknown[] };
      const { method, params } = body;
      calls.push({ method });
      let result: unknown;
      if (method === 'eth_chainId') result = fault === 'chain' ? '0x1' : '0x89';
      else if (method === 'eth_getBlockByNumber') {
        blockReads++;
        result = { number: '0x7b', hash: `0x${(fault === 'reorg' && blockReads > 1 ? 'f' : 'e').repeat(64)}`,
          parentHash: `0x${'d'.repeat(64)}`, timestamp: `0x${(BigInt(now / 1000) - (fault === 'stale' ? 60n : 0n)).toString(16)}`, transactions: [] };
      } else if (method === 'eth_getStorageAt') {
        assert.ok(same(String(params[0]), POLYGON_COLLATERAL));
        result = `0x${'0'.repeat(24)}${(fault === 'proxy' ? other : implementation).slice(2)}`;
      } else if (method === 'eth_getCode') {
        calls.at(-1)!.to = String(params[0]);
        result = fault === 'code' && same(String(params[0]), source) ? '0x' : '0x60016000';
      } else if (method === 'eth_call') {
        const call = params[0] as { to: string; data: `0x${string}` };
        const decoded = decodeFunctionData({ abi: configAbi, data: call.data });
        calls.at(-1)!.to = call.to; calls.at(-1)!.fn = decoded.functionName;
        const fn = decoded.functionName;
        let value: unknown;
        if (fn === 'USDC' || fn === 'USDCE') {
          assert.equal(fn, source === POLYGON_NATIVE_USDC ? 'USDC' : 'USDCE');
          assert.ok(same(call.to, POLYGON_COLLATERAL));
          value = fault === 'getter' ? (source === POLYGON_USDCE ? POLYGON_NATIVE_USDC : POLYGON_USDCE) : source;
        } else if (fn === 'COLLATERAL_TOKEN') value = fault === 'collateral' ? other : POLYGON_COLLATERAL;
        else if (fn === 'VAULT') value = fault === 'vault' ? `0x${'0'.repeat(40)}` : other;
        else if (fn === 'rolesOf') value = fault === 'role' ? 0n : 2n;
        else if (fn === 'paused') { assert.ok(same(String(decoded.args![0]), source)); value = fault === 'paused'; }
        else {
          assert.ok(same(call.to, fn === 'decimals' && same(call.to, POLYGON_COLLATERAL) ? POLYGON_COLLATERAL : source));
          if (fn === 'balanceOf') value = fault === 'balance' ? 0n : 90000000n;
          else if (fn === 'allowance') value = fault === 'allowance' ? 1n : 0n;
          else value = fault === 'decimals' ? 18 : 6;
        }
        result = encodeFunctionResult({ abi: configAbi, functionName: fn, result: value as never });
      } else throw new Error(`Unrecorded RPC ${method}`);
      return Response.json({ jsonrpc: '2.0', id: body.id, result });
    };
    const read = (expected?: CollateralWrapTerms) => readVerifiedCollateralWrap(source, other, '30000001', expected, now, { fetch: transport });
    const terms = await read();
    assert.equal(terms.asset, source);
    assert.equal(terms.kind, 'wrap_collateral_to_pusd');
    assert.ok(calls.some((c) => c.fn === (source === POLYGON_NATIVE_USDC ? 'USDC' : 'USDCE')));
    assert.ok(calls.filter((c) => ['balanceOf', 'allowance'].includes(c.fn ?? '')).every((c) => same(c.to!, source)));
    assert.ok(!calls.some((c) => c.to && same(c.to, source === POLYGON_USDCE ? POLYGON_NATIVE_USDC : POLYGON_USDCE)));
    await read(terms);
    await assert.rejects(read({ ...terms, deployment: { ...terms.deployment, sourceCodeHash: `0x${'0'.repeat(64)}` } }), /changed/);
    for (fault of ['chain', 'getter', 'paused', 'code', 'proxy', 'collateral', 'vault', 'role', 'decimals', 'balance', 'allowance', 'stale', 'reorg']) {
      blockReads = 0;
      await assert.rejects(read(), `${source}: ${fault}`);
    }
    let fetched = false;
    await assert.rejects(readVerifiedCollateralWrap(other, other, '1', undefined, now, { fetch: async () => { fetched = true; throw new Error('must not fetch'); } }), /Only exact native Polygon USDC or USDC.e/);
    assert.equal(fetched, false);
  }
});

for (const source of [POLYGON_USDCE, POLYGON_NATIVE_USDC]) test(`Solo ${source}: original signature, adversarial receipt, all migrations, atomic claim, unknown retention and refresh without rebroadcast`, async () => {
  const alternateSource = source === POLYGON_USDCE ? POLYGON_NATIVE_USDC : POLYGON_USDCE;
  const signer = privateKeyToAccount(generatePrivateKey()), ownerId = crypto.randomUUID();
  const wallet = { id: crypto.randomUUID(), ownerId, ownerEoa: signer.address,
    depositWallet: deriveDepositWalletCandidates(signer.address).candidates.beacon, ciphertext: 'FIXTURE' };
  const terms: CollateralWrapTerms = { kind: 'wrap_collateral_to_pusd', asset: source, outputAsset: POLYGON_COLLATERAL,
    onramp: COLLATERAL_ONRAMP, recipient: wallet.depositWallet, vault: `0x${'6'.repeat(40)}`, amountUnits: '30000001',
    deployment: { onrampCodeHash: `0x${'a'.repeat(64)}`, sourceCodeHash: `0x${'b'.repeat(64)}`, collateralCodeHash: `0x${'c'.repeat(64)}`,
      collateralImplementation: implementation, collateralImplementationCodeHash: `0x${'d'.repeat(64)}` } };
  const calls = collateralWrapCalls(terms);
  assert.deepEqual(decodeFunctionData({ abi: parseAbi(['function wrap(address asset,address to,uint256 amount)']), data: calls[1]!.data as `0x${string}` }).args, [source, wallet.depositWallet, 30000001n]);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[0]!.data as `0x${string}` }).args, [COLLATERAL_ONRAMP, 30000001n]);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[2]!.data as `0x${string}` }).args, [COLLATERAL_ONRAMP, 0n]);
  assert.equal(calls[0]!.target, source); assert.equal(calls[2]!.target, source);
  assert.throws(() => collateralWrapTermsSchema.parse({ ...terms, amountUnits: (1n << 256n).toString() }));
  assert.throws(() => collateralWrapTermsSchema.parse({ ...terms, asset: other }));
  const credentials = { key: crypto.randomUUID(), secret: Buffer.from('fixture').toString('base64'), passphrase: 'fixture' };
  const posts: unknown[] = [], cachePaths: string[] = [], balanceAssets: string[] = [];
  let drop = false, refreshFails = true, currentNonce = '7', sessions = 0;
  const ref = crypto.randomUUID(), hash = `0x${'e'.repeat(64)}`;
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === '/auth/api-keys') return Response.json({ apiKeys: [credentials.key] });
    if (url.pathname === '/deployed') return Response.json({ deployed: true });
    if (url.pathname === '/v1/account/transactions/params') return Response.json({ address: walletSetupRequirements().derivation.depositWalletFactory, nonce: currentNonce });
    if (url.pathname === '/data/orders') return Response.json({ data: [], next_cursor: 'LTE=', limit: 100, count: 0 });
    if (url.pathname === '/submit') {
      posts.push(await request.json()); if (drop) throw new Error('Recorded lost acknowledgement');
      return Response.json({ state: 'STATE_NEW', transactionID: ref, transactionHash: null });
    }
    if (url.pathname.startsWith('/balance-allowance')) {
      cachePaths.push(url.pathname); assert.equal(url.searchParams.get('asset_type'), 'COLLATERAL');
      if (refreshFails) throw new Error('Recorded cache outage');
      return Response.json({ balance: '30000001', allowances: {} });
    }
    if (request.method === 'POST') {
      const body = await request.json();
      if (body.method === 'eth_call') {
        balanceAssets.push(body.params[0].to);
        assert.ok(same(body.params[0].to, source), 'never read substitute source balance');
        return Response.json({ jsonrpc: '2.0', id: body.id, result: word(90000000n) });
      }
    }
    throw new Error(`Unrecorded ${request.method} ${url.pathname}`);
  };
  const session = (body?: string) => { sessions++; return createSDKSession(signer.address, wallet.depositWallet, credentials, credentials, { fetch: transport, walletSubmissionBody: body }); };
  const db = new PGlite();
  try {
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
    const dir = new URL('../supabase/migrations/', import.meta.url);
    // Compose ALL migrations present, including concurrent canonical inventory work.
    for (const file of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file, dir), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)', [ownerId, 'did:privy:wrap-fixture']);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')", [wallet.id, ownerId, signer.address.toLowerCase(), wallet.depositWallet.toLowerCase()]);
    const link = crypto.randomUUID();
    await db.query("insert into public.gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at) values($1,$2,$3,$4,'{}','linked',clock_timestamp()+interval '5 minutes')", [link, ownerId, signer.address.toLowerCase(), crypto.randomUUID()]);
    await db.query('insert into public.gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id) values($1,$2,$3)', [ownerId, signer.address.toLowerCase(), link]);
    await db.exec('set role service_role');
    const record = async (sql: string, params: unknown[]) => { const r = await db.query(sql, params); return r.rows[0] ? walletActionRecord(r.rows[0]) : null; };
    const store: ReturnType<typeof walletActionStore> = {
      get: (owner, id) => record('select * from public.gambo_wallet_actions where owner_id=$1 and id=$2', [owner,id]),
      find: (owner,key) => record('select * from public.gambo_wallet_actions where owner_id=$1 and idempotency_key=$2', [owner,key]),
      async put(key, request, challenge) { const r = await db.query<{ value: unknown }>('select public.gambo_store_wallet_action($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) as value', [challenge.review.id,ownerId,wallet.id,key,JSON.stringify(request),JSON.stringify(challenge),walletActionDigest(challenge)]); return walletActionRecord(r.rows[0]!.value); },
      async claim(owner,id) { return (await db.query<{ value: boolean }>('select public.gambo_claim_wallet_action($1,$2) as value', [id,owner])).rows[0]!.value; },
      async revoke(owner,id) { return (await db.query<{ value: boolean }>('select public.gambo_revoke_wallet_action($1,$2) as value', [id,owner])).rows[0]!.value; },
      async finish(owner,id,state,provider,tx,receipt=null,evidence=null) { await db.query('select public.gambo_finish_wallet_action_accounted($1,$2,$3,$4,$5,$6,$7::jsonb)', [id,owner,state,provider,tx,receipt,evidence === null ? null : JSON.stringify(evidence)]); },
    };
    const policy: MoneyOutPolicyAdapter = { async assess({ action }) { const now = Date.now(); return { evidence: { ownerId, action, decision: 'allow', source: 'server-policy-adapter', checkedAt: now, expiresAt: now+60000 }, sponsorshipApprovalId: 'RECORDED-NOT-LIVE', minimumConfirmations: 128,
      conversionApproval: { chainId: 137, walletId: wallet.id, depositWallet: wallet.depositWallet, sourceAsset: source,
        outputAsset: POLYGON_COLLATERAL, onramp: COLLATERAL_ONRAMP, recipient: wallet.depositWallet, amountUnits: terms.amountUnits,
        vault: terms.vault, deployment: terms.deployment, acceptanceEvidenceRef: 'RECORDED-NOT-LIVE' } }; } };
    const actor = { id: ownerId, did: 'did:privy:wrap-fixture' };
    let proof: WalletReceiptAccounting | null = null;
    const options = {
      store, policy, wallet: async () => wallet, session: async (_wallet: unknown, body?: string) => session(body),
      wrap: async (asset: string, recipient: string, amount: string, expected?: CollateralWrapTerms) => { assert.ok(same(asset,source));assert.equal(recipient,wallet.depositWallet);assert.equal(amount,terms.amountUnits); if (expected) assert.deepEqual(expected,terms);return terms; },
      status: async () => ({ state: 'STATE_CONFIRMED', transactionId: ref, transactionHash: hash, errorMsg: null } as never),
      evidence: async () => proof,
      refreshConversion: async (op: { id: string }) => { await refreshSDKConversionBalance((await session()).client); await db.query('select public.gambo_mark_conversion_refreshed($1,$2)', [op.id,ownerId]); },
    };
    const runtime = (override: Partial<typeof options> = {}) => createRuntimeWalletActions(new Request('http://localhost/api/v1/funding/conversion'), { actor, db: {} as SupabaseClient }, { ...options, ...override });
    const api = runtime();
    const input = { action: 'prepare', kind: 'wrap_collateral_to_pusd', sourceAsset: source, amountUnits: terms.amountUnits, idempotencyKey: crypto.randomUUID() };
    await assert.rejects(api.act({ ...input, sourceAsset: other }), /Only exact native Polygon USDC or USDC.e/);
    assert.equal(sessions, 0, 'unsupported assets fail before SDK preparation/signature');
    const unbound = runtime({ policy: { async assess(value) { const fact = await policy.assess(value); return { ...fact, conversionApproval: undefined }; } } });
    await assert.rejects(unbound.act(input), /independently issued exact wallet/);
    for (const change of [{ sourceAsset: alternateSource }, { recipient: signer.address }, { amountUnits: '30000002' },
      { outputAsset: other }, { onramp: other }, { walletId: crypto.randomUUID() }, { acceptanceEvidenceRef: '' }]) {
      const wrong = runtime({ policy: { async assess(value) { const fact = await policy.assess(value); return { ...fact, conversionApproval: { ...fact.conversionApproval!, ...change } }; } } });
      await assert.rejects(wrong.act(input), /independently issued exact wallet/);
    }
    assert.equal(sessions, 0);
    for (const change of [{ vault: other }, ...Object.keys(terms.deployment).map((key) => ({ deployment: { ...terms.deployment, [key]: key === 'collateralImplementation' ? other : `0x${'0'.repeat(64)}` } }))]) {
      const wrong = runtime({ policy: { async assess(value) { const fact = await policy.assess(value); return { ...fact, conversionApproval: { ...fact.conversionApproval!, ...change } }; } } });
      await assert.rejects(wrong.act(input), /Independent exact source-specific deployed code/);
    }
    assert.equal(posts.length, 0);
    const prepared = await api.act(input) as { id: string; challenge: WalletActionChallenge };
    assert.equal(posts.length,0);assert.deepEqual(prepared.challenge.review.calls,calls);
    const signature = await requestWalletActionSignature(prepared.challenge,prepared.challenge.review,signer.address,async ({params}) => signer.signTypedData(JSON.parse(params[1])));
    for (const change of [{...terms,recipient:signer.address},{...terms,asset:alternateSource},{...terms,amountUnits:'30000002'}]) {
      const changed = structuredClone(prepared.challenge);changed.review.terms = change;
      assert.throws(() => validateWalletActionChallenge(changed,changed.review,signer.address));
    }
    const changedApproval = structuredClone(prepared.challenge);
    changedApproval.review.calls[0]!.data = collateralWrapCalls({...terms,amountUnits:'30000002'})[0]!.data;
    changedApproval.typedData.message.calls = changedApproval.review.calls;
    assert.throws(() => validateWalletActionChallenge(changedApproval,changedApproval.review,signer.address));
    const changedSig = await signer.signTypedData({ ...prepared.challenge.typedData, message: { ...prepared.challenge.typedData.message, nonce: '100' } } as never);
    await assert.rejects(api.act({action:'execute',operationId:prepared.id,signature:changedSig}), /exact personal owner signature/);
    await Promise.all([api.act({action:'execute',operationId:prepared.id,signature}),api.act({action:'execute',operationId:prepared.id,signature})]);
    assert.equal(posts.length,1);assert.deepEqual(posts[0],walletSubmissionEnvelope(prepared.challenge,signature));
    assert.ok(balanceAssets.length > 0 && balanceAssets.every((a) => same(a, source)));
    await api.act({action:'reconcile',operationId:prepared.id});assert.equal((await api.read(prepared.id)).state,'submitted');
    const transfer = (address: string,from: string,to: string,amount: bigint) => ({address,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:from as `0x${string}`,to:to as `0x${string}`}}) as `0x${string}`[],data:encodeAbiParameters([{type:'uint256'}],[amount]),logIndex:0});
    const approval = (amount: bigint) => ({address:source,topics:encodeEventTopics({abi:erc20Abi,eventName:'Approval',args:{owner:wallet.depositWallet,spender:COLLATERAL_ONRAMP}}) as `0x${string}`[],data:encodeAbiParameters([{type:'uint256'}],[amount]),logIndex:0});
    const wrappedAbi = parseAbi(['event Wrapped(address indexed caller,address indexed asset,address indexed to,uint256 amount)']);
    // Actual contract order: source debit, pUSD mint, backing to vault, Wrapped.
    const logs = [approval(30000001n),transfer(source,wallet.depositWallet,POLYGON_COLLATERAL,30000001n),transfer(POLYGON_COLLATERAL,`0x${'0'.repeat(40)}`,wallet.depositWallet,30000001n),transfer(source,POLYGON_COLLATERAL,terms.vault,30000001n),
      {address:POLYGON_COLLATERAL,topics:encodeEventTopics({abi:wrappedAbi,eventName:'Wrapped',args:{caller:COLLATERAL_ONRAMP,asset:source,to:wallet.depositWallet}}) as `0x${string}`[],data:encodeAbiParameters([{type:'uint256'}],[30000001n]),logIndex:0},approval(0n)].map((l,logIndex)=>({...l,logIndex}));
    verifyWalletActionLogs(prepared.challenge,logs);
    for (let i=0;i<logs.length;i++) assert.throws(()=>verifyWalletActionLogs(prepared.challenge,logs.filter((_,j)=>j!==i)));
    for (const bad of [transfer(alternateSource,wallet.depositWallet,POLYGON_COLLATERAL,1n),transfer(source,wallet.depositWallet,signer.address,1n),transfer(source,wallet.depositWallet,POLYGON_COLLATERAL,1n),transfer(other,other,wallet.depositWallet,30000001n)]) assert.throws(()=>verifyWalletActionLogs(prepared.challenge,[...logs,{...bad,logIndex:6}]));
    for (const [index, patch] of [
      [1,{address:alternateSource}], [2,{address:other}], [2,{data:encodeAbiParameters([{type:'uint256'}],[30000000n])}],
      [0,{data:encodeAbiParameters([{type:'uint256'}],[30000002n])}], [5,{data:encodeAbiParameters([{type:'uint256'}],[1n])}],
      [3,{...transfer(source,POLYGON_COLLATERAL,other,30000001n),logIndex:3}],
      [4,{topics:encodeEventTopics({abi:wrappedAbi,eventName:'Wrapped',args:{caller:COLLATERAL_ONRAMP,asset:alternateSource,to:wallet.depositWallet}}) as `0x${string}`[]}],
    ] as const) assert.throws(()=>verifyWalletActionLogs(prepared.challenge,logs.map((l,i)=>i===index?{...l,...patch}:l)));
    const receipt = `137:${hash}:${wallet.id}`;
    proof = { receiptKey:receipt,transactionHash:hash,receivedUnits:'0',blockNumber:'123',blockHash:`0x${'f'.repeat(64)}`,conversion:{sourceAsset:source,outputAsset:POLYGON_COLLATERAL,sourceDebitUnits:terms.amountUnits,deliveredUnits:terms.amountUnits,clearedAllowance:'0',consumedNonce:'8'} };
    for (const patch of [{deliveredUnits:'1'},{sourceAsset:alternateSource},{sourceDebitUnits:'1'},{clearedAllowance:'1'},{consumedNonce:'7'}]) await assert.rejects(store.finish(ownerId,prepared.id,'confirmed',ref,hash,receipt,{...proof,conversion:{...proof.conversion,...patch}} as WalletReceiptAccounting),/conversion accounting evidence/);
    await api.act({action:'reconcile',operationId:prepared.id});assert.equal((await api.read(prepared.id)).state,'confirmed');assert.equal(posts.length,1);
    const refreshed = async () => (await db.query<{refreshed_at: string | null}>('select refreshed_at from public.gambo_conversion_refresh')).rows[0]!.refreshed_at;
    assert.equal(await refreshed(),null);
    refreshFails=false;
    await api.act({action:'reconcile',operationId:prepared.id});await api.act({action:'execute',operationId:prepared.id,signature});
    assert.equal(posts.length,1);assert.ok(cachePaths.includes('/balance-allowance/update'));assert.ok(cachePaths.includes('/balance-allowance'));
    assert.ok(await refreshed());
    const entries = await db.query<{postings: {asset:string;delta:string}[];purpose:string}>('select postings,purpose from public.ledger_entries where source_operation=$1',[prepared.id]);
    for (const row of entries.rows) { assert.equal(row.purpose,'COLLATERAL_CONVERSION');const totals=new Map<string,bigint>();for(const p of row.postings) totals.set(p.asset,(totals.get(p.asset)??0n)+BigInt(p.delta));assert.ok([...totals.values()].every((n)=>n===0n)); }
    const converted = entries.rows.flatMap((r)=>r.postings);assert.ok(converted.some((p)=>p.asset===`erc20:137:${POLYGON_COLLATERAL.toLowerCase()}`&&p.delta==='30000001'));
    assert.ok(!converted.some((p)=>p.asset===`erc20:137:${alternateSource.toLowerCase()}`), 'never account/debit the other source');
    const legacy = { eventKey: `wrap:${prepared.id}`, ownerId, walletId: wallet.id, purpose: 'COLLATERAL_CONVERSION', sourceOperation: prepared.id,
      sourceItem: receipt, chainId: 137, transactionHash: hash, verified: true, evidenceScope: 'canonical-confirmed-original-journal', postings: [
        {account:'wallet',asset:`erc20:137:${source.toLowerCase()}`,delta:'-30000001'},
        {account:'vault',asset:`erc20:137:${source.toLowerCase()}`,delta:'30000001'},
        {account:'wallet',asset:`erc20:137:${POLYGON_COLLATERAL.toLowerCase()}`,delta:'30000001'},
        {account:'vault',asset:`erc20:137:${POLYGON_COLLATERAL.toLowerCase()}`,delta:'-30000001'},
      ] };
    await db.query('select public.gambo_append_ledger($1::jsonb)', [JSON.stringify(legacy)]);
    await db.query('select public.gambo_append_ledger($1::jsonb)', [JSON.stringify(legacy)]);
    assert.equal((await db.query('select event_key from public.gambo_financial_ledger where source_operation=$1',[prepared.id])).rows.length,1);
    const duplicate = structuredClone(prepared.challenge);duplicate.review.id=crypto.randomUUID();
    await store.put(crypto.randomUUID(),{},duplicate);
    assert.equal(await store.claim(ownerId,duplicate.review.id),false);
    currentNonce='8';
    const second = await api.act({...input,idempotencyKey:crypto.randomUUID()}) as typeof prepared;
    const secondSig = await requestWalletActionSignature(second.challenge,second.challenge.review,signer.address,async({params})=>signer.signTypedData(JSON.parse(params[1])));
    drop=true;
    await api.act({action:'execute',operationId:second.id,signature:secondSig});
    assert.equal((await api.read(second.id)).state,'unknown');const submits=posts.length;
    await api.act({action:'execute',operationId:second.id,signature:secondSig});await api.act({action:'reconcile',operationId:second.id});assert.equal(posts.length,submits);
    assert.equal(await store.revoke(ownerId,second.id),false);
    assert.equal((await db.query<{released:boolean}>('select released from public.gambo_operation_reservations where operation_id=$1',[second.id])).rows[0]!.released,false);
    const third = await api.act({...input,idempotencyKey:crypto.randomUUID()}) as typeof prepared;
    assert.equal(await store.claim(ownerId,third.id),false);
  } finally { await db.close(); }
});
