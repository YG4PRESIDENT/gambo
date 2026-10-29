# Gambo — current architecture contract

**Option A locked by founder · Expo / full Node API + durable Node worker / managed Postgres.** Implements the [current PRD](PRD.md) through the [Phase 1 tasks](BUILD-PLAN.md). Earlier expanded architecture is [archived](archive/TECHNICAL-PLAN-expanded-2026-10-23.md); its pooled-fund design is superseded. This contract specifies targets, not completed integrations.

## 1. Minimal system

**Current four-gate implementation:** [FINAL-GATES.md](implementation/FINAL-GATES.md). Optional Kalshi comparisons are informational exact-fixture benchmarks with Rules differ, not legal-equivalence/arbitrage gates. Personal phase-specific provisioning, atomic operation ledger/tracked-lot FIFO and Squad midpoint/exit synchronization are implemented. Infrastructure readiness checks actual database/migrations/worker progress; financial/provider capabilities and per-customer permission remain separate. Historical counts/gaps below retain checkpoint context, not current certification.

**No hosted acceptance assumed:** local code/tests/Postgres and public Gamma/Kalshi reads exist, with guarded source-wired provider adapters. All hosted accounts, credentials, approvals, production domains and deployment are uncreated/unconfigured until explicitly completed. Use the [Z0 setup checklist](BUILD-PLAN.md#starting-from-zero--accountsetup-work); do not assume an account, signup, installed SDK and working integration are the same thing.

The architecture decision is closed: full Node (pinned SDK requires Node ≥24), Privy and managed PostgreSQL with row-locking. Next.js supplies the existing Node HTTP adapters; a separate durable Node worker must reconcile original journal operations, never retry financial submissions. Supabase is the current Postgres service adapter, not the entire backend. Hosting/vendor accounts and actual permitted execution placement are not provisioned or approved. Do not evaluate Workers or replace identity, SQL locking or money rails with Better Auth/D1/Superwall. Fetch-only DeepSeek/GLM primary/fallback adapters now use explicit provider/use-case/spend configuration, per-slot durable request quotas, strict JSON Schema/Zod and deterministic catalog fallback; manual composition never depends on paid model availability. `EXECUTION_ENV` selects the realm while financial gates remain independent. [Current canonical matching, persistence, gasless Fuel, issuer/accounting and build boundaries](implementation/OPEN-WEIGHTS-CUTOVER.md).

- **Universal client:** React Native + Expo + Expo Router, using React Native Web for browser routes. Native components/styles, shared product/domain logic and platform-specific auth/funding/storage/linking adapters—not a Next.js website in a WebView. The workspace now includes persistent local immutable slips/authenticated synchronization, Create/clarification/review, owned My Bets/Money and shared-context screens. The complete financial journey remains unfinished.
- **Personal signer:** current native installation/setup examples use `@privy-io/expo`; web uses `@privy-io/react-auth`. Native requires a configured Privy app client ID, a development build and documented crypto/Metro setup. Do not import the web provider into native or assume `showWalletUIs: false` is a native option. User-owned EOA/signature authority and explicit bet consent remain requirements on every platform.
- **Next.js backend:** validated catalog/AI tools, session/ownership/eligibility checks, constrained builder signing and provider proxying. Secrets stay server-side. It cannot act as an unrestricted user signer or arbitrary request-signing oracle.
- **Supabase Postgres:** durable drafts/revisions, account mappings, quotes/intents, orders/fills and financial-operation journal. Start with server-authorized own-user access; browser identity/RLS/Realtime interoperability must be verified before direct private channels are introduced in Phase 2.
- **Recovery job:** bounded background reconciliation for accepted/unknown orders, funding, redemption and withdrawals. A local timeout never causes an automatic second purchase.
- **Provider boundary:** unified `@polymarket/client`, Relayer V2, approved Combo gateway and configured funding/payout providers. No legacy CLOB SDK and no omnibus trading account.

Installed matrix: backend `@polymarket/client@0.14.0`; native `@privy-io/expo@0.76.0` with extensions `0.0.12`; web `@privy-io/react-auth@3.47.0`; both use Privy core `0.78.0` and Viem `2.56.5`. The newer `0.77.0`/`3.51.0` candidates declared Viem peers inconsistent with their Ethereum helper, so they were not forced. Expo 58 uses React/RN-compatible client dependencies and TypeScript 6; backend compilation remains TypeScript 5.9. All locked/installed Zod paths resolve to compatibility-tested 4.6.7; application contracts import `@gambo/core/validation`. The old v3 split is superseded. Expo dependency checks/typechecks and local cryptographic tests pass, not live wallet compatibility. Stripe's embedded path additionally requires `@stripe/crypto` and is not enabled. Privy's `@privy-io/react-native-auth` metadata name returned npm 404; use the published Expo package.

### Implemented ingestion slice

`GET /api/catalog` serves bounded read-only market search (`competition`, `q`, `limit`, `offset`). Provider event payloads contain large prop sets, so ingestion uses two events/request, up to five pages/competition, with an 8 MiB response guard and short single-flight cache. The initial index covers events whose venue end date is within the past 24 hours or later; direct ID lookup has no date cutoff. Responses declare the actual window, unavailable leagues and truncation—this is not exhaustive inventory or trading eligibility. A leased durable-index migration/adapter and conservative entity/stat/period normalization now exist. The index is not hosted/scheduled; public retrieval explicitly falls back to bounded Gamma coverage. Exact-ID v1 lookup supports recipient re-resolution without fuzzy substitution.

Sixteen composed migrations now cover personal identity/wallet links, immutable revisions/reviews/signing challenges, submission/recovery journals, catalog inventory, money plans, portfolio/redemption evidence, public snapshots and separate live Fuel/AI quota/history infrastructure. Verified identity/bootstrap and owned draft routes are implemented; no hosted connection or remote migration exists. [Slice 2](implementation/SLICE-2-NODE.md) wires Node SDK Single/Combo quote factories, exact original-order submissions, separate SELL signing/execution and a leased read-only Node recovery worker. Independent policy/fee issuer integration, actual provider acceptance and hosted scheduling remain unconnected; env jurisdiction filters cannot supply those permissions. Full financial acceptance remains pending. See [parallel integration status](PARALLEL-STATUS.md).

### Client migration contract

Existing API/catalog/SQL work is retained. `packages/core` now owns framework-free domain/signing contracts; draft creation/revision accept an injected UUID/clock runtime, and the native Create screen uses Expo Crypto. Native engine tests must still establish exact-money/validation behavior, not just Node parity. Metro rejects Polymarket/server-only/Node imports and keeps native/web providers separate. Its official-chain registry excludes unused Tempo exports that otherwise pull a Node worker pool into the browser bundle; no worker/crypto stub is used.

Use `.native`/`.web` adapters where appropriate. Native/web share draft/quote/intent semantics and one API, not every SDK call or screen implementation. Validate native owner-controlled EIP-712/type-3 wrapping against the pinned trading SDK; Node-only HMAC/builder modules and secrets stay in the backend. No generic server-side user signer.

Native scheme/HTTPS link configuration and the shared Expo `/s/[slipId]` route exist. Association endpoints fail closed without real public store identifiers; domain ownership/hosting and actual OS HTTPS association are unverified. Public snapshot storage/API and explicit publish/revoke/recipient copy UI are implemented but require hosted storage and a verified public origin. Recipient copy rechecks identical fixture/outcome/rules and retains the recipient's own budget. Link-open is non-financial. An unsigned custom iOS development build compiled and rendered public catalog data; Android native verification still needs Java/emulator tooling. Component/device, native money/signing and lifecycle tests remain mandatory beyond browser checks. App/store accounts and approved distribution are separate from compilation.

## 2. Data and custody invariants

Every financial intent belongs to exactly one user and their personal Deposit Wallet. Bind immutable draft revision, mode (`single | combo | basket`), canonical IDs, stake/units, total debit/fee bounds, current quote/expiry, user authorization and provider recovery IDs. Use exact decimal/base units, not floating-point money arithmetic.

Keep sport/competition separate and extensible. Initial competition allowlist is NFL/CFB/NBA; activate NFL/CFB first, then NBA within Phase 1. Resolve canonical event, participant, statistic, threshold, period and settlement rules before quoting. CLOB token IDs, Combo underlying leg IDs, derived Combo position IDs and condition IDs are distinct.

A future `squadDraftRevisionId` supplies social context only. The Squad has no wallet, financial balance, vault, pooled claim or authority to trade another member's funds. Aggregated group returns summarize independent executions; they do not imply the same prices or a jointly owned position.

## 3. Wallet, RFQ and contract configuration

Target chain is Polygon `137`; Relayer host is `https://relayer-v2.polymarket.com`. Provision the user's Deposit Wallet idempotently; use type-3 `POLY_1271` signing and the SDK's ERC-7739-aware wallet signing path. Complete CLOB approvals and separately verify Combo Exchange/PositionManager/Router/AutoRedeemer approvals as required; do not assume `setupTradingApprovals()` alone covers every flow.

Official Combo references currently list:

| Component | Documented address |
|---|---|
| CombinatorialModule | `0x30000034706c7d8e12009dab006be20000c031a8` |
| Exchange v3 | `0xe3333700cA9d93003F00f0F71f8515005F6c00Aa` |
| AutoRedeemer | `0xa1200000d0002264C9a1698e001292D00E1b00af` |

Verify chain/deployment/ABI and pinned SDK configuration before any signature or transaction; never accept contract targets from a browser/model. Obtain the actual gateway host and approved builder credentials through provider onboarding.

RFQ creation is unsigned as a trade, but still requires authenticated account/builder access. The public non-custodial example uses `remoteBuilderSigning()`; our thin-client implementation instead keeps the SDK and builder authentication entirely on the backend. A restricted SDK signer captures unsigned type-3 JSON and cannot sign messages/transactions. Native/web adapters invoke only the reviewed v4 RPC after explicit confirmation. The server verifies the owner signature, wraps ERC-7739 and atomically claims the persisted challenge before submission. Combo acceptance reuses original RFQ salt/order/raw bytes rather than preparing another nonce. Local tests cover these boundaries. BUY RFQ and read-only reconciliation ports exist; Node quote/submission and Data API/receipt recovery wiring now exist; account provisioning, approvals and live-provider acceptance remain unverified. Trading sessions prohibit implicit provisioning, credential derivation and Relayer writes by default. The new money-out path can allow exactly one byte-identical, owner-signed WALLET `/submit` envelope after its durable claim; it cannot provision, change nonce/deadline or run the SDK retry/re-sign loop. Credentials use owner/wallet-bound v2 encryption; legacy unbound ciphertext fails closed. Standalone signing rejects Basket child execution records. Never expose a generic signing/forwarding oracle or a user private key.

The documented 400 ms is the **maker submission window**, not a guaranteed app round-trip or fill. Handle last look, maker decline and no quote. Use returned `expiresAt`/`expires_at` (milliseconds) and exact quoted amounts; preserve RFQ ID and poll/recover actual durable status after acceptance. The requested UI range is 2–10 legs; current docs describe a wider 2–50 provider range, not an obligation to expose it.

## 4. Execution and fee boundaries

- Singles use CLOB V2; Combo BUY/SELL uses the approved RFQ route. SELL `netReceive` supplies actual quoted net collateral proceeds.
- Basket fallback is a separate, explicitly authorized mode with allocations and independently settling child orders. Batch requests/per-order FOK cannot make the basket atomic. Never silently change mode after consent.
- Attach the registered bytes32 Builder Code in signed order attribution. Use `POLY_BUILDER_*` only where documented, not every endpoint indiscriminately: Combo create/accept require builder plus account authentication; Combo status requires account authentication only. Relayer auth is a separate operation.
- Use venue/platform/builder fee data and all-in quote amounts. Maker spread is embedded pricing, not a known separately charged fee. Numeric spread requires an equivalent, fresh reference; otherwise show “included in quote; not separately available.”

## 5. Funding, claims and withdrawal gates

The web React SDK's `useDepositFunds()` is a prebuilt web deposit UI; its current Stripe documentation lists Polygon USDC, not pUSD. React Native uses different APIs: current `@privy-io/expo/ui` documentation describes `useFundWallet()` and MoonPay/Coinbase, explicitly excluding the web Stripe/Meld routing. Confirm native Apple Pay/card availability, wallet targeting and conversion separately; do not promise web/native parity. Crypto orchestration currently requires a Privy destination wallet; do not assume an independently provisioned Deposit Wallet is accepted. Polymarket documents USDC/USDC.e conversion to pUSD, but linking those pieces into one supported direct delivery remains an integration test and provider approval/coverage question.

Only confirmed spendable Deposit Wallet pUSD unlocks execution. Track all intermediate assets, actual recipient, conversion, minimums, costs and funding state. A successful modal callback is not balance proof.

`redeemPositions()` is documented for resolved CLOB conditions and Combo position IDs. AutoRedeemer has explicit operator-approval requirements. Verify bounded permissions and user approval before automation; neither Relayer sponsorship nor a CLOB session silently supplies arbitrary redemption/transfer authority. Reconcile actual receipts without crediting the same wallet balance to multiple takes twice.

The [first Node money-out slice](implementation/NODE-FINANCIAL-ADAPTERS.md) implements SDK batch preparation, original-envelope transfer/redemption submission, PostgreSQL wallet-wide claims and conservative receipt reconciliation. It defaults closed without a trusted purpose-specific policy/sponsorship adapter. Transfers target only the verified personal EOA; only amount-bounded V2 redemptions are supported. Legacy condition-wide redemption and collateral-return execution remain unavailable. This is not a bank payout, hosted acceptance or proof that deposits can be enabled.

Fiat payout documentation requires a verified paying entity and configured Bridge server-side provider. Confirm whether the type-3 Deposit Wallet/owner model is supported, conversion out of pUSD and actual bank/card coverage. An external-wallet transfer is not proof of a bank/card off-ramp. User funds may never transit an operator-owned collection wallet.

## 6. Operating and deployment boundary

Record the existing US LLC and intended non-custodial software-interface model. Do not translate that label into legal/provider clearance. Actual eligible customer jurisdictions, operator acceptance and access entitlements remain explicit checks.

**Do not pin trading proxy deployment to London/Toronto as a workaround.** Current venue docs list UK and Ontario as close-only on frontend/API; they separately prohibit builder/third-party participation in the direct co-location program. Select a provider-permitted hosting path with genuine end-user eligibility enforcement, not a backend-IP substitute. Read, open, close and withdraw capabilities need action-specific policies; no secret geo failover or spoofed location headers.

## 7. Native distribution gate

The target includes iOS App Store and Android Google Play, with Expo/EAS or local native builds and a web channel. Create owner-controlled Apple Developer/Play Console accounts and complete required verification; Expo/EAS access is needed if using its cloud build services. APNs/FCM credentials follow when native notifications are implemented.

Review actual store classification and permitted customer territories before release. Apple's rules include real-money gaming licensing/geo requirements, financial-app publisher permissions and a binary-options restriction; Google's gambling rules also cover apps facilitating wagers and impose approval/licensing/age/location requirements where applicable. Do not conclude that an interface-only/non-custodial label exempts Gambo, or that a WebView redirect bypasses review. Provider permissions do not themselves constitute store approval. Store billing cannot be treated as a generic real-money betting deposit rail. Future Fuel sales need their own native billing review.

## Evidence

- [Expo Router universal architecture](https://docs.expo.dev/router/introduction/)
- [Privy native installation](https://docs.privy.io/basics/react-native/installation)
- [Privy native setup](https://docs.privy.io/basics/react-native/setup)
- [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [Google Play real-money policies](https://support.google.com/googleplay/android-developer/answer/9877032)
- [Non-custodial Combos / auth / BUY and SELL](https://docs.polymarket.com/trading/combos/builders)
- [RFQ timing](https://docs.polymarket.com/trading/combos/overview)
- [Combo contracts, approvals and redemption](https://docs.polymarket.com/trading/combos/market-makers)
- [Deposit Wallets and approvals](https://docs.polymarket.com/trading/wallets-auth)
- [Geographic and co-location restrictions](https://docs.polymarket.com/api-reference/geoblock)
- [Privy deposit UI/support](https://docs.privy.io/wallets/funding/use-deposit-funds)
- [Polymarket pUSD deposit conversion](https://docs.polymarket.com/trading/bridge/deposit)
- [Privy fiat-payout setup](https://docs.privy.io/financial-flows/transfers/fiat-payouts/setup)
