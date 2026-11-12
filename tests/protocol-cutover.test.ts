import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, erc1155Abi, erc20Abi, decodeFunctionData, hashTypedData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { provisioningReviewSchema, setupApprovalCalls, SETUP_ACKNOWLEDGEMENT, DUAL_V2_SETUP_ACKNOWLEDGEMENT, SETUP_CONTRACTS, validateProvisioningChallenge } from '@gambo/core/wallet-provisioning';
import { walletBatchSchema } from '@gambo/core/wallet-actions';
import { POLYGON_USDCE } from '@gambo/core/collateral-offramp';
import { acceptanceFixture, closeAcceptanceDatabase } from './solo-acceptance-fixtures';
import { decodeConfirmedSellFills, reconcileSellFills } from '../src/lib/server/exits/recovery';
import type { SellRecord } from '../src/lib/server/exits/runtime';
after(closeAcceptanceDatabase);
import { OrderSide, OrderType } from '@polymarket/client';
import { createDraft } from '@gambo/core/bets';
import { protocolExchange, tradingIdMatchesProtocol, type MarketProtocolVersion } from '@gambo/core/markets';
import { orderTypedDataSchema, type TradeReview } from '@gambo/core/signing';
import { ownedPositionSchema } from '@gambo/core/portfolio';
import { rawEvent } from './fixtures';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import { deriveDepositWalletCandidates } from '../src/lib/server/accounts/sdk-setup';
import { createSDKSession, prepareSDKOrder, assertOrderProtocol } from '../src/lib/server/trading/sdk-signing';
import { createSDKSingleQuoteDependencies } from '../src/lib/server/trading/quote-runtime';
import { createSingleQuote, createBasketSingleChild } from '../src/lib/server/trading/quotes';
import { decodeConfirmedBuyFills, assertReceiptPositionTransfers, orderFilledAbi, type OrderReceiptLog } from '../src/lib/server/operations/order-receipts';
import { createSDKSellQuote } from '../src/lib/server/exits/sdk';
import { walletSetupRequirements } from '../src/lib/server/accounts/wallet';
import type { FinancialAssessment } from '../src/lib/server/security/financial-policy';
import type { QuoteCreationContext } from '../src/lib/server/trading/quote-contract';

