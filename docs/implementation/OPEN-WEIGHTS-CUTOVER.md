# Open-weights, canonical sports and guarded live persistence

**Historical checkpoint through `7688c3f`.** [The subsequent four-gate pass](FINAL-GATES.md) supersedes the strict-legal-reference prerequisite, tracked Squad exit/mark gaps, wallet-executor gaps and combined readiness semantics below. Preserve this document's original observations/build receipts; they do not certify later changed source.

Continues private checkpoint `1826db2`. This pass implements the source changes below; it is **not a claim that the six requested production-cutover deliverables are 100% accepted**. In particular, the observed contracts do not permit a truthful nonzero verified-pair seed. Provider keys, domain ownership, independent approvals and actual financial/device acceptance are absent. Remaining engineering is identified explicitly rather than hidden behind green flags.

## 1. Fetch-only open-weights Co-Pilot

`interpretation/open-weights.ts` is one OpenAI-compatible **HTTP protocol**, not an OpenAI SDK or provider. No OpenAI/Google generative-AI SDK dependency exists in the lockfile. `@gemini-wallet/core` is an unrelated cryptocurrency-wallet dependency, retained for wallet compatibility.

- `LLM_PRIMARY_BASE_URL` / `LLM_PRIMARY_API_KEY` / optional `LLM_PRIMARY_MODEL`: `deepseek-v4.1-flash` or `deepseek-v4.1-flash-1027`.
- `LLM_FALLBACK_BASE_URL` / `LLM_FALLBACK_API_KEY` / optional `LLM_FALLBACK_MODEL`: `glm-5.3-flash`, `glm-5.3-flashx` or `glm-5.3`.
- Operator-configured HTTPS `/chat/completions`, no redirects/query keys/client-controlled endpoints, 48-KiB input / 128-KiB response / 16-KiB content bounds, strict JSON Schema and local Zod. No tools or financial/signature authority.
- Interactive thinking disabled; primary deadline **550 ms**, fallback **1900 ms**. These are cancellation deadlines, **not a measured sub-600-ms latency guarantee**. Model IDs/account availability and paid provider behavior were not authenticated/tested.
- At most one request per slot, each with its own durable SQL reservation. Unknown attempts retain quota. Paid analyses derive stable per-analysis/per-slot reservation IDs. Only the internal, explicitly requested one-Fuel Deep Scan enables thinking; the public drafting schema cannot request it. A valid exact-input result and the one-credit debit remain atomic/idempotent.
- No keys, Sandbox, unapproved use/account/spend, exhausted quota or invalid/unconfirmed responses → deterministic catalog. Live mode never invents practice markets. Six-decimal budgets, clause completeness, exact sides/statistics/thresholds/periods and advisory modes remain enforced.

Historical migration 16 retains its original provider names/checksum; migration 17 updates only new compute-result acceptance to `deepseek`/`glm`. Historical receipts are not rewritten.

## 2. Canonical matching — no fabricated verified seed

Migration **17** seeds **824 public ESPN canonical team records**: NFL 32, NBA 30, college football 762 (including non-FBS names; the trusted market-competition allowlist still governs discovery). Exact competition-scoped aliases reject ambiguous cities/nicknames rather than choosing the first/fuzzy match.

Gamma's explicit away/home ordering is preserved in catalog metadata. The normalizer binds competition/sport, both canonical teams, Eastern scheduled-day window, full-game `MONEYLINE`/`SPREAD`/`TOTAL`, exact team outcome and fixed-point line/direction. Recognized outcome definitions, times, overtime, tie, postponement and cancellation policies must reconcile. Unknown clauses, missing fixture ordering and changed metadata/rules fail closed. All fixture fields enter term fingerprints.

The live quote-reference path now automatically evaluates matches and persists short-lived verified/rejected evidence. There is **no manual-entry prerequisite**. Public v2 fixed-point books retain 15-second success caches, size checks and exact complementary asks; no trading endpoint or multiplied Combo comparison. Eligible Sandbox live-reference selections can use the same checker, while separately identifying **Sandbox model execution**. Practice/model references remain visibly modeled; they are not Kalshi observations or executable venue savings.

### Actual counterexample fetched read-only

- Polymarket **Heat vs. Hawks**, event `1232654`, market `6032746`, scheduled 2026-10-28: postponed market stays open **until completed**; cancellation without makeup resolves **50–50**; explicitly includes overtime.
- Kalshi **`KXNBAGAME-26OCT28MIAATL-MIA`**: postponed game must **begin within 48 hours**; cancellation/not-started resolves to **fair price**. Its observed template does not explicitly state overtime.
- The same 48-hour/fair-price template was observed in public NBA spread and total contracts.

