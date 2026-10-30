# Solo financial loop — current source checkpoint

Peripheral Squads, Fuel, Chat, benchmark and dashboard expansion is frozen. Existing features remain regression-covered. The only acceptance milestone is:

> One independently eligible customer, through an accepted route, can enter a take, obtain genuine terms, fund appropriately, explicitly authorize a bet, receive a confirmed position, exit or redeem, and withdraw—even after an interruption.

## Route and authorization

V1 uses the existing Polygon 137 / personal POLY_1271 DepositWallet / CLOB V2 / Combo v3 adapter for independently verified eligible **non-US** customers. Canada/LATAM/EU/APAC are examples, not blanket permissions. Global US OPEN remains denied regardless of state or environment allowlists. Any future regulated US adapter is a separate integration. Business route selection is not customer, provider, operator, sanctions, sponsorship or deployment acceptance.

No actual charge, deposit, bet, conversion, withdrawal, signup/terms, hosted SQL, deployment or store submission occurred. Standing authorization covers local migrations only. The local default stays Sandbox; leave http://localhost:8081 and /debug running.

## Implemented connections

### Exact native USDC / USDC.e → pUSD

- `packages/core/src/collateral-wrap.ts`, `funding/wrap*.ts`, the original wallet-action runtime and `/api/v1/funding/conversion` support **both distinct Polygon source assets**. The pinned first-party CollateralOnramp/CollateralToken source supports the native `USDC()` getter and separate `USDCE()` getter; this is not inferred FX or direct provider delivery of pUSD.
- Exact owner-reviewed finite approve → wrap → clear Batch. Fresh source-specific getters, contracts/code/proxy, role/pause, decimals, balance and zero starting allowance are checked. Independent `conversionApproval` must bind the exact source/amount/destination/deployment; funding never grants this authority.
- Original identity/claim precede the sole submission. Canonical debit, mint, backing/vault movement, Wrapped event, cleared allowance, finalized receipt and consumed nonce establish conversion confirmation. Unknown never permits another signature or POST.
- The actual pinned SDK cache operation is low-level `updateBalanceAllowance`, followed by a read. Its durable refresh queue cannot replay conversion. Native/web Money offers a separate explicit source/amount review, not an automatic funding callback.

### Original Basket parent and children

- `basket-signing.ts`, `trading/basket-{bridge,runtime}.ts`, captured quote evidence and `/api/v1/baskets` connect actual independently signed CLOB FOK child envelopes to one immutable parent, exact weights/caps, owner/wallet and draft revision.
- Atomic parent claim reserves the original child BUY journals. Standalone child bypass, changed order/weight/fee/owner, expired review and duplicate parent claims are denied. Fresh independently accepted OPEN, fees, canonical pUSD and allowances precede the claim.
- A durable delivery marker precedes each original provider attempt. Interrupted attempted/unknown children retain their caps. After two minutes, bounded recovery may release only children proved never attempted; it never submits queued children or signs/rebroadcasts anything. A definitive rejected child cannot erase independently filled siblings.
- Native/web persist the original parent identity **before the first signing prompt**, guard account/context epochs, display each independent allocation and retain partial/unknown status across restoration. Fresh terminal partial acknowledgement never becomes purchase consent. No synthetic aggregate position, automatic unwind, downsizing or Combo substitution.

### Canonical external inventory and history

- `canonical-inventory.ts` / `portfolio/chain-inventory.ts` implement owner-bound genesis-to-finalized-target transfer scanning for pUSD, native USDC, USDC.e, CTF and PositionManager. Durable ranges/filter cursors, bounded receipt proofs, exact log identities, adaptive ranges, balance reconciliation and reorg epochs retain originals and closed zero balances. A busy-block regression continues 130 receipts; another retains all 300 items from one batch.
- Included current balances remain readable while genesis history is incomplete. Contract+token identity survives metadata omissions. The display view is bounded500 and the diagnostics projection1000; truncation and missing evidence cannot claim complete financial coverage. Raw accumulated inventory remains separate from a bounded display view and never grants spend authority.
- Actual pinned SDK v2 positions, closed positions, Combo positions, trades, activity and Combo activity use opaque cursor continuation. There is **no invented `/redemptions` endpoint**. Public `/v2/status` supplies the indexed lower-bound evidence; six durable completed stream cycles must share a coherent canonical target/epoch. Feed exhaustion alone is not completeness.
- Canonical multi-event receipt imports match original tx/log identity **and economics**, including one original plus unrelated external fills in the same transaction. Conflicts and unsupported evidence remain partial. Plain funding/wrap/withdrawal transfers receive immutable balanced custody observations without becoming invented trades or zero-cost lots.
- `readOwnedHistoryPage` and `/api/v1/portfolio/history` expose unified/deduplicated economic events and a **separately paginated current-epoch canonical-transfer stream**, including funding and closed-position movements. Do not sum both views as proceeds. Transfer continuation binds its epoch; a reorg requires a fresh read-only history view, never a new financial operation.
- Diagnostics can positively complete when canonical inventory, receipts, coherent six-stream indexing and exact per-asset cash reconciliation agree. Missing custody accounting prevents completion. Complete history does **not** imply known external opening basis, customer permission or spendability.