// All transports below are in-memory recorded-schema fixtures, NOT venue or customer acceptance.
// Ephemeral keys/crypto and recorded RPC schemas only: no customer key,
// external fetch/RPC or live provider write is used.
const now = Date.parse('2099-01-01T00:00:00Z');
const owner = `0x${'4'.repeat(40)}`;
const wallet = deriveDepositWalletCandidates(owner).candidates.beacon;
const builderCode = `0x${'b'.repeat(64)}`;
const condition = `0x${'a'.repeat(64)}`;
const ownerId = '00000000-0000-4000-8000-000000000001', walletId = '00000000-0000-4000-8000-000000000002';
const legacy = ['1099511751232', '1099512282097'];
const position = (module: number, index = 0) => ((BigInt(module) << 248n) + (17n << 120n) + BigInt(index)).toString();
function event(version: MarketProtocolVersion, module = 1) {
  const raw = rawEvent();
  Object.assign(raw.markets[0]!, { version, outcomes: '["Yes","No"]', conditionId: condition,
    clobTokenIds: JSON.stringify(legacy), positionIds: [position(module), position(module, 1)], comboStatus: 'enabled' });
  return raw;
}
function normalize(raw: unknown) { return normalizeGammaEvent(raw, { competition: 'nfl', seriesId: '12185' }); }
function context(mode: 'single' | 'basket' = 'single'): QuoteCreationContext {
  return { actor: { id: ownerId, did: 'did:privy:recorded-protocol-test' }, builderCode, now,
    wallet: { id: walletId, ownerId, ownerEoa: owner, depositWallet: wallet,
      credentials: { key: 'recorded-only', secret: 'cmVjb3JkZWQtb25seQ==', passphrase: 'recorded-only' } },
    draft: createDraft({ mode, text: 'Recorded exact outcomes', budgetUnits: mode === 'basket' ? '20000000' : '10000000',
      legs: [{ eventId: '101', marketId: '1001', outcomeIndex: 0 }, ...(mode === 'basket' ? [{ eventId: '101', marketId: '1002', outcomeIndex: 0 }] : [])],
      ...(mode === 'basket' ? { weightsBps: [5000, 5000] } : {}) }, ownerId) };
}
async function sdk(assetId: string, negRisk = false, module = 'v1_ctf', conditionRef = condition) {
  // SDK 0.14.0 token/book wire schemas require bytes32; on-chain V2 can be bytes31.
  const wireCondition = conditionRef.length === 64 ? `${conditionRef}00` : conditionRef;
  const requests: { method: string; path: string; asset: string | null; type: string | null }[] = [];
  const transport: typeof fetch = async (input, init) => {
    const r = new Request(input, init), u = new URL(r.url);
    requests.push({ method: r.method, path: u.pathname, asset: u.searchParams.get('token_id'), type: u.searchParams.get('asset_type') });
    assert.equal(r.method, 'GET', 'No financial or provisioning POST permitted');
    if (u.pathname === '/deployed') return Response.json({ deployed: true });
    if (u.pathname === '/auth/api-keys') return Response.json({ apiKeys: ['recorded-only'] });
    if (u.pathname.startsWith('/markets-by-token/')) return Response.json({ condition_id: wireCondition });
    if (u.pathname.startsWith('/clob-markets/')) return Response.json({ fd: { r: 0.02, e: 1 }, mts: 0.01, nr: negRisk, t: [{ t: assetId, o: 'Yes' }] });
    if (u.pathname.startsWith('/fees/builder-fees/')) return Response.json({ builder_maker_fee_rate_bps: 0, builder_taker_fee_rate_bps: 100 });
    if (u.pathname === '/book') return Response.json({ market: wireCondition, asset_id: assetId, timestamp: String(now - 10),
      bids: [{ price: '0.5', size: '100' }], asks: [{ price: '0.5', size: '100' }], min_order_size: '5', tick_size: '0.01', neg_risk: negRisk, hash: 'e'.repeat(40) });
    if (u.pathname === '/v2/tokens') return Response.json({ data: [{ token_id: assetId, condition_id: wireCondition, structural_condition_id: null,
      module, outcome_index: 0, clob_index: 0, outcome: 'Yes', opposite_token_id: null, resolved: false, final_price: null, title: 'Recorded fixture',
      market_slug: null, closed: false, neg_risk: negRisk, neg_risk_market_id: null, question_index: null, event_id: 101, event_slug: null }] });
    if (u.pathname === '/balance-allowance/update') return new Response(null, { status: 200 });
    if (u.pathname === '/balance-allowance') return Response.json({ balance: '100000000', allowances: Object.fromEntries(['v1', 'v2'].map(v => [protocolExchange(v as MarketProtocolVersion, negRisk).exchange, '100000000'])) });
    throw new Error('Unexpected recorded SDK path');
  };
  const credentials = { key: 'recorded-only', secret: 'cmVjb3JkZWQtb25seQ==', passphrase: 'recorded-only' };
  const session = await createSDKSession(owner, wallet, credentials, credentials, { fetch: transport, readOnly: true, allowSellPreparation: true });
  return { session, requests };
}
function dependencies(session: Awaited<ReturnType<typeof sdk>>['session'], catalog: NonNullable<ReturnType<typeof normalize>>) {
  return createSDKSingleQuoteDependencies(session, { loadEvent: async () => catalog, now: () => now,
    async verifyEvidence() { return { observedAt: new Date(now - 10).toISOString(), expiresAt: new Date(now + 10000).toISOString(),
      fees: { sourceRef: 'EXPLICIT-RECORDED-NOT-ACCEPTANCE', validUntil: new Date(now + 10000).toISOString(), platformRate: '0.02',
        platformExponent: 1, builderTakerBps: '100', rounding: 'aggregate-ceil-collateral' } }; } });
}

