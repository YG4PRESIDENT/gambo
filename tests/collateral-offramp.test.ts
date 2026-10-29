import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { decodeFunctionData, encodeEventTopics, encodeAbiParameters, erc20Abi, parseAbi } from 'viem';
import { collateralUnwrapCalls, COLLATERAL_OFFRAMP, POLYGON_COLLATERAL, POLYGON_USDCE, type CollateralUnwrapTerms } from '@gambo/core/collateral-offramp';
import { requestWalletActionSignature, validateWalletActionChallenge } from '@gambo/core/wallet-actions';
import { deriveDepositWalletCandidates } from '../src/lib/server/accounts/sdk-setup';
import { walletSetupRequirements } from '../src/lib/server/accounts/wallet';
import { createSDKSession } from '../src/lib/server/trading/sdk-signing';
import { prepareSDKMoneyOut, verifySDKMoneyOutSignature, walletActionDigest } from '../src/lib/server/withdrawals/sdk';
import { verifyWalletActionLogs } from '../src/lib/server/withdrawals/receipt';
import { createNodeMoneyOutPolicy } from '../src/lib/server/withdrawals/policy';

// Actual SDK/ABI/EIP-712 and SQL. These deployment, liquidity, finality and
// destination-acceptance facts are fixtures, not a live withdrawal acceptance.
async function fixture() {
  const signer = privateKeyToAccount(generatePrivateKey());
  const wallet = { id: crypto.randomUUID(), ownerId: crypto.randomUUID(), ownerEoa: signer.address,
    depositWallet: deriveDepositWalletCandidates(signer.address).candidates.beacon };
  const recipient = privateKeyToAccount(generatePrivateKey()).address;
  const terms: CollateralUnwrapTerms = { kind: 'unwrap_collateral_to_usdce', asset: POLYGON_COLLATERAL, outputAsset: POLYGON_USDCE,
    offramp: COLLATERAL_OFFRAMP, recipient, amountUnits: '30000001', vault: `0x${'6'.repeat(40)}`,
    deployment: { offrampCodeHash: `0x${'a'.repeat(64)}`, collateralImplementation: '0xCe84E053301A82937F90ee2C2c1889cAb1db25dE',
      collateralImplementationCodeHash: `0x${'b'.repeat(64)}`, outputCodeHash: `0x${'c'.repeat(64)}` } };
  let writes = 0;
  const credentials = { key: crypto.randomUUID(), secret: Buffer.from('fixture-only').toString('base64'), passphrase: 'fixture-only' };
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (request.method !== 'GET') { writes++; throw new Error('Preparation cannot write.'); }
    if (url.pathname === '/auth/api-keys') return Response.json({ apiKeys: [credentials.key] });
    if (url.pathname === '/deployed') return Response.json({ deployed: true });
    if (url.pathname === '/v1/account/transactions/params') return Response.json({ address: walletSetupRequirements().derivation.depositWalletFactory, nonce: '7' });
    throw new Error(`Unexpected fixture path ${url.pathname}`);
  };
  const session = await createSDKSession(signer.address, wallet.depositWallet, credentials, credentials, { fetch: transport });
  const challenge = await prepareSDKMoneyOut({ client: session.client, wallet, id: crypto.randomUUID(), terms,
    sponsorshipApprovalId: 'FIXTURE-ONLY-ACCEPTANCE-NOT-LIVE' });
  return { signer, wallet, terms, challenge, writes: () => writes };
}

