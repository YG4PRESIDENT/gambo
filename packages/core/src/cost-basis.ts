import { unitsSchema } from './money';

/** FIFO never changes method when a lot has unknown basis. Amounts are base
 * units; fees belong in acquisition basis, not an inferred price × quantity. */
export type BasisLot = { id: string; units: string; basisUnits: string | null };
export type LotExit = { lotId: string; units: string; basisUnits: string | null; netUnits: string | null };
export function disposeFIFO(input: readonly BasisLot[], quantity: string, netUnits: string | null) {
  const units = BigInt(unitsSchema.parse(quantity));
  if (units <= 0n) throw new Error('Positive disposition required.');
  const net = netUnits === null ? null : BigInt(unitsSchema.parse(netUnits));
  let needed = units, allocated = 0n, knownBasis = 0n, unknown = false;
  const disposals: LotExit[] = [], lots: BasisLot[] = [];
  const ids = new Set<string>();
  for (const lot of input) {
    if (ids.has(lot.id)) throw new Error('Duplicate FIFO lot.');
    ids.add(lot.id);
    const remaining = BigInt(unitsSchema.parse(lot.units));
    const basis = lot.basisUnits === null ? null : BigInt(unitsSchema.parse(lot.basisUnits));
    const take = needed < remaining ? needed : remaining;
    if (!take) { lots.push({ ...lot }); continue; }
    // Final exit receives the exact remainder, including every rounding unit.
    const consumed = basis === null ? null : take === remaining ? basis : basis * take / remaining;
    const proceeds = net === null ? null : take === needed ? net - allocated : net * take / units;
    disposals.push({ lotId: lot.id, units: take.toString(), basisUnits: consumed?.toString() ?? null, netUnits: proceeds?.toString() ?? null });
    if (consumed === null) unknown = true; else knownBasis += consumed;
    allocated += proceeds ?? 0n;
    needed -= take;
    if (take < remaining) lots.push({ ...lot, units: (remaining - take).toString(), basisUnits: basis === null ? null : (basis - consumed!).toString() });
  }
  if (needed) unknown = true;
  return { lots, disposals, knownBasisUnits: knownBasis.toString(), basisUnits: unknown ? null : knownBasis.toString(),
    unattributedUnits: needed.toString(), unattributedNetUnits: net === null ? null : (net - allocated).toString() };
}
export type BasisEvent = { id: string; asset: string; blockNumber: string; transactionIndex: number; logIndex: number;
  side: 'BUY' | 'SELL' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'REDEEM'; units: string; cashUnits: string | null };
/** Replay chain-ordered canonical events only. The caller must independently
 * prove coverage and reconcile chain balances before presenting a total basis. */
export function replayBasis(events: readonly BasisEvent[]) {
  const sorted = [...events].sort((a,b) => BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : BigInt(a.blockNumber) > BigInt(b.blockNumber) ? 1 : a.transactionIndex-b.transactionIndex || a.logIndex-b.logIndex || a.id.localeCompare(b.id));
  const identities = new Map<string,string>(), lots = new Map<string,BasisLot[]>(), exits: { eventId: string; asset:string; basisUnits: string | null; knownBasisUnits:string; netUnits: string | null; realizedPnlUnits:string|null; unattributedUnits:string }[] = [];
  for (const e of sorted) {
    const fingerprint = JSON.stringify(e), previous = identities.get(e.id);
    if (previous !== undefined) { if (previous !== fingerprint) throw new Error('Conflicting canonical event.'); continue; }
    identities.set(e.id, fingerprint);
    unitsSchema.parse(e.blockNumber); unitsSchema.parse(e.units);
    if (e.cashUnits !== null) unitsSchema.parse(e.cashUnits);
    if (!Number.isSafeInteger(e.logIndex) || e.logIndex < 0 || !Number.isSafeInteger(e.transactionIndex) || e.transactionIndex < 0) throw new Error('Exact chain order required.');
    const current = lots.get(e.asset) ?? [];
    if (e.side === 'BUY' || e.side === 'TRANSFER_IN') {
      if (e.units !== '0') current.push({ id: e.id, units: e.units, basisUnits: e.side === 'BUY' ? e.cashUnits : null });
      lots.set(e.asset,current);
    } else {
      const exit = disposeFIFO(current,e.units,e.side === 'TRANSFER_OUT' ? null : e.cashUnits);
      lots.set(e.asset,exit.lots);
      const net=e.side === 'TRANSFER_OUT' ? null : e.cashUnits;
      exits.push({ eventId:e.id,asset:e.asset,basisUnits:exit.basisUnits,knownBasisUnits:exit.knownBasisUnits,netUnits:net,
        realizedPnlUnits:net!==null&&exit.basisUnits!==null?(BigInt(net)-BigInt(exit.basisUnits)).toString():null,unattributedUnits:exit.unattributedUnits });
    }
  }
  return { lots, exits };
}

/** Exact per-position redemption evidence only. No proportional allocation of
 * a transaction-wide transfer to unrelated positions, even for a single burn. */
export function allocateRedemption(burns: readonly { asset: string; units: string }[], payouts: readonly { asset: string; burnedUnits: string; payoutUnits: string; evidenceId: string }[]) {
  const byAsset = new Map<string,typeof payouts[number]>(), evidence = new Set<string>();
  for (const p of payouts) {
    unitsSchema.parse(p.burnedUnits); unitsSchema.parse(p.payoutUnits);
    if (byAsset.has(p.asset) || evidence.has(p.evidenceId)) throw new Error('Duplicate redemption evidence.');
    byAsset.set(p.asset,p); evidence.add(p.evidenceId);
  }
  const seen = new Set<string>();
  return burns.map((b) => {
    unitsSchema.parse(b.units);
    if (seen.has(b.asset)) throw new Error('Duplicate reviewed burn.'); seen.add(b.asset);
    const p = byAsset.get(b.asset);
    if (p && p.burnedUnits !== b.units) throw new Error('Redemption burn changed.');
    return { ...b,payoutUnits:p?.payoutUnits ?? null,evidenceId:p?.evidenceId ?? null };
  });
}
