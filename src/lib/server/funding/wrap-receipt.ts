import 'server-only';
import { decodeEventLog, erc20Abi, erc1155Abi, parseAbi } from 'viem';
import { collateralWrapTermsSchema, type WalletActionChallenge } from '@gambo/core/wallet-actions';
type Log = { address: string; data: `0x${string}`; topics: readonly `0x${string}`[]; logIndex: number | null; removed?: boolean };
const wrappedAbi = parseAbi(['event Wrapped(address indexed caller,address indexed asset,address indexed to,uint256 amount)']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function verifyCollateralWrapLogs(challenge: WalletActionChallenge, logs: readonly Log[]): void {
  const t = collateralWrapTermsSchema.parse(challenge.review.terms), wallet = challenge.review.depositWallet;
  let debit = 0n, backing = 0n, minted = 0n, wrapped = 0, debits = 0, backings = 0, mints = 0, previousIndex = -1;
  let approvalIndex = -1, clearIndex = -1, wrapIndex = -1, debitIndex = -1;
  const approvals: bigint[] = [];
  if (!same(t.recipient, wallet) || new Set(logs.map((l) => l.logIndex)).size !== logs.length) throw new Error('Conversion wallet/log identity mismatch.');
  for (const log of logs) {
    if (log.removed || log.logIndex === null || log.logIndex <= previousIndex) throw new Error('Noncanonical conversion log.');
    previousIndex = log.logIndex;
    const topics = log.topics as [`0x${string}`, ...`0x${string}`[]];
    let event;
    try { event = decodeEventLog({ abi: erc20Abi, data: log.data, topics }); } catch { /* Other event ABI below. */ }
    if (event?.eventName === 'Approval' && same(event.args.owner, wallet)) {
      if (!same(log.address, t.asset) || !same(event.args.spender, t.onramp)) throw new Error('Unreviewed conversion approval.');
      approvals.push(event.args.value);
      if (event.args.value === 0n) clearIndex = log.logIndex; else approvalIndex = log.logIndex;
    }
    if (event?.eventName === 'Transfer') {
      const { from, to, value } = event.args;
      if (same(from, wallet)) {
        if (!same(log.address, t.asset) || !same(to, t.outputAsset)) throw new Error('Additional or wrong-source conversion debit.');
        debit += value; debits++; debitIndex = log.logIndex;
      }
      if (same(log.address, t.asset) && same(from, t.outputAsset)) {
        if (!same(to, t.vault)) throw new Error('Conversion backing destination mismatch.');
        backing += value; backings++;
      }
      if (same(log.address, t.outputAsset) && same(to, wallet)) {
        if (!/^0x0{40}$/i.test(from)) throw new Error('Conversion delivery was not minted.');
        minted += value; mints++;
      }
      if (same(to, wallet) && !same(log.address, t.outputAsset)) throw new Error('Unreviewed or spoofed conversion output.');
    }
    // Reject unrelated owned ERC1155 movement or operator grants, not only cash.
    let position;
    try { position = decodeEventLog({ abi: erc1155Abi, data: log.data, topics }); } catch { /* Not ERC1155. */ }
    if ((position?.eventName === 'TransferSingle' || position?.eventName === 'TransferBatch') && same(position.args.from, wallet)
      || position?.eventName === 'ApprovalForAll' && same(position.args.account, wallet)) throw new Error('Conversion cannot move positions or delegate.');
    let wrap;
    try { wrap = decodeEventLog({ abi: wrappedAbi, data: log.data, topics }); } catch { /* Not Wrapped. */ }
    if (wrap && same(log.address, t.outputAsset)) {
      if (!same(wrap.args.caller, t.onramp) || !same(wrap.args.asset, t.asset) || !same(wrap.args.to, wallet)
        || wrap.args.amount !== BigInt(t.amountUnits)) throw new Error('Wrong conversion wrap event.');
      wrapped++; wrapIndex = log.logIndex;
    }
  }
  const amount = BigInt(t.amountUnits);
  if (debit !== amount || debits !== 1 || backing !== amount || backings !== 1 || minted !== amount || mints !== 1 || wrapped !== 1
    || approvals.length !== 2 || approvals[0] !== amount || approvals[1] !== 0n
    || approvalIndex >= debitIndex || debitIndex >= wrapIndex || wrapIndex >= clearIndex) throw new Error('Exact conversion debit, backing, delivery and allowance clear unconfirmed.');
}