test('official SDK unwrap batch has exact approval, USDC.e recipient/amount and zero allowance; changed terms never reach signer', async () => {
  const { signer, terms, challenge, writes } = await fixture();
  assert.equal(writes(), 0);
  assert.deepEqual(challenge.review.calls, collateralUnwrapCalls(terms));
  const calls = challenge.review.calls;
  const approval = decodeFunctionData({ abi: erc20Abi, data: calls[0]!.data as `0x${string}` });
  assert.equal(approval.functionName, 'approve'); assert.deepEqual(approval.args, [COLLATERAL_OFFRAMP, 30000001n]);
  const unwrap = decodeFunctionData({ abi: parseAbi(['function unwrap(address asset,address to,uint256 amount)']), data: calls[1]!.data as `0x${string}` });
  assert.deepEqual(unwrap.args, [POLYGON_USDCE, terms.recipient, 30000001n]);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[2]!.data as `0x${string}` }).args, [COLLATERAL_OFFRAMP, 0n]);
  const signature = await requestWalletActionSignature(challenge, challenge.review, signer.address, async ({ params }) => signer.signTypedData(JSON.parse(params[1])));
  assert.equal(await verifySDKMoneyOutSignature(challenge, signature), true);
  for (const change of [
    { ...terms, amountUnits: '30000002' }, { ...terms, recipient: signer.address },
    { ...terms, outputAsset: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' },
  ]) {
    const changed = { ...challenge, review: { ...challenge.review, terms: change } };
    assert.throws(() => validateWalletActionChallenge(changed, changed.review as typeof challenge.review, signer.address));
  }
  const unlimited = structuredClone(challenge);
  unlimited.review.calls[0]!.data = unlimited.review.calls[0]!.data.slice(0, -64) + 'f'.repeat(64);
  unlimited.typedData.message.calls = unlimited.review.calls;
  assert.throws(() => validateWalletActionChallenge(unlimited, unlimited.review, signer.address));
  assert.equal(writes(), 0);
});

test('unwrap receipt requires exact collateral debit/burn, vault delivery, Unwrapped event and final zero approval', async () => {
  const { terms, wallet, challenge } = await fixture();
  const transfer = (address: string, from: string, to: string, amount: bigint) => ({ address,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: from as `0x${string}`, to: to as `0x${string}` } }) as `0x${string}`[],
    data: encodeAbiParameters([{ type: 'uint256' }], [amount]), logIndex: 0 });
  const approve = (amount: bigint) => ({ address: POLYGON_COLLATERAL,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Approval', args: { owner: wallet.depositWallet, spender: COLLATERAL_OFFRAMP } }) as `0x${string}`[],
    data: encodeAbiParameters([{ type: 'uint256' }], [amount]), logIndex: 0 });
  const unwrapped = { address: POLYGON_COLLATERAL,
    topics: encodeEventTopics({ abi: parseAbi(['event Unwrapped(address indexed caller,address indexed asset,address indexed to,uint256 amount)']),
      eventName: 'Unwrapped', args: { caller: COLLATERAL_OFFRAMP, asset: POLYGON_USDCE, to: terms.recipient as `0x${string}` } }) as `0x${string}`[],
    data: encodeAbiParameters([{ type: 'uint256' }], [30000001n]), logIndex: 0 };
  const logs = [approve(30000001n), transfer(POLYGON_COLLATERAL, wallet.depositWallet, POLYGON_COLLATERAL, 30000001n),
    transfer(POLYGON_USDCE, terms.vault, terms.recipient, 30000001n),
    transfer(POLYGON_COLLATERAL, POLYGON_COLLATERAL, `0x${'0'.repeat(40)}`, 30000001n), unwrapped, approve(0n)].map((value, logIndex) => ({ ...value, logIndex }));
  assert.doesNotThrow(() => verifyWalletActionLogs(challenge, logs));
  for (const missing of [1, 2, 3, 4, 5]) assert.throws(() => verifyWalletActionLogs(challenge, logs.filter((_, index) => index !== missing)));
  assert.throws(() => verifyWalletActionLogs(challenge, logs.map((log, index) => index === 2 ? { ...log, data: encodeAbiParameters([{ type: 'uint256' }], [30000000n]) } : log)));
  assert.throws(() => verifyWalletActionLogs(challenge, [...logs, logs[0]!]));
});

