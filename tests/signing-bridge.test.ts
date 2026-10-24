import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPublicClient, OrderSide, SignerType, WalletType, type SecureClient } from '@polymarket/client';
import { prepareLimitOrder } from '@polymarket/client/actions';
import { requestReviewedSignature, validateReviewedChallenge, type SigningChallenge } from '@gambo/core/signing';
import { createTradeBridge, type ChallengeRecord, type ExecutableQuote, type TradeStore, type WalletAccount, type BridgeDependencies } from '../src/lib/server/trading/bridge';
import { submitSDKClob, wrapOrderSignature, type SDKSession } from '../src/lib/server/trading/sdk-signing';

// Actual SDK order building, EIP-712 signatures and PostgreSQL claims. Venue metadata
// and acknowledgements are test doubles; this does NOT claim a live Privy/venue fill.
test('backend SDK → client v4 RPC → owner verification → SDK submit protocol', async (t) => {
  const db = new PGlite();
  const account = privateKeyToAccount(generatePrivateKey());
  const ownerId = crypto.randomUUID(), walletId = crypto.randomUUID(), quoteId = crypto.randomUUID();
  const wallet: WalletAccount = { id: walletId, ownerId, ownerEoa: account.address, depositWallet: `0x${'2'.repeat(40)}`, credentials: { key: 'fixture-key', secret: 'fixture-secret', passphrase: 'fixture-phrase' } };
  const builder = `0x${'1'.repeat(64)}`;
  const condition = `0x${'a'.repeat(64)}`;
  const posted: unknown[] = [];
  const client = {
    environment: (createPublicClient() as unknown as { environment: unknown }).environment,
    account: { signer: account.address, wallet: wallet.depositWallet, signerType: SignerType.OWNER, walletType: WalletType.DEPOSIT_WALLET },
    credentials: wallet.credentials,
    clob: { async get(path: string) {
      if (path.startsWith('/markets-by-token/')) return condition;
      if (path.startsWith('/clob-markets/')) return { tokens: [{ assetId: '123456' }, { assetId: '654321' }], tickSize: 0.01, negRisk: false, feeInfo: { rate: 0, exponent: 1 } };
      throw new Error(`Unexpected test metadata path: ${path}`);
    } },
    secureClob: { async post(_path: string, options: { json: unknown }) { posted.push(options.json); return { orderId: 'fixture-accepted-order', status: 'live', success: true }; } },
  } as unknown as SecureClient;
  const session: SDKSession = { client, captured: () => null };
  const quote: ExecutableQuote = { id: quoteId, ownerId, walletId, draftRevisionId: crypto.randomUUID(), mode: 'single', labels: ['Fixture contract: YES'],
    budgetUnits: '20000000', principalUnits: '20000000', platformFeeUnits: '0', builderFeeUnits: '0', totalDebitUnits: '20000000',
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    plan: { route: 'clob', kind: 'limit', request: { assetId: '123456', side: OrderSide.BUY, price: '0.5', size: '40', builderCode: builder } } };
  const store: TradeStore = {
    async loadQuote(id, actor) { return id === quoteId && actor === ownerId ? quote : null; },
    async loadWallet(id, actor) { return id === walletId && actor === ownerId ? wallet : null; },
    async put(record) {
      const row = await db.query<{ payload: ChallengeRecord }>('insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values ($1,$2,$3,$4,$5::jsonb,$6) returning payload', [record.challenge.id, record.challenge.review.quoteId, record.ownerId, record.walletId, JSON.stringify(record), record.challenge.expiresAt]);
      return row.rows[0]!.payload;
    },
    async get(id, actor) {
      const row = await db.query<{ payload: ChallengeRecord; state: ChallengeRecord['state']; result: Record<string, unknown> | null }>('select payload,state,result from public.gambo_signing_challenges where id=$1 and owner_id=$2', [id, actor]);
      const value = row.rows[0]; return value ? { ...value.payload, state: value.state, result: value.result } : null;
    },
    async claim(id, actor) { return (await db.query<{ claimed: boolean }>('select public.gambo_claim_signature($1,$2) as claimed', [id, actor])).rows[0]!.claimed; },
    async finish(id, actor, state, result) { await db.query('select public.gambo_finish_signature($1,$2,$3,$4::jsonb)', [id, actor, state, JSON.stringify(result)]); },
  };
  const deps: BridgeDependencies = { authenticate: async () => ({ id: ownerId, did: 'did:privy:fixture' }), eligibility: async () => {}, store,
    session: async () => session, builderCode: builder, submit: (value, record, signature) => submitSDKClob(value, record.prepared, signature) };
  const bridge = createTradeBridge(deps);
  const request = new Request('http://localhost/api/execute-supertake', { method: 'POST' });
  let challenge: SigningChallenge;
  let rawSignature = '';
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const migration of ['20261023220000_solo_draft_foundation.sql','20261024080000_signing_bridge.sql']) await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
    await db.query('insert into public.gambo_users(id,privy_did) values ($1,$2)', [ownerId, 'did:privy:fixture']);
    await db.query('insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address) values ($1,$2,137,$3,$4)', [walletId, ownerId, account.address.toLowerCase(), wallet.depositWallet]);
    await db.query('insert into public.gambo_execution_quotes(id,owner_id,wallet_id,payload,expires_at) values ($1,$2,$3,$4::jsonb,$5)', [quoteId,ownerId,walletId,JSON.stringify(quote),quote.expiresAt]);

    await t.test('SDK prepares type-3 JSON and the portable client performs the exact v4 RPC', async () => {
      challenge = await bridge.prepare(request, { quoteId });
      assert.equal(challenge.typedData.primaryType, 'TypedDataSign');
      assert.equal(challenge.typedData.message.contents.signatureType, 3);
      assert.equal(challenge.typedData.message.contents.makerAmount, '20000000');
      assert.equal(posted.length, 0);
      rawSignature = await requestReviewedSignature(challenge, challenge.review, account.address, async ({ method, params }) => {
        assert.equal(method, 'eth_signTypedData_v4'); assert.equal(params[0], account.address);
        return account.signTypedData(JSON.parse(params[1]));
      });
      assert.equal(rawSignature.length, 132);
    });
    await t.test('ERC-7739 wrapping is byte-identical to the official SDK workflow', async () => {
      if (quote.plan.route !== 'clob' || quote.plan.kind !== 'limit') throw new Error('Expected limit fixture');
      const workflow = await prepareLimitOrder(client, quote.plan.request);
      const step = await workflow.next();
      assert.equal(step.done, false);
      if (step.done) throw new Error('Expected signing request');
      const payload = JSON.parse(JSON.stringify(step.value.payload, (_k,v) => typeof v === 'bigint' ? v.toString() : v));
      const signature = await account.signTypedData(payload);
      const complete = await workflow.next(signature as never);
      assert.equal(complete.done, true);
      if (!complete.done) throw new Error('SDK did not finish signing');
      assert.equal(complete.value.signature, wrapOrderSignature(payload, signature));
    });
    await t.test('client rejects changed budgets, contracts and other accounts before invoking the provider', async () => {
      let calls = 0;
      const rpc = async () => { calls++; return rawSignature; };
      await assert.rejects(requestReviewedSignature({ ...challenge, typedData: { ...challenge.typedData, domain: { ...challenge.typedData.domain, chainId: 1 } } } as unknown as SigningChallenge, challenge.review, account.address, rpc));
      await assert.rejects(requestReviewedSignature(challenge, { ...challenge.review, budgetUnits: '1' }, account.address, rpc));
      await assert.rejects(requestReviewedSignature(challenge, challenge.review, `0x${'4'.repeat(40)}`, rpc));
      assert.equal(calls, 0);
      assert.throws(() => validateReviewedChallenge(challenge, challenge.review, account.address, Date.parse(challenge.expiresAt)), /expired/);
    });
    await t.test('backend rejects an unrelated owner signature and unsolicited signed JSON', async () => {
      const attacker = privateKeyToAccount(generatePrivateKey());
      const signature = await attacker.signTypedData(challenge.typedData as never);
      await assert.rejects(bridge.execute(request, { challengeId: challenge.id, signature }), /signature does not belong/);
      await assert.rejects(bridge.execute(request, { challengeId: challenge.id, signature: rawSignature, order: {} }));
      const basketChildBridge = createTradeBridge({ ...deps, store: { ...store,
        async loadQuote() { return { ...quote, reviewQuoteId: crypto.randomUUID() }; },
      } });
      await assert.rejects(basketChildBridge.prepare(request, { quoteId }), /Basket child cannot use standalone/);
      assert.equal(posted.length, 0);
    });
    await t.test('concurrent/replayed submissions broadcast once and report submitted, never filled', async () => {
      const results = await Promise.all([bridge.execute(request, { challengeId: challenge.id, signature: rawSignature }), bridge.execute(request, { challengeId: challenge.id, signature: rawSignature })]);
      assert.equal(posted.length, 1);
      assert.ok(results.every((result) => ['submitted','submitting'].includes(String(result.state))));
      const body = posted[0] as { order: { signature: string; builder: string; salt: number; signatureType: number }; owner: string };
      assert.equal(body.order.signatureType, 3); assert.equal(body.order.builder, builder); assert.ok(Number.isSafeInteger(body.order.salt));
      assert.ok(body.order.signature.length > rawSignature.length);
      const retry = await bridge.execute(request, { challengeId: challenge.id, signature: rawSignature });
      assert.equal(retry.state, 'submitted'); assert.equal(posted.length, 1); assert.equal(retry.filled, undefined);
      await assert.rejects(db.query('update public.gambo_signing_challenges set payload=$1 where id=$2', ['{}', challenge.id]), /immutable/);
      await assert.rejects(db.query("update public.gambo_signing_challenges set state='awaiting_signature' where id=$1", [challenge.id]), /Invalid signing state transition/);
    });
    await t.test('an interrupted venue response becomes durable unknown and never rebroadcasts', async () => {
      const second = { ...quote, id: crypto.randomUUID() };
      await db.query('insert into public.gambo_execution_quotes(id,owner_id,wallet_id,payload,expires_at) values ($1,$2,$3,$4::jsonb,$5)', [second.id,ownerId,walletId,JSON.stringify(second),second.expiresAt]);
      let attempts = 0;
      const uncertain = createTradeBridge({ ...deps, store: { ...store, async loadQuote(id, owner) { return id === second.id && owner === ownerId ? second : null; } },
        async submit() { attempts++; throw new Error('Fixture transport lost the response'); } });
      const value = await uncertain.prepare(request, { quoteId: second.id });
      const signature = await requestReviewedSignature(value, value.review, account.address, async ({ params }) => account.signTypedData(JSON.parse(params[1])));
      const body = { challengeId: value.id, signature };
      assert.equal((await uncertain.execute(request, body)).state, 'unknown');
      assert.equal((await uncertain.execute(request, body)).state, 'unknown');
      assert.equal(attempts, 1);
    });
    await t.test('ordinary client roles cannot read quotes/challenges or claim another submission', async () => {
      for (const role of ['anon','authenticated']) {
        await db.exec(`set role ${role}`);
        try {
          for (const table of ['gambo_execution_quotes','gambo_signing_challenges']) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
          await assert.rejects(db.query('select public.gambo_claim_signature($1,$2)', [challenge.id, ownerId]), /permission denied/);
        } finally { await db.exec('reset role'); }
      }
    });
  } finally { await db.close(); }
});
