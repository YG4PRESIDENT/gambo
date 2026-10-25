# Gambo

**Back a sports opinion with a clear bet. Solo first; collaborative Squads second. Everyone owns and authorizes their own position—no pooled funds.**

Product: [PRD](docs/PRD.md) · [Work loop / `/go`](docs/WORK-LOOP.md) · [What the founder needs to do now](docs/setup/FOUNDER-NEXT.md) · [Full tasks](docs/BUILD-PLAN.md) · [Architecture](docs/TECHNICAL-PLAN.md) · [Provider constraints](docs/PROVIDER-AUDIT.md)

## Actual implementation

- **`apps/client/`**: React Native + Expo 58 + Expo Router for iOS, Android and React Native Web—not a WebView. Persistent guest slips retain immutable revisions across restart; authenticated synchronization preserves their identity. Create supports exact manual picks, interpretation/clarification, Single/Combo/weighted Basket composition and fresh quote requests. Account, guarded review, unavailable-aware My Bets/Money and public shared-context screens are connected to their APIs.
- **`packages/core/`**: shared money, markets, immutable drafts, quote guards and reviewed signing contracts. UUID/clock injection supports native runtimes. The package owns Zod 4; application code imports `@gambo/core/validation`, independently of wallet SDKs' Zod 3 requirements.
- **Next.js at the repository root**: shared API and legacy read/share web UI. `/api/catalog` reads bounded NFL/CFB/NBA inventory, explicitly indicative rather than executable pricing.
- **Signing bridge**: backend-only `@polymarket/client@0.14.0` prepares type-3 EIP-712 JSON. Platform adapters sign the reviewed challenge only on “Lock In”; the server verifies the owner signature and atomically claims submission. CLOB uses the SDK; Combo acceptance preserves the original nonce/raw body and attaches server-side account/builder authentication. Unknown outcomes are never automatically rebought.
- **Platform adapters**: `useGamboWallet()` / `useGamboFunding()` use `.native` and `.web` implementations. Native uses Privy Expo and `useFundWallet`; web uses React Auth and `useDepositFunds`. Missing configuration is visibly unavailable, not simulated success.
- **Backend foundation**: verified identity/bootstrap and owned draft APIs; purpose-specific wallet ownership linking; bounded catalog indexing/semantics; Single depth/fee planning, true Combo RFQ and explicit Basket planning; execution journal/recovery; personal funding/withdrawal, portfolio/exit/redemption contracts. Financial provider/policy adapters remain absent or unverified: source code is not a live money integration.
- **PostgreSQL migrations**: ten composed migrations for private personal data, immutable quotes/challenges, journals, catalog inventory, money plans, portfolio evidence and public snapshots. Locally checked with PGlite, including ordinary-client denial; **none has been applied remotely**.
- **Links/recovery**: explicit public snapshot publication/revocation and exact recipient re-resolution preserve selections/rules without sharing take text, amount or wallet. Link-open/resume never signs or spends. A foreground read port retains uncertain operation IDs and invalidates review. HTTPS associations remain `503` and native domain arrays empty until a verified domain and actual app identifiers/certificates exist.

### Verification and limits

Local SDK/EIP-712 tests use real ephemeral-key cryptography and PostgreSQL, with **recording venue doubles—not a Privy login or live fill**. Tests cover ERC-7739 byte parity, SDK Combo preparation without a POST, preserved RFQ bytes, wrong-owner/changed/expired requests, duplicate claims and uncertain submissions. Expo desktop/mobile browser tests are separate from the legacy Next UI regressions.

An earlier unsigned custom iOS simulator development build compiled successfully and rendered real catalog data; that binary predates this integration. Native interaction/lifecycle, actual Privy signing/recovery and physical-device acceptance are not complete. Android JS exports compile, but this host lacks the emulator/system image and Java runtime needed for Android device verification.

**No real-money journey is connected.** Owned draft persistence is implemented but needs founder-owned Privy/Supabase setup and remote acceptance. Quote producers require verified fee/depth/policy adapters; the default quote route returns unavailable. Deposit Wallet provisioning/approvals/L2 setup, actual funding/conversion/withdrawal, scheduled venue reconciliation, live portfolio evidence, SELL/redemption and Basket execution remain unfinished. No vendor accounts, provider approvals, domain deployment or store submission have been created. Native compilation and public-data access are not trading/store approval. Dependency security advisories remain a release gate.

Baseline local checks: **116 domain/API/cryptographic/PostgreSQL checks**, **8 Expo desktop/mobile browser flows**, **14 legacy browser regressions**, backend/native/web typechecks, lint, Next production builds and iOS/Android/web JS exports. These are local checks with explicit provider doubles, not financial/device acceptance. All [11 specialist handoffs](docs/PARALLEL-STATUS.md) are integrated.

Trading defaults off. The legacy `/api/execute` stays `409 LIVE_TRADING_NOT_CONNECTED`; new signing endpoints require a trusted action-specific assessment adapter, not a legal-clearance flag or guessed geo headers. London/Toronto are not configured as access workarounds.

The `feat/solo-recovery` checkpoint adds saved-slip history/resume, explicit blank-slip replacement, terminal acknowledgement and atomic pre-submission revocation, plus a current-revision/draft-wide purchase guard. **119 checks, all typechecks and lint pass** for this source. Its final browser rerun/native exports/device acceptance remain pending: this 8 GiB Mac is critically low on disk and swapping heavily. Stable `main` is not silently promoted. See the [work queue](docs/WORK-LOOP.md).

## Run locally

Use **Node 24 LTS** (`.nvmrc`), then:

```sh
npm ci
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
npm run test:e2e:client         # actual Expo desktop/mobile web
npm run export:client           # iOS/Android/web JS artifacts, not store binaries
npm run build                  # Next production build
```

Run the two browser suites sequentially: each builds the Next backend. They start and stop their own servers; keep ports 3010, 3012 and 8081 free. No financial action is enabled by these commands.

Pinned wallet matrix: Privy Expo **0.76.0**, native extensions **0.0.12**, React Auth **3.47.0**, shared Privy core **0.78.0**, Viem **2.56.5**. This avoids the newer packages' inconsistent exact Viem peers. Expo's client compiler is TypeScript 6; the backend's is 5.9. Do not force/ignore peer conflicts or assume matching dependencies prove live signing compatibility.

Historical expanded specs and the diagram atlas are [archived/superseded](docs/archive/README.md), especially their rejected pooling proposals. They are not an approved visual design or implementation status.
