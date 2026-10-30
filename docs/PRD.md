# Gambo — core product contract

**v1.3 · Solo financial acceptance now takes exclusive priority. Squads/Fuel/Chat/dashboard expansion is frozen. The Polygon Global adapter targets independently verified eligible non-US customers only; a future regulated US adapter is separate and not implemented. Business route selection does not itself establish customer/operator/provider/deployment permission. [Current financial-only work](implementation/SOLO-FINANCIAL-LOOP.md).**

**Historical v1.2 scope · After `7688c3f`, the founder requests informational Kalshi benchmarks, tracked-lot live Squad marks/exits, personal wallet setup/atomic accounting and separate infrastructure/capability health. Option A, guest-first, explicit authorization and independent custody remain locked. [Current four-gate implementation and evidence](implementation/FINAL-GATES.md); source/build proof is not customer/provider acceptance.** Provider capabilities below distinguish documented mechanisms from unverified account access. Implementation tasks: [BUILD-PLAN.md](BUILD-PLAN.md).

## 1. The product

**Tell Gambo what you think about sports. See the exact bet and price. Confirm it. Manage your money.**

### Shareable framing

We’re building Gambo for iOS, Android and web to make backing your sports opinions as simple as sending a message. Type what you think or choose your picks, and Gambo helps turn that view into a precise bet, clarifying ambiguities and showing costs and potential returns before you confirm. NFL and college football come first, then NBA. The experience covers creating a bet, tracking it, cashing out when available and withdrawing through supported providers. Later, Squads let friends build the same slip while each person places and controls their own bet—no shared pot or admin holding everyone’s money. Gambo provides the conversational interface; underlying providers supply the markets and money rails for eligible users.

Solo is primary. Squads add collaborative drafting, not shared custody. **The client is React Native + Expo + Expo Router, with React Native Web for browser support.** Phase 1 targets iOS, Android and web—not a web-only product later wrapped in a WebView. Messages links open the installed app when configured, otherwise the equivalent web route; no forced installation. Web/PWA is a channel, not a substitute for the native clients.

Next.js remains the backend/API and legacy read/share UI, not a native wrapper. An Expo workspace now exists for the universal client; shared domain/catalog/database work is retained. Its functional starter screens and local signing bridge are not the completed solo product. Persistent slips and local Solo/Squad journeys are implemented; phase-specific wallet setup and tracked-operation accounting are source-implemented; canonical external inventory/history and Basket execution are now source-connected with proof-bound completeness; accepted funding and physical/provider/customer acceptance remain unverified.

**Coverage:** NFL and College Football first, NBA immediately afterward within Phase 1. Keep the ingestion/domain schema sport-agnostic, but enforce an NFL/CFB/NBA competition allowlist in discovery, backend queries and AI tools. Do not send an unrestricted venue catalog to the model.

**Operator:** existing US LLC; intended model is a non-custodial software interface/AI terminal, with no operator-held user funds or app-owned trading signer. This is an architecture objective, not a legal classification or proof of provider eligibility. Supported customer jurisdictions and deployment region must satisfy actual provider/operator requirements; local signatures and a foreign server do not exempt them.

## 2. The main journey

**Take/picks → clarify if needed → review one slip → fund if needed → confirm/place → track, sell or collect → withdraw.**

- **Create without login:** take entry, real-market interpretation/clarification and a Persistent Slip Drawer with editable picks, mode and cap. Local autosave works before authentication. Public prices are real sourced discovery data, clearly indicative—not an invented executable Combo price. Do not silently change a statistic, threshold, fixture or winning condition to fit available markets.
- **Continue / Lock In boundary:** silently autosave the local draft; no manual Save buttons in Create. Prompt identity when the guest explicitly continues toward Lock In, retaining the exact slip. Identity/funding checks are contextual, never a wall at take entry. Login and funding are not bet authorization: show fresh final terms and require explicit Lock In. Use dollar stakes/chips, estimated payout, collapsed fees and secondary sharing.
- **Review:** exact selections and settlement mode, stake, total trading debit, explicit fees and the actual quoted return including stake. Show fresh terms after interruptions.
- **Place:** user authorizes the specific bet and bounded amount. Login, verification and funding happen in context. A chat message alone is not spending consent.
- **My Bets:** actual pending/filled/failed states, position value, available cash-out and settled results. Submission is not a fill; timeout is not proof of failure.
- **Account:** sign-in/recovery, add money, balance and supported withdrawal. No routine seed phrases, gas-token purchases, wallet-extension setup or customer API-key copying.

