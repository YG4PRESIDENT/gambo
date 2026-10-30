import { z } from './validation';
import { draftInputSchema, legSchema, legKey, type DraftInput } from './bets';
import { moneyAddressSchema } from './funding';
import { positiveUnitsSchema, unitsSchema, allocateUnits } from './money';
import { sharpEdgeSchema } from './supertake';
import { squadBindingSchema } from './squads';

export const SANDBOX_DOMAIN = { name: 'Gambo Local Sandbox', version: '1', chainId: 31337,
  verifyingContract: '0x00000000000000000000000000000000000a11ce' } as const;
export const SANDBOX_TYPES = { SandboxAction: [
  { name: 'operationId', type: 'bytes32' }, { name: 'quoteHash', type: 'bytes32' }, { name: 'owner', type: 'address' },
  { name: 'amount', type: 'uint256' }, { name: 'resultUnits', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
  { name: 'deadline', type: 'uint256' }, { name: 'purpose', type: 'string' },
] } as const;
export const sandboxKindSchema = z.enum(['buy', 'sell', 'redeem', 'add_funds', 'withdraw', 'fuel_topup']);
export type SandboxKind = z.infer<typeof sandboxKindSchema>;
export const sandboxPricedLegSchema = z.object({ ...legSchema.unwrap().shape, label: z.string().min(1).max(500),
  pricePpm: positiveUnitsSchema.refine((value) => BigInt(value) < 1000000n),
  source: z.enum(['live-reference', 'cached-reference', 'practice-fixture']) }).strict();
export type SandboxPricedLeg = z.infer<typeof sandboxPricedLegSchema>;
export const sandboxPreviewSchema = z.object({ realm: z.literal('sandbox'), input: draftInputSchema,
  legs: z.array(sandboxPricedLegSchema).min(1).max(10), stakeUnits: positiveUnitsSchema, principalUnits: positiveUnitsSchema,
  builderFeeUnits: unitsSchema, spreadUnits: unitsSchema, pricePpm: positiveUnitsSchema, payoutUnits: positiveUnitsSchema,
  oddsPpm: positiveUnitsSchema, pricingSource: z.enum(['live-reference', 'cached-reference', 'practice-fixture', 'sandbox-joint-model', 'sandbox-basket-model']),
  allocations: z.array(z.object({ legKey: z.string(), weightBps: z.number().int().positive(), stakeUnits: positiveUnitsSchema,
    principalUnits: positiveUnitsSchema, builderFeeUnits: unitsSchema, payoutUnits: positiveUnitsSchema, executionAskPpm: positiveUnitsSchema }).strict()).max(10).optional(),
  combinedProbabilityPpm: positiveUnitsSchema.optional(), edges: z.array(sharpEdgeSchema).max(10).optional(), edgeSavedUnits: unitsSchema.optional(),
  fingerprint: z.string().regex(/^0x[0-9a-f]{64}$/), expiresAt: z.iso.datetime() }).strict();
export type SandboxPreview = z.infer<typeof sandboxPreviewSchema>;
export const sandboxQuoteSchema = z.object({ realm: z.literal('sandbox'), id: z.uuid(), owner: moneyAddressSchema,
  kind: sandboxKindSchema, draftRevisionId: z.uuid().nullable(), amountUnits: unitsSchema, resultUnits: unitsSchema, positionId: z.uuid().nullable(),
  outcome: z.enum(['win', 'loss']).nullable(), recipient: moneyAddressSchema.nullable(), preview: sandboxPreviewSchema.nullable(),
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(), squad: squadBindingSchema.optional(), fuelCredits: z.union([z.literal(10), z.literal(20)]).optional(),
  mark: z.object({ units: positiveUnitsSchema, observedAt: z.iso.datetime(), source: z.literal('sandbox-model') }).strict().optional(),
  typedData: z.object({ domain: z.object({ name: z.literal(SANDBOX_DOMAIN.name), version: z.literal('1'), chainId: z.literal(31337),
    verifyingContract: z.literal(SANDBOX_DOMAIN.verifyingContract) }).strict(), primaryType: z.literal('SandboxAction'),
    types: z.object({ SandboxAction: z.array(z.object({ name: z.string(), type: z.string() }).strict()).length(8) }).strict(),
    message: z.object({ operationId: z.string().regex(/^0x[0-9a-f]{64}$/), quoteHash: z.string().regex(/^0x[0-9a-f]{64}$/), owner: moneyAddressSchema,
      amount: unitsSchema, resultUnits: unitsSchema, nonce: z.string().regex(/^0x[0-9a-f]{64}$/), deadline: positiveUnitsSchema, purpose: sandboxKindSchema }).strict(),
  }).strict(),
}).strict().superRefine((quote, ctx) => {
  const message = quote.typedData.message;
  if (JSON.stringify(quote.typedData.types.SandboxAction) !== JSON.stringify(SANDBOX_TYPES.SandboxAction)
    || quote.owner.toLowerCase() !== message.owner.toLowerCase() || message.purpose !== quote.kind || message.amount !== quote.amountUnits
    || message.resultUnits !== quote.resultUnits || Date.parse(quote.expiresAt) <= Date.parse(quote.issuedAt)
    || BigInt(message.deadline) * 1000n < BigInt(Date.parse(quote.expiresAt))) ctx.addIssue({ code: 'custom', message: 'Sandbox signing terms changed' });
});
export type SandboxQuote = z.infer<typeof sandboxQuoteSchema>;
export const sandboxPositionSchema = z.object({ id: z.uuid(), quoteId: z.uuid(), draftRevisionId: z.uuid(), mode: z.enum(['single', 'combo', 'basket']),
  take: z.string().max(4000), legs: z.array(sandboxPricedLegSchema).min(1).max(10),
  stakeUnits: positiveUnitsSchema, payoutUnits: positiveUnitsSchema, cashOutUnits: unitsSchema,
  state: z.enum(['open', 'cashed_out', 'redeemed', 'lost']), openedAt: z.iso.datetime(), closedAt: z.iso.datetime().nullable(),
  returnedUnits: unitsSchema, groupId: z.uuid().optional(), squad: squadBindingSchema.optional() }).strict();
export type SandboxPosition = z.infer<typeof sandboxPositionSchema>;
export const sandboxReceiptSchema = z.object({ id: z.uuid(), realm: z.literal('sandbox'), kind: sandboxKindSchema,
  reference: z.string().startsWith('sandbox:'), amountUnits: unitsSchema, resultUnits: unitsSchema,
  positionId: z.uuid().nullable(), balanceAfterUnits: unitsSchema, createdAt: z.iso.datetime(),
  builderFeeUnits: unitsSchema.optional(), fuelCredits: z.number().int().nonnegative().optional() }).strict();
export type SandboxReceipt = z.infer<typeof sandboxReceiptSchema>;
export const sandboxAccountSchema = z.object({ realm: z.literal('sandbox'), owner: moneyAddressSchema, displayName: z.literal('Local Player'),
  balanceUnits: unitsSchema, version: z.number().int().nonnegative(), positions: z.array(sandboxPositionSchema).max(200),
  receipts: z.array(sandboxReceiptSchema).max(1000), quotes: z.array(sandboxQuoteSchema).max(40),
  fuel: z.number().int().min(0).max(100000).default(5),
  fuelActions: z.array(z.object({ id: z.uuid(), kind: z.enum(['deep_scan', 'hedge']), createdAt: z.iso.datetime(),
    heading: z.string(), summary: z.string().max(2000), fingerprint: z.string().regex(/^0x[0-9a-f]{64}$/).optional() }).strict()).max(500).default([]) }).strict();
export type SandboxAccount = z.infer<typeof sandboxAccountSchema>;
export const sandboxQuoteRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('buy'), draftRevisionId: z.uuid(), input: draftInputSchema, source: z.enum(['live', 'practice']).default('live'), previewFingerprint: z.string().optional(), squad: squadBindingSchema.optional() }).strict(),
  z.object({ kind: z.literal('sell'), positionId: z.uuid() }).strict(),
  z.object({ kind: z.literal('redeem'), positionId: z.uuid(), outcome: z.enum(['win', 'loss']) }).strict(),
  z.object({ kind: z.literal('add_funds'), amountUnits: positiveUnitsSchema }).strict(),
  z.object({ kind: z.literal('fuel_topup') }).strict(),
  z.object({ kind: z.literal('withdraw'), amountUnits: positiveUnitsSchema, recipient: moneyAddressSchema.optional() }).strict(),
]);
export type SandboxQuoteRequest = z.infer<typeof sandboxQuoteRequestSchema>;

