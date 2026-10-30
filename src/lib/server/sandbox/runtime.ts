import 'server-only';
import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { hashMessage, verifyMessage, verifyTypedData } from 'viem';
import { z } from '@gambo/core/validation';
import { draftInputSchema } from '@gambo/core/bets';
import { formatUnits } from '@gambo/core/money';
import { moneyAddressSchema } from '@gambo/core/funding';
import { signatureSchema } from '@gambo/core/signing';
import { SANDBOX_DOMAIN, SANDBOX_TYPES, sandboxAccountSchema, sandboxQuoteSchema, sandboxQuoteRequestSchema,
  sandboxPrice, newSandboxAccount, applySandboxQuote, type SandboxAccount, type SandboxQuote, type SandboxPreview } from '@gambo/core/sandbox';
import { ApiError } from '../api-v1';
import { matchSandboxTake, pricedSandboxLegs, sandboxCatalog } from './catalog';
import { assertSandboxRequest, sandboxActor as actor, sandboxDatabase as database, sandboxKey as key, sandboxIssuer as issuer } from './access';
export { assertSandboxRequest } from './access';
import { copilotTake } from './copilot';
import { compareKalshiLeg, kalshiFeedStatus } from '../reference/kalshi';
import { polymarketTermsHash } from '../reference/equivalence';
import { sandboxMark } from '@gambo/core/sandbox-marks';
import { readSquadRoom, squadWrite, assertRoomBinding } from './rooms';

