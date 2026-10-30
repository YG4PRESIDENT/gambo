import { z } from './validation';
import { unitsSchema } from './money';

export const historyStreams = ['positions','closed_positions','combo_positions','trades','activity','combo_activity'] as const;
export type HistoryStream = typeof historyStreams[number];
export const historyStreamSchema = z.enum(historyStreams);
export const historyCandidateSchema = z.object({ key:z.string().min(1).max(400), asset:z.string().max(200).nullable(),
  transactionHash:z.string().regex(/^0x[0-9a-f]{64}$/).nullable(), timestamp:z.number().int().nonnegative().nullable(), payload:z.record(z.string(),z.unknown()) });
export type HistoryCandidate = z.infer<typeof historyCandidateSchema>;

/** Discovery keys intentionally are not accounting identities: trades/activity
 * lack an exact log/order identity. Only canonical receipt logs may mint one. */
export function historyCandidate(stream: HistoryStream, raw: unknown, wallet: string): HistoryCandidate {
  const r = z.record(z.string(),z.unknown()).parse(raw);
  if (typeof r.wallet !== 'string' || r.wallet.toLowerCase() !== wallet.toLowerCase()) throw new Error('Foreign history wallet.');
  const token = r.positionId ?? r.assetId;
  const asset = typeof token === 'string' ? `${stream === 'combo_positions' || stream === 'combo_activity' || r.isCombo === true ? 'combo' : 'clob'}:${unitsSchema.parse(token)}` : null;
  const tx = typeof r.transactionHash === 'string' ? r.transactionHash.toLowerCase() : null;
  const timestamp = typeof r.timestamp === 'number' ? r.timestamp : null;
  // Economic fields only: display enrichment may change independently.
  const economics = Object.fromEntries(['id','type','side','conditionId','positionId','assetId','size','shares','amount','price','payout','blockNumber','timestamp'].filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
  const key = stream.includes('positions') ? `${stream}:${asset ?? 'missing'}` : `${stream}:${tx}:${String(r.id ?? `${r.type ?? 'TRADE'}:${r.side ?? ''}:${asset ?? r.conditionId ?? ''}:${timestamp}`)}`;
  // Multiple economically distinct matches without a log/order identity conflict
  // deliberately; never fabricate a stable fill identity from display fields.
  return historyCandidateSchema.parse({ key, asset,transactionHash:tx,timestamp,payload:economics });
}
export const dataStatusSchema = z.object({data:z.object({computed_at:z.iso.datetime({offset:true}),age_seconds:z.number().nonnegative(),
  serving:z.object({lag_seconds:z.number().nonnegative()}),
  ingestion:z.object({network:z.literal('polygon'),chain_id:z.literal(137),min_synced_block:z.number().int().safe().nonnegative(),max_synced_block:z.number().int().safe().nonnegative()})})});
export type IndexedTarget = {number:string;hash:string;timestamp:number};
/** Status is a global lower bound, not a wallet event watermark. Pin the target
 * before all six cycles start, and account conservatively for serving lag. */
export function coherentIndexedCoverage(raw:unknown,target:IndexedTarget,observedAt=Date.now()) {
  const parsed=dataStatusSchema.safeParse(raw);if(!parsed.success)return false;
  const d=parsed.data.data,computed=Date.parse(d.computed_at),age=(observedAt-computed)/1000;
  return Number.isSafeInteger(target.timestamp)&&target.timestamp>=0&&/^0x[0-9a-f]{64}$/.test(target.hash)&&
    /^(0|[1-9][0-9]*)$/.test(target.number)&&d.ingestion.min_synced_block<=d.ingestion.max_synced_block&&
    BigInt(d.ingestion.min_synced_block)>=BigInt(target.number)&&age>=0&&age<=60&&d.age_seconds<=60&&
    Math.abs(age-d.age_seconds)<=10&&computed/1000-d.serving.lag_seconds>=target.timestamp;
}
export type Coverage = { state:'partial'|'complete'; discoveryExhausted:boolean; canonicalBlock:string|null; reasons:string[]; spendableBalanceAuthority:false };
/** Feed exhaustion alone never proves wallet coverage. A chain scanner must
 * prove deployment/checkpoint-to-block transfer coverage and balance equality. */
export function historyCoverage(input: { feeds: readonly { exhausted:boolean; capped:boolean; conflict:boolean }[]; canonicalBlock:string|null;
  verifiedStart:boolean; contiguousTransfers:boolean; balanceReconciled:boolean; unresolvedEvents:number; indexerCaughtUp:boolean }): Coverage {
  const reasons:string[]=[];
  if (input.feeds.length !== historyStreams.length || input.feeds.some(f=>!f.exhausted)) reasons.push('discovery_continuation');
  if (input.feeds.some(f=>f.capped)) reasons.push('provider_cap');
  if (input.feeds.some(f=>f.conflict)) reasons.push('discovery_conflict');
  if (!input.verifiedStart) reasons.push('unproved_history_start');
  if (!input.contiguousTransfers) reasons.push('unproved_transfer_coverage');
  if (!input.balanceReconciled) reasons.push('balance_not_reconciled');
  if (!input.indexerCaughtUp) reasons.push('indexer_lag_unproved');
  if (input.unresolvedEvents) reasons.push('unresolved_events');
  if (input.canonicalBlock===null) reasons.push('canonical_block_missing');
  return { state:reasons.length?'partial':'complete', discoveryExhausted:input.feeds.length===historyStreams.length && input.feeds.every(f=>f.exhausted&&!f.capped&&!f.conflict),canonicalBlock:input.canonicalBlock,reasons,spendableBalanceAuthority:false };
}
