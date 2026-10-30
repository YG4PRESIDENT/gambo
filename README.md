# Gambo

**Back a sports opinion with a clear bet. Solo first; collaborative Squads second. Everyone owns and authorizes their own position—no pooled funds.**

Product: [PRD](docs/PRD.md) · [Actual screenshots + terminal flows](docs/review/README.md) · [Outside-setup blitz](docs/setup/BLITZ.md) · [Work loop / `/go`](docs/WORK-LOOP.md) · [Full tasks](docs/BUILD-PLAN.md) · [Architecture](docs/TECHNICAL-PLAN.md) · [Provider constraints](docs/PROVIDER-AUDIT.md)

## Actual implementation

**Current priority: Solo financial loop only.** Squads/Fuel/Chat/benchmark/dashboard expansion is frozen. The existing Polygon Global adapter targets independently verified eligible **non-US** customers; it is never a US workaround. Exact native-USDC/USDC.e → pUSD conversion, original Basket parent/child execution and interruption recovery, canonical external inventory/history and fractional FIFO/redemption attribution are connected. **210 tests and 46 browser journeys pass locally; 33 migrations are applied without resetting data.** `/debug` → **Inspect Solo Financial Protocol Proof** verifies 30 source-bound, offline/isolated-SQL cases, including seven connected uninterrupted/interrupted money journeys. These are recorded-protocol proofs, **not live customer/provider acceptance**. [Current scope, evidence and limits](docs/implementation/SOLO-FINANCIAL-LOOP.md).

