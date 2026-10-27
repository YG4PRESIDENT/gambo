import 'server-only';
import { createPublicClient, decodeEventLog, erc20Abi, erc1155Abi, http } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import type { WalletActionChallenge } from '@gambo/core/wallet-actions';
import { walletSetupRequirements } from '../accounts/wallet';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
type ReceiptLog = { address: string; data: `0x${string}`; topics: readonly `0x${string}`[]; logIndex: number | null; removed?: boolean };
/** Does not infer a balance. Verify exact collateral transfer or reviewed burns,
 * with no unreviewed collateral debit/position burn in the same wallet receipt.
 */
export function verifyWalletActionLogs(challenge: WalletActionChallenge, logs: readonly ReceiptLog[]): void {
  const { review } = challenge, { contracts } = walletSetupRequirements();
  let out = 0n;
  const burns = new Map<string, bigint>();
  if (new Set(logs.map((log) => log.logIndex)).size !== logs.length) throw new Error('Duplicate receipt log identity.');
  const burnContract = review.calls.some((call) => same(call.target, contracts.conditionalTokens)) ? contracts.conditionalTokens : contracts.positionManager;
  for (const log of logs) {
    if (log.removed || log.logIndex === null) throw new Error('Noncanonical receipt log.');
    if (same(log.address, contracts.collateralToken)) {
      let event;
      try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { continue; }
      if (event.eventName !== 'Transfer') continue;
      const { from, to, value } = event.args;
      if (same(from, review.depositWallet)) {
        if (review.terms.kind !== 'transfer_collateral_to_owner' || !same(to, review.terms.recipient)) throw new Error('Unreviewed collateral debit.');
        out += value;
      }
    }
    if (same(log.address, contracts.conditionalTokens) || same(log.address, contracts.positionManager)) {
      let event;
      try { event = decodeEventLog({ abi: erc1155Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { continue; }
      if (event.eventName !== 'TransferSingle' && event.eventName !== 'TransferBatch') continue;
      if (!same(event.args.from, review.depositWallet)) continue;
      if (review.terms.kind !== 'redeem_positions' || !same(log.address, burnContract) || !/^0x0{40}$/i.test(event.args.to)) throw new Error('Unreviewed position movement.');
      const values = event.eventName === 'TransferSingle' ? [[event.args.id, event.args.value] as const]
        : event.args.ids.map((id, index) => [id, event.args.values[index]!] as const);
      for (const [id, units] of values) burns.set(id.toString(), (burns.get(id.toString()) ?? 0n) + units);
    }
  }
  if (review.terms.kind === 'transfer_collateral_to_owner') {
    if (out !== BigInt(review.terms.amountUnits)) throw new Error('Exact personal collateral delivery is unconfirmed.');
  } else {
    if (out !== 0n) throw new Error('Redemption cannot debit collateral.');
    const expected = new Map(review.terms.balances.map((balance) => {
      const match = /^(?:clob|combo):(\d+)$/.exec(balance.positionKey);
      if (!match) throw new Error('Canonical position identity required.');
      return [match[1]!, BigInt(balance.units)] as const;
    }));
    if (burns.size !== expected.size || [...expected].some(([id, units]) => burns.get(id) !== units)) throw new Error('Exact reviewed position burns are unconfirmed.');
  }
}
export async function confirmedWalletActionReceipt(challenge: WalletActionChallenge, transactionHash: string, minimumConfirmations: number): Promise<string | null> {
  const minimum = z.number().int().min(1).max(1024).parse(minimumConfirmations);
  const { rpc, chainId } = z.object({ chainId: z.literal(137), rpc: z.url() }).parse(production);
  if (new URL(rpc).protocol !== 'https:') throw new Error('Pinned HTTPS RPC required.');
  const client = createPublicClient({ chain: polygon, transport: http(rpc, { retryCount: 0, timeout: 8000 }) });
  if (await client.getChainId() !== chainId) throw new Error('Receipt chain mismatch.');
  const receipt = await client.getTransactionReceipt({ hash: transactionHash as `0x${string}` });
  if (receipt.status !== 'success' || !same(receipt.transactionHash, transactionHash)) return null;
  const [head, block] = await Promise.all([client.getBlockNumber({ cacheTime: 0 }), client.getBlock({ blockNumber: receipt.blockNumber })]);
  if (head < receipt.blockNumber || head - receipt.blockNumber + 1n < BigInt(minimum)
    || !block.hash || !same(block.hash, receipt.blockHash)
    || block.timestamp < BigInt(Math.floor(Date.parse(challenge.review.issuedAt) / 1000))) return null;
  verifyWalletActionLogs(challenge, receipt.logs);
  return `137:${transactionHash.toLowerCase()}:${challenge.review.walletId}`;
}
