# Gambo — provider evidence and corrections

Initial provider checks **2026-10-23**; native/platform addendum checked **2026-10-24**, against public first-party documentation. This is a factual input to [the master PRD](PRD.md), not proof that Gambo or a particular user is approved to use a financial service. Public docs and actual account entitlements can differ; contractual and jurisdiction-specific review remains necessary.

## Latest scope clarification

Current [PRD v0.5](PRD.md): universal React Native/Expo client for iOS/Android/web; Phase 1 Solo → Phase 2 collaborative Squad drafting with **separate user-authorized positions and no pooling**. Singles, actual Combos and an explicitly confirmed independent Basket fallback are distinct modes. Earlier pooling proposals are superseded; that is a product correction, not a legal conclusion that all non-custodial interfaces are automatically unregulated.

Fresh first-party checks confirmed the non-custodial Combo SDK route, BUY/SELL RFQ, type-3 wrapped signing and Combo `redeemPositions()`. They did **not** establish Gambo account access, direct Privy pUSD delivery into the Deposit Wallet, universal bank/card off-ramp or an approved London/Toronto trading deployment. See E11 and the current [architecture contract](TECHNICAL-PLAN.md).

## E1. Eligibility and routing

**Earlier request, not adopted:** submit orders for US users through London/Toronto to avoid the CLOB block. The current request records a US LLC and these proposed backend regions; neither establishes eligible customer/operator access.

**Finding:** not a valid launch architecture. Polymarket's terms prohibit circumvention and contain restrictions applying to people/entities, not merely IP addresses. Its current geographic documentation lists the US, UK, France and Ontario among regions restricted from opening positions on both frontend and API. A successful request or a foreign backend IP does not establish end-user/operator eligibility.

**PRD consequence:** implement actual user/operator eligibility and a documented supported deployment route. Do not include an access-circumvention proxy or fallback to a different apparent jurisdiction. Distinguish permission to open, close, withdraw and read; do not blindly apply one boolean to all account actions. Legal/provider review must cover the operating entity as well as customers.

Sources:
- https://polymarket.com/tos — effective August 11, 2026; underlying public terms document also inspected.
- https://docs.polymarket.com/api-reference/geoblock

## E2. Independent baskets versus combined bets

**Requested:** split $30 across three $10 orders, submit them together, show one combined payout/multiplier.

**Finding:** three separate CLOB positions settle independently. `postOrders()` supports 1–15 orders per call, but every entry can independently succeed or fail. FOK is a per-order execution condition, not cross-order atomicity.

Polymarket also documents an actual Combos/RFQ product. Builder access requires onboarding. The documented flow supports compatible positions from Combo-enabled markets, has quote expiry and possible decline/no-quote/failure outcomes, and includes a non-custodial integration. It is not the same operation as three CLOB buys. Underlying position IDs and CLOB token IDs must not be interchanged.

**Current PRD consequence:** the financial modes are now explicit: Single, Combo and user-confirmed Basket fallback. A basket may show an all-hit scenario but must explain independent settlement and partial execution. A true parlay requires the supported Combo path. A failed RFQ cannot silently authorize the other mode.

Sources:
- https://docs.polymarket.com/trading/place-orders#post-a-batch-of-orders
- https://docs.polymarket.com/trading/combos/overview
- https://docs.polymarket.com/trading/combos/builders

## E3. Privy authentication, creation and authorization

**Finding:** embedded user-owned wallets, automatic creation at login, configurable wallet UI suppression, and passkey-based wallet MFA are documented. Hiding confirmation modals is not itself authentication or authorization. MFA has a verification-duration policy; passkeys do not guarantee that a particular device will use FaceID rather than another supported verification method.

Client-created user wallets and app-controlled wallets have different ownership semantics. A wallet's attributed entity does not itself grant signing control. Do not call an app-owned signer self-custodial merely because it is embedded.

