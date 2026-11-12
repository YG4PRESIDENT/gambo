import { createSecureClient, OrderSide, OrderType, SignerType, WalletType, type SecureClient, type Signer, type SignedOrder, type ComboQuote, type ServiceClient } from '@polymarket/client';
import { builderApiKey } from '@polymarket/client/node';
import { prepareLimitOrder, prepareMarketOrder, postOrder } from '@polymarket/client/actions';
import { concatHex, hashStruct, stringToHex, toHex, verifyTypedData, type TypedData } from 'viem';
import { z } from '@gambo/core/validation';
import { ORDER_TYPE, orderTypedDataSchema, signatureSchema, type OrderTypedData } from '@gambo/core/signing';
import { sellTypedDataSchema, type SellTypedData } from '@gambo/core/sell-signing';
import { protocolExchange, tradingIdMatchesProtocol, type MarketProtocolVersion } from '@gambo/core/markets';

export type OrderProtocolBinding = { version: MarketProtocolVersion; negRisk: boolean };
/** Bind the SDK's selected exchange/domain AND ID namespace to authoritative market evidence. */
export function assertOrderProtocol(data: OrderTypedData | SellTypedData, assetId: string, protocol: OrderProtocolBinding): void {
  const expected = protocolExchange(protocol.version, protocol.negRisk);
  if (!tradingIdMatchesProtocol(assetId, protocol.version) || data.message.contents.tokenId !== assetId
    || data.domain.version !== expected.domainVersion || data.domain.verifyingContract.toLowerCase() !== expected.exchange) {
    throw new Error('Signed asset/exchange differs from authoritative market protocol');
  }
}

type PrepareLimitOrderRequest = Parameters<typeof prepareLimitOrder>[1];
type PrepareMarketOrderRequest = Parameters<typeof prepareMarketOrder>[1];
/** Only an explicit authoritative rejection is definite. Transport/schema errors stay unknown. */
export class DefiniteSubmissionFailure extends Error {
  constructor(readonly providerStatus: string, readonly providerRef?: string) {
    super('The venue explicitly rejected this submission.');
  }
}
export type VenueCredentials = { key: string; secret: string; passphrase: string };
export type SDKClient = SecureClient;
export type SDKSession = { client: SDKClient; captured: () => OrderTypedData | null; sellCaptured?: () => SellTypedData | null };
export type VenuePlan =
  | { route: 'clob'; kind: 'limit'; request: PrepareLimitOrderRequest; protocol?: OrderProtocolBinding }
  | { route: 'clob'; kind: 'market'; request: PrepareMarketOrderRequest; protocol?: OrderProtocolBinding }
  | { route: 'combo'; quote: ComboQuote };
export type PreparedOrder = { typedData: OrderTypedData; orderType: string; expiration: number; postOnly: boolean; route: 'clob' | 'combo'; rfqId?: string; quoteId?: string };
const jsonSafe = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v) => typeof v === 'bigint' ? v.toString() : v));
const comboPreparations = new WeakSet<SDKSession>();