test('Gamma selects explicit v1/v2 IDs with both fields present and rejects missing/unsupported/mismatched evidence', () => {
  assert.equal(normalize(event('v1'))!.markets[0]!.outcomes[0]!.clobTokenId, legacy[0]);
  assert.equal(normalize(event('v2'))!.markets[0]!.outcomes[0]!.clobTokenId, position(1));
  for (const patch of [{ version: undefined }, { version: 'V2' }, { version: '2' }, { version: 'v3' },
    { outcomes: undefined }, { outcomes: '["Yes"]' }, { outcomes: '["Yes","Yes"]' }, { positionIds: [] },
    { positionIds: [position(1)] }, { positionIds: [position(1), position(1)] }, { positionIds: ['abc', '2'] },
    { positionIds: legacy }, { positionIds: JSON.stringify([position(1), position(1, 1)]) },
    { positionIds: [(1n << 256n).toString(), position(1, 1)] }]) {
    const raw = event('v2'); Object.assign(raw.markets[0]!, patch); assert.equal(normalize(raw), null);
  }
  for (const ids of [[], [position(1), position(1, 1)], ['123456', '654321'], ['1e12', legacy[1]]]) {
    const raw = event('v1'); raw.markets[0]!.clobTokenIds = JSON.stringify(ids); assert.equal(normalize(raw), null);
  }
  const raw = event('v2'); Object.assign(raw.markets[0]!, { clobTokenIds: '["broken"]', conditionId: `0x${'a'.repeat(62)}` });
  assert.equal(normalize(raw)!.markets[0]!.conditionId?.length, 64, 'V2 bytes31 condition retained');
});

test('actual SDK HTTP preparation binds v1 standard/neg-risk and v2 binary/neg-risk/Combo domains; wrong domain/exchange fails', async () => {
  for (const [version, negRisk, module] of [['v1', false, 1], ['v1', true, 1], ['v2', false, 1], ['v2', true, 2], ['v2', false, 3]] as const) {
    const assetId = version === 'v1' ? legacy[0]! : position(module), f = await sdk(assetId, negRisk);
    const plan = { route: 'clob', kind: 'market', protocol: { version, negRisk }, request: { assetId, side: OrderSide.BUY, amount: '10', maxPrice: '0.5', builderCode, orderType: OrderType.FOK } } as const;
    const prepared = await prepareSDKOrder(f.session, plan), expected = protocolExchange(version, negRisk);
    assert.equal(prepared.typedData.domain.version, expected.domainVersion);
    assert.equal(prepared.typedData.domain.verifyingContract.toLowerCase(), expected.exchange);
    assert.equal(prepared.typedData.message.contents.makerAmount, '10000000');
    assert.equal(prepared.typedData.message.contents.takerAmount, '20000000');
    assertOrderProtocol(prepared.typedData, assetId, { version, negRisk });
    const wrong = structuredClone(prepared.typedData);
    wrong.domain.version = version === 'v1' ? '3' : '2';
    assert.equal(orderTypedDataSchema.safeParse(wrong).success, false);
    const other = protocolExchange(version === 'v1' ? 'v2' : 'v1', false);
    wrong.domain.version = other.domainVersion; wrong.domain.verifyingContract = other.exchange;
    assert.throws(() => assertOrderProtocol(wrong, assetId, { version, negRisk }), /protocol/);
    assert.throws(() => assertOrderProtocol(prepared.typedData, assetId, { version: version === 'v1' ? 'v2' : 'v1', negRisk }), /protocol/);
    assert.ok(f.requests.some(r => r.path === `/markets-by-token/${assetId}`));
  }
  assert.equal(tradingIdMatchesProtocol('123456', 'v1'), false, 'tiny old fixtures occupy SDK V2 namespace');
});

test('connected catalog -> fresh Single terms -> captured SDK uses V2 IDs, and mixed-version Basket children retain distinct protocols', async () => {
  const first = normalize(event('v1'))!, second = normalize(event('v2'))!;
  second.markets[0]!.id = '1002'; first.markets.push(second.markets[0]!);
  const ctx = context('basket');
  for (let index = 0; index < 2; index++) {
    const market = first.markets[index]!, asset = market.outcomes[0]!.clobTokenId!, f = await sdk(asset);
    const deps = dependencies(f.session, first), leg = ctx.draft.input.legs[index]!;
    const child = await createBasketSingleChild(ctx, { leg, legKey: `101:${market.id}:0`, allInCapUnits: '10000000' }, deps);
    assert.equal(child.assetId, asset); assert.ok(BigInt(child.quote.cost.totalDebitUnits) <= 10000000n);
    assert.equal(child.execution.plan.route, 'clob');
    if (child.execution.plan.route === 'clob') assert.equal(child.execution.plan.protocol!.version, index ? 'v2' : 'v1');
  }
  const catalog = normalize(event('v2'))!, f = await sdk(position(1));
  const result = await createSingleQuote(context(), dependencies(f.session, catalog));
  assert.equal(result.mode, 'single');
  delete catalog.markets[0]!.protocolVersion;
  await assert.rejects(createSingleQuote(context(), dependencies(f.session, catalog)), /protocol/);
});