async function token(payload: Record<string, unknown>, audience: string, expiresIn: string) {
  return new SignJWT(payload).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiresIn).sign(key());
}
async function readAccount(owner: string): Promise<SandboxAccount> {
  const { data, error } = await database().from('gambo_sandbox_accounts').select('payload').eq('owner_eoa', owner).single();
  if (error || !data) throw new ApiError(503, 'SANDBOX_STORAGE', 'Could not load your practice account.');
  const account = sandboxAccountSchema.parse(data.payload);
  if (account.owner.toLowerCase() !== owner) throw new Error('Sandbox ownership mismatch');
  return account;
}
async function preview(input: z.infer<typeof draftInputSchema>, source: 'live' | 'practice'): Promise<SandboxPreview> {
  const value = sandboxPrice(input, await pricedSandboxLegs(input, source));
  const catalog = await sandboxCatalog(source);
  const edges = await Promise.all(value.legs.map((leg) => {
    const event = catalog.catalog.events.find((event) => event.id === leg.eventId), market = event?.markets.find((market) => market.id === leg.marketId);
    const fresh = catalog.source === 'live' && Date.now() - Date.parse(catalog.catalog.fetchedAt) < 15000;
    return compareKalshiLeg(leg, { model: true, rules: market?.rules ?? '', ...(fresh && event && market ? { event, market, polymarketTermsHash: polymarketTermsHash(event,market,leg.outcomeIndex) } : {}) });
  }));
  const principal = BigInt(value.principalUnits);
  const allocations = 'allocations' in value ? value.allocations : undefined;
  const edgeSaved = edges.reduce((sum, edge, i) => {
    if (!edge.referenceAskPpm || (edge.improvementBps ?? 0) <= 0) return sum;
    const allocated = allocations?.[i]?.principalUnits ?? (principal / BigInt(edges.length)).toString();
    return sum + BigInt(allocated) * 1000000n / BigInt(edge.executionAskPpm) - BigInt(allocated) * 1000000n / BigInt(edge.referenceAskPpm);
  }, 0n);
  return { ...value, edges, edgeSavedUnits: edgeSaved.toString(), fingerprint: hashMessage(JSON.stringify(value)), expiresAt: new Date(Date.now() + 60000).toISOString() };
}
function typedQuote(owner: string, request: z.infer<typeof sandboxQuoteRequestSchema>, amount: string, result: string, details: SandboxPreview | null, extra: Pick<SandboxQuote, 'squad' | 'mark' | 'fuelCredits'> = {}): SandboxQuote {
  const id = randomUUID(), issuedAt = new Date().toISOString(), expiresAt = new Date(Date.now() + 60000).toISOString();
  const base = { realm: 'sandbox' as const, id, owner, kind: request.kind, draftRevisionId: request.kind === 'buy' ? request.draftRevisionId : null, amountUnits: amount, resultUnits: result,
    positionId: 'positionId' in request ? request.positionId : null, outcome: request.kind === 'redeem' ? request.outcome : null,
    recipient: request.kind === 'withdraw' ? request.recipient ?? null : null, preview: details, issuedAt, expiresAt, ...extra };
  const parsed = sandboxQuoteSchema.parse({ ...base, typedData: { domain: SANDBOX_DOMAIN, types: SANDBOX_TYPES, primaryType: 'SandboxAction', message: {
    operationId: hashMessage(id), quoteHash: hashMessage(JSON.stringify(base)), owner, amount, resultUnits: result,
    nonce: hashMessage(`sandbox-only:${id}`), deadline: String(Math.ceil(Date.parse(expiresAt) / 1000)), purpose: request.kind,
  } } });
  const { typedData, ...canonical } = parsed;
  typedData.message.quoteHash = hashMessage(JSON.stringify(canonical));
  return parsed;
}
async function quote(owner: string, raw: unknown) {
  const request = sandboxQuoteRequestSchema.parse(raw);
  const priced = request.kind === 'buy' ? await preview(request.input, request.source) : null;
  if (request.kind === 'buy' && request.squad) await assertRoomBinding(owner, request.squad, request.input);
  for (let attempt = 0; attempt < 4; attempt++) {
    const account = await readAccount(owner);
    let amount = '0', result = '0';
    const extra: Pick<SandboxQuote, 'squad' | 'mark' | 'fuelCredits'> = {};
    if (request.kind === 'buy' && request.squad) extra.squad = request.squad;
    if (request.kind === 'buy') {
      if (account.positions.some((position) => position.draftRevisionId === request.draftRevisionId)) throw new ApiError(409, 'SANDBOX_ALREADY_PLACED', 'This slip is already in My Bets.');
      amount = priced!.stakeUnits; result = priced!.payoutUnits;
    }
    else if (request.kind === 'fuel_topup') { amount = '4990000'; result = '0'; extra.fuelCredits = 20;
      if (BigInt(account.balanceUnits) < 4990000n) throw new ApiError(409, 'SANDBOX_FUNDS', 'Add practice funds before this Fuel top-up.');
    }
    else if (request.kind === 'add_funds' || request.kind === 'withdraw') {
      if (BigInt(request.amountUnits) > 1000000000000n) throw new ApiError(400, 'SANDBOX_AMOUNT', 'Choose an amount up to $1,000,000.');
      amount = request.amountUnits; result = amount;
      if (request.kind === 'withdraw' && BigInt(amount) > BigInt(account.balanceUnits)) throw new ApiError(409, 'SANDBOX_FUNDS', 'Choose an amount within your balance.');
    } else {
      const position = account.positions.find((position) => position.id === request.positionId);
      if (!position || position.state !== 'open') throw new ApiError(409, 'SANDBOX_POSITION_CLOSED', 'This bet is already closed.');
      if (position.squad) extra.squad = position.squad;
      if (request.kind === 'sell') extra.mark = { units: sandboxMark(position).toString(), observedAt: new Date().toISOString(), source: 'sandbox-model' };
      result = request.kind === 'sell' ? (BigInt(extra.mark!.units) * 99n / 100n).toString() : request.outcome === 'win' ? position.payoutUnits : '0';
    }
    const value = typedQuote(owner, request, amount, result, priced, extra);
    const next = { ...account, version: account.version + 1, quotes: [...account.quotes.slice(-39), value] };
    const stored = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: next, p_room: value.squad ?? null, p_action: value.kind });
    if (stored.error) throw new ApiError(503, 'SANDBOX_STORAGE', 'Could not save this practice review.');
    if (stored.data?.conflict) continue;
    return { quote: value, matchesPreview: request.kind === 'buy' && request.previewFingerprint === priced!.fingerprint };
  }
  throw new ApiError(409, 'SANDBOX_BUSY', 'Your account changed. Try again.');
}
async function execute(owner: string, raw: unknown) {
  const input = z.object({ quoteId: z.uuid(), signature: signatureSchema }).strict().parse(raw);
  for (let attempt = 0; attempt < 5; attempt++) {
    const account = await readAccount(owner);
    const prior = account.receipts.find((receipt) => receipt.id === input.quoteId);
    if (prior) return { account, receipt: prior, replayed: true };
    const original = account.quotes.find((entry) => entry.id === input.quoteId);
    if (!original) throw new ApiError(404, 'SANDBOX_REVIEW_NOT_FOUND', 'Refresh your original practice review.');
    if (!await verifyTypedData({ ...original.typedData, address: owner as `0x${string}`, signature: input.signature as `0x${string}` } as never)) {
      throw new ApiError(403, 'SANDBOX_SIGNATURE', 'This practice signature does not match the original review.');
    }
    if (original.kind === 'buy' && original.squad) await assertRoomBinding(owner, original.squad, original.preview!.input);
    const result = applySandboxQuote(account, original, Date.now());
    const stored = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: result.account,
      p_operation: original.id, p_fingerprint: hashMessage(JSON.stringify(original)), p_result: result.receipt, p_room: original.squad ?? null, p_action: original.kind });
    if (stored.error) throw new ApiError(503, 'SANDBOX_STATUS_UNKNOWN', 'Check the original practice order status.');
    if (stored.data?.conflict) continue;
    return stored.data;
  }
  throw new ApiError(409, 'SANDBOX_BUSY', 'Check your original order status.');
}
async function fuelAction(owner: string, raw: unknown) {
  const input = z.object({ id: z.uuid(), kind: z.enum(['deep_scan', 'hedge']), input: draftInputSchema, source: z.enum(['live', 'practice']) }).strict().parse(raw);
  const fingerprint = hashMessage(JSON.stringify({ kind: input.kind, input: input.input, source: input.source }));
  const existing = await readAccount(owner), found = existing.fuelActions.find((action) => action.id === input.id);
  const assertSame = (action: typeof found) => { if (action && (action.kind !== input.kind || (action.fingerprint && action.fingerprint !== fingerprint))) throw new ApiError(409, 'FUEL_IDEMPOTENCY_CONFLICT', 'This analysis ID belongs to different original inputs.'); };
  if (found) { assertSame(found); return { action: found, account: existing }; }
  if (existing.fuel < 1) throw new ApiError(409, 'FUEL_EMPTY', 'Top up Fuel to run another analysis.');
  const priced = await preview(input.input, input.source);
  for (let attempt = 0; attempt < 5; attempt++) {
    const account = await readAccount(owner), previous = account.fuelActions.find((action) => action.id === input.id);
    if (previous) { assertSame(previous); return { action: previous, account }; }
    if (account.fuel < 1) throw new ApiError(409, 'FUEL_EMPTY', 'Top up Fuel to run another analysis.');
    const positive = priced.edges?.filter((edge) => (edge.improvementBps ?? 0) > 0).length ?? 0;
    const summary = input.kind === 'deep_scan'
      ? `${positive}/${priced.legs.length} positive reference-price comparisons. ${priced.edges?.some((edge) => edge.source === 'model') ? 'Sandbox reference model, not an observed Kalshi edge.' : 'Read-only reference prices; fees/depth can change the comparison.'} ${priced.input.mode === 'basket' ? 'Independent payouts; all-hit total' : 'All-hit potential return'} $${formatUnits(BigInt(priced.payoutUnits))}. No orders were placed.`
      : priced.input.mode === 'single' ? `Equal-payout model: opposing exposure would require about $${formatUnits(BigInt(priced.payoutUnits) * (1000000n - BigInt(priced.legs[0]!.pricePpm) + 2000n) / 1000000n)} additional principal, before fees. This is a calculation, not an available hedge quote or an order.`
      : 'Opposite legs do not hedge every losing Combo scenario. Mixed results can lose both all-hit Combos. Basket legs can be reviewed independently; this calculator never places a hedge.';
    const action = { id: input.id, kind: input.kind, fingerprint, createdAt: new Date().toISOString(), heading: input.kind === 'deep_scan' ? 'Deep Edge Scan' : 'Auto-Hedge Calculator', summary };
    const next = sandboxAccountSchema.parse({ ...account, version: account.version + 1, fuel: account.fuel - 1, fuelActions: [...account.fuelActions, action] });
    const saved = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: next });
    if (saved.error) throw new ApiError(503, 'FUEL_STATUS_UNKNOWN', 'Refresh this same analysis ID before trying again.');
    if (!saved.data?.conflict) return { action, account: next };
  }
  throw new ApiError(409, 'FUEL_BUSY', 'Refresh your original analysis.');
}
export async function sandboxRead(request: Request, path: string) {
  assertSandboxRequest(request);
  if (path.startsWith('debug/')) return (await import('../debug/local')).debugRead(request, path);
  if (path.startsWith('rooms/')) return { room: await readSquadRoom(request, path.split('/')[1]!, request.headers.has('authorization') ? await actor(request) : undefined) };
  if (path === 'reference') return { feed: await kalshiFeedStatus() };
  if (path === 'config') return { realm: 'sandbox', enabled: true, initialBalanceUnits: '1000000000' };
  if (path === 'catalog') {
    const params = new URL(request.url).searchParams;
    const source = params.get('source') === 'practice' ? 'practice' : 'live';
    const competition = z.enum(['nfl', 'cfb', 'nba']).parse(params.get('competition') ?? 'nfl');
    const q = (params.get('q') ?? '').slice(0, 120).toLowerCase();
    const result = await sandboxCatalog(source);
    const events = result.catalog.events.filter((event) => event.competition === competition);
    const markets = events.flatMap((event) => event.markets).filter((market) => market.clobStatus === 'open' && (!q || `${market.question} ${market.outcomes.map((outcome) => outcome.label).join(' ')}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(/moneyline/i.test(b.marketType)) - Number(/moneyline/i.test(a.marketType))).slice(0, 40);
    return { markets, events: events.map(({ markets: _markets, ...event }) => event), source: result.source, priceKind: 'indicative', realm: 'sandbox' };
  }
  if (path === 'state') return { account: await readAccount(await actor(request)) };
  throw new ApiError(404, 'NOT_FOUND', 'Not found.');
}
export async function sandboxWrite(request: Request, path: string, raw: unknown) {
  assertSandboxRequest(request);
  if (path.startsWith('debug/')) return (await import('../debug/local')).debugWrite(request, path, raw);
  if (path === 'rooms' || path.startsWith('rooms/')) return squadWrite(request, path.split('/'), raw);
  if (path === 'copilot') {
    const input = z.object({ text: z.string().min(1).max(4000), source: z.enum(['live', 'practice']), quick: z.enum(['tnf', 'fade_favorite', 'safe_parlay']).optional(), passingConfirmed: z.boolean().optional() }).strict().parse(raw);
    return copilotTake(input.text, input.source, input.quick, input.passingConfirmed);
  }
  if (path === 'fuel') return fuelAction(await actor(request), raw);
  if (path === 'telemetry') { await actor(request); const rows = await database().from('gambo_sandbox_operations').select('id,result').limit(200);
    if (rows.error) throw new ApiError(503, 'TELEMETRY_UNAVAILABLE', 'Dev receipt telemetry is unavailable.');
    const fees = (rows.data ?? []).filter((value) => value.result?.builderFeeUnits !== undefined);
    return { realm: 'sandbox', asset: 'virtual_usd', feeUnits: fees.reduce((sum, value) => sum + BigInt(value.result.builderFeeUnits), 0n).toString(),
      trades: fees.filter((value) => value.result.kind === 'buy').length, bounded: true, maximumReceipts: 200, actualUsdcCaptured: null };
  }
  if (path === 'challenge') {
    const { address } = z.object({ address: moneyAddressSchema }).strict().parse(raw);
    const challenge = await token({ address: address.toLowerCase(), nonce: randomUUID(), realm: 'sandbox' }, 'gambo-sandbox-challenge', '2m');
    return { challenge, message: `Sign in to Gambo Local Sandbox\nAccount: ${address.toLowerCase()}\nChallenge: ${challenge}` };
  }
  if (path === 'login') {
    const input = z.object({ challenge: z.string().max(8192), signature: signatureSchema }).strict().parse(raw);
    const { payload } = await jwtVerify(input.challenge, key(), { algorithms: ['HS256'], issuer, audience: 'gambo-sandbox-challenge' });
    const address = moneyAddressSchema.parse(payload.address).toLowerCase();
    const message = `Sign in to Gambo Local Sandbox\nAccount: ${address}\nChallenge: ${input.challenge}`;
    if (!await verifyMessage({ address: address as `0x${string}`, message, signature: input.signature as `0x${string}` })) throw new ApiError(401, 'SANDBOX_LOGIN', 'Could not sign in to the sandbox.');
    const created = await database().from('gambo_sandbox_accounts').upsert({ owner_eoa: address, payload: newSandboxAccount(address) }, { onConflict: 'owner_eoa', ignoreDuplicates: true });
    if (created.error) throw new ApiError(503, 'SANDBOX_STORAGE', 'Restart the local sandbox to finish setup.');
    return { token: await token({ sub: address, realm: 'sandbox' }, 'gambo-sandbox-session', '1d'), account: await readAccount(address) };
  }
  if (path === 'interpret') {
    const input = z.object({ text: z.string().min(1).max(4000), source: z.enum(['live', 'practice']).default('live') }).strict().parse(raw);
    return matchSandboxTake(input.text, input.source);
  }
  if (path === 'preview') {
    const input = z.object({ input: draftInputSchema, source: z.enum(['live', 'practice']).default('live') }).strict().parse(raw);
    return { preview: await preview(input.input, input.source) };
  }
  if (path === 'cancel') {
    const owner = await actor(request), { quoteId } = z.object({ quoteId: z.uuid() }).strict().parse(raw);
    for (let attempt = 0; attempt < 5; attempt++) {
      const account = await readAccount(owner);
      const receipt = account.receipts.find((entry) => entry.id === quoteId);
      if (receipt) return { receipt, canceled: false };
      const next = { ...account, version: account.version + 1, quotes: account.quotes.filter((entry) => entry.id !== quoteId) };
      const result = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: next });
      if (result.error) throw new ApiError(503, 'SANDBOX_STORAGE', 'Check the original order status.');
      if (!result.data?.conflict) return { canceled: true };
    }
    throw new ApiError(409, 'SANDBOX_BUSY', 'Check the original order status.');
  }
  if (path === 'quote') return quote(await actor(request), raw);
  if (path === 'execute') return execute(await actor(request), raw);
  throw new ApiError(404, 'NOT_FOUND', 'Not found.');
}