/** No user private key and no server signing authority. Any unexpected signer request fails. */
export async function createSDKSession(owner: string, wallet: string, credentials: VenueCredentials, builder: VenueCredentials,
  options: { fetch?: typeof fetch; walletSubmissionBody?: string; readOnly?: boolean; allowRfqRequest?: boolean; allowSellPreparation?: boolean } = {}): Promise<SDKSession> {
  let captured: OrderTypedData | null = null;
  let sellCaptured: SellTypedData | null = null;
  const signer: Signer = {
    async getAddress() { return owner as Awaited<ReturnType<Signer['getAddress']>>; },
    async signTypedData(payload) {
      if (options.allowSellPreparation) {
        const sell = sellTypedDataSchema.safeParse(jsonSafe(payload));
        if (sell.success) { sellCaptured = sell.data; throw new Error('CLIENT_SELL_SIGNATURE_REQUIRED'); }
      }
      captured = orderTypedDataSchema.parse(jsonSafe(payload));
      throw new Error('CLIENT_SIGNATURE_REQUIRED');
    },
    async signMessage() { throw new Error('Unapproved signing operation'); },
    async sendTransaction() { throw new Error('User-authorized Relayer provisioning is required separately'); },
  };
  let initializing = true, walletPostAttempted = false, orderPostAttempted = false, rfqPostAttempted = false, rfqAcceptAttempted = false;
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    // No initialization write, deployment, credentials rotation, or implicit approval.
    if (initializing && !['GET', 'HEAD'].includes(request.method)) throw new Error('Trading sessions cannot provision wallets or derive credentials. Complete reviewed account setup separately.');
    const mutating = !['GET','HEAD'].includes(request.method);
    const rfqCreate = url.origin === 'https://combos-rfq-gateway-builder.polymarket.com' && request.method === 'POST' && url.pathname === '/v1/builder/rfq/requests' && !url.search;
    if (options.readOnly && mutating && !(options.allowRfqRequest && rfqCreate)) throw new Error('Read-only SDK session cannot submit, cancel, sign or provision.');
    if (url.origin === 'https://combos-rfq-gateway-builder.polymarket.com' && request.method === 'POST' && url.pathname.endsWith('/accept')) {
      if (rfqAcceptAttempted) throw new Error('Original RFQ acceptance cannot be automatically repeated.');
      rfqAcceptAttempted = true;
    }
    if (rfqCreate) {
      if (rfqPostAttempted) throw new Error('Original RFQ creation is never automatically repeated.');
      rfqPostAttempted = true;
    }
    if (url.origin === 'https://clob.polymarket.com' && mutating && ['/order','/orders'].includes(url.pathname)) {
      if (request.method !== 'POST' || url.pathname !== '/order' || orderPostAttempted) throw new Error('Only one original order may be submitted per claimed SDK session.');
      orderPostAttempted = true; // set before I/O; SDK HTTP retries cannot rebroadcast
    }
    if (url.origin === 'https://relayer-v2.polymarket.com' && mutating) {
      if (request.method !== 'POST' || url.pathname !== '/submit' || url.search || walletPostAttempted
        || !options.walletSubmissionBody || await request.clone().text() !== options.walletSubmissionBody) {
        throw new Error('Only the original claimed wallet-action envelope may be submitted once.');
      }
      walletPostAttempted = true; // before I/O; transport loss never grants an SDK retry
    }
    return (options.fetch ?? fetch)(new Request(request, { redirect: 'error' }));
  };
  const client = await createSecureClient({ signer, wallet, credentials: credentials as Parameters<typeof createSecureClient>[0]['credentials'], apiKey: builderApiKey(builder), fetch: transport });
  initializing = false;
  if (client.account.signerType !== SignerType.OWNER || client.account.walletType !== WalletType.DEPOSIT_WALLET
    || client.account.signer.toLowerCase() !== owner.toLowerCase() || client.account.wallet.toLowerCase() !== wallet.toLowerCase()) throw new Error('Account is not the exact owner-controlled Deposit Wallet');
  return { client, captured: () => { const value = captured; captured = null; return value; },
    ...(options.allowSellPreparation ? { sellCaptured: () => { const value = sellCaptured; sellCaptured = null; return value; } } : {}) };
}

