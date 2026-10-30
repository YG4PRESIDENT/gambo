import { z } from './validation';
import { unitsSchema } from './money';
const signedUnits = z.string().regex(/^-?(0|[1-9]\d*)$/).refine((v) => unitsSchema.safeParse(v.replace(/^-/, '')).success);
export const ledgerEntrySchema = z.object({ eventKey: z.string().min(1).max(1024), ownerId: z.uuid(), walletId: z.uuid(),
  purpose: z.enum(['BUY', 'SELL', 'REDEEM', 'UNWRAP_WITHDRAW','COLLATERAL_CONVERSION', 'FUEL_PURCHASE', 'OWNER_TRANSFER']), sourceOperation: z.uuid(), sourceItem: z.string().min(1).max(512),
  chainId: z.literal(137), transactionHash: z.string().regex(/^0x[0-9a-f]{64}$/), verified: z.literal(true),
  evidenceScope: z.literal('canonical-confirmed-original-journal'), postings: z.array(z.object({ account: z.enum(['wallet','venue','platform_fee','builder_fee','external_recipient','burn','vault','treasury','fuel_balance','fuel_issuer']),
    asset: z.string().min(1).max(200), delta: signedUnits }).strict()).min(2).max(32) }).strict().superRefine((v, ctx) => {
  const balances = new Map<string, bigint>();
  for (const p of v.postings) { try { balances.set(p.asset, (balances.get(p.asset) ?? 0n) + BigInt(p.delta)); } catch { return; } }
  if ([...balances.values()].some((v) => v !== 0n)) ctx.addIssue({ code: 'custom', message: 'Every asset must balance exactly; credits are not cash.' });
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export const accountingJournalSchema = z.object({ event_key: z.string().max(1500), owner_id: z.uuid(), wallet_id: z.uuid(), source_kind: z.enum(['BUY','SELL','WALLET']), source_operation: z.uuid(), source_item: z.string(),
  phase: z.string(), purpose: z.string(), postings: z.array(z.object({ account: z.string(), asset: z.string(), delta: signedUnits }).strict()).max(256), evidence: z.unknown(), created_at: z.string() }).strict()
  .superRefine((v,ctx)=>{const sums=new Map<string,bigint>();for(const p of v.postings)sums.set(p.asset,(sums.get(p.asset)??0n)+BigInt(p.delta));if([...sums.values()].some((n)=>n!==0n))ctx.addIssue({code:'custom',message:'Unbalanced accounting journal.'});});
/** FIFO requires a COMPLETE chronological scope, including unknown-basis opening/external units.
 * A bounded catalog/portfolio observation is not that proof. Unknown stays null, never zero. */
export function fifoCostBasis(events: readonly { side: 'BUY' | 'SELL'; quantityUnits: string; cashUnits: string }[], historyComplete: boolean) {
  let remaining = 0n, realized = 0n; const lots: { units: bigint; cost: bigint }[] = [];
  for (const event of events) {
    const units = BigInt(unitsSchema.parse(event.quantityUnits)), cash = BigInt(unitsSchema.parse(event.cashUnits));
    if (units <= 0n) throw new Error('Positive confirmed quantity required.');
    if (event.side === 'BUY') { lots.push({ units, cost: cash }); remaining += units; continue; }
    if (units > remaining) return { historyComplete: false, remainingUnits: null, costBasisUnits: null, realizedPnlUnits: null };
    let needed = units, basis = 0n;
    while (needed > 0n) { const lot = lots[0]!, take = needed < lot.units ? needed : lot.units, cost = take === lot.units ? lot.cost : lot.cost * take / lot.units;
      basis += cost; lot.units -= take; lot.cost -= cost; needed -= take; if (!lot.units) lots.shift(); }
    remaining -= units; realized += cash - basis;
  }
  return { historyComplete, remainingUnits: remaining.toString(), costBasisUnits: historyComplete ? lots.reduce((s, l) => s + l.cost, 0n).toString() : null, realizedPnlUnits: historyComplete ? realized.toString() : null };
}
