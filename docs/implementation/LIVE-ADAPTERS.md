# Live adapters and guarded production preparation

**Historical checkpoint `1826db2`.** The OpenAI/Gemini transports and new EOA Fuel checkout described here are superseded/disabled by [the current open-weights/guarded-cutover pass](OPEN-WEIGHTS-CUTOVER.md). Preserve this document as that checkpoint's evidence, not current setup/acceptance instructions.

Continues `51892f6`. This is **source-wired adapter/deployment preparation, not an accepted production cutover**. Populating keys does not finish wallet provisioning, independent eligibility/fees/sponsorship issuers, funding/conversion, complete accounting/off-ramp, live Squads, native store billing or physical/provider acceptance. The application must not claim 100% real-money readiness while those remain unfinished.

## 1. One execution realm

`EXECUTION_ENV=sandbox|live` is the server selector. `solo:local` defaults to Sandbox, keeps the local database and real trading/exit switches off, and generates the public Expo mode mirror. `npm run client:build` generates the same mirror from the root environment using an explicit public-only child-process whitelist; server keys never reach Metro.

- The legacy `SANDBOX_EXECUTION_MODE` / public mirror remain compatible, but conflicting values throw instead of selecting a surprising realm.
- Sandbox still requires local profile, loopback HTTP/database, separate tables/auth/storage and chain-31337 signatures. It never invokes paid AI, live checkout or real action policy.
- `live` selects real adapters, **not financial authority**. Existing kill switches, fresh owner/action/purpose assessments, exact quotes, personal signatures, money-out acceptance and canonical receipts remain mandatory. No US/global-route workaround or replacement nonce was added.
- Client public variables are compiled into Expo bundles. Realm/API/Privy changes require a client rebuild/re-export and server restart, not a secret hot switch in an already installed binary.

Use `.env.production.example` for production. It contains empty secret placeholders, public Expo configuration, AI limits/approval references, reference-pair path and separate financial/checkout kill switches. Copy to ignored `.env` / `.env.production.local` or the host secret store; never commit populated files.

## 2. Live AI Co-Pilot

`POST /api/v1/copilot` is connected to Create. Guest drafting remains before identity. It reads only the supported bounded NFL/CFB/NBA catalog, supplies exact candidate IDs/sides/rules and one server-bound record per source clause, then uses:

- OpenAI `POST https://api.openai.com/v1/responses`, strict JSON Schema, `store:false`;
- or Gemini `generateContent` with the current `generationConfig.responseFormat.text` JSON-schema contract and the API key in a header, never the URL. The older `responseSchema`/`responseJsonSchema` convention is deprecated in the inspected current reference.

The selected model is configurable (`OPENAI_MODEL` / `GEMINI_MODEL`); defaults `gpt-6-astra` / `gemini-3.8-flash` follow the current inspected official structured-output examples, not proof of current account/model availability or approved gambling use. OpenAI has priority if both keys exist. **No automatic provider/model retry.** Fixed HTTPS origins, no redirects, a 10-second timeout, 48 KiB context and 128 KiB transport/16 KiB structured-output caps, 1,500 output tokens and server validation apply.

Keys alone do not approve provider policy/billing. Named use-case/account/spend approval references and a durable database quota are required. A SQL reservation occurs before each paid attempt; default 100/day and 10/minute, hard bounded at 2,000/day and 30/minute. Unknown outcomes retain their reservation. These are request/token limits, **not a guarantee of a provider dollar hard cap**; set the actual provider project budget and approve the chosen model's pricing/use case.

References inspected read-only: https://developers.openai.com/api/docs/guides/structured-outputs and https://ai.google.dev/gemini-api/docs/structured-output / https://ai.google.dev/api/generate-content. Schema doubles are not an authenticated provider acceptance test.

No key, Sandbox, missing approval/quota, exhausted quota, outage, refusal, malformed response or unknown references → the deterministic catalog co-pilot from `51892f6`, operating on the supplied **real catalog only** in live mode. No practice fixture fallback is reachable from this live parser. The older manual `/interpret` contract remains available.

Model output cannot invent a leg, side, price, fee or budget. Every clause must return exactly once; unresolved/contradictory/duplicate-market/statistic/threshold/period answers require clarification. The server preserves dollar amounts losslessly. Ambiguous TDs, interceptions vs touchdowns and opponent vs game totals are guarded. Mode recommendations are advisory; the actual reviewed Single/Combo/Basket and spending consent remain separate. Commentary is plain text, with guaranteed-profit/safety claims rejected/replaced. AI has no wallet, signing, order or payment tools.

Paid live Fuel analyses use the same bounded provider path and exact selected-leg check. A valid live result and its input fingerprint are stored atomically with one Fuel debit. Stored action IDs replay the original result; fallback/unconfirmed analyses do not consume Fuel. Read-only commentary/hedge-scope review is **not an executable hedge or arbitrage quote**. Actual prices are separately sourced.

## 3. Kalshi public v2