test('unwrap policy binds independent acceptance to the exact wallet, output network, destination and amount', async () => {
  const { wallet, terms } = await fixture(), now = Date.now();
  const payload = { ownerId: wallet.ownerId, action: 'withdraw', decision: 'allow', purposes: ['unwrap_collateral_to_usdce'],
    route: 'polymarket-global', country: 'CA', usState: null, providerEvidenceRef: 'fixture', operatorEvidenceRef: 'fixture',
    deploymentEvidenceRef: 'fixture', sanctionsEvidenceRef: 'fixture', checkedAt: now, expiresAt: now + 60000,
    feePolicy: null, sponsorshipApprovalId: 'fixture', minimumConfirmations: 128,
    walletBinding: { ownerDid: 'did:privy:fixture-only', walletId: wallet.id, ownerEoa: wallet.ownerEoa, depositWallet: wallet.depositWallet, chainId: 137 },
    withdrawalDestination: { walletId: wallet.id, depositWallet: wallet.depositWallet, recipient: terms.recipient,
      amountUnits: terms.amountUnits, chainId: 137, offramp: COLLATERAL_OFFRAMP, outputAsset: POLYGON_USDCE, acceptanceEvidenceRef: 'fixture-only' } };
  const query = { select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
    async maybeSingle() { return { error: null, data: { owner_id: wallet.ownerId, action: 'withdraw', payload,
      checked_at: new Date(now).toISOString(), expires_at: new Date(now + 60000).toISOString() } }; } };
  const policy = createNodeMoneyOutPolicy({ from: (table: string) => table === 'gambo_financial_assessments' ? query : {
    select() { return this; }, eq() { return this; },
    async single() { return { error: null, data: table === 'gambo_users' ? { privy_did: 'did:privy:fixture-only' } : { owner_eoa: wallet.ownerEoa, deposit_address: wallet.depositWallet, provisioning_status: 'ready' } }; },
    async maybeSingle() { return { error: null, data: { owner_eoa: wallet.ownerEoa } }; },
  } } as unknown as SupabaseClient);
  const input = { request: new Request('http://localhost/'), actor: { id: wallet.ownerId, did: 'did:privy:fixture-only' },
    wallet, action: 'withdraw' as const, purpose: terms.kind, destination: { recipient: terms.recipient, amountUnits: terms.amountUnits } };
  assert.equal((await policy.assess(input)).evidence?.decision, 'allow');
  await assert.rejects(policy.assess({ ...input, destination: { ...input.destination, amountUnits: '1' } }), /supported withdrawal destination/);
  await assert.rejects(policy.assess({ ...input, destination: { ...input.destination, recipient: wallet.ownerEoa } }), /supported withdrawal destination/);
  await assert.rejects(policy.assess({ ...input, destination: undefined }), /supported withdrawal destination/);
});

test('fifteen migrations admit the exact unwrap journal without granting client access or issuing policy evidence', async () => {
  const { wallet, challenge } = await fixture(), db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    const dir = new URL('../supabase/migrations/', import.meta.url);
    for (const name of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(name, dir), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values($1,$2)', [wallet.ownerId, 'did:privy:unwrap-fixture']);
    await db.query("insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address,provisioning_status) values($1,$2,137,$3,$4,'ready')", [wallet.id, wallet.ownerId, wallet.ownerEoa.toLowerCase(), wallet.depositWallet.toLowerCase()]);
    const link = crypto.randomUUID();
    await db.query("insert into public.gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,state,expires_at) values($1,$2,$3,$4,'{}','linked',clock_timestamp()+interval '5 minutes')", [link, wallet.ownerId, wallet.ownerEoa.toLowerCase(), crypto.randomUUID()]);
    await db.query('insert into public.gambo_wallet_owner_links(owner_id,owner_eoa,challenge_id) values($1,$2,$3)', [wallet.ownerId, wallet.ownerEoa.toLowerCase(), link]);
    await db.exec('set role service_role');
    await db.query('select public.gambo_store_wallet_action($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)',
      [challenge.review.id, wallet.ownerId, wallet.id, crypto.randomUUID(), '{}', JSON.stringify(challenge), walletActionDigest(challenge)]);
    assert.equal((await db.query('select id from public.gambo_wallet_actions')).rows.length, 1);
    assert.equal((await db.query('select id from public.gambo_financial_assessments')).rows.length, 0);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.gambo_wallet_actions'), /permission denied/);
  } finally { await db.close(); }
});
