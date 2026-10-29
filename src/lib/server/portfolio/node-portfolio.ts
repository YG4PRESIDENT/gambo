import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchTokenReferences } from '@polymarket/client/actions';
import { production } from '@polymarket/client';
import { createPublicClient, erc1155Abi, http } from 'viem';
import { polygon } from 'viem/chains';
import { z } from '@gambo/core/validation';
import { positiveUnitsSchema } from '@gambo/core/money';
import { portfolioSnapshotSchema, type OwnedPosition, type PortfolioSnapshot, type PortfolioView } from '@gambo/core/portfolio';
import { ApiError } from '../api-v1';
import { walletSetupRequirements } from '../accounts/wallet';
import { createFinancialPolicy } from '../security/financial-policy';
import type { Actor } from '../trading/bridge';
import { readSDKMoneyInventory } from '../withdrawals/sdk';
import { loadPersonalWallet, readPortfolio } from './service';

/** Inventory identifies candidates ONLY. One canonical pinned Polygon block and
 * balanceOfBatch establish included holdings. The indexer can lag external and
 * new fills: never claim exhaustive inventory, available reservations or FIFO. */
export async function refreshNodePortfolio(db: SupabaseClient, actor: Actor, signal?: AbortSignal): Promise<PortfolioView> {
  const cached = await readPortfolio(db, actor.id);
  if (cached.state === 'setup_required') return cached;
  try {
    const fact = await createFinancialPolicy(db).assess(actor, 'read');
    if (!fact.purposes.includes('read_money')) throw new ApiError(403, 'PORTFOLIO_READ_NOT_PERMITTED', 'A separate money-read assessment is required.');
    const personal = await loadPersonalWallet(db, actor.id);
    if (!personal) return cached;
    if (fact.walletBinding?.walletId !== personal.id) throw new Error('Portfolio READ assessment belongs to another wallet.');
    const signer = await db.from('gambo_wallets').select('owner_eoa').eq('id', personal.id).eq('owner_id', actor.id).single();
    if (signer.error || !signer.data?.owner_eoa) throw new Error('Verified original signer link required.');
    const link = await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id', actor.id).eq('owner_eoa', signer.data.owner_eoa).maybeSingle();
    if (link.error || !link.data) throw new Error('Verified original signer link required.');
    // Public ownership reads do not decrypt L2 credentials or recover a signer.
    const wallet = { ...personal, ownerEoa: signer.data.owner_eoa as string };
    const abort = AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
    const transport: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      return fetch(request, { signal: AbortSignal.any([request.signal, abort]) });
    };
    const inventory = await readSDKMoneyInventory(wallet, transport);
    const candidates: { kind: 'clob' | 'combo'; id: string }[] = [];
    for (const [kind, rows] of [['clob', inventory.clob], ['combo', inventory.combos]] as const) {
      for (const raw of rows) {
        const id = kind === 'clob' ? z.object({ assetId: positiveUnitsSchema }).parse(raw).assetId : z.object({ positionId: positiveUnitsSchema }).parse(raw).positionId;
        if (!candidates.some((item) => item.kind === kind && item.id === id)) candidates.push({ kind, id });
      }
    }
    const selected = candidates.slice(0, 20);
    const publicClient = (await import('@polymarket/client')).createPublicClient({ fetch: transport });
    const references = selected.length ? await fetchTokenReferences(publicClient, { assetIds: selected.map((item) => item.id) }, { retries: 0, timeout: 8000, signal: abort }) : [];
    if (references.length !== selected.length || new Set(references.map((ref) => ref.assetId)).size !== selected.length) throw new Error('Exact inventory metadata unavailable.');
    const rpc = z.object({ chainId: z.literal(137), rpc: z.url() }).parse(production);
    if (new URL(rpc.rpc).protocol !== 'https:') throw new Error('Pinned Polygon HTTPS RPC required.');
    const chain = createPublicClient({ chain: polygon, transport: http(rpc.rpc, { retryCount: 0, timeout: 5000, fetchOptions: { signal: abort } }) });
    if (await chain.getChainId() !== 137) throw new Error('Portfolio chain mismatch.');
    const block = await chain.getBlock({ blockTag: 'latest' });
    const now = Date.now();
    if (!block.hash || now - Number(block.timestamp) * 1000 > 30000 || Number(block.timestamp) * 1000 > now + 15000) throw new Error('Fresh canonical block required.');
    const contracts = walletSetupRequirements().contracts;
    const balances = new Map<string, bigint>();
    for (const legacy of [true, false]) {
      const rows = references.filter((ref) => (ref.module === 'v1_ctf') === legacy);
      if (!rows.length) continue;
      const result = await chain.readContract({ address: (legacy ? contracts.conditionalTokens : contracts.positionManager) as `0x${string}`,
        abi: erc1155Abi, functionName: 'balanceOfBatch', args: [rows.map(() => wallet.depositWallet as `0x${string}`), rows.map((ref) => BigInt(ref.assetId))], blockNumber: block.number });
      if (result.length !== rows.length) throw new Error('Incomplete on-chain balances.');
      rows.forEach((ref, index) => balances.set(ref.assetId, result[index]!));
    }
    const canonical = await chain.getBlock({ blockNumber: block.number });
    if (canonical.hash !== block.hash || abort.aborted || Date.now() - Number(block.timestamp) * 1000 > 30000) throw new Error('Portfolio block changed or read interrupted.');
    const observedAt = new Date().toISOString();
    const positions: OwnedPosition[] = [];
    for (const item of selected) {
      const ref = references.find((ref) => ref.assetId === item.id), units = balances.get(item.id);
      if (!ref || units === undefined || (ref.module === 'combo') !== (item.kind === 'combo')) throw new Error('Exact position module mismatch.');
      if (units === 0n) continue;
      positions.push({ key: `${item.kind}:${item.id}`, ownerId: actor.id, walletId: wallet.id, depositWallet: wallet.depositWallet,
        asset: item.kind === 'combo' ? { kind: 'combo', positionId: item.id } : { kind: 'clob', tokenId: item.id, conditionId: ref.conditionId },
        label: ref.title ? `${ref.title}${ref.outcome ? ` · ${ref.outcome}` : ''}` : `Original position ${item.id}`,
        mode: item.kind === 'combo' ? 'combo' : null, draftRevisionId: null, ownedUnits: units.toString(), reservedUnits: null, availableUnits: null,
        costBasisUnits: null, costBasisMethod: 'unknown', indicativeValueUnits: null, observedAt,
        resolution: { state: ref.resolved ? 'resolved' : 'unknown', observedAt, sourceRef: `data-v2-token:${item.id}` } });
    }
    const snapshot: PortfolioSnapshot = portfolioSnapshotSchema.parse({ ownerId: actor.id, walletId: wallet.id, depositWallet: wallet.depositWallet,
      observedAt, positions, complete: false });
    const stored = await db.from('gambo_portfolio_snapshots').upsert({ owner_id: actor.id, wallet_id: wallet.id, observed_at: observedAt, payload: snapshot }, { onConflict: 'wallet_id' });
    if (stored.error) throw new Error('Portfolio observation could not be stored.');
    return { ...cached, snapshot, state: 'stale', message: 'Included balances were verified on-chain at one canonical block. Inventory is bounded and may lag; reservations and complete cost-basis history are not reconciled. Request fresh cash-out terms separately.' };
  } catch {
    return { ...cached, state: cached.snapshot ? 'stale' : 'unavailable', message: 'Fresh owned-position verification is unavailable. Any displayed snapshot is historical, not available-unit or executable-price authority; this is not a zero balance.' };
  }
}