The unauthenticated v2 inventory and `orderbook_fp.{yes,no}_dollars` paths are connected. Fixed-point dollar strings and quantities remain exact; `YES ask = 1 − highest NO bid`, and vice versa. Bounded success-only **15-second** in-process caches cover inventory, market metadata and books, with single-flight and bounded cache entries. No trading/account endpoint is called.

Real public inventory **and a 20-level fixed-point orderbook were read successfully without credentials** during this pass. That proves public data connectivity, not equivalence or executable arbitrage.

`npm run reference:discover -- nfl` (also `cfb` / `nba`) emits bounded **research candidates**, full rules and term hashes; it never approves/writes a pair. `config/kalshi-pairs.json` starts empty. Reviewed entries must bind:

- exact leg key / Kalshi ticker and side;
- both full rule hashes;
- both fixture/term snapshot hashes (date, teams, question, threshold, sides and rules);
- an actual review reference and expiry.

A live book is used only after those bindings still match current metadata. Actual owned Single/Basket execution evidence supplies the execution-effective leg price and requested share size. Insufficient book size suppresses the advantage. A Combo is never compared to multiplied Kalshi marginal prices. The real quote review displays verified, fresh gross leg-price badges; reference fees/depth and settlement risks prevent a claim of guaranteed all-in arbitrage.

**Online but unmatched is unavailable, not a simulated edge. Live mode never substitutes a model, even offline.** Only the explicitly local Sandbox may use visibly labeled model spreads. Current reviewed production pairs: **0**. Naming the same teams or supplying a key cannot approve a pair. For example, provider tie/postponement/fair-price rules must be compared, not ignored.

## 4. $4.99 / +20 Fuel: separate web USDC checkout

The guarded real adapter now prepares an exact **4.99 native Polygon USDC** ERC-20 transfer from the independently linked personal EOA to the explicitly reviewed merchant. It is **not USDC.e, pUSD, a Deposit Wallet transfer, wagering deposit, bank payout or automatic Apple Pay conversion**. It uses no allowance/approval or backend user key. The EOA must have the native USDC and bounded POL gas; no cash is rounded upward or collateral relabeled.

Prerequisites: live realm, explicit checkout kill switch, merchant/approved web checkout reference, approved live compute configuration, valid Privy owner identity and pre-existing ownership link. The merchant is not a guessed Builder EOA; the registered venue Builder Code remains a separate bytes32 attribution value.

`/api/v1/fuel` supports account/original-purchase reads and prepare/claim/revoke/attach/status. A durable immutable review binds owner/DID/EOA, merchant, chain/token/amount/credits, original account nonce, gas/fee caps, start block and expiry. SQL admits one pending purchase per owner and one atomic first claim. **The claim is written before the sole Privy `eth_sendTransaction`.** Every intermediate wallet RPC rechecks the current account; no network switch, new nonce, automatic retry or replacement is authorized. Only an unclaimed review can be revoked.

A lost/rejected wallet response stays `wallet_pending`; it does not prove no transaction. If its hash is unavailable, obtain the **original** hash from wallet activity and attach it—never pay again. Read status without signer recovery. Reverted/unconfirmed/mismatched receipts require original-operation review; this implementation does not automatically reset them or create another attempt. The recovery worker reads at most five hashed pending purchases per tick and cannot send a transaction.

Credits require all of: original transaction/calldata/nonce/payer/token/merchant/value/gas bounds, exactly one 4.99 USDC payer debit, canonical receipt/block recheck and Polygon `finalized` block evidence. A transaction acknowledgement, balance delta, client callback or caller-provided receipt cannot credit Fuel. Unique chain/transaction/log and purchase keys make `+20` atomic/idempotent in **`gambo_users.fuel_balance`** with a verified receipt row. Application/ordinary clients cannot directly write balances/receipts. Tokens/private keys/signatures never enter the credit ledger.

The live UI shows the exact recipient/asset/network/gas/nonce, explicit payment and original-transaction recovery. Native digital-goods/store and Apple Pay funding are **not accepted or connected**; their buttons do not silently invoke a web/external-payment bypass or the unfinished wagering deposit hook. A real web payment/Privy/gas/merchant acceptance test remains separate and was not run.

Sandbox new packs also grant **20**. Historical signed 10-credit reviews remain readable/executable as **10**, never rewritten under a new signature/hash.

## 5. Readiness and 16 immutable migrations

`GET /api/health/live` = process liveness only. `GET /api/health/readiness` = no-store, bounded/cached, credential-redacted evidence; **503 while production readiness is unproved**. It does not invoke a paid LLM, credential-creation endpoint or financial action.

