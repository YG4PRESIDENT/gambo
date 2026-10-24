import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { decodeFunctionData, erc20Abi, verifyTypedData, type TypedData } from 'viem';
import { deriveDepositWalletCandidates, prepareBoundedBuyApprovalCalls, prepareSDKL2CredentialAuth } from '../src/lib/server/accounts/sdk-setup';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { requestWalletLinkSignature, validateWalletLink, walletLinkTypedData, type WalletLinkChallenge } from '../packages/core/src/account';

function challenge(ownerEoa: string): WalletLinkChallenge {
  return { review: { purpose: 'link-personal-wallet', challengeId: crypto.randomUUID(), ownerId: crypto.randomUUID(),
    ownerDid: 'did:privy:fixture', ownerEoa, chainId: 137, audience: 'https://wallet.example', nonce: `0x${'a'.repeat(64)}`,
    expiresAt: new Date(Date.now() + 240_000).toISOString(),
    statement: 'Link this personal signing wallet to my Gambo account. This does not approve trading, transfers, or withdrawals.' } };
}

test('wallet linking signs only locally reconstructed, reviewed ownership data', async () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const value = challenge(owner.address);
  let calls = 0;
  const request = async (args: { method: 'eth_signTypedData_v4'; params: [string, string] }) => {
    calls++;
    assert.equal(args.method, 'eth_signTypedData_v4');
    assert.equal(args.params[0], owner.address);
    assert.deepEqual(JSON.parse(args.params[1]), walletLinkTypedData(value.review));
    return owner.signTypedData<TypedData, string>(walletLinkTypedData(value.review));
  };
  const signature = await requestWalletLinkSignature(value, value.review, owner.address, 'https://wallet.example', request);
  assert.equal(await verifyTypedData<TypedData, string>({ ...walletLinkTypedData(value.review), address: owner.address, signature: signature as `0x${string}` }), true);
  assert.equal(await verifyTypedData<TypedData, string>({ ...walletLinkTypedData(value.review), address: other.address, signature: signature as `0x${string}` }), false);
  for (const invalid of [
    { ...value, typedData: { primaryType: 'Transfer' } },
    { review: { ...value.review, purpose: 'withdraw' } },
    { review: { ...value.review, ownerDid: 'did:privy:someone-else' } },
    { review: { ...value.review, expiresAt: new Date(Date.now() - 1).toISOString() } },
  ]) await assert.rejects(requestWalletLinkSignature(invalid as WalletLinkChallenge, value.review, owner.address, 'https://wallet.example', request));
  assert.throws(() => validateWalletLink(value, value.review, other.address, 'https://wallet.example'));
  assert.throws(() => validateWalletLink(value, value.review, owner.address, 'https://another.example'));
  assert.equal(calls, 1, 'Invalid challenges must not reach the signing provider');
});

test('offline SDK setup preparation keeps ownership and allowances bounded without provider submission', async () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const candidates = deriveDepositWalletCandidates(owner.address);
  assert.equal(candidates.verifiedRecipient, false);
  assert.notEqual(candidates.candidates.beacon, candidates.candidates.uups);
  for (const wallet of Object.values(candidates.candidates)) {
    const prepared = await prepareSDKL2CredentialAuth(owner.address, wallet, 7);
    assert.equal(prepared.providerRequestMade, false);
    assert.equal(prepared.nonce, 7);
    assert.equal(prepared.typedData.message.address.toLowerCase(), owner.address.toLowerCase());
    const signature = await owner.signTypedData<TypedData, string>(prepared.typedData);
    assert.equal(await verifyTypedData<TypedData, string>({ ...prepared.typedData, address: owner.address, signature }), true);
  }
  await assert.rejects(prepareSDKL2CredentialAuth(owner.address, `0x${'2'.repeat(40)}`, 7));
  const exchange = '0xe3333700cA9d93003F00f0F71f8515005F6c00Aa';
  const approved = prepareBoundedBuyApprovalCalls({ mode: 'combo', exchange, allowanceUnits: '9007199254740993' });
  assert.equal(approved.calls.length, 1);
  const call = approved.calls[0]!;
  assert.equal(call.to.toLowerCase(), '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb');
  const decoded = decodeFunctionData({ abi: erc20Abi, data: call.data });
  assert.equal(decoded.functionName, 'approve');
  assert.deepEqual(decoded.args, [exchange, 9007199254740993n]);
  assert.throws(() => prepareBoundedBuyApprovalCalls({ mode: 'single', exchange, allowanceUnits: '1' }));
  assert.throws(() => prepareBoundedBuyApprovalCalls({ mode: 'combo', exchange, allowanceUnits: ((1n << 256n) - 1n).toString() }));
});

test('durable wallet-link RPC binds owner, does not replace personal signer, and has no client grants', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const name of ['20261023220000_solo_draft_foundation.sql', '20261025090300_personal_wallet_link.sql']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
    }
    const value = challenge(`0x${'1'.repeat(40)}`);
    const review = value.review;
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2)', [review.ownerId, review.ownerDid]);
    const insert = (payload: WalletLinkChallenge) => db.query('insert into public.gambo_wallet_setup_challenges(id,owner_id,owner_eoa,idempotency_key,payload,expires_at) values ($1,$2,$3,$4,$5::jsonb,$6)',
      [payload.review.challengeId, review.ownerId, payload.review.ownerEoa, crypto.randomUUID(), JSON.stringify(payload), payload.review.expiresAt]);
    await insert(value);
    await assert.rejects(db.query('select public.gambo_complete_wallet_link($1,$2,$3)', [review.challengeId, review.ownerId, 'did:privy:other']));
    for (let n = 0; n < 2; n++) assert.equal((await db.query<{ linked: boolean }>('select public.gambo_complete_wallet_link($1,$2,$3) as linked', [review.challengeId, review.ownerId, review.ownerDid])).rows[0]!.linked, true);
    const replacement: WalletLinkChallenge = { review: { ...review, challengeId: crypto.randomUUID(), ownerEoa: `0x${'2'.repeat(40)}` } };
    await insert(replacement);
    await assert.rejects(db.query('select public.gambo_complete_wallet_link($1,$2,$3)', [replacement.review.challengeId, review.ownerId, review.ownerDid]));
    assert.equal((await db.query<{ owner_eoa: string }>('select owner_eoa from public.gambo_wallet_owner_links')).rows[0]!.owner_eoa, review.ownerEoa);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from public.gambo_wallets')).rows[0]!.count, 0, 'Linking does not fabricate a Deposit Wallet');
    await db.exec('set role authenticated;');
    await assert.rejects(db.query('select * from public.gambo_wallet_owner_links'));
    await assert.rejects(db.query('select public.gambo_complete_wallet_link($1,$2,$3)', [review.challengeId, review.ownerId, review.ownerDid]));
  } finally { await db.close(); }
});