/** SDK constructs signing data. Nothing is signed or submitted in the prepare step. */
export async function prepareSDKOrder(session: SDKSession, plan: VenuePlan): Promise<PreparedOrder> {
  if (plan.route === 'clob') {
    const workflow = plan.kind === 'limit' ? await prepareLimitOrder(session.client, plan.request) : await prepareMarketOrder(session.client, plan.request);
    const step = await workflow.next();
    if (step.done || step.value.kind !== 'signOrder') throw new Error('Unexpected SDK signing workflow');
    let typedData: OrderTypedData;
    try {
      typedData = orderTypedDataSchema.parse(jsonSafe(step.value.payload));
      if (plan.protocol) assertOrderProtocol(typedData, plan.request.assetId ?? plan.request.tokenId!, plan.protocol);
    } finally { await workflow.return(undefined as never); }
    const orderType = plan.kind === 'limit' ? (plan.request.expiration ? OrderType.GTD : OrderType.GTC) : (plan.request.orderType ?? OrderType.FOK);
    return { typedData, orderType, expiration: plan.kind === 'limit' ? plan.request.expiration ?? 0 : 0, postOnly: plan.kind === 'limit' && plan.request.postOnly === true, route: 'clob' };
  }
  // SDK Combo acceptance has no public prepare-only method. The restricted signer
  // captures its SDK-generated payload and deliberately stops before the POST.
  if (plan.quote.direction !== OrderSide.BUY) throw new Error('Only reviewed BUY acceptance is supported');
  if (!tradingIdMatchesProtocol(plan.quote.positionId,'v2') || BigInt(plan.quote.positionId)>>248n !== 3n) throw new Error('An actual combinatorial V2 position is required for Combo acceptance');
  if (comboPreparations.has(session)) throw new Error('Concurrent Combo preparation on one SDK session is not allowed');
  comboPreparations.add(session);
  session.captured(); // discard any previous capture; never reuse another quote's bytes
  try {
    try { await session.client.acceptComboQuote(plan.quote); } catch {
      const typedData = session.captured();
      if (!typedData) throw new Error('Combo preparation failed before the signing handoff');
      assertOrderProtocol(typedData, plan.quote.positionId, { version: 'v2', negRisk: false });
      return { typedData, orderType: 'RFQ', expiration: 0, postOnly: false, route: 'combo', rfqId: plan.quote.rfqId, quoteId: plan.quote.quoteId };
    }
    throw new Error('SDK unexpectedly accepted without a client signature');
  } finally { comboPreparations.delete(session); }
}

/** ERC-7739 envelope exactly matches the pinned SDK; a raw 65-byte EOA signature is insufficient. */
export function wrapOrderSignature(data: OrderTypedData, rawSignature: string): `0x${string}` {
  const signature = signatureSchema.parse(rawSignature) as `0x${string}`;
  const domainSeparator = hashStruct({ data: data.domain, primaryType: 'EIP712Domain', types: { EIP712Domain: data.types.EIP712Domain } });
  const contentsHash = hashStruct({ data: data.message.contents, primaryType: 'Order', types: { Order: data.types.Order } });
  return concatHex([signature, domainSeparator, contentsHash, stringToHex(ORDER_TYPE), toHex(ORDER_TYPE.length, { size: 2 })]);
}
export async function verifyOwnerSignature(data: OrderTypedData, signature: string, owner: string): Promise<boolean> {
  try { return await verifyTypedData<TypedData, string>({ ...data, domain: { ...data.domain, verifyingContract: data.domain.verifyingContract as `0x${string}` }, address: owner as `0x${string}`, signature: signatureSchema.parse(signature) as `0x${string}` }); }
  catch { return false; }
}
export function materializeOrder(prepared: PreparedOrder, rawSignature: string): SignedOrder {
  // Never let an unreviewed persisted transport envelope change signed BUY semantics.
  orderTypedDataSchema.parse(prepared.typedData);
  if (!Number.isSafeInteger(prepared.expiration) || prepared.expiration < 0 || typeof prepared.postOnly !== 'boolean'
    || (prepared.route === 'combo' ? prepared.orderType !== 'RFQ' || prepared.expiration !== 0 || prepared.postOnly
      : ![OrderType.GTC, OrderType.GTD, OrderType.FOK, OrderType.FAK].includes(prepared.orderType as OrderType))) {
    throw new Error('Invalid persisted submission envelope');
  }
  return { ...prepared.typedData.message.contents, side: OrderSide.BUY, orderType: prepared.orderType as OrderType,
    signature: wrapOrderSignature(prepared.typedData, rawSignature), expiration: prepared.expiration,
    ...(prepared.postOnly ? { postOnly: true } : {}),
  } as SignedOrder;
}