**Preceding dashboard/chat checkpoint:** Open [http://localhost:8081/debug](http://localhost:8081/debug)** for live read-only subsystem probes, five explicit virtual-only browser diagnostics with actual local SQL/ledger rows, and the iMessage/WhatsApp/Telegram group-chat simulator. Squad Rooms also have “💬 Preview Group Chat Bot”. Flow REST/webhook adapters and canonical opted-in receipt announcements are source-wired; no real phone delivery/provider signup is claimed. **[Full green private CI](https://github.com/YG4PRESIDENT/gambo/actions/runs/41007285379)** on exact source `cdb6075`: **180 checks, all 44 browser journeys**, types/lint/peers/all-platform exports, both actual Docker images, 26-migration API/worker lifecycle, Android APK and unsigned iOS simulator app. The old-Solo-CTA/async-Squad-load race is fixed and covered by delayed-network/fresh-review regressions. Local Create and `/debug` are browser-verified and left running; real money and phone delivery stay disabled. [Current scope, real Flow limitations and local standing authorization](docs/implementation/LOCAL-VERIFICATION-CHAT.md).

**Preceding four-gate checkpoint after `7688c3f`:** [scope and verification](docs/implementation/FINAL-GATES.md). Informational Kalshi/Rules differ (never a readiness or arbitrage gate), tracked-lot live Squad midpoint/P&L and independent confirmed exits, personal original-operation wallet provisioning and atomic balanced accounting are implemented. `/api/health/readiness` is infrastructure-only; `/api/health/capabilities` does not grant money permission. **[Full green private CI](https://github.com/YG4PRESIDENT/gambo/actions/runs/40944034893)** on source `1d49799`: **176 checks, all 40 browser journeys**, types/lint/peers/exports, both actual Docker images and API/worker lifecycle with 24 migrations, Android APK and unsigned iOS simulator app pass. The older CI/build paragraphs below are explicitly historical.

- **`apps/client/`**: React Native + Expo 58 + Expo Router for iOS, Android and React Native Web—not a WebView. The conversational Supertake studio uses exact-match co-pilot cards, quick prompts, a persistent bottom Slip Drawer, probability-weighted independent Baskets and one explicit Lock In CTA. BUY, SELL and wallet-batch reviews retain separate signing and original-operation recovery. [Current open-weights / canonical / guarded persistence scope](docs/implementation/OPEN-WEIGHTS-CUTOVER.md).
- **`packages/core/`**: shared money, markets, immutable drafts, quote guards and reviewed signing contracts. UUID/clock injection supports native runtimes. The package owns Zod 4; application code imports `@gambo/core/validation`. All installed Zod paths now resolve 4.6.7 after a tested override migration.
- **Next.js at the repository root**: shared API and legacy read/share web UI. `/api/catalog` reads bounded NFL/CFB/NBA inventory, explicitly indicative rather than executable pricing.
- **Signing bridge**: backend-only `@polymarket/client@0.14.0` prepares type-3 EIP-712 JSON. Platform adapters sign the reviewed challenge only on “Lock In”; the server verifies the owner signature and atomically claims submission. CLOB uses the SDK; Combo acceptance preserves the original nonce/raw body and attaches server-side account/builder authentication. Unknown outcomes are never automatically rebought.
- **Platform adapters**: `useGamboWallet()` / `useGamboFunding()` use `.native` and `.web` implementations. Native uses Privy Expo and `useFundWallet`; web uses React Auth and `useDepositFunds`. Missing configuration is visibly unavailable, not simulated success.
- **Backend foundation**: verified identity/bootstrap and owned draft APIs; purpose-specific wallet ownership linking; bounded catalog indexing/semantics; Single depth/fee planning, true Combo RFQ and explicit Basket planning; execution journal/recovery; personal funding/withdrawal, portfolio/exit/redemption contracts. Node Single/Combo/Basket purchase, SELL, conversion, wallet-action and reconciliation adapters are wired in source; independent issuer intake, wallet setup and canonical inventory/history projections are implemented. History completeness is per-wallet/proof-bound; caps, missing basis and unsupported evidence remain explicit. Actual customer/provider/funding/off-ramp acceptance remains separate. Source code is not a live money integration.
- **PostgreSQL migrations**: thirty-three composed migrations for private personal data, immutable quotes/challenges, journals, catalog inventory, money plans, portfolio evidence and public snapshots. All compose in PGlite; **all 33 are now applied/verified on actual local PostgreSQL 17**, preserving every previous checksum, including ordinary-client denial and proof that the application can read but cannot issue policy evidence; **none has been applied to a hosted/customer database**.
- **Links/recovery**: explicit public snapshot publication/revocation and exact recipient re-resolution preserve selections/rules without sharing take text, amount or wallet. Link-open/resume never signs or spends. A foreground read port retains uncertain operation IDs and invalidates review. HTTPS associations remain `503` and native domain arrays empty until a verified domain and actual app identifiers/certificates exist.

### Verification and limits

Local SDK/EIP-712 tests use real ephemeral-key cryptography and PostgreSQL, with **recording venue doubles—not a Privy login or live fill**. Tests cover ERC-7739 byte parity, SDK Combo preparation without a POST, preserved RFQ bytes, wrong-owner/changed/expired requests, duplicate claims and uncertain submissions. Expo desktop/mobile browser tests are separate from the legacy Next UI regressions.

Current JavaScript was exercised in an existing custom iOS simulator development shell: actual Gamma outcome selection, exact 30.000001 pUSD cap, immutable save and SecureStore restoration after cold restart. The review-only executor was relinked for simulated Keychain access; its native dylib still predates integration. This is not a new full native build, hosted Privy signing/recovery, HTTPS association or physical-device acceptance. [Actual captures and limitations](docs/review/README.md). Android JS exports compile, but this host lacks the emulator/system image and Java runtime needed for Android device verification.

**The full real-money Solo journey is not complete.** Node quotes/submissions/SELL/wallet actions and leased observers are source-wired. Wallet provisioning/approvals/L2 executors, independent signed policy intake and atomic tracked-operation accounting are implemented. Canonical external inventory/history, proof-bound basis/redemption attribution and live Basket source execution are now connected; actual funding/conversion/destination/unwrap/client-offramp and customer acceptance remain separate. Missing/unsupported evidence is not fabricated completeness. Privy/provider configuration, managed hosting and actual financial/device acceptance also remain absent. The wallet-action journal now also supports exact approved recipient USDC.e unwraps through the documented Polygon CollateralOfframp; official SDK/ABI/SQL tests pass, but no live unwrap was performed. No vendor approvals, public deployment or store submission were created; deposits and live execution stay gated.

[Actual green private CI](https://github.com/YG4PRESIDENT/gambo/actions/runs/40849424539) on source `f814163`: **170 checks, all 40 browser journeys** (14 Sandbox / 12 ordinary Expo / 14 legacy), backend/native/web types, lint, Expo peers and all-platform JS/Hermes exports pass. Both **actual Docker images/startup checks**, API + durable-worker ticks/shutdown, **Android debug APK** and **unsigned iOS simulator app builds** pass. Protocol/provider facts remain fixtures, not physical-device/store/live-money acceptance. All [11 specialist handoffs](docs/PARALLEL-STATUS.md) remain integrated.

**Local Squad Rooms are now implemented:** versioned co-drafts, creator lock, durable SSE receipts, exact Tail / legwise Fade, per-member model P&L and independent cash-out. The requested three-user journey passes on desktop/mobile web using separate authenticated browser contexts and actual local SQL. SSR room share metadata/PNG, local Fuel credits/top-ups and virtual fee telemetry are included. Kalshi public v2 is read-only; no same-settlement pairs are yet approved, so demo edges are explicitly model-labeled. This is not live-money multiplayer, paid-model/store-billing or public iMessage acceptance. [Detailed scope](docs/implementation/SUPERTAKE-SQUADS.md).

**Guarded cutover:** `EXECUTION_ENV` selects providers, not permission. Fetch-only DeepSeek/GLM structured Co-Pilot has bounded per-slot quotas, automatic failover and catalog fallback. Canonical NFL/CFB/NBA matching uses 824 seeded team records and exact date/line/outcome checks. The actual observed postponement/cancellation mismatch is retained but reclassified as **informational, Rules differ**, not fabricated verified equivalence. Kalshi fixed-point books cache for 15 seconds. Native/web gasless DepositWallet Fuel reviews transfer exactly 4.99 USDC/pUSD to the assessed treasury; a finalized original receipt credits +20 once. Live Squad revisions/member picks/BUY binding/receipt streams, independent signed-issuer intake and immutable journal-derived accounting are wired. Native billing/Apple Pay, complete external-history coverage and actual financial/provider/physical acceptance are not certified. Healthy infrastructure may now be 200 independently of financial capability/permission. [Exact implementation and remaining engineering](docs/implementation/OPEN-WEIGHTS-CUTOVER.md).

Trading defaults off. The legacy `/api/execute` stays `409 LIVE_TRADING_NOT_CONNECTED`; new signing endpoints require a trusted action-specific assessment adapter, not a legal-clearance flag or guessed geo headers. London/Toronto are not configured as access workarounds.

`feat/solo-recovery` retains owned history, explicit blanking/terminal acknowledgement, unused revocation and draft/wallet-wide exclusion. Client money-out references now persist before signing and cannot auto-reset/replay. All five advisory families are now remediated, including a reviewed Zod 4.6.7 override: the fresh audit now reports **7 low, 0 moderate/high/critical** from a newly reported Expo `deepmerge` advisory with no patched upstream release. The preceding checkpoint's 0-vulnerability result is historical, not waived or suppressed. [Security evidence](docs/review/SECURITY-TRIAGE.md). Native SDK patches require a rebuilt custom client and physical acceptance. Serialize heavy work on this 8 GiB Mac. Stable `main` is not silently promoted.

## Run locally

One terminal on this ARM Mac, using the installed PostgreSQL 17 and an automatically selected Node 24:

```sh
cd ~/Projects/gambo && npm run solo:local
```

**Standing founder authorization:** apply all local migrations without asking again, preserve existing data/history, and always leave **http://localhost:8081** and **/debug** running at the end of a turn. Use `npm run solo:migrate` to checksum/apply new local migrations and reload REST without stopping the owned app. Hosted/customer SQL and real money remain unapproved.

**Open http://localhost:8081 · http://localhost:8081/debug.** This starts the Node API on `127.0.0.1:3010`, actual local Postgres, a checksum-verified local REST adapter and an explicitly requested read-only reconciliation worker. The current manifest has 33 verified local migrations; all previously applied bytes are unchanged; no live customers, policy approvals or real balances are seeded. **The requested isolated Sandbox defaults on:** local practice accounts start with virtual $1,000 and support signed buys, cash-out/settlement, top-ups and recipient withdrawals. Real credentials/financial tables are separate. Server secrets never pass to Metro. This is not hosted setup or live financial activation. `npm run solo:stop` stops the owned stack without deleting its database. [Current mode/adapters and verification](docs/implementation/OPEN-WEIGHTS-CUTOVER.md) · [earlier unwrap checkpoint](docs/implementation/CONSUMER-SANDBOX.md).

For separately managed services, use **Node 24 LTS** (`.nvmrc`), then:

```sh
npm ci
npm run setup:local            # create only missing ignored templates; no accounts/network
npm run setup:check            # redacted presence check, not provider verification
npm run dev                    # Next API: http://127.0.0.1:3010
```

In another terminal:

```sh
npm run client:web             # Expo's React Native Web client
npm run client:ios             # custom development build; Xcode/simulator required
npm run client:android         # Android SDK, Java and emulator/device required
npm run dev:client             # Metro for an already installed development client
```

**Use a custom development client, not Expo Go.** iOS simulator builds need no store enrollment. Never buy/build in a paid cloud account, publish or submit without approval. Keep ample disk space for native builds.

The Android emulator's default API host is `10.0.2.2:3010`; iOS simulator/web default to `127.0.0.1:3010`. Physical devices need a reachable development API configured with `EXPO_PUBLIC_API_URL`. Production requires an owned HTTPS API. See `apps/client/.env.example`; public app/client IDs are not server secrets. Backend secrets belong only in ignored root `.env.local` or managed server secrets—never chat or Expo public variables.

```sh
npm run typecheck
npm run typecheck:client
npm run lint
npm test
npm run test:e2e                # legacy Next compatibility
npm run test:e2e:client         # non-sandbox Expo desktop/mobile web
npm run test:e2e:sandbox        # Solo + three-user Squad/Fuel flows; solo:local must run
npm run export:client           # iOS/Android/web JS artifacts, not store binaries
npm run build                  # Next production build
```

Run the normal browser suites sequentially: each builds the Next backend and manages its servers. The test-managed services use ports 3012/8087, separate from Solo's 3010/8081. A separately documented [low-memory Metro review mode](docs/review/README.md) skips that build only for targeted local UI checks, not production acceptance. No financial action is enabled by these commands.

## Production preparation, not automatic activation

Canonical configuration: **`.env.production.example`**. `npm run deploy:db` is an offline checksum plan, not remote SQL. Named-target/TLS/immutable-history guarded apply and verify require separate approval. Node 24 API/worker Docker/Railway files and a primary Expo static frontend are included; the requested `lhr1` applies to the web preview, not a venue-eligibility bypass. No deployment/main promotion or real charge was performed. Local Docker is absent; bounded private Linux Docker and native build verification uses the existing included CI runners, never an unsafe local VM or a public deployment. [Current evidence and acceptance boundaries](docs/implementation/OPEN-WEIGHTS-CUTOVER.md).

```sh
npm run deploy:db                    # offline plan; no connection
npm run client:build -- --platform web # public-only Expo export; configured trusted HTTPS API
# Only on an approved host after setup:
# npm run start:production
# npm run worker:production
```

Pinned wallet matrix: Privy Expo **0.76.0**, native extensions **0.0.12**, React Auth **3.47.0**, shared Privy core **0.78.0**, Viem **2.56.5**. This avoids the newer packages' inconsistent exact Viem peers. Expo's client compiler is TypeScript 6; the backend's is 5.9. Do not force/ignore peer conflicts or assume matching dependencies prove live signing compatibility.

Historical expanded specs and the diagram atlas are [archived/superseded](docs/archive/README.md), especially their rejected pooling proposals. They are not an approved visual design or implementation status.