These are **not identical settlement**. Migration 17 seeds the actual initial candidate as **rejected**, not approved. Current actual local verified pairs: **0**. Renaming that row “verified,” dropping exceptional rules or inserting invented tickers would manufacture a financial claim. `npm run reference:discover -- nba` (also `nfl`/`cfb`) reports deterministic evidence/rejection reasons, not a fuzzy approval or guaranteed arbitrage.

## 3. Live Squad persistence and streams

Migration **18** adds `squad_rooms`, `squad_members`, immutable `squad_draft_revisions`, `squad_bindings`, personal `squad_claims`, `squad_receipts` and durable events. Node `/api/v1/squads/rooms/...` and the existing Expo room/drawer now select the correct realm.

- Explicit join; bounded rooms; optimistic revisions; author-only pick changes; creator-only lock; no silent unlock or pooled wallet/balance.
- Exact Tail / legwise Fade, personal stake and fresh catalog revalidation. Source receipts must belong to the locked revision. Public previews omit private identity, balances and financial receipts; membership controls the financial activity view.
- Bind an owned immutable draft to the exact locked room before quote creation. The **original BUY claim transaction** locks room → wallet → personal draft and admits one claim/member/round. New quotes, copied context or another member cannot spend on that member's behalf.
- Worker trade cards derive from canonical confirmed original BUY fills, not client bodies/acknowledgements; replay does not duplicate cards. Stake and potential payout remain distinct.
- Bounded authenticated Node SSE works on web and native (`expo/fetch`, not assumed native EventSource or buffered legacy fetch). Optional private Supabase Broadcast sends invalidations only; clients reread authorized SQL.
- Short-lived realtime credentials bind the verified owner's UUID and one room/purpose. RLS permits member context reads, **own** receipt reads, and no direct client mutations. Public IDs/names have column-level grants; owner IDs are not exposed through the member table. The server rejects a service-role/secret key accidentally supplied as the publishable key.
- The SSE path remains authoritative when hosted Broadcast is unconfigured. No token is placed in a URL.

**Not completed:** exact live exit-to-room-lot attribution, live P&L/scoreboard marks and the full exit/redemption broadcast loop. Actual unknown exposure/marks/P&L stay `null`/unavailable, never simulated or zero. Personal cash-out links use the separate existing owned-position review/signature path; they do not mutate friends' positions. Live Basket aggregate execution also remains separate unfinished financial engineering.

## 4. Gasless native/web Fuel and guarded funding

A new exact `fuel_purchase` kind uses the existing personal **POLY_1271 DepositWallet Batch** review/journal/signature/submission/recovery pipeline on both native and web. It transfers **4.99 native Polygon USDC OR 4.99 pUSD** to the exact assessed `GAMBO_TREASURY_ADDRESS`, for **20 compute credits**. Not USDC.e, an allowance, wagering deposit or bank payout. Batch calls/value/asset/recipient/nonce/deadline are checked; sponsorship is separately verified.

Migration **19** makes billing assessments SELECT-only to the app, and credits +20 once in the same SQL transaction that confirms the independently verified original wallet receipt. Exact sole debit, no position movement/approval, canonical block recheck and Polygon **finalized** evidence are required. Unique operation/transaction/wallet/asset receipt identities prevent duplicate credit. All existing wallet-wide BUY/SELL/action exclusion and sticky unknown identities apply.

Merchant/provider/operator/deployment/sanctions/compute/billing-surface approval is **per owner/DID/wallet/asset/platform**. A native request cannot silently fall through to the old web EOA payment. New EOA prepares/claims are disabled; original historical EOA hashes/status/revocations remain recoverable without another payment. The live Fuel modal uses the same explicit Batch review component on iOS/Android/web.

Funding now has a source-wired independently issued route-quote port and one-time **POST invocation claim** before `useFundWallet` (native) / `useDepositFunds` (web). Quotes bind owner, exact platform, amount, provider, destination, source/conversion/delivery and **an actual previously confirmed accepted money-out operation**. App/clients cannot author these route facts. Dollar caps scale fiat cents to six-decimal UI dollars exactly; no guessed FX or rounding. Unknown provider-window acknowledgements retain the original plan/operation; reopening/retrying payment is not automatic.

Insufficient funds leads to a separate route/funding review, not an unauthorized charge. A funding callback clears stale review and **never buys Fuel or wagers**: actual asset delivery and a fresh explicit payment review are still required. Native hook/provider availability does **not** prove Apple Pay/Google Pay, pUSD conversion, store billing, usable merchant support or native-USDC money-out. **Those actual acceptance facts remain absent**, and unsupported routes fail closed. No charge/provider-window/live transfer occurred.