/** Explicit local model, NEVER a venue price, RFQ or permission for real finance. */
export function sandboxPrice(input: DraftInput, legs: SandboxPricedLeg[]) {
  draftInputSchema.parse(input);

  if (legs.length !== input.legs.length || legs.some((leg, index) => legKey(leg) !== legKey(input.legs[index]!))) throw new Error('Exact market selections changed.');
  const scale = 1000000n, stake = BigInt(input.budgetUnits);
  if (stake > 1000000000000n) throw new Error('The practice stake limit is $1,000,000.');
  const fee = (stake * 50n + 9999n) / 10000n, principal = stake - fee;
  if (principal <= 0n) throw new Error('Increase the stake.');
  if (input.mode === 'basket') {
    const stakes = allocateUnits(stake, input.weightsBps);
    const fees = stakes.map((value) => value * fee / stake);
    let left = fee - fees.reduce((a, b) => a + b, 0n);
    for (const { i } of stakes.map((value, i) => ({ i, r: value * fee % stake })).sort((a, b) => a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1)) {
      if (left-- <= 0n) break; fees[i]!++;
    }
    const allocations = legs.map((leg, i) => {
      const p = BigInt(leg.pricePpm), ask = p + 2000n < scale ? p + 2000n : scale - 1n;
      const net = stakes[i]! - fees[i]!;
      if (net <= 0n) throw new Error('Increase the stake to fund every Basket leg.');
      return { legKey: legKey(leg), weightBps: input.weightsBps[i]!, stakeUnits: stakes[i]!.toString(), principalUnits: net.toString(),
        builderFeeUnits: fees[i]!.toString(), payoutUnits: (net * scale / ask).toString(), executionAskPpm: ask.toString() };
    });
    const payout = allocations.reduce((sum, row) => sum + BigInt(row.payoutUnits), 0n);
    const probability = legs.reduce((sum, leg, i) => sum + BigInt(leg.pricePpm) * BigInt(input.weightsBps[i]!), 0n) / 10000n;
    return { realm: 'sandbox' as const, input, legs, stakeUnits: stake.toString(), principalUnits: principal.toString(), builderFeeUnits: fee.toString(),
      spreadUnits: allocations.reduce((sum, row, i) => sum + BigInt(row.principalUnits) - BigInt(row.payoutUnits) * BigInt(legs[i]!.pricePpm) / scale, 0n).toString(),
      pricePpm: probability.toString(), payoutUnits: payout.toString(), oddsPpm: (payout * scale / stake).toString(), pricingSource: 'sandbox-basket-model' as const,
      combinedProbabilityPpm: probability.toString(), allocations };
  }
  let reference = scale;
  for (const leg of legs) reference = reference * BigInt(sandboxPricedLegSchema.parse(leg).pricePpm) / scale;
  if (reference < 100n) reference = 100n;
  const price = reference + 2000n < scale ? reference + 2000n : scale - 1n;
  const payout = principal * scale / price;
  if (payout <= 0n) throw new Error('Increase the stake.');
  return { realm: 'sandbox' as const, input, legs, stakeUnits: stake.toString(), principalUnits: principal.toString(), builderFeeUnits: fee.toString(),
    spreadUnits: (principal - payout * reference / scale).toString(), pricePpm: price.toString(), payoutUnits: payout.toString(), oddsPpm: (payout * scale / stake).toString(),
    pricingSource: input.mode === 'combo' ? 'sandbox-joint-model' as const : legs[0]!.source, combinedProbabilityPpm: reference.toString() };
}
export function newSandboxAccount(owner: string): SandboxAccount {
  return sandboxAccountSchema.parse({ realm: 'sandbox', owner, displayName: 'Local Player', balanceUnits: '1000000000', version: 0, positions: [], receipts: [], quotes: [] });
}
/** Pure deterministic transition. Signature verification and durable CAS/idempotence
 * are mandatory server responsibilities, outside the client-side model. */