/** Preserve the exact original RFQ salt, order and raw bytes across requests. */
export function comboAcceptancePayload(prepared: PreparedOrder, signature: string): { path: string; body: string } {
  if (prepared.route !== 'combo' || !prepared.rfqId || !prepared.quoteId) throw new Error('A persisted Combo acceptance is required');
  const { salt, maker, signer, tokenId, makerAmount, takerAmount, signatureType, timestamp, metadata, builder, signature: wrapped } = materializeOrder(prepared, signature);
  return {
    path: `/v1/builder/rfq/requests/${encodeURIComponent(prepared.rfqId)}/accept`,
    body: JSON.stringify({ quote_id: prepared.quoteId, signed_order: { salt, maker, signer, tokenId, makerAmount, takerAmount, side: 0, signatureType, timestamp, metadata, builder, signature: wrapped } }),
  };
}

/** SDK endpoint-specific account+builder auth on canonical original bytes, never
 * acceptComboQuote() here: that high-level method generates a replacement nonce.
 */
export async function submitOriginalComboEnvelope(session: SDKSession, path: string, body: string): Promise<unknown> {
  if (!/^\/v1\/builder\/rfq\/requests\/[^/?#]+\/accept$/.test(path) || JSON.stringify(JSON.parse(body)) !== body) throw new Error('Original canonical RFQ acceptance required');
  const originalId = decodeURIComponent(path.split('/')[5]!);
  if (originalId === '.' || originalId === '..' || originalId.includes('/')) throw new Error('Opaque original RFQ identifier required');
  const gateway = (session.client as SecureClient & { builderGateway: ServiceClient }).builderGateway;
  const result = await gateway.post(path, { json: JSON.parse(body), timeout: 15000 });
  const identity = z.object({ rfq_id: z.string() }).parse(result);
  if (identity.rfq_id !== originalId) throw new Error('Original RFQ acknowledgement identity changed');
  return result;
}

/** Business-level failure in an HTTP 200 response is not an accepted order. */
export function comboSubmissionResult(raw: unknown, rfqId: string): { providerRef: string; providerStatus: string } {
  const result = z.object({ status: z.string().min(1), error: z.unknown().optional() }).passthrough().parse(raw);
  const status = result.status.toUpperCase();
  if (['FAILED', 'EXPIRED', 'CANCELED'].includes(status)) throw new DefiniteSubmissionFailure(result.status, rfqId);
  if (result.error || !['ACCEPTED', 'AWAITING_MAKER_CONFIRMATION', 'EXECUTING', 'MATCHED', 'MINED', 'CONFIRMED', 'FILLED', 'RETRYING'].includes(status)) {
    throw new Error('RFQ acceptance requires reconciliation');
  }
  // Even FILLED here is only an acknowledgement; fills need owned settlement evidence.
  return { providerRef: rfqId, providerStatus: result.status };
}

export async function submitSDKClob(session: SDKSession, prepared: PreparedOrder, signature: string): Promise<{ providerRef: string; providerStatus: string }> {
  const result = z.object({ ok: z.boolean().optional(), code: z.string().optional(), success: z.boolean().optional(), errorMsg: z.string().optional(), errorCode: z.string().optional(),
    orderId: z.string().optional(), orderID: z.string().optional(), id: z.string().optional(), status: z.string().optional(),
  }).passthrough().parse(await postOrder(session.client)(materializeOrder(prepared, signature)));
  const id = result.orderId ?? result.orderID ?? result.id;
  if (result.ok === false && !id) throw new DefiniteSubmissionFailure(result.code ?? 'REJECTED');
  if (result.success === false && !id) throw new DefiniteSubmissionFailure(result.status ?? 'REJECTED');
  if (result.success === false || result.errorMsg || result.errorCode || !id || !result.status) throw new Error('Venue acceptance requires reconciliation');
  return { providerRef: id, providerStatus: result.status };
}
