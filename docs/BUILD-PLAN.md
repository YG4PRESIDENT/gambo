# Gambo — Phase 1 implementation tasks

**Locked order: Solo Foundation → Squad Multiplayer.** Source: [PRD v0.5](PRD.md). Client target is **React Native + Expo + Expo Router for iOS/Android/web**, not Next.js as the customer client. Phase 2 is a shared draft with independently owned/executed bets, **never a pool**. Implementation has started; partial progress is recorded below. This document does not claim financial integration is complete or authorize live-money tests/deployment.

## Starting from zero — account/setup work

**Assume no Gambo external accounts, credentials, approvals, domain or deployments exist.** The US LLC already exists per the founder; everything below still needs setup. Do not ask the founder to supply already-existing accounts/keys or reuse personal credentials by assumption. Account creation is not provider approval or a completed integration.

The founder owns accounts, identity/business verification, agreements, billing and spending approval. Engineering guides setup and handles code/configuration/tests. Secrets go into ignored local environment files or managed server-side secrets—not chat, source control or browser code. No purchase, public deployment or live-money action without approval.

- [ ] **Z0-01 — Provider feasibility/onboarding.** Confirm the actual US LLC, intended customer jurisdictions, market/data rights, builder/Combo access and approved funding/withdrawal use case. Request the required builder credentials/code/gateway through legitimate onboarding. Non-custodial software is not an automatic legal/provider exemption; legal review precedes real-user money movement. Start this in parallel now because approval can block launch.
- [ ] **Z0-02 — GitHub.** Create an owner-controlled account/private Gambo repository, enable 2FA, review secret exclusions and back up the local source. No remote repo or publication is assumed.
- [ ] **Z0-03 — Privy.** Create a dashboard application plus correctly configured native app client ID, bundle/package identifiers and web origins. Configure platform-supported login/recovery, user-owned wallets and server verification. Validate native and web SDKs separately; later configure their actual funding routes and production origins. Apple sign-in configuration, if enabled, is separate from Apple Pay and may require Apple Developer credentials.
- [ ] **Z0-04 — Supabase.** Create a project, securely configure connection/service credentials, review/apply the migration with approval, connect verified server-user ownership, then verify real authenticated persistence. Separate development/staging/production data and secrets before launch.
- [ ] **Z0-05 — AI project.** Recommended first adapter: OpenAI API, subject to use-case policy review. Create an API project with server-only credentials, billing/spend controls and usage alerts; a ChatGPT subscription is not API billing. Choose/pin the model after interpretation/cost/latency tests.
- [ ] **Z0-06 — Web/API hosting.** Recommended: Vercel for the Expo web build and shared Next API, linked to the private repo, with scoped environment configuration, commercial-use/policy review, approved deployment routing and private staging. No foreign-IP eligibility workaround. Public deployment remains separately approved.
- [ ] **Z0-07 — Conditional payment setup.** Determine what the approved Privy route actually requires from Stripe/MoonPay/Bridge or another permitted provider. Complete necessary KYB/KYC/configuration only for that route; do not blindly create every processor account or assume generic Stripe Checkout is the crypto on/off-ramp.
- [ ] **Z0-08 — Prelaunch operations.** Domain/DNS, support email, monitoring/error alerts, redacted financial audit logs, backups/restore checks, incident/reconciliation runbooks, and reviewed terms/privacy/risk/age/location requirements. Web/PWA is only one distribution channel; iOS/Android releases have separate store requirements.

- [ ] **Z0-09 — Native build/distribution.** Set up Expo/EAS if using cloud builds, and owner-controlled Apple Developer/Google Play Console enrollment for store distribution. Complete business verification, actual product-classification/licensing/geo/age review, signing and required privacy/store declarations. Native compilation does not establish approval; non-custodial labeling is not an exemption. Do not buy accounts or submit without approval. Add APNs/FCM setup when implementing native notifications.

**First setup bite:** private source backup + Privy app/native client + Supabase project, while provider/store feasibility review starts. Native simulator/emulator work can begin before store publication. Add the AI project for P1-04. These accounts must be created/verified with the founder; engineering can continue SDK-independent code/tests meanwhile. Estimate and approve service/AI/gas/hosting costs rather than assuming production is free. Prove money-out before enabling deposits.

## Access checks alongside the first engineering batch