### Basis, exits and redemption

- Canonical chain-ordered FIFO combines original/imported fills with remaining transfer movements. Exact gross movement overlap is removed, not guessed. BUY fees are included in basis; proportional fractional SELL disposal conserves the integer remainder on final exit. External transfer opening basis and unattributed proceeds stay **null**, not zero.
- Reviewed and observed V2 redemptions require exact wallet → pinned module → burn, per-position PositionRedeemed amounts/payouts and reconciled pUSD mint. Unrelated incoming cash is excluded; unexpected legacy position burns are rejected. Unsupported/ambiguous legacy or mixed transformations remain unattributed.
- Confirmed original-operation accounting, reservations, lots and disposals remain atomic and balanced per actual asset. Historical projections never act as a balance oracle. The durable worker advances enrolled history under independent READ policy and never signs or retries money.

## Local SQL and actual defects fixed

Migrations **27–33** were applied/checksummed on the existing local `gambo_local`, preserving all previous26 immutable bytes and existing data. No hosted apply or customer/provider approval seed occurred.

- 27 collateral conversion; 28 Basket originals; 29 history/basis; 30 delivery boundaries; 31 canonical inventory; 32 complete-history projection/custody observations; 33 owned funding-plan locking.
- Connected tests caught migration9's invoker `FOR UPDATE` privilege failure on immutable plans. Migration33 elevates only the existing owner-checked, service-only function; service role still cannot UPDATE a plan. No old migration was rewritten.
- Connected Combo redemption caught checksum/lowercase mismatch against the pinned SDK. Address comparison now normalizes casing while retaining exact pinned module addresses. The tests now actually finish reviewed redemption rather than accepting an expected failure or substituting a sale.

## Verification receipt

- **210/210 tests**, zero failures/skips, with serialized Node24 checks and bounded memory/WASM compilation. Root and native/web typechecks, lint, Expo peer compatibility and all-platform web/Android/iOS JS/Hermes exports pass. Production Next build and **46 browser journeys** passed:20 Sandbox,12 ordinary Expo,14 legacy. After the final history paging/cash changes, all210 tests and both financial-inspector browser cases were rerun successfully.
- The fixed **30-case** financial protocol suite includes **seven connected journeys**: Single/Combo/Basket uninterrupted and acknowledgement-loss variants, plus first-child Basket interruption with two proved-unsent children. Actual SDK preparation, ephemeral EIP-712 signatures, composed SQL/service privileges, canonical receipt decoders, fee-inclusive fractional partial exits, reviewed Combo redemption, USDC.e withdrawal and per-asset conservation are exercised with **recorded transports/finality/customer facts**.
- Closing fixtures have zero recorded custody/ledger discrepancy, no orphan reservations or duplicate economic posts, and conserved final basis. Native-USDC funding still exits through separately reviewed **USDC.e**, not an inferred native-USDC/bank route.
- `/debug` → **Inspect Solo Financial Protocol Proof** launches only these fixed offline/network-blocked tests in an isolated child with no app credentials or customer signer. Before/after source hashes, actual test counts, no skipped/failing assertions, bounded output/time and owner-scoped proof IDs prevent fabricated passes. Desktop/mobile inspection passes with zero real-financial POSTs and zero browser errors.
- A first full Sandbox regression run lost the local API process to SIGTERM; no cause was established or assertion weakened. The owned stack was restored, then the complete20-case run passed. An interrupted CLI test run was not counted as success; a subsequent complete current-source210-case run passed.
- The preceding full Docker/native CI receipt on `cdb6075` is **historical**, not certification of these changed bytes. Current-source private CI is separately tracked; local exports do not establish fresh native binaries, physical-device or store acceptance.

## Remaining acceptance and conservative limits

This is engineering proof, **not an accepted real-money customer journey**. Actual customer/operator/provider/deployment eligibility, identity, sponsorship, source-specific funding/conversion, supported money-out/destination and physical/store/hosted operations still require genuine evidence and separately authorized acceptance. Accepted money-out must precede a real deposit.

RPC/provider bounds, lag, missing metadata, unproven start, reorged evidence, absent canonical ordering and unknown transfer basis remain explicit. Broad mixed/unsupported receipt transformations and legacy redemptions without per-position payout evidence fail closed. The raw scanner can accumulate beyond bounded projection/display views, but those views cannot claim to be a complete financial statement when truncated. No measured history-completion/latency SLA is claimed. No customer private key, fake provider permission, retryable unknown or US access workaround was introduced.