**PRD consequence:** preserve invisible signing as a UX goal, with explicit order consent, signer ownership, recovery and scoped authorization defined separately. Verify the exact `createOnLogin` nesting against the pinned SDK before implementation. The wallet-creation reference links an automatic-creation guide, but that linked guide returned 403 during this check; the exact configuration literal was not independently validated here.

Sources:
- https://docs.privy.io/wallets/wallets/create/create-a-wallet
- https://docs.privy.io/recipes/react/manage-wallet-UIs
- https://docs.privy.io/authentication/user-authentication/mfa/overview

## E4. Apple Pay, stablecoin routing and withdrawals

**Finding:** the React funding modal exposes `useDepositFunds()` / `depositFunds()`. The Stripe embedded option is documented for `@privy-io/react-auth` >=3.33.1 and requires `@stripe/crypto`. Supported Stripe methods include Apple Pay; Stripe handles KYC through Link. Coverage is provider/country-specific. The documented Stripe destinations include Polygon USDC; the listed Stripe assets do not establish direct pUSD delivery.

Privy's configuration documents default provider/currency coverage, additional provider onboarding for expanded coverage, and app-pays gas sponsorship for crypto-deposit automation. Polymarket's bridge documents conversion of supported deposits to pUSD. Those are separate capabilities, not evidence that every card purchase automatically arrives as spendable pUSD in a user's Deposit Wallet.

Privy fiat payouts require a verified wallet entity and a configured provider (Bridge in the documented setup). A universal bank/card/Venmo exit is not established by these docs.

**PRD consequence:** prove the exact onramp asset, chain, recipient/address ownership constraints, conversion, gas sponsorship, minimums, fees, status events and final credited wallet. Prove an exit route before accepting deposits. Availability is the intersection of venue, operator, user jurisdiction and payment-provider support.

Sources:
- https://docs.privy.io/wallets/funding/use-deposit-funds
- https://docs.privy.io/financial-flows/deposits/configuration
- https://docs.privy.io/wallets/funding/crypto-deposits/setup
- https://docs.polymarket.com/trading/bridge/deposit
- https://docs.privy.io/financial-flows/transfers/fiat-payouts/setup

## E5. Unified SDK, Deposit Wallets, attribution and delegated actions

**Finding:** the unified `@polymarket/client` documents Deposit Wallet provisioning, trading approvals, signature type 3 order construction and `redeemPositions()`. Keep this SDK as the target rather than introducing the legacy CLOB client. The exact deployed contract/version/signature behavior must still be tested with the selected account.

The signed order's `builder` field carries attribution. Builder-authenticated Relayer/Gateway actions, user trading authentication and the order's builder code are distinct concerns; a `POLY_BUILDER_*` header set is not a replacement for user account authorization on every endpoint. Builder secrets stay on trusted infrastructure.

Session Keys are documented as beta, venue-scoped, time-limited trading permissions. They cannot withdraw funds. Initial session-key-management access requires builder authorization during rollout. These docs do not establish that a CLOB trading session automatically authorizes contract redemption or arbitrary transfers.

**PRD consequence:** background redemptions and optional auto-hedging require separate, verified authorization designs. Relayer gas sponsorship does not supply the user's signing authority. Never assume an enabled server signer is restricted just because the frontend hides transfer controls.

Sources:
- https://docs.polymarket.com/getting-started/typescript
- https://docs.polymarket.com/trading/wallets-auth
- https://docs.polymarket.com/trading/place-orders
- https://docs.polymarket.com/trading/session-keys
- https://docs.polymarket.com/trading/positions/manage

## E6. Fees, rewards and actual economics

**Finding:** current CLOB builder-fee documentation caps **taker fees at 1%** and **maker fees at 0.5%**. Fees are additive to platform fees. Fee-rate changes have a cooldown and advance-notice policy. Attribution accrues builder fees through matching/settlement/indexing; the docs do not promise millisecond payouts to a founder's wallet in USDC.

The tier page documents 100 relayer transactions/day for Unverified, 10,000/day for manually approved Verified, and weekly USDC rewards subject to approval. Its comparison table and Verified description are not perfectly aligned on fee entitlement; confirm actual fee enablement on Gambo's account. Do not assume verification or rewards merely from generating a key. No dependable automatic Sunday payout is established.