- [x] Installed backend `@polymarket/client@0.14.0` and a matched wallet matrix: native Privy `0.76.0` / extensions `0.0.12`, web `3.47.0`, shared Privy core `0.78.0`, Viem `2.56.5`. The newer candidate pair had inconsistent exact Viem peers. Typechecks, Expo dependency checks, local cryptographic tests and three-platform JS exports pass; this is not live provider compatibility/approval.
- [ ] Obtain/verify Gambo's Privy configuration, registered Builder Code, builder/Combo entitlement and permitted user/operator/deployment access. Existing US LLC is recorded; eligible customer regions are not inferred from it. London/Toronto are not treated as bypasses or confirmed routes.
- [ ] Prove direct Deposit Wallet funding/pUSD conversion, authorized redemption and the intended bank/card withdrawal route. Keep unsupported actions unavailable. Supply credentials through local secret configuration, not chat; any live test requires explicit account/action/amount approval.

These gate financial release, not schema/catalog/UI work. Detailed constraints and references: [TECHNICAL-PLAN.md](TECHNICAL-PLAN.md), [PROVIDER-AUDIT.md](PROVIDER-AUDIT.md).

## 1. Create — domain and product shell

- [ ] **P1-01 — Domain + persistence — IN PROGRESS.** Add typed, validated markets, immutable draft revisions, discriminated `single | combo | basket` quotes/intents, decimal-safe amounts, user/wallet ownership, orders/fills and operation journal. Target: `src/lib/domain/`, `supabase/migrations/`. No pool/group-wallet model; future squad context references a draft, not funds.
  - [x] Implemented three-mode draft/quote validation, exact base-unit arithmetic, weighted budget limits, immutable revisions and quote/revision/owner/wallet binding.
  - [x] Added personal-user/wallet/draft migration with atomic, idempotent revision append, concurrency checks and denied client DB access; verified against embedded PostgreSQL.
  - [x] Added service-only executable-quote/signing-challenge tables, immutable signing payloads and atomic claim/finish RPCs; PostgreSQL tests cover replay/concurrency and unknown outcomes.
  - [x] Integrated verified identity/bootstrap and owned draft persistence APIs, immutable public/private quote storage, execution journal/recovery, catalog inventory, personal money plans and portfolio/share evidence. All ten migrations compose locally; none has been applied remotely.
  - [ ] Still required: hosted authenticated acceptance, trusted financial adapters, complete actual orders/fills/intent linkage and scheduled reconciliation.
- [ ] **P1-02 — Universal React Native client + core screens — IN PROGRESS.** Implement Create + persistent slip, My Bets and Account via Expo Router for iOS/Android/web; retain the existing Next API.
  - [x] Created `apps/client` and framework-free `packages/core`, injected draft UUID/clock runtime and platform-specific wallet/funding adapters. Server SDK/Node imports are rejected by Metro.
  - [x] Implemented functional Create/manual selection/draft validation, Account, owned-quote review and shared-context routes. Real catalog reads work; no WebView wrapper or fabricated quote.
  - [x] Three-platform JS exports and desktop/mobile Expo web tests pass. An unsigned custom iOS simulator build compiled and rendered real catalog data; no Apple account signing was used.
  - [x] Integrated restart-safe guest slips/revision chains, authenticated synchronization, manual interpretation/clarification, three-mode composition, guarded review, unavailable-aware My Bets/Money and explicit shared-context import. Unknown submission IDs persist without renewing consent.
  - [ ] Complete hosted financial journey, terminal-operation/new-independent-slip and owner account-list recovery. Verify native exact-money behavior, interactions/lifecycle and actual wallet signing/funding separately; the earlier simulator binary predates this integration.
  - [ ] Android emulator/device verification remains blocked by the missing Java runtime/emulator/system image. No store, EAS or provider account is assumed. JS export is not native-runtime proof.

**Pass:** edits create new revisions; stale/mismatched quotes cannot be confirmed; no invented quote or filled receipt appears while a provider is unavailable.

## 2. Interpretation — real sports inventory

