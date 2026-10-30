# Four-gate implementation after `7688c3f`

**Checkpoint through `146258a`.** [The subsequent local dashboard/chat pass](LOCAL-VERIFICATION-CHAT.md) supersedes the stopped-stack / pending-local-apply statements below. The founder now gives standing authorization for all local migrations, and all 26 are applied/verified locally; always leave localhost:8081 and /debug running. Original build receipts remain historical evidence for their exact source.

Current source authority for the founder-requested informational references, live Squad exposure, personal wallet provisioning/accounting, and health separation. This supersedes the corresponding unfinished-source statements in [the preceding checkpoint](OPEN-WEIGHTS-CUTOVER.md), not its historical build evidence or provider restrictions.

## 1. Informational Kalshi benchmark

- Comparisons are `INFORMATIONAL_BENCHMARK`, `rulesDiffer: true`, `termsVerified: false`; no savings/arbitrage/Sharp Edge claim.
- Exact NFL/CFB/NBA competition, canonical home/away, Eastern scheduled day, full-game market kind, selected outcome and fixed-point handicap/total still match. Different legal postponement/cancellation/OT clauses do **not** reject an informational comparison. The strict legal-equivalence matcher remains diagnostic only.
- Guest Slip Drawer and owned quote reviews may show a fresh exact-cent `Kalshi …¢ — Rules differ` label. Optional public reads never change selections, stake, execution venue or consent. Books expire; missing books produce no price, not a model replacement.
- Migration 21 reclassifies the actually observed Heat/Hawks pair without changing its historical observation/expiry. It supplies one observed informational pair, **not a current quote or verified equivalent pair**. Fresh live prices still require actual books. Kalshi stays read-only and non-critical to readiness.

## 2. Personal Squad marks and exits

- Confirmed BUY fills materialize exact owned FIFO lots and a receipt in the same SQL transaction. Full/partial confirmed SELL fills and verified redemption burns dispose only that owner's tracked lots; one member cannot close another member's exposure.
- Midpoint value uses `(best bid + best ask) / 2`, fixed-point BigInt, fractional shares and remaining fee-inclusive basis. Bounded parallel reads/caches require fresh, exact, two-sided direct-asset books. **No multiplied Combo-leg mark**; unavailable direct Combo liquidity remains unavailable.
- Marks are indicative, **not executable cash-out prices**. SQL compare-and-set rejects a pre-exit mark after quantities/basis change. Room snapshots expose separately nullable unrealized/realized P&L, partial exits and `Exited Early ($XX.XX)` cards.
- Personal exit confirmation, lot disposal, member/receipt status, room version and durable invalidation are atomic. Authenticated Node SSE rereads SQL; optional private Broadcast is invalidation only, with durable acknowledgement/recovery.
- A collateral transfer/unwrap alone does not close any position. Existing read-only `planCollateralReturn()` inspection does not execute a plan or pretend it consumed exposure. Supported cash-out uses the separately reviewed original SELL path; unavailable liquidity never becomes synthetic proceeds.

## 3. Wallet provisioning and atomic journal

`POST /api/wallet/ensure-ready` and `/api/v1/wallet/ensure-ready` serve the same owner/session-checked phase-specific protocol. The Account screen is connected on native/web.

- `UNPROVISIONED → DEPLOYED → APPROVED → READY`, one existing verified personal EOA, deterministic type-3 Polygon DepositWallet; no replacement signer, manual gas-token requirement or customer API-key copying.
- Each phase is separately reviewed: sponsored original `WALLET-CREATE`; exact DepositWallet Batch approvals; original credential-purpose `ClobAuth`. Relayer/SDK preparation stops before submission. No blanket SDK max-uint approvals, perps permission or AutoRedeemer access.
- Finite reviewed pUSD allowances name the fixed exchange/router/offramp spenders. Named ERC1155 operators inherently cover all positions in their contracts: the UI explicitly discloses that fact rather than falsely calling them amount-bounded. No bet, transfer or redemption is authorized by setup.
- Fresh independent issuer facts bind actual owner/DID/EOA/wallet, phase, cap, customer/provider/operator/deployment and zero customer gas debit. App credentials cannot issue them; global-route US restrictions still apply. Configuration or infrastructure health cannot bypass this gate.
- SQL claim precedes the sole provider mutation. Original unknown states cannot deploy/reapprove/sign again. Approval completion verifies canonical finalized exact logs, consumed original nonce, current exact allowances/operators and block identity. READY additionally requires authenticated L2 credentials and an actual balance/allowance cache refresh (pinned SDK low-level `updateBalanceAllowance`).
- L2 credentials and original credential-purpose signature are encrypted with owner/wallet/operation binding; **no customer EOA private key** enters the backend. Recovery may derive/read the original key with the original signature, never create/rotate another key, nonce or signature.
- Native SecureStore/web cross-tab identity-only references precede signing. Finite leased worker recovery inspects original steps; it never prepares/signs/rebroadcasts. Explicit renewal starts a fresh bounded approval review only after verified READY and no pending financial operation.

