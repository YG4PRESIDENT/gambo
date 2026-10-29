import 'server-only';
import { createPublicClient, decodeEventLog, erc20Abi, erc1155Abi, http, parseAbi } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { POLYGON_USDCE, COLLATERAL_OFFRAMP } from '@gambo/core/collateral-offramp';
import type { WalletActionChallenge } from '@gambo/core/wallet-actions';
import { FUEL_USDC } from '@gambo/core/fuel';
import { walletSetupRequirements } from '../accounts/wallet';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
type ReceiptLog = { address: string; data: `0x${string}`; topics: readonly `0x${string}`[]; logIndex: number | null; removed?: boolean };
/** Does not infer a balance. Verify exact collateral transfer or reviewed burns,
 * with no unreviewed collateral debit/position burn in the same wallet receipt.
 */
export function verifyWalletActionLogs(challenge: WalletActionChallenge, logs: readonly ReceiptLog[]): void {
  const { review } = challenge, { contracts } = walletSetupRequirements();
  let out = 0n, delivered = 0n, burned = 0n, unwraps = 0;
  const approvals: bigint[] = [];
  const burns = new Map<string, bigint>(); let fuelDebits = 0;
  if (new Set(logs.map((log) => log.logIndex)).size !== logs.length) throw new Error('Duplicate receipt log identity.');
  const burnContract = review.calls.some((call) => same(call.target, contracts.conditionalTokens)) ? contracts.conditionalTokens : contracts.positionManager;
  for (const log of logs) {
    if (log.removed || log.logIndex === null) throw new Error('Noncanonical receipt log.');
    if (review.terms.kind === 'fuel_purchase' && [contracts.collateralToken, FUEL_USDC, POLYGON_USDCE].some((asset) => same(log.address, asset))) {
      let event; try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { /* Non-transfer token metadata is not a debit. */ }
      if (event?.eventName === 'Approval' && same(event.args.owner, review.depositWallet)) throw new Error('Fuel cannot grant an allowance.');
      if (event?.eventName === 'Transfer' && same(event.args.from, review.depositWallet)) {
        if (!same(log.address, review.terms.asset) || !same(event.args.to, review.terms.recipient)) throw new Error('Unreviewed Fuel debit or recipient.');
        out += event.args.value; fuelDebits++;
      }
    }
    if (same(log.address, contracts.collateralToken) && review.terms.kind !== 'fuel_purchase') {
      let event;
      try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { /* May be the separately verified Unwrapped event. */ }
      if (review.terms.kind === 'unwrap_collateral_to_usdce' && event?.eventName === 'Approval' && same(event.args.owner, review.depositWallet)) {
        if (!same(event.args.spender, COLLATERAL_OFFRAMP) || ![0n, BigInt(review.terms.amountUnits)].includes(event.args.value)) throw new Error('Unreviewed unwrap allowance.');
        approvals.push(event.args.value);
      }
      if (event?.eventName === 'Transfer') {
        const { from, to, value } = event.args;
        if (same(from, review.depositWallet)) {
          const recipient = review.terms.kind === 'transfer_collateral_to_owner' ? review.terms.recipient
            : review.terms.kind === 'unwrap_collateral_to_usdce' ? contracts.collateralToken : null;
          if (!recipient || !same(to, recipient)) throw new Error('Unreviewed collateral debit.');
          out += value;
        }
        if (review.terms.kind === 'unwrap_collateral_to_usdce' && same(from, contracts.collateralToken) && /^0x0{40}$/i.test(to)) burned += value;
      }
    }
    if (review.terms.kind === 'unwrap_collateral_to_usdce' && same(log.address, contracts.collateralToken)) {
      try {
        const event = decodeEventLog({ abi: parseAbi(['event Unwrapped(address indexed caller, address indexed asset, address indexed to, uint256 amount)']),
          data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
        if (same(event.args.to, review.terms.recipient)) {
          if (!same(event.args.caller, COLLATERAL_OFFRAMP) || !same(event.args.asset, POLYGON_USDCE)
            || event.args.amount !== BigInt(review.terms.amountUnits)) throw new Error('Unreviewed underlying unwrap.');
          unwraps++;
        }
      } catch (error) { if (error instanceof Error && error.message === 'Unreviewed underlying unwrap.') throw error; }
    }
    if (review.terms.kind === 'unwrap_collateral_to_usdce' && same(log.address, POLYGON_USDCE)) {
      let event;
      try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { continue; }
      if (event.eventName === 'Transfer') {
        if (same(event.args.from, review.depositWallet)) throw new Error('Unreviewed underlying debit.');
        if (same(event.args.to, review.terms.recipient)) {
          if (!same(event.args.from, review.terms.vault)) throw new Error('Underlying delivery has a different source.');
          delivered += event.args.value;
        }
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
  if (review.terms.kind === 'fuel_purchase') {
    if (out !== 4990000n || fuelDebits !== 1 || burns.size) throw new Error('Exact sole Fuel payment is unconfirmed.');
  } else if (review.terms.kind === 'transfer_collateral_to_owner') {
    if (out !== BigInt(review.terms.amountUnits)) throw new Error('Exact personal collateral delivery is unconfirmed.');
  } else if (review.terms.kind === 'unwrap_collateral_to_usdce') {
    const expected = BigInt(review.terms.amountUnits);
    if (out !== expected || delivered !== expected || burned !== expected || unwraps !== 1
      || approvals.length < 2 || approvals[0] !== expected || approvals.at(-1) !== 0n) throw new Error('Exact underlying delivery, burn and cleared allowance are unconfirmed.');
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
/** Attribute only the reviewed burn contract's collateral payout, never an
 * unrelated transfer bundled into the same relayer transaction. */
export function redemptionPayoutUnits(challenge: WalletActionChallenge, logs: readonly ReceiptLog[]): bigint {
  if (challenge.review.terms.kind !== 'redeem_positions') throw new Error('Exact redemption purpose required.');
  const contracts = walletSetupRequirements().contracts;
  const source = challenge.review.calls.some((c) => same(c.target, contracts.conditionalTokens)) ? contracts.conditionalTokens : contracts.positionManager;
  let received = 0n;
  for (const log of logs) {
    if (!same(log.address, contracts.collateralToken)) continue;
    let event; try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] }); } catch { continue; }
    if (event.eventName !== 'Transfer' || !same(event.args.to, challenge.review.depositWallet)) continue;
    const routed = challenge.review.calls.some((c) => same(c.target, contracts.router)) && same(event.args.from, contracts.router);
    if (!same(event.args.from, source) && !routed) throw new Error('Redemption payout source is unattributed.');
    received += event.args.value;
  }
  return received;
}
export type WalletReceiptAccounting = { receiptKey: string; transactionHash: string; receivedUnits: string; blockNumber: string; blockHash: string };
export async function confirmedWalletActionEvidence(challenge: WalletActionChallenge, transactionHash: string, minimumConfirmations: number): Promise<WalletReceiptAccounting | null> {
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
  if (challenge.review.terms.kind === 'fuel_purchase') {
    const finalized = await client.getBlock({ blockTag: 'finalized' });
    if (!finalized.hash || finalized.number < receipt.blockNumber) return null;
  }
  verifyWalletActionLogs(challenge, receipt.logs);
  if ((await client.getBlock({ blockNumber: receipt.blockNumber })).hash !== receipt.blockHash) return null;
  const received = challenge.review.terms.kind === 'redeem_positions' ? redemptionPayoutUnits(challenge, receipt.logs) : 0n;
  return { receiptKey: `137:${transactionHash.toLowerCase()}:${challenge.review.walletId}`, transactionHash: transactionHash.toLowerCase(), receivedUnits: received.toString(), blockNumber: receipt.blockNumber.toString(), blockHash: receipt.blockHash };
}
export async function confirmedWalletActionReceipt(challenge: WalletActionChallenge, transactionHash: string, minimumConfirmations: number): Promise<string | null> {
  return (await confirmedWalletActionEvidence(challenge, transactionHash, minimumConfirmations))?.receiptKey ?? null;
}