Arithmetic corrections:
- A $50 matched notional at 0.5% yields **$0.25** gross builder fees; at 1%, **$0.50**.
- $20,000 matched notional at 0.5–1% yields **$100–$200** gross fees, before costs—not $200–$300 pure profit.
- 1.5% builder fees are above the currently documented taker cap.
- Fuel's 85% margin is a target needing measured cost assumptions, not a property of selling credits.

**PRD consequence:** baseline revenue comes from actually enabled builder fees plus separately validated Fuel sales. Treat incentives as contingent, non-baseline income. Track accrued versus paid fees and provider denomination separately.

Sources:
- https://docs.polymarket.com/programs/builders/fees
- https://docs.polymarket.com/programs/builders/tiers

## E7. Market close, early sale, resolution and redemption

**Finding:** early cash-out is a sale into available liquidity, not a guaranteed withdrawal or profit. Markets can suspend, have no bid, fill partially or move before execution.

Sports markets resolve under their contract rules, not automatically because Gambo sees a final score. UMA-based resolution includes proposal/challenge/dispute stages and can take substantially longer than the game. `redeemPositions()` requires a resolved market, the relevant tokens and approvals. Its documented operation redeems the wallet's balances for the condition, not a take-specific amount.

**PRD consequence:** track final score, venue resolution, redeemability, redemption confirmation and fiat payout separately. Reconcile one redemption across all affected takes for that wallet/condition. Never double-credit separate take cards for the same wallet redemption.

Sources:
- https://docs.polymarket.com/concepts/resolution
- https://docs.polymarket.com/trading/positions/manage

## E8. Kalshi reference data and a defensible price badge

**Finding:** public REST market/order-book data is documented without authentication. `orderbook_fp.yes_dollars` / `no_dollars` contain bid price/quantity pairs as strings. Prices support up to four decimal places in dollars; quantities support two. Bids are ascending; the best bid is last. YES ask is derived from **1 minus best NO bid**, and vice versa, with corresponding depth.

Comparing a Kalshi bid or midpoint to a Polymarket buy price is not a valid executable-price comparison. Neither a lower market price nor a cross-venue difference proves a prediction has positive expected value.

**PRD consequence:** compare equivalent outcomes under equivalent settlement rules, side, size, fees, timestamps and available depth. Suppress the badge if those cannot be established. Commercial display/data-use terms and applicable rate limits still require verification. Keep Kalshi read-only.

Sources:
- https://docs.kalshi.com/getting_started/quick_start_market_data
- https://docs.kalshi.com/getting_started/orderbook_responses
- https://docs.kalshi.com/getting_started/fixed_point_migration

## E9. iMessage sharing and iOS PWA notifications

**Finding:** Web Share opens the device's available share targets after a user gesture in supported secure contexts. It does not let a website read the iMessage group, automatically send a group message, or place a bet inside an Open Graph image. OG is a link snapshot that clients can cache, not a live room widget.

WebKit documents Web Push for supported iOS/iPadOS Home Screen web apps, with a user-initiated permission request. A manifest/service worker alone is insufficient. Browser trading and Home Screen installation are separate concerns. Push delivery is not a financial source of truth.

**Current PRD consequence:** Messages links open the configured native app when installed, otherwise the equivalent browser route. This is not a native Messages extension or in-chat execution. Web notification support and native APNs/FCM permissions are distinct. Live odds/presence live inside Gambo, not a guaranteed live cached preview. App Store/Play and financial/provider obligations apply separately to their respective channels.

Sources:
- https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/

## E10. Supabase Realtime and authentication integration

**Finding:** Supabase supports membership-based RLS and private Realtime authorization. Broadcast/Presence are not a durable chat-message store. Supabase documents trusted third-party JWT providers including Custom OIDC, with asymmetric signing/discovery requirements. Privy interoperability must be demonstrated, not assumed from having two SDKs.

