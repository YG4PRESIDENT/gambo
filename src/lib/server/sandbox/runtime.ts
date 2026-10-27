import 'server-only';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { SignJWT, jwtVerify } from 'jose';
import { hashMessage, verifyMessage, verifyTypedData } from 'viem';
import { z } from '@gambo/core/validation';
import { draftInputSchema } from '@gambo/core/bets';
import { moneyAddressSchema } from '@gambo/core/funding';
import { signatureSchema } from '@gambo/core/signing';
import { SANDBOX_DOMAIN, SANDBOX_TYPES, sandboxAccountSchema, sandboxQuoteSchema, sandboxQuoteRequestSchema,
  sandboxPrice, newSandboxAccount, applySandboxQuote, type SandboxAccount, type SandboxQuote, type SandboxPreview } from '@gambo/core/sandbox';
import { ApiError } from '../api-v1';
import { matchSandboxTake, pricedSandboxLegs, sandboxCatalog } from './catalog';

const issuer = 'gambo-local-sandbox';
export function assertSandboxRequest(request: Request): void {
  const host = new URL(request.url).hostname;
  let localDatabase = false;
  try { localDatabase = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.SUPABASE_URL ?? '').hostname); } catch { /* disabled */ }
  if (process.env.SANDBOX_EXECUTION_MODE !== 'true' || process.env.GAMBO_LOCAL_PROFILE !== 'true' || !localDatabase
    || !['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(host)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
}
function key(): Uint8Array {
  const value = process.env.GAMBO_SANDBOX_JWT_SECRET;
  if (!value || value.length < 48) throw new ApiError(503, 'SANDBOX_SETUP', 'Restart the local sandbox.');
  return new TextEncoder().encode(value);
}
function database() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function token(payload: Record<string, unknown>, audience: string, expiresIn: string) {
  return new SignJWT(payload).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiresIn).sign(key());
}
async function actor(request: Request): Promise<string> {
  const raw = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!raw || raw.length > 8192) throw new ApiError(401, 'SANDBOX_SIGN_IN', 'Sign in to continue.');
  try {
    const { payload } = await jwtVerify(raw, key(), { algorithms: ['HS256'], issuer, audience: 'gambo-sandbox-session' });
    if (payload.realm !== 'sandbox') throw new Error('Wrong realm');
    return moneyAddressSchema.parse(payload.sub).toLowerCase();
  } catch { throw new ApiError(401, 'SANDBOX_SIGN_IN', 'Sign in to continue.'); }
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
  return { ...value, fingerprint: hashMessage(JSON.stringify(value)), expiresAt: new Date(Date.now() + 60000).toISOString() };
}
function typedQuote(owner: string, request: z.infer<typeof sandboxQuoteRequestSchema>, amount: string, result: string, details: SandboxPreview | null): SandboxQuote {
  const id = randomUUID(), issuedAt = new Date().toISOString(), expiresAt = new Date(Date.now() + 60000).toISOString();
  const base = { realm: 'sandbox' as const, id, owner, kind: request.kind, draftRevisionId: request.kind === 'buy' ? request.draftRevisionId : null, amountUnits: amount, resultUnits: result,
    positionId: 'positionId' in request ? request.positionId : null, outcome: request.kind === 'redeem' ? request.outcome : null,
    recipient: request.kind === 'withdraw' ? request.recipient ?? null : null, preview: details, issuedAt, expiresAt };
  return sandboxQuoteSchema.parse({ ...base, typedData: { domain: SANDBOX_DOMAIN, types: SANDBOX_TYPES, primaryType: 'SandboxAction', message: {
    operationId: hashMessage(id), quoteHash: hashMessage(JSON.stringify(base)), owner, amount, resultUnits: result,
    nonce: hashMessage(`sandbox-only:${id}`), deadline: String(Math.ceil(Date.parse(expiresAt) / 1000)), purpose: request.kind,
  } } });
}
async function quote(owner: string, raw: unknown) {
  const request = sandboxQuoteRequestSchema.parse(raw);
  const priced = request.kind === 'buy' ? await preview(request.input, request.source) : null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const account = await readAccount(owner);
    let amount = '0', result = '0';
    if (request.kind === 'buy') {
      if (account.positions.some((position) => position.draftRevisionId === request.draftRevisionId)) throw new ApiError(409, 'SANDBOX_ALREADY_PLACED', 'This slip is already in My Bets.');
      amount = priced!.stakeUnits; result = priced!.payoutUnits;
    }
    else if (request.kind === 'add_funds' || request.kind === 'withdraw') {
      if (BigInt(request.amountUnits) > 1000000000000n) throw new ApiError(400, 'SANDBOX_AMOUNT', 'Choose an amount up to $1,000,000.');
      amount = request.amountUnits; result = amount;
      if (request.kind === 'withdraw' && BigInt(amount) > BigInt(account.balanceUnits)) throw new ApiError(409, 'SANDBOX_FUNDS', 'Choose an amount within your balance.');
    } else {
      const position = account.positions.find((position) => position.id === request.positionId);
      if (!position || position.state !== 'open') throw new ApiError(409, 'SANDBOX_POSITION_CLOSED', 'This bet is already closed.');
      result = request.kind === 'sell' ? position.cashOutUnits : request.outcome === 'win' ? position.payoutUnits : '0';
    }
    const value = typedQuote(owner, request, amount, result, priced);
    const next = { ...account, version: account.version + 1, quotes: [...account.quotes.slice(-39), value] };
    const stored = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: next });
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
    const result = applySandboxQuote(account, original, Date.now());
    const stored = await database().rpc('gambo_sandbox_commit', { p_owner: owner, p_version: account.version, p_payload: result.account,
      p_operation: original.id, p_fingerprint: hashMessage(JSON.stringify(original)), p_result: result.receipt });
    if (stored.error) throw new ApiError(503, 'SANDBOX_STATUS_UNKNOWN', 'Check the original practice order status.');
    if (stored.data?.conflict) continue;
    return stored.data;
  }
  throw new ApiError(409, 'SANDBOX_BUSY', 'Check your original order status.');
}
export async function sandboxRead(request: Request, path: string) {
  assertSandboxRequest(request);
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