- `database`: actual service RPC, expected/observed/checksummed migration history, local vs hosted scope. There were **15**, not 14, prior financial migrations; this pass adds migration **16**. A local SQL success is not hosted setup.
- `auth_wallet`: configuration/key validity/public ID match, and explicit false/unverified current provider/native-wallet acceptance. A config GET cannot certify physical clients.
- `venue_execution`: registered bytes32 code/key presence, optional reference EOA and public Relayer V2 reachability, separately **unverified** credentials/customer/operator/deployment/money-out acceptance. Reachability ≠ venue permission.
- `ai_copilot`: configured provider/model vs catalog fallback, enforced token/request limits, provider-policy/billing acceptance still unverified.
- `kalshi_feed`: actual public v2 availability/time/cache and verified-pair count; no live simulated fallback or arbitrage assurance.
- `fuel`: exact pack/asset, web configuration vs false native/Apple Pay acceptance, finalized receipt requirement.

Known unfinished engineering is reported rather than hidden behind green env flags, including wallet setup, policy issuer, accepted funding/accounting/money-out and live Squad execution. Sandbox Rooms/virtual fee telemetry are **not** secretly promoted into live multiplayer or captured venue USDC revenue.

## 6. Deployment preparation — no deployment performed

```sh
# Offline migration plan; NO connection or SQL execution:
npm run deploy:db
# Only after a named remote-target approval and owner-reviewed backup:
npm run deploy:db -- --verify --target=YOUR_PROJECT_REF --confirm-target=YOUR_PROJECT_REF
npm run deploy:db -- --apply --target=YOUR_PROJECT_REF --confirm-target=YOUR_PROJECT_REF
# Approved full-Node API and separately provisioned worker:
npm run start:production
npm run worker:production
# Primary Expo web build; only allowlisted public configuration reaches Metro:
npm run client:build -- --platform web
```

The migration command defaults to an offline SHA-256 plan. Apply/verify require matching explicit project confirmations, matching Supabase API/SQL project hosts, `verify-full` TLS and actual direct/pooler SQL credentials. Passwords are environment-only, never argv/URLs/errors. Apply uses one transaction/lock, rejects unknown/changed history and records immutable checksums; verify compares every current checksum. A lost COMMIT acknowledgement requires history inspection, not an assumed failure. No migration runs at image/server start. The application cannot write history or mint financial assessments.

`Dockerfile` / `railway.json` prepare the Node 24 API; `deploy/railway.worker.json` is a separate durable worker service, not a serverless cron or financial retry queue. `Dockerfile.client` / nginx serve the **Expo** export, not the Next legacy UI or a WebView. Runtime server secrets are excluded from all build contexts/public exports. Hosted startup rejects Sandbox/local profiles.

`apps/client/vercel.json` includes the requested **`lhr1` web-preview** region. That is **not** a permitted global-venue OPEN deployment route. The API/worker still require separately approved provider/operator/customer/deployment facts; London hosting or a proxy cannot authorize US users or bypass restrictions. API and native trusted HTTPS URLs, CORS/Privy origins, verified links/associations and current custom native builds remain owner/provider work.

Expo's current compatibility metadata required patches **Expo 58.0.21 / dev-client 58.0.17 / linking 58.0.15 / Router 58.0.28**. Those supported patches were applied without changing Privy or downgrading SDK families. The new CLI's initially nested Zod 3 resolution was replaced with the existing patched 4.6.7 override plus an explicit CLI scope; actual CLI plugin/command schemas and the existing Reown/Privy consumers are tested. All installed/locked Zod paths remain 4.6.7; audit remains 7 low/0 moderate-high-critical from the separate unpatched deepmerge family. Native binaries still require rebuilding.

## Verification for this checkpoint

- **162/162** source/SDK/cryptographic/PostgreSQL checks; 0 failures/skips. Provider/model/payment/finality facts in these tests are explicitly recording doubles/fixtures, not acceptance claims.
- **40 browser journeys**: 14 actual local Sandbox (including +20 new packs and three independently signed members), 12 ordinary Expo and 14 production-backed legacy. Production tests also verify process liveness and deliberately 503/unverified financial readiness.
- Backend/native/web types, lint, current Next production build, Expo compatibility and iOS/Android/web JS/Hermes exports pass. The production-mode export uses a placeholder HTTPS API for compilation, not a deployed endpoint. A server-secret scan of all 195 exported files is clear; no values were printed.
- All **16 immutable migrations** verified on actual **local `gambo_local` only**. Actual Postgres permission probes deny service-role direct Fuel balance INSERT/UPDATE and financial-assessment INSERT, and deny anonymous Fuel receipt reads. Local readiness reports 16/16 matching SHA-256 history, `scope:local`, `ready:false`.
- The remote migration command was run only as an **offline plan**. No SQL connection/apply/verify against an unknown hosted target occurred.
- Current audit: **7 low / 0 moderate-high-critical**, unchanged deepmerge family; no suppression or accepted high-severity Zod path. Native binaries/physical devices, paid provider/model/checkout and real venue/customer/deployment acceptance remain unverified.

**Docker is unavailable on this development Mac**; Docker images and hosted Railway/Vercel lifecycles were not built/deployed/accepted here. Source/Node production builds, SQL/crypto/provider-schema tests, Expo exports and local browser journeys are separate evidence. No main promotion, public URL deployment, remote SQL, new terms/billing, real AI API charge, USDC payment, live venue trade or off-ramp occurred.