`app.json` already declares `app.gambo.mobile` for both platforms and Apple authentication. Dynamic `app.config.ts` adds Universal Link/passkey associations only after `npm run links:verify` actually fetches matching HTTPS AASA/assetlinks and actual signing identifiers; generated evidence is ignored and expires. Server association documents include Squad/take links and passkey credential relations. **No domain, production signing certificate, store registration or device link acceptance was invented.**

## 5. Identity, issuer provenance and accounting

- All authenticated customer mutations retain central Privy **ES256**, issuer, app audience, session `sid`, DID, expiry and chronology verification. Explicit `privy-id-token` header alias must pass the **same session contract**; identity-only/missing-session tokens, conflicting headers, malformed Bearer and cookie/query downgrade fail. Identity is never financial consent.
- Financial assessments now require exact DID/EOA/wallet/chain binding against actual owned rows/links at runtime. The installed global route still rejects US OPEN; app allowlists and London hosting cannot authorize it.
- Migration **20** separates a NOLOGIN issuer role from application/PostgREST roles. `policy:ingest` verifies a bounded ES256 signed independent-issuer statement, audience, identity, expiry and immutable ID before optional named-target persistence. Default is verification only. No HTTP customer endpoint, app service-role grant, founder checkbox or env flag can issue facts. Actual issuer authority/evidence must be genuine; a signature proves provenance, not legal truth.
- Append-only exact double-entry observations cover confirmed original **BUY, SELL, REDEEM, UNWRAP_WITHDRAW, FUEL_PURCHASE** (and owner collateral transfer). SQL validates original owned confirmed source/unique identity/balanced assets; a finite leased worker rereads original journals/receipts and appends idempotently. It cannot sign or submit.
- Crypto, positions, external-recipient delivery and unitless Fuel are separate assets/accounts. USDC.e unwrap delivery is external, not an inferred spendable pUSD balance. `/api/v1/ledger` is owner-authenticated read-only and explicitly bounded.
- Exact FIFO allocation conserves residual units/costs; complete basis/P&L is refused when opening/external history is unknown. **Complete external-transfer inventory, reservations, canonical indexing and portfolio/redemption attribution are not established by the new journal.**

**Remaining engineering, not just keys:** deployment/bounded-approval/L2 wallet setup executors, full external-history accounting/redemption scope, accepted conversion/off-ramp issuance, live Basket aggregate execution and the live Squad exit/mark attribution above. Readiness exposes these instead of claiming zero unimplemented modules.

## 6. Build and evidence boundaries

`start-node.mjs --all` supervises separate full Node API and durable read-only worker processes, rejects mixed Sandbox/hosted mode, requires an explicitly enabled worker, stops siblings on unexpected exit, and drains on SIGTERM. Separate API/worker services remain the recommended hosted layout; do not start both combined and dedicated workers accidentally.

Local Docker/VM tooling is absent; disk/swap pressure makes adding a VM unsafe. The existing verified private GitHub **free** account showed 359 discounted Actions minutes / $0 net before this pass. The bounded private build workflow uses standard included runners, read-only repository permission, pinned official actions, **no checkout credential persistence, cache/artifact storage, secret injection, public deployment or registry publication**. Linux API/web Docker smoke, all three realm/browser suites, Android APK and unsigned iOS-simulator development-client builds are separate jobs. The isolated Docker PostgreSQL/PostgREST fixture is named `gambo_local`, seeds no customer/provider approvals, verifies immutable migrations and expects truthful **503 financial readiness**, not fake commercial clearance.

Fresh CI passed source/types/lint/170 checks, then caught Expo's newly published **React Native 0.88.1** expectation. The compatible patch replaces 0.88.0; the check is not bypassed. Local fresh peer validation passes and all Zod lock resolutions remain 4.6.7 / audit 7 low. For disk safety, only three outdated, regenerable Gambo iOS Pod prebuilt framework directories were removed (React, ReactNativeDependencies, Hermes); source, Podfile/Podfile.lock, signing assets, SQL and original app products were preserved. Local Pods must be regenerated before a future native build; fresh CI installs its own current dependencies. No machine-wide cache, customer data or unrelated app was deleted.