Migration 22 adds immutable balanced `ledger_entries` alongside the prior receipt-derived financial ledger. Every owned BUY/SELL/wallet-action transition is journaled atomically; submission is not a fill. Confirmed fills/receipts account exact per-asset reservations, fees, FIFO position basis, realized/unattributed proceeds, redemption, withdrawal and separate unitless Fuel credits. Terminal release returns only unused reservations; unknown operations do not release. A bounded original-journal backfill and automated per-asset debit/credit/reservation/lot checks run in the read-only worker. `/api/v1/ledger` is owner-scoped and paginated.

This journal is **not a spendable-balance oracle or proof of complete external wallet history**. External opening basis/transfers, absent payout allocation and missing evidence remain unattributed/null, never zero or invented room P&L.

## 4. Infrastructure health versus capability/permission

- `/api/health/live`: process liveness.
- `/api/health/readiness`: **200 only for connected Postgres, exact immutable migration history, recent actual worker heartbeat AND completed tick**. Stale, starting, degraded or unavailable workers fail. A healthy local profile stays labeled local, not hosted. Optional Kalshi/model/payment feeds never participate.
- `/api/health/capabilities`: readable **200** report of available/configured financial/provider features. `financialReady: false` and per-owner/action evidence remain separate from software infrastructure health. It reports unsupported real routes rather than authorizing a customer.

## Verification and boundaries

- Local: **176/176 tests**, no skips; backend/native/web types, lint, fresh Expo peers, **12/12 ordinary Expo + 14/14 production-backed legacy browser journeys** pass. The API/auth/capability checks retain explicit denial assertions. Tests use actual ephemeral PostgreSQL/PGlite, ephemeral-key signatures and recorded SDK transports; no real provider request/approval/payment is inferred from them.
- Browser isolation exposed Expo 58's HMR virtual-env context loading `.env.local` despite `EXPO_NO_DOTENV`, overriding the explicitly configured test API origin. Metro now honors that opt-in with a dotenv-file blocklist; tests clear the old transform cache. Private files/dependencies/import guards were not edited, and runtime assertions were not suppressed.
- Existing 20 migration bytes remain immutable. New migrations **21–24** compose in isolated test databases; no hosted apply or customer/provider approval seed. The existing persistent local database was stopped and remains at its prior approved 20-migration checkpoint; no new persistent apply is attested.
- Private run [40940398582](https://github.com/YG4PRESIDENT/gambo/actions/runs/40940398582) passed 176 tests/types/lint/peers and all-platform exports, and built the API image, but correctly failed infrastructure readiness: PL/pgSQL output parameter `owner_id` shadowed unqualified UNION columns in the accounting backfill query. The isolated Node worker reproduced the SQL error. Migration **24** qualifies each source without editing the preceding 23 bytes. A regression invokes the RPC; diagnostics now capture sanitized Docker stderr as well as stdout. The rerun below is green; the earlier `f814163` run remains historical.
- **Actual full green verification:** [run 40944034893](https://github.com/YG4PRESIDENT/gambo/actions/runs/40944034893), exact source **`1d497998e49490b6d93cd088793f9f3f13f77831`**. **176/176 checks, 40/40 browser journeys** (14 Sandbox / 12 ordinary Expo / 14 legacy), backend/native/web types, lint, Expo peers and all-platform JS/Hermes exports. Actual API + durable worker + isolated **24-migration PostgreSQL/PostgREST** startup/ticks/SIGTERM drain passed with `infrastructureReady:true` and `productionFinancialReadiness:false`; separate non-root Expo/nginx image/startup passed. Fresh actual Android arm64 custom-development APK and unsigned iOS simulator `Gambo.app` compiled and were verified. No artifacts uploaded/published; binaries were ephemeral, not retained downloads or physical/store acceptance.
- Included standard runners: Linux **28m29s**, Android **22m44s**, iOS **29m27s**. API image `sha256:31aa2acf34749a5afb1a3f26e72e9dcd136b86a3ef47becd595cc5238e319ccc`; web image `sha256:d988ca9f63d521d68f72f2cd17d9bdb1170cfc11a31d1ed5cce6cda6f7e0662c`. No larger runner, billing/plan change, registry publication, deployment or main promotion.
- No paid model request, signup/terms acceptance, charge, deposit, trade, unwrap, hosted/customer deployment/SQL, physical/store submission, billing change or main promotion.
- Actual provider/customer/merchant acceptance, funding/conversion/money-out, physical links/signing and complete external-history coverage remain separate. Live Basket aggregate execution is not completed by this four-gate pass. Do not label the whole real-money product “100% accepted.”
