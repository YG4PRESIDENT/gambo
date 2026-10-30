# Slice 3 — client reviews, durable references and a running local Node stack

> Historical checkpoint `192bd19`. The later [consumer/sandbox checkpoint](CONSUMER-SANDBOX.md) supersedes its UI, migration count, unwrap and dependency-audit status. Details below describe this earlier slice, not current audit results.

**Partial implementation, not completed Solo or financial acceptance.** Continues `e8b6944` and `04c0716` on `feat/solo-recovery`. Architecture remains **Expo → full Node API + durable Node worker → managed Postgres**. The local Postgres/PostgREST profile below is development infrastructure, not a new production architecture or a hosted Supabase project.

## Connected source

- Guest interpretation/manual picks, local autosave and immutable revisions stay available without login. Explicit **Save to my account** invokes the platform Privy login boundary. Its in-memory, nonfinancial save intent synchronizes only the unchanged exact revision after verified identity; it never automatically quotes or purchases. Missing identity configuration preserves the guest slip and shows the actual blocker.
- Native/web wallet adapters separately support reviewed BUY, side-1 SELL and Deposit Wallet Batch EIP-712. Existing owner/account checks are retained; a changed platform session cannot open an old account's signing/funding provider after an asynchronous lookup.
- My Bets can request fresh cash-out terms or a bounded-redemption review. `/position` validates link parameters; links do not authorize anything. The original server quote, requested asset/size, fees/minimum net and actual expiry are reviewed before a distinct explicit signature.
- Money-out references are persisted **before opening the signer**, then advanced before the only execute request. References contain owner/operation/wallet identity and phase only—not signatures, credentials, tokens, prices or balances. A rejected/interrupted signer or lost acknowledgement cannot restore a fresh sign button, nonce or replacement operation. Web storage detects competing-tab changes; native uses device-only SecureStore.
- Foreground recovery reads original SELL/wallet operation status. These journal reads do not require L2 decryption, current OPEN permission or recovery of the personal signer. Signing still requires the original EOA. Unknown/partial operations cannot be dismissed; fresh matching terminal status is required for explicit acknowledgement. Unused server revocation is not venue cancellation or on-chain signature invalidation.
- BUY review is blocked by an unresolved local money-out reference. Funding interrupts ephemeral purchase quotes; returning from a provider is not purchase consent.
- The separate native `useFundWallet` and web `useDepositFunds` adapters now receive an authenticated server-plan resolver. The UI can check a route and separately request opening a reviewed provider. **The current server intentionally refuses platform invocation:** accepted funding/conversion/money-out issuance and complete durable funding-operation integration are not connected. It cannot open a payment modal merely because a plan, key or SDK feature exists.
- Portfolio refresh uses bounded Data API candidate discovery, exact SDK token metadata and pinned Polygon `balanceOfBatch` at one rechecked canonical block. At most 20 candidate assets are materialized. Indexer quantities are never ownership. The stored snapshot stays **partial**; available reservations, complete FIFO basis and exhaustive settlement history are not invented. Cash-out requests independently recheck actual owned/unreserved units on the server. Complete redemption-scope materialization remains unfinished.
- Funding, withdrawals, portfolio and redemption APIs now have explicit allowlisted web preflights/error responses. No wildcard credentialed origin was added.

## Real local database and processes

The user approved migration application. All **14 migrations were applied to an actual named local PostgreSQL 17.10 database**, `gambo_local`, at `127.0.0.1:54327`; migration names and SHA-256 values are recorded and verified on restart. **No hosted target was configured and no remote SQL was applied.** No customer, wallet, balance, policy-approval or provider-receipt fixtures were seeded into this database.

Actual local checks confirmed:

- migration history contains 14 rows;
- the financial-assessment table contains zero approvals;
- application `service_role` can SELECT, but cannot INSERT, financial assessments;
- `anon` cannot read the wallet-action journal;
- the running worker can lease/read the real empty journals and reports zero inspected operations;
- the API serves real public Gamma NFL inventory, explicitly `indicative`, and returns `401 SIGN_IN_REQUIRED` with the exact allowed Expo CORS origin for private reads.

Run from this ARM Mac (Homebrew PostgreSQL 17 is already installed):