function exactTopics(input: Parameters<typeof encodeEventTopics>[0]): `0x${string}`[] {
  return encodeEventTopics(input).map(topic => { if (typeof topic !== 'string') throw new Error('Exact recorded event topic required'); return topic; });
}
function transfer(contract: string, id: string, quantity: bigint, side: 'BUY' | 'SELL', index = 1): OrderReceiptLog {
  const exchange = protocolExchange('v2', false).exchange as `0x${string}`, from = (side === 'BUY' ? exchange : wallet) as `0x${string}`, to = (side === 'BUY' ? wallet : exchange) as `0x${string}`;
  return { address: contract, logIndex: index, topics: exactTopics({ abi: erc1155Abi, eventName: 'TransferSingle', args: { operator: exchange, from, to } }),
    data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [BigInt(id), quantity]) };
}
test('BUY/SELL receipt ledger follows original signed exchange, not Single mode; floor amounts and fees remain exact', async () => {
  const contracts = walletSetupRequirements().contracts, f = await sdk(position(1));
  const prepared = await prepareSDKOrder(f.session, { route: 'clob', kind: 'market', protocol: { version: 'v2', negRisk: false },
    request: { assetId: position(1), side: OrderSide.BUY, amount: '10', maxPrice: '0.5', builderCode, orderType: OrderType.FOK } });
  const order = { ...prepared.typedData.message.contents, makerAmount: '3', takerAmount: '10' };
  const review = { mode: 'single', exchange: prepared.typedData.domain.verifyingContract, depositWallet: wallet, order } as TradeReview;
  const digest = `0x${'d'.repeat(64)}` as `0x${string}`, tx = `0x${'e'.repeat(64)}`;
  const fill: OrderReceiptLog = { address: review.exchange, logIndex: 0,
    topics: exactTopics({ abi: orderFilledAbi, eventName: 'OrderFilled', args: { orderHash: digest, maker: wallet as `0x${string}`, taker: owner as `0x${string}` } }),
    data: encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }],
      [0, BigInt(order.tokenId), 1n, 3n, 1n, builderCode as `0x${string}`, order.metadata as `0x${string}`]) };
  const movement = transfer(contracts.positionManager, order.tokenId, 3n, 'BUY');
  const decode = (logs: OrderReceiptLog[]) => decodeConfirmedBuyFills({ review, orderDigest: digest, transactionHash: tx, logs, builderBps: 0n, builderRounding: 'floor-bps-of-collateral' });
  assert.deepEqual(decode([fill, movement]).map(f => [f.principalUnits, f.quantityUnits, f.platformFeeUnits]), [['1', '3', '1']]);
  assert.throws(() => decode([fill, { ...movement, address: contracts.conditionalTokens }]), /contract mismatch/);
  assert.throws(() => decode([fill]), /movements differ/);
  for (const version of ['v1', 'v2'] as const) for (const side of ['BUY', 'SELL'] as const) {
    const contract = version === 'v1' ? contracts.conditionalTokens : contracts.positionManager;
    const input = { exchange: protocolExchange(version, false).exchange, wallet, tokenId: order.tokenId, side, quantity: 7n, logs: [transfer(contract, order.tokenId, 7n, side)] };
    assertReceiptPositionTransfers(input);
    assert.throws(() => assertReceiptPositionTransfers({ ...input, logs: [transfer(version === 'v1' ? contracts.positionManager : contracts.conditionalTokens, order.tokenId, 7n, side)] }), /mismatch/);
  }
  // Mutating today's catalog cannot change receipt settlement identity.
  const changed = event('v1'); changed.markets[0]!.version = 'v1'; assert.equal(decode([fill, movement]).length, 1);
});