**PRD consequence:** persist chat/takes in Postgres with membership-based authorization; use private authorized channels for delivery. Verify the supported Privy-to-Supabase identity/token path, refresh, revocation and claim mapping before adopting the integration. Do not expose a service-role key or disable RLS to make Realtime work.

Sources:
- https://supabase.com/docs/guides/auth/third-party/overview
- https://supabase.com/docs/guides/auth/third-party/custom-oidc
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/realtime/authorization

## E11. Exact Combo, timing and funding claims rechecked

- **Access:** the Builder Gateway still requires onboarding/approved credentials plus account authentication. A permissionless chain is not permissionless access to this gateway.
- **Limits/timing:** docs describe 2–50 compatible legs; the requested 2–10 is a valid narrower product range. The 400 ms is the maker quote-submission window, not an end-to-end response/fill guarantee. Acceptance uses the returned millisecond expiry and may include last look.
- **User ownership:** the non-custodial TypeScript example uses `remoteBuilderSigning()`: user-controlled signer, user's Deposit Wallet, builder secret on the server. The signing service must bind session/wallet, allowlist operations, validate bodies and sign exact raw bytes. It must not become an unrestricted signing proxy.
- **Authentication:** Combo create/accept require account plus builder headers; status requests require account headers **without** builder headers. Signed `builder` attribution is separate; do not attach all headers blindly to every endpoint.
- **Contracts/exit:** documented Exchange v3 is `0xe3333700cA9d93003F00f0F71f8515005F6c00Aa`; CombinatorialModule is `0x30000034706c7d8e12009dab006be20000c031a8`. SELL quotes provide `netReceive` after fees. `redeemPositions({positionId})` supports resolved Combos. AutoRedeemer exists, with explicit PositionManager operator approval; its presence alone is not user authorization or proof Gambo can automate every redemption.
- **Funding:** the native Stripe path lists Polygon USDC, not pUSD. `destination.wallet` permits a Privy wallet ID or linked address, but crypto-deposit orchestration requires a Privy destination wallet. An external type-3 Deposit Wallet's direct compatibility remains unproved; test the actual asset/address route rather than combining separate doc claims into an assumed integration.
- **Fiat exit:** verified paying entities and configured Bridge server-side flows are documented. Bank/card support from this Deposit Wallet still needs validation; an external transfer is not equivalent to a fiat payout.
- **Deployment:** current geographic docs list UK and Ontario as close-only on both frontend/API and explicitly exclude builders/third-party end-user apps from the direct co-location program. London/Toronto cannot be locked as an access workaround.

Sources re-read:
- https://docs.polymarket.com/trading/combos/overview
- https://docs.polymarket.com/trading/combos/builders
- https://docs.polymarket.com/trading/combos/market-makers
- https://docs.polymarket.com/api-reference/geoblock
- https://docs.privy.io/wallets/funding/use-deposit-funds
- https://docs.privy.io/financial-flows/transfers/fiat-payouts/setup

## E12. React Native/universal client and distribution

- Expo Router documents one React Native application/navigation structure for iOS, Android and web with platform-specific APIs where needed. Next.js remains a backend option, not a React Native client. Existing backend/catalog/schema work is reusable; native runtime compatibility has not been proved.
- Privy's native install/setup examples use `@privy-io/expo`, a configured native app client ID, an Expo development build and documented crypto/Metro setup. Native SDK web support is explicitly excluded; use a separate web SDK adapter. Page metadata mentions `@privy-io/react-native-auth`, but npm returned 404 for that name while the documented Expo package exists (`0.77.0` at check time). Do not guess SDK package names from inconsistent metadata.
- Funding APIs/coverage differ. Native `@privy-io/expo/ui` documents `useFundWallet()` with MoonPay/Coinbase, explicitly not the React web Stripe/Meld routing. Validate native card/Apple Pay, recipient wallet, pUSD conversion and fiat exit rather than claiming web parity.
- Apple real-money gaming rules require applicable permissions/licensing, location restriction and free distribution; store billing cannot purchase wagering funds. Its financial-app and binary-options/derivatives rules also require review of this actual product/classification. Google Play's real-money policy covers facilitating wagers and imposes approval/license/age/location requirements where applicable. Neither framework choice nor a non-custodial label establishes store eligibility. Gambo's native distribution path is not approved.
- Add owner-controlled build/store accounts and native component/device tests. No native app, build, vendor account or approval was created by this architectural update.