- [ ] **P1-03 — Catalog adapter + league guard — IN PROGRESS.** Normalize events, teams/players, market type/stat/line/period/rules, venue IDs, Combo eligibility and timestamps. Keep CLOB token IDs distinct from Combo leg/position IDs. Enforce NFL/CFB/NBA allowlists server-side and in AI retrieval. Roll out NFL/CFB, then NBA within Phase 1. Target: `src/lib/server/markets/`, existing markets API.
  - [x] Implemented live Gamma adapter + `/api/catalog`, NFL/CFB/NBA scope validation, general market normalization, both outcome directions, explicit CLOB/Combo IDs/status, bounded search/pagination and partial/truncated coverage metadata. Live HTTP checks passed for all three competitions.
  - [x] Added conservative entity/stat/period semantics, durable leased inventory/index/retrieval source, bounded candidate retrieval and exact public event lookup. Interpretation uses actual supported candidates.
  - [ ] Host/schedule the index refresh and verify real coverage/freshness. The public route still explicitly uses bounded Gamma fallback. Catalog marks remain indicative—not executable quotes.
- [ ] **P1-04 — Typed AI resolver — IN PROGRESS.** Convert language/manual picks into validated draft candidates against that catalog; return exact matches, focused choices or unavailable states. Limit model context to relevant allowed-league candidates; AI cannot sign, spend or invent contracts. Target: resolver API, `src/lib/server/interpretation/`, `tests/`.

Implemented: typed deterministic/manual interpretation, exact-candidate acceptance, original-source clause correction, focused clarification and a disabled-by-default structured AI port. Client/API semantic checks cover the original examples. A genuinely connected, approved AI provider/model is still required; this is not live LLM interpretation.

**Pass:** all three original narrative/Fade examples have interpretation tests; 2+ interceptions never becomes a passing-TD selection, opponent points never silently becomes game total, and non-allowed leagues never reach the slip/model context.

## 3. Account — user control and funding

- [ ] **P1-05 — Privy + Deposit Wallet — IN PROGRESS.** Pin/test native `@privy-io/expo` and web `@privy-io/react-auth` adapters in their supported runtimes; configure supported login/recovery, user-owned EOA, suppressed routine wallet UI, idempotent type-3 Deposit Wallet provisioning through Relayer V2 and required trading approvals. Validate native EIP-712/type-3 wrapping, recovery and secure storage rather than assuming browser SDK compatibility. Verify reconnect and signer/wallet/chain identity. Target: client wallet adapter, account registry/API.
  - [x] Native/web hooks, guarded v4 signing, explicit existing-signer connection/recovery, ownership-only EIP-712 link API and bounded SDK setup preparation are implemented. L2 credential encryption is bound to owner/wallet; legacy unbound ciphertext is rejected. Trading initialization cannot silently provision or derive credentials.
  - [ ] Actual hosted login/recovery/link acceptance, reviewed Relayer deployment, bounded approval/L2 executors and genuine wallet readiness remain unproved/unconnected.
- [ ] **P1-06 — Protected authorization boundary — IN PROGRESS.** Verify Privy sessions; authorize own-user resources; bind builder signing/proxy operations to exact user/wallet/method/path/body/intents. Validate raw-body signatures, CSRF/rate limits and actual eligibility. No arbitrary signing/forwarding endpoint, server user-private-key access or public builder secret. Target: `src/lib/server/auth/`, policy, builder-signing API.
  - [x] Added ES256 Privy token verification, server-owned quote lookup, exact reviewed payload/owner verification, restricted SDK signer, CORS and disabled-by-default execution gates. Local negative tests pass.
  - [x] Added owner/action/freshness policy contracts, coarse readiness, DB-backed share budgets and positive-projection audit storage. Removed flag/header-based eligibility fiction; a kill switch cannot supply a missing trusted assessment.
  - [ ] Actual policy/eligibility adapters, broader abuse protection, audit retention, hosted account acceptance and production security review remain required.
- [ ] **P1-07 — Platform-specific deposit flows — IN PROGRESS.** Integrate web `useDepositFunds()` and the verified native funding adapter with correct destination/asset/conversion, provider requirements, minimums, costs and status reconciliation. Current native docs describe `useFundWallet()` with MoonPay/Coinbase, not the web Stripe/Meld routing; prove supported native payment methods separately. Credit spendable balance only from confirmed Deposit Wallet pUSD, not modal completion. Target: Account/funding UI and funding operation tracking.

Implemented: immutable owner-bound funding/withdrawal plans, destination/asset/minimum-delivery guards, receipt-based operation reconciliation and Money status UI. Funding adapters fetch a server-owned plan ID rather than accepting arbitrary plan/address JSON. Actual native/web provider, conversion and money-out adapters remain absent; deposit actions are disabled.