test('actual SDK SELL binds authoritative token module and refreshes the correct CONDITIONAL ledger', async () => {
  for (const [version, negRisk, module] of [['v1', false, 'v1_ctf'], ['v1', true, 'v1_ctf'], ['v2', false, 'binary']] as const) {
    const id = version === 'v1' ? legacy[0]! : position(1), conditionId = version === 'v1' ? condition : condition.slice(0, -2), f = await sdk(id, negRisk, module, conditionId);
    const positionValue = ownedPositionSchema.parse({ key: `clob:${id}`, ownerId, walletId, depositWallet: wallet, asset: { kind: 'clob', tokenId: id, conditionId },
      label: 'Recorded only', mode: 'single', draftRevisionId: null, ownedUnits: '20000000', reservedUnits: '0', availableUnits: '20000000', costBasisUnits: null,
      costBasisMethod: 'unknown', indicativeValueUnits: null, observedAt: new Date(now).toISOString(), resolution: { state: 'unknown', observedAt: new Date(now).toISOString(), sourceRef: 'recorded-only' } });
    const assessment = { purposes: ['sell'], feePolicy: { sourceRef: 'RECORDED-ONLY', builderRounding: 'floor-bps-of-collateral' }, sponsorshipApprovalId: 'RECORDED-ONLY', expiresAt: now + 10000 } as FinancialAssessment;
    const result = await createSDKSellQuote({ session: f.session, position: positionValue, sizeUnits: '10000000', ownerEoa: owner, builderCode, assessment, now: () => now });
    assert.equal(result.prepared.typedData.domain.version, version === 'v1' ? '2' : '3');
    assert.equal(result.quote.grossReceiveUnits, '5000000');
    assert.equal(BigInt(result.quote.netReceiveUnits) + BigInt(result.quote.venueFeeUnits) + BigInt(result.quote.builderFeeUnits), 5000000n);
    const refresh = f.requests.find(r => r.path === '/balance-allowance/update')!;
    assert.equal(refresh.type, version === 'v1' ? 'CONDITIONAL' : 'CONDITIONAL-V2'); assert.equal(refresh.asset, id);
    assert.ok(f.requests.some(r => r.path === '/balance-allowance' && r.type === refresh.type && r.asset === id));
  }
});

test('SELL floor recovery requires exact original ledger movements, including colliding numeric IDs', async () => {
  const id = position(1), f = await sdk(id);
  const p = await prepareSDKOrder(f.session, { route: 'clob', kind: 'market', protocol: { version: 'v2', negRisk: false }, request: { assetId: id, side: OrderSide.BUY, amount: '10', maxPrice: '0.5', builderCode, orderType: OrderType.FOK } });
  const typedData = structuredClone(p.typedData); Object.assign(typedData.message.contents, { side: 1, makerAmount: '10', takerAmount: '3' });
  const digest = `0x${'d'.repeat(64)}`, transactionHash = `0x${'e'.repeat(64)}`, c = walletSetupRequirements().contracts;
  const record = { signing_digest: digest, state: 'unknown', result: {}, payload: { prepared: { typedData, builderBps: '0' }, challenge: { quote: { depositWallet: wallet, sizeUnits: '10', netReceiveUnits: '3', venueFeeUnits: '0', builderFeeUnits: '0' } } } } as unknown as SellRecord;
  const log: OrderReceiptLog = { address: typedData.domain.verifyingContract, logIndex: 0, topics: exactTopics({ abi: orderFilledAbi, eventName: 'OrderFilled', args: { orderHash: digest as `0x${string}`, maker: wallet as `0x${string}`, taker: owner as `0x${string}` } }),
    data: encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }], [1, BigInt(id), 7n, 2n, 0n, builderCode as `0x${string}`, typedData.message.contents.metadata as `0x${string}`]) };
  const movement = transfer(c.positionManager, id, 7n, 'SELL');
  const fills = decodeConfirmedSellFills(record, transactionHash, [log, movement]);
  assert.equal(fills[0]!.netReceiveUnits, '2'); assert.equal(reconcileSellFills(record, fills).state, 'partially_filled');
  assert.throws(() => decodeConfirmedSellFills(record, transactionHash, [log]), /movements differ/);
  assert.throws(() => decodeConfirmedSellFills(record, transactionHash, [log, { ...movement, address: c.conditionalTokens }]), /contract mismatch/);
  assert.equal(tradingIdMatchesProtocol((BigInt(id) | (1n << 40n)).toString(), 'v1'), true, 'reserved bits beat module prefix');
});

