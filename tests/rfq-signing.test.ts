import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, OrderSide, SignerType, WalletType, buildHmacSignature, type ComboQuote, type SecureClient } from '@polymarket/client';
import { acceptComboQuote } from '@polymarket/client/actions';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { orderTypedDataSchema, type OrderTypedData } from '@gambo/core/signing';
import { comboAcceptancePayload, prepareSDKOrder, verifyOwnerSignature, type SDKSession } from '../src/lib/server/trading/sdk-signing';

// Official SDK construction + real cryptography; no remote RFQ, account or money.
test('Combo SDK prepares a type-3 acceptance without posting, preserving original nonce and HMAC bytes', async () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  let captured: OrderTypedData | null = null;
  let posts = 0;
  const client = {
    environment: (createPublicClient() as unknown as { environment: unknown }).environment,
    account: { signer: owner.address, wallet: `0x${'2'.repeat(40)}`, signerType: SignerType.OWNER, walletType: WalletType.DEPOSIT_WALLET },
    hasBuilderApiKey: true,
    signer: { async signTypedData(value: unknown) {
      captured = orderTypedDataSchema.parse(JSON.parse(JSON.stringify(value, (_k,v) => typeof v === 'bigint' ? v.toString() : v)));
      throw new Error('CLIENT_SIGNATURE_REQUIRED');
    } },
    builderGateway: { async post() { posts++; throw new Error('Must not post before client consent'); } },
  } as unknown as SecureClient;
  client.acceptComboQuote = (quote) => acceptComboQuote(client, quote);
  const session: SDKSession = { client, captured() { const value = captured; captured = null; return value; } };
  const quote = { rfqId: 'fixture/rfq', quoteId: 'fixture-quote', builderCode: `0x${'1'.repeat(64)}`, direction: OrderSide.BUY,
    positionId: ((3n<<248n)+(17n<<120n)).toString(), makerAmount: '20', takerAmount: '40', totalRequired: '20', blendedPrice: '0.5', expiresAt: Date.now()+60_000 } as unknown as ComboQuote;
  const prepared = await prepareSDKOrder(session, { route: 'combo', quote });
  assert.equal(posts, 0);
  assert.equal(prepared.typedData.primaryType, 'TypedDataSign');
  assert.equal(prepared.typedData.domain.version, '3');
  assert.equal(prepared.typedData.message.contents.makerAmount, '20000000');
  assert.equal(prepared.typedData.message.contents.tokenId, quote.positionId);
  const signature = await owner.signTypedData(prepared.typedData as never);
  assert.equal(await verifyOwnerSignature(prepared.typedData, signature, owner.address), true);
  const request = comboAcceptancePayload(prepared, signature);
  const body = JSON.parse(request.body);
  assert.equal(request.path, '/v1/builder/rfq/requests/fixture%2Frfq/accept');
  assert.equal(body.signed_order.salt, prepared.typedData.message.contents.salt);
  assert.equal(typeof body.signed_order.salt, 'string');
  assert.equal(body.signed_order.signatureType, 3);
  assert.equal(body.signed_order.expiration, undefined);
  assert.deepEqual(comboAcceptancePayload(JSON.parse(JSON.stringify(prepared)), signature), request);
  const secret = Buffer.from('fixture-hmac-secret').toString('base64');
  const mac = await buildHmacSignature(secret, 1_800_000_000, 'POST', request.path, request.body);
  assert.notEqual(mac, await buildHmacSignature(secret, 1_800_000_000, 'POST', request.path, request.body+' '));
  await assert.rejects(prepareSDKOrder(session, { route: 'combo', quote: { ...quote, makerAmount: 'bad' } as unknown as ComboQuote }), /before the signing handoff/);
  await assert.rejects(prepareSDKOrder(session, { route: 'combo', quote: { ...quote, positionId: ((1n<<248n)+(17n<<120n)).toString() } as unknown as ComboQuote }), /combinatorial V2/);
  assert.equal(posts, 0);
});