**Pass:** another user's wallet cannot be provisioned/traded/funded as the caller's account; interrupted funding resumes the draft and refreshes prices; wrong assets/destinations fail safely. Normal use requires no user gas purchase.

## 4. Placement — quotes, consent and execution

- [ ] **P1-08 — Single-order adapter — IN PROGRESS.** Add CLOB V2 market/limit pricing, depth/minimums, all-in fee caps, signed builder attribution, expiry and cancellation/status support. Target: `src/lib/server/trading/`, client signer adapter.
  - [x] Official SDK preparation/type-3 submission bridge plus exact depth/tick/minimum/fee-cap planning, persisted evidence and owned quote API are implemented. Re-prepared taker units must match original evidence.
  - [ ] Verified live fee/rounding/depth validity, approved OPEN policy/provider factory, live fills and order management remain unconnected. Default quote creation explicitly returns unavailable.
- [ ] **P1-09 — Combo adapter — IN PROGRESS.** Add compatible 2–10-leg unsigned RFQ requests, authenticated account/builder access, client-authorized type-3 acceptance and durable RFQ status recovery; support BUY and SELL quote directions. Use returned `expiresAt`/amounts, not a hardcoded 400 ms end-to-end SLA. Target: same trading boundary.
  - [x] SDK-generated BUY acceptance handoff, original-nonce preservation and account/builder raw-body authentication code exist. Tests prove preparation does not POST and retries preserve bytes.
  - [x] Added real SDK-shaped RFQ request/response validation, compatibility/authoritative-fee ports and bounded durable status/recovery source.
  - [ ] Real provider/compatibility/fee/immutable-receipt wiring, SELL signing/execution and scheduled venue-status recovery remain unfinished.
- [ ] **P1-10 — Explicit Basket fallback — IN PROGRESS.** When Combo eligibility/quotes fail, offer a newly reviewed Basket with per-leg weights/dollars, independent settlement and partial-fill disclosure. Execute only after explicit mode/terms confirmation. Never auto-remove legs or unwind losses. Target: slip, basket coordinator, quote validators.
Implemented for Basket: explicit weighted composition/consent, deterministic all-in allocations, independent FOK child planning and an aggregate immutable authorization commitment. Multi-order signing/execution and partial-fill recovery remain unconnected. Standalone Single signing rejects Basket children; the client cannot place a Basket through the BUY Single/Combo bridge.

- [ ] **P1-11 — Financial intent + recovery — IN PROGRESS.** Freeze revision/mode/legs, wallet, amount, fee bounds and quote; obtain user authorization; submit using documented endpoint-specific auth. Persist stable order/RFQ IDs before losing responses, reconcile actual fills and retry safely. Add a durable recovery job, not an indefinitely running HTTP request. Target: execution API, operation journal/reconciler.

Implemented for execution recovery: durable journal/status/replay, finite leased read-only reconciliation, business-rejection versus unknown handling and a persistent client uncertainty marker. A real provider observer/scheduled worker and complete intent-to-order/fill acceptance remain required; reads do not require permission to open a new position.

**Pass:** actual Single, Combo and Basket tests cover expiry, no quote, maker decline, partial Basket fills, HTTP-200 business failures and interrupted acceptance. No duplicate trade, hidden mode change or debit above the agreed maximum. Show explicit fees; never fabricate a maker-spread figure.

## 5. My Bets — positions and money out

- [ ] **P1-12 — Portfolio + receipts — IN PROGRESS.** Reconcile orders/fills, owned units, cost basis and current/settled position state; label indicative/stale marks. Keep parent Basket states distinct from each leg. Target: positions API, My Bets, reconciliation storage.
- [ ] **P1-13 — Personal cash-out — IN PROGRESS.** Quote and authorize sale of available owned CLOB units or Combo SELL RFQ; report exact net proceeds and actual fills. Basket exits are per-position operations. No guaranteed liquidity/profit. Target: exit quote/intent operations, My Bets UI.
- [ ] **P1-14 — Resolution + redemption — IN PROGRESS.** Track venue resolution separately from scores; implement gasless `redeemPositions` with correct condition/position IDs and approvals. Validate AutoRedeemer support/permissions before enabling automation. Reconcile shared-condition redemptions across personal takes without double credit. Target: redemption operations/recovery job.
- [ ] **P1-15 — Withdrawal — IN PROGRESS.** Implement the proven pUSD conversion/off-ramp or user-authorized external transfer path, identity/destination checks, costs and pending/confirmed/failed recovery. Card/bank availability is provider-specific. Target: Account, withdrawal operations/status.