## 3. Three explicit financial modes

| Mode | Execution | What pays |
|---|---|---|
| **Single** | CLOB V2 market/limit order | That contract's outcome, under its rules. |
| **Parlay / Combo** | One actual Combo RFQ position | All selected legs must win, subject to documented settlement/void/fractional-resolution rules. Requested builder range: 2–10 compatible legs. |
| **Contract Basket** | User-reviewed weighted parallel CLOB orders | Each position settles independently. Winning legs can pay even when another loses. Partial execution is possible. |

A failed/ineligible/thin Combo may **offer** a Basket fallback. Switching requires explicit review and confirmation of the different settlement, allocations, fees and return scenarios. Never silently degrade a parlay into a basket or display multiplied marginal odds as a combined quote. The Basket's total allocations plus trading fees stay within the approved budget; no automatic lossy unwind.

No pregame-only or match-winner-only restriction is introduced. Available inventory and provider rules, rather than silent substitutions, determine what can actually be placed.

## 4. Personal account and money route

Target: Privy's supported native SDK (`@privy-io/expo` in current installation examples) on iOS/Android and `@privy-io/react-auth` on web, with separate platform adapters. Preserve user-owned embedded EOAs, suppressed routine wallet UI (`showWalletUIs: false` on the web SDK), personal Polygon Signature Type 3 (`POLY_1271`) Deposit Wallets through Relayer V2, and unified `@polymarket/client` integration—not the legacy CLOB client. Verify native signing/crypto compatibility; do not bundle Node-only builder code or server secrets into the app. User-authorized signing and server-side builder authentication are distinct; UI suppression is not consent. No backend authority to move user funds without their valid authorization.

Funding uses platform-specific supported adapters, preserving the current draft. The web target is `useDepositFunds()` / `depositFunds()`; native funding has different hooks/provider coverage. Current Privy native documentation describes `@privy-io/expo/ui` `useFundWallet()` with MoonPay/Coinbase, not the web Stripe/Meld routing. Do not assume web Apple Pay/Stripe behavior or direct pUSD support automatically carries over to native. Prove the exact card/crypto → conversion → spendable pUSD → correct Deposit Wallet route before enabling deposits; Polygon USDC support alone is not proof of direct pUSD delivery to that wallet.

Singles/Baskets exit through sales of owned CLOB units; Combos through SELL RFQ quotes. Cash-out depends on actual liquidity, permission, size, price and confirmed execution. Resolution and authorized redemption return actual collateral; AutoRedeemer requires verified contract support and explicit appropriate permissions. Gas sponsorship does not grant signing authority.

**V1 money-out scope:** supported personal crypto withdrawal plus a supported client-hosted off-ramp is sufficient; do not build custom direct-to-bank ACH/card payout on the backend. This scope decision is not evidence of asset/destination/widget support. The ordinary wallet-action journal supports owner collateral transfer and now an exact approved-recipient Polygon USDC.e unwrap through the documented CollateralOfframp. The latter has SDK/ABI/signature/SQL tests, not live provider acceptance. It is not native USDC, generic exchange delivery or an already working hosted/bank off-ramp. [Current implementation](implementation/CONSUMER-SANDBOX.md).

Bank/card off-ramp and external-wallet transfer are different routes. Integrate only verified destinations/providers, including required identity checks, asset conversion, fees and status tracking. Do not present an external-wallet transfer as a working bank withdrawal.

Attach the registered bytes32 Builder Code to supported signed orders and use the endpoint-specific documented account/builder authentication. Disclose actual builder/platform fees and all-in quote terms. Maker pricing is included in the quote; show a numeric spread only when a defensible comparable reference exists, otherwise label it unavailable rather than invent a fee.