```sh
cd ~/Projects/gambo && npm run solo:local
```

- **Client:** <http://localhost:8081> (Metro binds loopback IPv6 here; do not substitute `127.0.0.1:8081`).
- **Node API:** <http://127.0.0.1:3010>.
- **Worker:** explicitly launched read-only `--watch` reconciliation against this local database, every 30 seconds; not order submission.
- Internal local PostgREST: `127.0.0.1:3016`, with a loopback `/rest/v1/` adapter on port 3015 for the existing server-side database client.
- **Stop:** `npm run solo:stop`. Ctrl-C also stops owned child process groups and this project's Postgres server; database files survive. A second start command detects the owned existing supervisor instead of starting duplicate workers.

`tools/dev-solo.mjs` selects Node 24.22.1 through the npm script, initializes only the fixed local target, and never migrates an inherited hosted URL. `tools/install-postgrest.mjs` verifies the official v16.5 release archive **and extracted binary** SHA-256 before execution; it installs only under ignored local state. No system-wide tool/account/billing change is required.

Generated database secrets, data, logs and process metadata remain under ignored `.pi/state/solo-local/` with private permissions. The generated database JWT is **not** a customer/Privy token; normal API identity verification is unchanged. Server secrets are not inherited by Metro; only explicitly allowed public client settings are passed. This profile forces BUY/SELL execution flags off and supplies no policy issuer or financial acceptance. The running worker's enabled scheduling is specifically user-requested; it cannot prepare/sign/rebroadcast.

Web/iOS simulator use the local API default; Android emulator uses `10.0.2.2:3010`. This loopback profile is **not** a reachable trusted physical-device API deployment. Native SDK patches also require a rebuilt custom client, not Expo Go or the old simulator review shell.

## Withdrawal, eligibility and activation limits

The transfer adapter still sends **pinned pUSD collateral only to the verified owner EOA on Polygon**. It does **not** implement arbitrary `recipientAddress`, USDC conversion, an exchange deposit route, bank/card payout or a working client-hosted off-ramp. Inspected upstream `CollateralOfframp.unwrap(asset,to,amount)` source is not verification of a deployed supported route, asset/network, provider acceptance, fees or receipt behavior. No guessed deployment address, generic approve/unwrap call or counterfeit conversion proof was added.

App country/state filters only narrow independently verified permission. The installed route remains the **global** venue and does not authorize US customers; no regional proxy, foreign hosting or allowlist override was introduced. READ/CLOSE/withdraw decisions remain separate from OPEN.

**Deposit and live Lock In are not unlocked. No purchase → owned position → sale/redemption → withdrawal financial acceptance was performed.** Besides missing actual Privy/builder/provider configuration and a hosted target, unfinished engineering includes wallet deployment/approval/L2 executors, trusted policy/fee issuer ingestion, complete portfolio/basis/redemption materialization, funding/conversion operation handling, external-destination/verified USDC unwrap and client off-ramp coverage, Basket aggregate execution, and hosted/device/operational acceptance. These are not fixed merely by supplying keys.

## Verification

- 137 serialized source/SDK/cryptographic/PostgreSQL checks: pass. Provider/account/chain facts in protocol tests remain explicitly fixtures, not live acceptance.
- Backend, native and web TypeScript; lint: pass.
- Installed Expo dependency compatibility check: pass after compatible SDK 58 patches.
- Current Next production build: pass through the production-backed browser run.
- Expo browser: 12 desktop/mobile-web journeys pass, including guest preservation at unavailable identity and cold-restored uncertain money-out with no replay/foreign-owner disclosure.
- Legacy browser: 14 pass.
- iOS/Android/web JavaScript/Hermes exports: pass. No current native binary/device or hosted Privy signing acceptance is claimed.
- Dependency remediation removed four advisory families; fresh audit still reports **25 high propagated Zod-3-dependent package entries, zero moderate/critical**. Audit is **not clean** and remains a release blocker. See [security triage](../review/SECURITY-TRIAGE.md).

No live signature/order, deposit, withdrawal, account agreement, hosted migration, public deployment, paid provisioning or store submission occurred. Stable `main` was not promoted.