Implemented: owned portfolio evidence/read API/My Bets, exact-unit confirmed-fill cost basis, exit/redemption review services and canonical receipt storage, plus withdrawal planning/status. Real consistent-block holdings/fill/resolution adapters, SELL/redemption signers/executors and accepted crypto/fiat payout rails are missing. Cash-out, collection and payout CTAs remain disabled; no balance or position is fabricated.

**Pass:** proceeds arrive in the user's own verified balance/destination. Sale, redemption and bank payout remain separate statuses; an external transfer alone does not satisfy fiat-withdrawal acceptance.

## 6. Sharing and release verification

- [ ] **P1-16 — Messages + universal links/lifecycle — IN PROGRESS.** Add scoped snapshots, iOS Universal Links/Android App Links with equivalent web fallback, refreshed recipient quotes and safe foreground/background/offline recovery. Web PWA installation is optional and does not replace native apps. Never expose account balances/secrets or spend on link-open; cached previews are not live odds. Target: share routes/OG, manifest/service worker as required.

Implemented for sharing/lifecycle: service-only immutable public snapshots, explicit publication/revocation, exact recipient re-resolution/copy with personal budget retained, foreground owned-status reads and review invalidation. Domain associations remain unavailable until actually configured/verified; hosted link management/recovery and native interruption/device acceptance remain outstanding.

- [ ] **P1-17 — Automated regression — IN PROGRESS.** Add unit/contract tests, native component/simulator/device tests and desktop/mobile browser flows for all modes, ownership, quote changes, interrupted funding, failed/unknown orders, reconciliation and money out. Provider fixtures are explicitly tests, never fabricated live responses.
  - [x] **116** shared-domain/API/PostgreSQL, JWT, association and actual SDK/EIP-712 cryptographic checks pass, including all ten migrations composed together and owner/wallet-bound credential encryption. Venue acknowledgements are recording doubles; no live Privy/venue fill is claimed.
  - [x] **8 Expo desktop/mobile web tests** and **14 legacy Next compatibility tests** pass. The Expo suite rejects hidden runtime/hook errors. Typechecks/lint/build, Expo dependency checks and iOS/Android/web JS exports pass.
  - [ ] Full native/provider, money-in/out and lifecycle acceptance tests remain outstanding. Native engine behavior and HTTPS OS associations need explicit evidence, not inference from compilation.
- [ ] **P1-18 — Operational release gate.** Add redacted financial observability, rate limits, alerting, action-specific eligibility/kill switches, recovery/reconciliation checks and iOS/Android device plus browser QA. Require the appropriate store/provider approvals for each release channel. Run authorized integration tests and review custody/permissions/provider requirements before release.

**Pass:** one eligible user completes the real end-to-end journey for supported modes; negative tests cannot move another user's money or silently change settlement. No app deployment or live financial test without separate approval.

## Start here / dependencies

**Next integration bite:** the [11 specialist source slices are integrated](PARALLEL-STATUS.md); do not start another disconnected scaffold batch or expand primary Next UI. Guide the [founder's zero-account setup](setup/FOUNDER-CHECKLIST.md): private source backup, Privy/native client and Supabase, while provider/store feasibility runs. Connect/verify authenticated persistence and ownership linking, then complete reviewed wallet setup, trusted quote/fee/policy adapters, actual AI and scheduled recovery. Persistent slips and My Bets source now exist; the hosted financial journey and native/device acceptance remain unfinished. Prove native Privy signing, Relayer provisioning, real executable quotes and money-out before any approved deposit/trade test. Current dependency security advisories also block release.

P1-07 requires a verified funding route. P1-08/09/10 feed P1-11. P1-12/13/14/15 build on actual execution/ownership. P1-16/17 progress alongside the core; P1-18 gates release. Financial actions remain disabled until their specific readiness checks pass.

## Phase 2 handoff — no custody work

Add versioned Squad Rooms/shared slips, member-owned picks, creator/admin draft locking, per-member stake/quote/authorization and independent orders referencing the locked revision. Show per-member and aggregate activity without implying atomic execution, equal prices or a common balance. Each member exits their own bet; nobody submits for others. Validate private Realtime identity/room membership before enabling it. No pooled balances, ownership splits, admin cash-out authority or pooled-refund mechanism to design.