**V1 launch route:** eligible international/non-US customers on the existing Polygon CLOB V2 / Combo v3 adapter, only where actual customer, operator, venue, deployment and payment policies permit. Canada/LATAM/EU/APAC are not blanket approvals. US users cannot open through this global adapter; any regulated CFTC DCM route requires a separate future integration, not an env switch or Kalshi informational reference.

**Jurisdiction configuration:** `ALLOWED_COUNTRIES` / `BLOCKED_COUNTRIES` / `BLOCKED_US_STATES` narrow new-position availability using independently verified customer facts. NY/NV are the initial app-level US blocks, not a conclusion that TX/OR/CA/FL or other states can use the installed global venue. Empty configuration fails closed; actual provider/operator/customer/deployment/sanctions permissions remain separate. Read, close and withdrawal need independent policies, not an OPEN denial propagated to all actions.

**Architecture locked:** Expo → full Node API + durable Node worker → managed Postgres. Retain Privy, PostgreSQL locking and real money rails; no Cloudflare/Better Auth/D1/Superwall replacement. Implementation order is Node money-out → purchase → uncertainty, then native/web hooks, then dependency remediation and connected E2E.

**Hosting:** the historical London/Toronto request is not binding placement for this non-US launch and never an access workaround; neither region is an approved placement route by this business decision. Both appear in current venue restrictions. Use a provider-permitted deployment with actual customer/operator eligibility enforcement; never mask eligibility through the proxy. See [the provider audit](PROVIDER-AUDIT.md).

## 5. Phase 2: collaborative Squad draft → individual execution

1. Friends join a Squad Room and build one versioned shared slip in real time. Members control their own picks; AI clarifies with that pick's owner. No unanimous pick veto.
2. The creator/admin finalizes/locks the draft revision. This changes draft state only—not anyone's financial authorization.
3. Each member reviews that revision and their current quote, chooses their own stake, signs and executes from their **own individual Deposit Wallet**. Execution can proceed independently/in parallel; different prices, failures and timing must remain visible.
4. The room presents one shared Squad experience with member stakes, positions and aggregate activity/proceeds. The aggregate is a view, not an owned collective position or group balance. Always retain each member's actual execution mode and receipt.
5. Each member can sell their own position or withdraw their own available funds without admin/peer approval. Their exit neither removes a leg from another person's parlay nor affects another wallet's assets.

**Forbidden:** pooled funds, group wallets, admin-controlled stakes, omnibus customer positions, shared custody and pooled payout-allocation/refund rules. Each person's proceeds go to their own account. Individual payment/order failures still need normal per-user recovery.

This explicitly supersedes every earlier pooled-parlay requirement, ownership proposal and related diagram. Calling the shared screen “Squad Parlay” must not hide Basket settlement or suggest a single shared financial asset.

## 6. Build and completion

Phase 1 builds the full solo journey on the universal React Native client for iOS/Android/web, including Singles, Combos, explicitly authorized Basket fallback, personal account/funding, execution, exits/claims, withdrawal and contextual sharing. Phase 2 adds shared drafts/Rooms and independent member execution on that foundation. Do not build pool custody infrastructure.

App Store/Google Play distribution needs developer accounts, business verification, accurate financial/gaming classification, applicable licenses/permissions and location/age controls. Native approval is not established by being non-custodial or building with Expo. Review the actual product with the stores/providers before promising availability. Do not disguise wagering behind a WebView or use store billing to fund real-money wagers.

Historical v1.2 added Fuel, read-only cross-venue comparison and Squad Rooms. **V1.3 freezes their expansion in favor of the Solo financial loop.** Existing features may run in the separately labeled local Sandbox while real Solo/provider acceptance remains incomplete. They do not confer trading authority. Never promise a safe winning parlay, substitute a different statistic for liquidity without explicit acceptance, label modeled offline prices as Kalshi observations, or call legwise opposing Combos a whole-slip inverse.

**Done means:** an eligible user can understand, fund and authorize a supported bet, receive a truthful execution result, manage the actual position and obtain available proceeds through a supported withdrawal route. Interruptions cannot create duplicate trades, misleading receipts or lost operation state.