Sources:
- https://docs.expo.dev/router/introduction/
- https://docs.privy.io/basics/react-native/installation
- https://docs.privy.io/basics/react-native/setup
- https://docs.privy.io/wallets/funding/use-deposit-funds
- https://developer.apple.com/app-store/review/guidelines/
- https://support.google.com/googleplay/android-developer/answer/9877032

## E13. Local implementation evidence — not live approval

The universal Expo workspace, backend-only SDK signing handoff and PostgreSQL submission claims are now implemented. Local tests use the official SDK, real ephemeral EIP-712 signatures and embedded PostgreSQL; venue metadata/acknowledgements are explicit test doubles. ERC-7739 matches the SDK byte-for-byte, Combo preparation stops before a POST, and acceptance preserves its original RFQ order/nonce/raw authentication bytes. This does not prove actual Privy recovery/type-3 signing, a deployed Deposit Wallet, a fill or a money-in/out route.

Dependency inspection found the newer native/web candidates' exact Viem peers inconsistent with their Ethereum helper. The selected, typechecked matrix is Privy Expo `0.76.0`, native extensions `0.0.12`, React Auth `3.47.0`, shared Privy core `0.78.0` and Viem `2.56.5`; backend Polymarket remains `0.14.0`. Expo-compatible client compiler/dependencies are separate from the backend's. Application schemas remain owned Zod 4 contracts, isolated from SDK Zod 3. No force/legacy-peer-dependency workaround or Node crypto/worker stub is used. Security advisories remain untriaged release blockers.

An unsigned custom iOS simulator build compiled and rendered live public catalog data. Expo desktop/mobile web tests and three-platform JS exports are separate evidence; Android's emulator/Java toolchain is missing. Native interaction/lifecycle and actual financial-provider tests remain outstanding. HTTPS association files/configuration do not establish domain ownership, installed-app routing or store approval. No accounts, purchases, public deployment, store submission or live-money action resulted from this work.

## E14. Coordinated integration evidence — financial adapters still gated

All 11 isolated specialist source slices are integrated; see [status and remaining interfaces](PARALLEL-STATUS.md). Persistent local slips, verified identity/draft APIs, exact manual interpretation/clarification, conservative market semantics/index source, quote planners, execution journals, personal money/portfolio evidence and public snapshot flows now share one client/backend contract. The default quote route still returns unavailable: no approved OPEN-policy/fee-depth/provider factory is installed. Structured AI, wallet provisioning/approvals/L2 execution, real recovery scheduling, SELL/redemption and accepted funding/payout routes remain missing or unverified. Neither source completion nor configured keys proves those routes work.

Coordinator checks pass: 116 domain/API/JWT/SDK cryptographic/PostgreSQL checks, including all ten migrations composed with ordinary-client denial and owner/wallet-bound credential encryption; 8 Expo desktop/mobile browser flows; 14 legacy browser regressions; typechecks/lint/Next builds and three-platform JS exports. Browser sharing/restore fixtures never become application fallback data. The earlier native simulator binary predates this integration.

Trading initialization prohibits implicit provisioning/credential derivation and Relayer writes. Current owner/action-specific policy evidence is required instead of legal-clearance flags or guessed headers. Standalone signing refuses Basket children; pending/unknown markers remain non-retryable across restart. Public links omit take text, amount and wallet; explicit recipient copy re-resolves identical fixture/outcome/rules and retains the recipient's own budget. HTTPS associations remain unavailable without actual verified domain/identifier configuration.

No founder-owned external account, remote migration, deployed provider connection, native financial acceptance, purchase, publication or money movement was performed. Existing security advisories and legal/provider/store gates remain unresolved release blockers.