Actual CI run [`40839009607`](https://github.com/YG4PRESIDENT/gambo/actions/runs/40839009607) on `c8c234e` passed types/lint/170 checks, fresh peers, all-platform JS/Hermes, **a real Node Docker image build**, 20-checksum isolated PostgreSQL startup, API + durable worker ticks, SIGTERM/drain, and **all 14 current Sandbox journeys**. Its next separate web-image stage ran out of the ephemeral runner's disk during npm extraction; native jobs correctly did not start. This is a partial CI success, not an overall green run. The workflow now retires only that isolated job's verified images/cache/fixture volumes between heavy builds, adds actual non-root nginx startup / SPA / false-API-proof checks, and labels every created container for exact ownership cleanup. No local Docker/VM or paid larger runner was installed.

Follow-up [`40842305949`](https://github.com/YG4PRESIDENT/gambo/actions/runs/40842305949) on `15c8f68` again passed API/worker/Sandbox checks and **successfully built the separate Expo/nginx web image** (`sha256:ba0a543410b19f3ec946a843b92d76f7017fdffa3517e7f1a536105326b6adb9`). Its immediate first GET returned empty during startup, so overall CI was still red/native jobs skipped. The startup smoke now waits with bounded **GET-only** retries, verifies the container is non-root, and prints credential-free web startup logs on failure. This does not retry a payment, provider invocation, signing action or order.

Run [`40845633641`](https://github.com/YG4PRESIDENT/gambo/actions/runs/40845633641) on `7ac5288` passed both actual images/runtime checks, including non-root web/SPA and deliberate API/association 404s, plus **170 source checks, 14 Sandbox, 12 ordinary Expo and 12/14 legacy journeys**. The remaining two legacy cases correctly observed **20 migrations**, but retained their historical **16** assertion. That exact-count assertion is updated to 20; financial readiness remains explicitly required **false/503**, credential acceptance false and no model-arbitrage fallback. No test is skipped or safety assertion weakened. At that earlier run, native jobs remained unclaimed until actual compilation.

### Final actual green CI — source `f814163`

**[`40849424539`](https://github.com/YG4PRESIDENT/gambo/actions/runs/40849424539) succeeded completely** on `f814163337a3a8768e60bb858a0a593c8604e0ab`, with no skipped checks/journeys:

- Linux **27m19s**: types/lint/170 checks, fresh Expo peers, all-platform JS/Hermes; API Docker `sha256:b1e24901c1ae6846fd9a39ea7e9cbefd6804c1b13698a238420b2951c7776443`, actual 20-checksum PostgreSQL/API/worker startup, durable ticks and SIGTERM/shutdown; **14 Sandbox + 12 ordinary Expo + 14 legacy journeys**.
- Non-root nginx/Expo Docker `sha256:24e1cba614697ebf6725c9484a4b6b566d748a08adabb84fe4cfd16904c40d23`: actual startup, SPA link, false API/association proof 404s. Owned fixture containers/volumes/images and transient caches retired; no publication/deployment.
- Android **19m44s**: actual arm64 custom-development-client `assembleDebug` **APK** generated and verified, not Expo Go or just a JS export.
- iOS **27m43s**: fresh prebuild/CocoaPods, actual Xcode **unsigned simulator Gambo.app** build generated and verified, `CODE_SIGNING_ALLOWED=NO`. Not a provisioned/physical/store binary or accepted wallet-signing journey.
- Standard included private runners, no cache/artifact uploads, provider secrets, account provisioning, registry push or paid larger runners. The latest returned Actions usage reports **$0 net**; billing endpoints can post late. No billing/plan/budget setting was changed.

The following evidence-recording commit changes **documentation only** and uses `[skip ci]` to avoid repeating this full included-capacity build; app/core/SQL/tests/build/workflow sources remain exactly the green source commit above. This does not waive or bypass a failing source check.

### Current evidence

- **170 source/SDK/cryptographic/PostgreSQL checks pass**, no skips/failures; backend/native/web types and lint pass. Recorded provider/schema/receipt fixtures are not actual provider/payment acceptance.
- **40/40 browser journeys pass**: 14 actual local/CI Sandbox (three independently signed users, Tail/Fade, independent exits, lost-ack recovery, +20 virtual packs), 12 ordinary Expo and 14 production-backed legacy. Actual Docker/native build evidence is recorded above; it does not establish live financial/provider/device acceptance.
- **20/20 migrations actually applied/checksummed on local `gambo_local` only**. Actual probes: 824 teams, 0 verified pairs, 0 financial/commerce/funding approvals; service role cannot insert those approvals or directly update Fuel; anonymous cannot read Squad receipts; service role does not inherit issuer role.
- Expo compatibility passes. Audit remains **7 low, 0 moderate/high/critical**, the known unpatched deepmerge family; no suppression/downgrade/new AI SDK.
- No real AI API charge, USDC/pUSD payment, deposit, trade, unwrap, hosted SQL, store submission, public deployment, new account/terms/billing change or main promotion occurred.

Source/build proof is not hosted/provider/customer/store/device/financial acceptance. The local app is restored at **http://localhost:8081** in explicitly labeled Sandbox after verification; there is no unattended financial/coding daemon.