export function applySandboxQuote(raw: SandboxAccount, rawQuote: SandboxQuote, now: number): { account: SandboxAccount; receipt: SandboxReceipt } {
  const account = sandboxAccountSchema.parse(raw), quote = sandboxQuoteSchema.parse(rawQuote);
  if (quote.owner.toLowerCase() !== account.owner.toLowerCase() || !account.quotes.some((entry) => JSON.stringify(entry) === JSON.stringify(quote))) throw new Error('This review belongs to another practice account.');
  if (Date.parse(quote.expiresAt) <= now || Date.parse(quote.issuedAt) > now) throw new Error('Price updated. Review your slip again.');
  if (account.receipts.some((receipt) => receipt.id === quote.id)) throw new Error('Use the original practice receipt.');
  let balance = BigInt(account.balanceUnits);
  const positions = [...account.positions], amount = BigInt(quote.amountUnits), result = BigInt(quote.resultUnits);
  if (quote.kind === 'buy') {
    if (!quote.preview || amount !== BigInt(quote.preview.stakeUnits) || result !== BigInt(quote.preview.payoutUnits)) throw new Error('Original practice bet changed.');
    if (!quote.draftRevisionId || positions.some((position) => position.draftRevisionId === quote.draftRevisionId)) throw new Error('This slip is already in My Bets.');
    if (balance < amount) throw new Error('Add practice funds to cover this stake.');
    balance -= amount;
    const allocations = quote.preview.input.mode === 'basket' ? quote.preview.allocations : null;
    if (quote.preview.input.mode === 'basket' && (!allocations || allocations.length !== quote.preview.legs.length
      || allocations.reduce((sum, row) => sum + BigInt(row.stakeUnits), 0n) !== amount)) throw new Error('Basket allocations changed.');
    for (let index = 0; index < (allocations?.length ?? 1); index++) {
      const allocation = allocations?.[index];
      const id = index === 0 ? quote.id : quote.id.slice(0, -4) + (Number.parseInt(quote.id.slice(-4), 16) ^ index).toString(16).padStart(4, '0');
      positions.push({ id, quoteId: quote.id, draftRevisionId: quote.draftRevisionId, mode: quote.preview.input.mode, take: quote.preview.input.text,
        legs: allocation ? [quote.preview.legs[index]!] : quote.preview.legs, stakeUnits: allocation?.stakeUnits ?? amount.toString(),
        payoutUnits: allocation?.payoutUnits ?? result.toString(), cashOutUnits: (BigInt(allocation?.principalUnits ?? quote.preview.principalUnits) * 99n / 100n).toString(),
        state: 'open', openedAt: new Date(now).toISOString(), closedAt: null, returnedUnits: '0', groupId: quote.id, ...(quote.squad ? { squad: quote.squad } : {}) });
    }
  } else if (quote.kind === 'sell' || quote.kind === 'redeem') {
    const index = positions.findIndex((position) => position.id === quote.positionId), position = positions[index];
    if (!position || position.state !== 'open') throw new Error('This bet is already closed.');
    if (quote.mark && (BigInt(quote.mark.units) > BigInt(position.payoutUnits)
      || Date.parse(quote.mark.observedAt) > Date.parse(quote.issuedAt) || Date.parse(quote.issuedAt) - Date.parse(quote.mark.observedAt) > 15000)) throw new Error('Original model mark changed.');
    const expected = quote.kind === 'sell' ? quote.mark ? (BigInt(quote.mark.units) * 99n / 100n).toString() : position.cashOutUnits : quote.outcome === 'win' ? position.payoutUnits : '0';
    if (quote.resultUnits !== expected || quote.amountUnits !== '0') throw new Error('Practice exit terms changed.');
    balance += result;
    positions[index] = { ...position, state: quote.kind === 'sell' ? 'cashed_out' : quote.outcome === 'win' ? 'redeemed' : 'lost', closedAt: new Date(now).toISOString(), returnedUnits: result.toString() };
  } else if (quote.kind === 'fuel_topup') {
    if (amount !== 4990000n || result !== 0n || ![10, 20].includes(quote.fuelCredits ?? 0) || balance < amount) throw new Error('Review the exact Fuel top-up.');
    balance -= amount;
  } else if (quote.kind === 'add_funds') {
    if (amount <= 0n || amount > 1000000000000n || result !== amount) throw new Error('Invalid practice top-up.');
    balance += amount;
  } else {
    if (amount <= 0n || amount > balance || result !== amount) throw new Error('Choose an amount within your practice balance.');
    balance -= amount;
  }
  const receipt: SandboxReceipt = { id: quote.id, realm: 'sandbox', kind: quote.kind, reference: `sandbox:${quote.id}`, amountUnits: quote.amountUnits,
    resultUnits: quote.resultUnits, positionId: quote.kind === 'buy' ? quote.id : quote.positionId, balanceAfterUnits: balance.toString(), createdAt: new Date(now).toISOString(),
    builderFeeUnits: quote.kind === 'buy' ? quote.preview!.builderFeeUnits : '0', ...(quote.kind === 'fuel_topup' ? { fuelCredits: quote.fuelCredits } : {}) };
  return { account: sandboxAccountSchema.parse({ ...account, balanceUnits: balance.toString(), version: account.version + 1, positions, fuel: account.fuel + (quote.kind === 'fuel_topup' ? quote.fuelCredits! : 0), receipts: [...account.receipts, receipt] }), receipt };
}