test('versioned finite adapter approval preserves historical review bytes and real EIP-712 digest/signature', async () => {
  const signer = privateKeyToAccount(generatePrivateKey()), time = Date.now(), cap = '20000000';
  const base = { id: crypto.randomUUID(), ownerId, ownerDid: 'did:privy:recorded-only', walletId, ownerEoa: signer.address, depositWallet: wallet, chainId: 137, phase: 'APPROVALS', allowanceUnits: cap, issuedAt: new Date(time).toISOString(), expiresAt: new Date(time + 120000).toISOString(), sponsorshipApprovalId: 'RECORDED-ONLY', assessmentId: crypto.randomUUID(), credentialNonce: null, credentialTimestamp: null };
  const old = provisioningReviewSchema.parse({ ...base, acknowledgement: SETUP_ACKNOWLEDGEMENT, calls: setupApprovalCalls(cap) });
  const fresh = provisioningReviewSchema.parse({ ...base, approvalVersion: 'dual-v2', acknowledgement: DUAL_V2_SETUP_ACKNOWLEDGEMENT, calls: setupApprovalCalls(cap, 'dual-v2') });
  const batch = (calls: typeof old.calls) => walletBatchSchema.parse({ domain: { name: 'DepositWallet', version: '1', chainId: 137, verifyingContract: wallet }, primaryType: 'Batch', types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], Batch: [{ name: 'wallet', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }, { name: 'calls', type: 'Call[]' }], Call: [{ name: 'target', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }] }, message: { wallet, nonce: '7', deadline: String(Math.floor(time / 1000) + 600), calls } });
  const original = { review: old, typedData: batch(old.calls) }, bytes = JSON.stringify(original), digest = hashTypedData(original.typedData as never), signature = await signer.signTypedData(original.typedData as never);
  assert.equal(old.calls.length, 10); assert.equal(fresh.calls.length, 12);
  validateProvisioningChallenge(original, old, signer.address, time);
  validateProvisioningChallenge({ review: fresh, typedData: batch(fresh.calls) }, fresh, signer.address, time);
  assert.equal(JSON.stringify(original), bytes); assert.equal(hashTypedData(original.typedData as never), digest);
  const { verifySetupSignature } = await import('../src/lib/server/accounts/provision-sdk');
  assert.equal(await verifySetupSignature(original, signature), true);
  assert.throws(() => validateProvisioningChallenge({ ...original, typedData: batch(fresh.calls) }, old, signer.address, time), /exact reviewed/);
  assert.throws(() => provisioningReviewSchema.parse({ ...fresh, acknowledgement: SETUP_ACKNOWLEDGEMENT }));
  for (const call of fresh.calls) {
    if (call.target === SETUP_CONTRACTS.collateral.toLowerCase()) { const decoded = decodeFunctionData({ abi: erc20Abi, data: call.data as `0x${string}` }); assert.equal(decoded.functionName, 'approve'); if (decoded.functionName === 'approve') assert.equal(decoded.args[1], BigInt(cap)); }
  }
  const adapter20 = fresh.calls.find(c => c.target === SETUP_CONTRACTS.collateral.toLowerCase() && decodeFunctionData({ abi: erc20Abi, data: c.data as `0x${string}` }).args?.[0]?.toString().toLowerCase() === SETUP_CONTRACTS.negRiskAdapter.toLowerCase());
  assert.ok(adapter20); assert.match(fresh.acknowledgement, /ALL of my positions/);
});

test('recorded actual SDK Combo BUY -> original receipt -> fractional SELL integrates real crypto and composed SQL', async () => {
  const f = await acceptanceFixture(POLYGON_USDCE);
  try {
    await f.fundAndWrap(false);
    const firstMarket = f.event.markets[0]!;
    delete firstMarket.protocolVersion;
    await assert.rejects(f.quote('combo'), /Combo-enabled/);
    firstMarket.protocolVersion = 'v1';
    await assert.rejects(f.quote('combo'), /Combo-enabled/);
    firstMarket.protocolVersion = 'v2';
    const produced = await f.quote('combo'), challenge = await f.bridge.prepare(f.request, { quoteId: produced.quote.id }), signature = await f.signBuy(challenge);
    await f.bridge.execute(f.request, { challengeId: challenge.id, signature });
    await f.recover(challenge.id);
    const lot = (await f.lotRows())[0]!, size = BigInt(lot.remaining_units) / 3n + 1n;
    const sale = await f.sell(lot, size, true);
    assert.ok(sale.net > 0n); assert.equal((await f.lotRows())[0]!.remaining_units, String(BigInt(lot.remaining_units) - size));
    assert.ok(f.reads.includes('/v2/tokens')); assert.ok(f.reads.includes('/balance-allowance/update')); assert.ok(f.reads.includes('/balance-allowance'));
    assert.equal(await f.pending(), false);
  } finally { await f.db.exec('reset role'); }
});