Implementation includes the Expo consumer client, shared financial models, platform adapters, actual local PostgreSQL, Node quote/submission/SELL/wallet-action/receipt/recovery code and an isolated complete virtual-money Sandbox. Issuer intake, purpose-specific wallet setup and atomic tracked-operation accounting are implemented. Native-USDC/USDC.e conversion, live Basket parent/child execution and canonical external inventory/history/basis are now source-connected and tested with recorded transports. Per-wallet completeness remains proof-bound; actual funding/off-ramp/hosted/device/customer financial acceptance remains separate. Historical simulator captures are not current native-binary acceptance. No public deployment, live order or money movement has been performed.

## 7. Supertake and multiplayer acceptance boundaries

The consumer surface is a conversational co-pilot/market matrix above a persistent collapsible Slip Drawer. Single, true all-hit Combo and independently settling Basket remain distinct; Basket presets change reviewed allocations, not settlement semantics. Market substitutions must remain explicit different-bet choices. Unsupported or ambiguous clauses cannot disappear.

Kalshi is a read-only `INFORMATIONAL_BENCHMARK`: use fixed-point dollar orderbook prices and exact canonical fixture/stat/period/outcome/line matching, fresh evidence and explicit fee/depth limitations. Different legal settlement clauses are allowed only with `Rules differ`; no arbitrage/Sharp Edge or equivalence claim. References never gate infrastructure readiness. Offline/model comparisons must be labeled as simulations. A public API connection does not establish a valid cross-venue pair or executable arbitrage.

A Squad Room has versioned member-owned picks, creator draft locking and independently reviewed/funded/signed positions. Every edit increments revision. Tail copies context only. Fade means exact legwise opposing binary outcomes, not the whole-Combo complement; mixed results may lose both. Only durable personal receipts may become trade cards. The Sweat Header aggregates views, never funds; one member’s exit cannot alter friends’ positions.

Gambo Fuel is separate compute credit, not wager authority. Local development starts with 5 Fuel; new $4.99 packs grant 20 credits. Historical signed 10-credit Sandbox reviews retain their exact original terms. A separate guarded native/web DepositWallet Batch adapter transfers exactly 4.99 native Polygon USDC or pUSD to the independently assessed treasury and credits 20 only after the exact finalized original payment receipt; native/store/Apple Pay acceptance remains unproved. Digital-goods/provider acceptance remains independent from wagering deposits. Live AI uses fetch-only DeepSeek/GLM structured JSON, per-slot durable quotas, bounded failover, interactive thinking disabled and catalog fallback. Live informational Kalshi references use 15-second public v2 books plus exact canonical fixture/line/outcome matching. Actual 48-hour/fair-price versus indefinite/50–50 differences remain disclosed, never renamed verified equivalence. The observed Heat/Hawks candidate may be an informational pair without inventing a current price. No offline/model live arbitrage substitute. `EXECUTION_ENV` chooses providers, not permissions. [Current guarded cutover scope, actual evidence and remaining engineering](implementation/OPEN-WEIGHTS-CUTOVER.md). Founder telemetry must distinguish modeled fees from actual verified captured revenue and currencies. The SDK’s registered bytes32 Builder Code must not be replaced by an invented EOA address. [Current detailed implementation and gaps](implementation/SUPERTAKE-SQUADS.md).

## 8. Developer Sandbox

Founder explicitly requested `SANDBOX_EXECUTION_MODE` in `solo:local` to exercise take/manual picks → reviewed signing/fill → My Bets → cash-out/settlement → funding/withdrawal without vendor setup. This mode must be visibly labeled **Sandbox / virtual dollars**, use separate local accounts/tables/auth/storage and chain-31337 signatures, and never consume live financial credentials or approvals. A practice account may start with $1,000; modeled prices, joint Combo returns, selected win/loss results and virtual receipts are not venue facts. Preserve durable operation identity and lost-ack recovery. Ordinary real-money mode retains all original permission/quote/signature/receipt boundaries; Sandbox does not satisfy Phase 1 financial completion.
