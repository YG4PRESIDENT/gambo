# Slice 2 — Node purchase, SELL and durable recovery

**Status: wired source / local checks; not live-provider or release acceptance.**
Option A remains Expo → full Node API + durable Node worker → managed Postgres.
No runtime/vendor rewrite, deployment, remote migration or live-money action.

## Product decisions and accurate limits

- V1 does **not** require custom backend ACH/card payout. Target supported personal
  crypto withdrawal and a supported client-hosted off-ramp instead.
- `e8b6944` actually transfers pinned pUSD collateral to the verified personal EOA.
  It does **not** implement arbitrary external recipients, generic Polygon USDC
  transfer/conversion or a Privy off-ramp modal. Those assets, destinations and
  published platform/provider capabilities must not be described as implemented.
  A Coinbase/Robinhood/Phantom/Venmo name does not establish pUSD/network support.
- `ALLOWED_COUNTRIES`, `BLOCKED_COUNTRIES`, `BLOCKED_US_STATES` are additive product
  filters. Empty countries fail closed; NY/NV are the default US product blocks.
  Country/state inputs come from independently issued server facts, never client
  fields, guessed hosting geography or forwarded location headers.
- The pinned SDK is the **global** venue route, not a permitted US execution
  integration. Adding `US`/TX/OR/CA/FL to app configuration cannot enable that route
  for US customers. Read/CLOSE/withdraw remain separate purpose-specific decisions
  so an OPEN denial does not itself trap existing funds.

## Connected backend paths

### Purchase

`POST /api/v1/quotes` now supplies `createNodeQuotePorts` to the existing immutable
owner/draft/revision runtime. The request still contains only owned references.

- Single: actual SDK book/market/builder-fee reads plus explicit raw `fd.r`/`fd.e`
  presence. An SDK-defaulted absent fee is never accepted as zero. Fresh bounded
  depth, conservative exact-integer all-in caps and official SDK preparation must
  reconcile. The application freshness window is at most 15 seconds; it is not a
  promise of firm CLOB execution. Public API retains `expiresAt` ISO format.
- Combo: exact supported Gamma outcomes, canonical binary/neg-risk IDs, no duplicate
  or opposing condition, actual authenticated RFQ, derived YES/NO identity and
  echoed original legs/amount/builder. Actual raw `expires_at` milliseconds are
  preserved in private RFQ evidence. No multiplied marginal prices or Basket fallback.
- Fee attribution requires an independently verified calculation/rounding policy.
  Registered bytes32 Builder Code is in every signed order. `POLY_BUILDER_*` are
  server authentication credentials, **not** a fee-setting knob or payout address.
  Attribution is not a guarantee of revenue on every fill; zero rates remain zero.
- Existing explicit prepare/sign/Lock In flow uses the original durable challenge.
  Fresh fee/balance/open-order checks precede the atomic claim. SDK low-level order
  submission and original RFQ acceptance do not re-sign or refresh the nonce.
  Financial POST retries and redirects cannot rebroadcast through an SDK session.

### Cash-out / SELL

`/api/v1/exits` now has authenticated GET status and bounded POST quote/review/
prepare/execute/unused-revoke actions. Legacy `{positionKey,sizeUnits}` and
`{action:'review',quoteId}` forms remain understood. No new consent on a retry.

- Fresh canonical Polygon ERC-1155 balance, exact token-reference metadata and no
  open orders are required. Indexer size/price is not available-unit authority.
- Separate side-1 `sell_owned_position` schemas and EIP-712 helper; BUY signing
  remains side-0 only. Full requested size or unavailable—no quiet downsize.
- CLOB uses actual bid depth and FOK, disclosing **fee caps / minimum net**.
  Combo uses actual SELL RFQ gross/fees/`netReceive`, with original derived leg
  evidence and unchanged signed acceptance. No synthetic inverse/basket sale.
- A separate immutable SELL quote/operation journal claims under the same owned
  wallet lock as BUY and wallet batches. Unknowns retain their reservation/identity.
  Unused revocation is not on-chain signature invalidation or venue cancellation.
- `inspect_collateral_return` is available through the endpoint but remains
  **inspection only**: consumed/created positions/truncation cannot silently turn
  into signed router calls or a loop liquidating unrelated positions.

### Worker / uncertain outcomes

`npm run worker:reconcile` is a finite full-Node job, **off by default**. Explicit
`-- --watch` runs an intentionally launched 30-second read-only polling process;
no worker was launched or deployed during this checkpoint.

- Postgres `SKIP LOCKED`, expiring lease tokens, bounded exponential backoff and at
  most eight attempts. Limit 1–5 per purpose/tick (BUY, SELL, wallet action).
- Data API v2 trade/Combo activity is a bounded **transaction-candidate source**.
  Exact original order hash, wallet, exchange, side, token, builder, amounts, fee
  policy and canonical Polygon receipt/finality determine confirmed fills.
- Wallet batches use original-reference SDK Relayer status plus independent receipt
  checks; no current signer recovery, OPEN assessment or L2 decryption for status.
- No sign, prepare, cancel, nonce replacement, purchase/SELL/batch rebroadcast.
  Acknowledgement, indexer position value, 404, empty/truncated feed, expiry and
  timeout cannot become a confirmed fill, credited balance or retry permission.
- No match after bounded reads becomes manual review, not definite failure. Wallet
  batches with a lost provider reference still need nonce/event investigation.

## Runtime trust boundary

Migrations 13/14 add read-only-to-app `gambo_financial_assessments`, immutable Combo
RFQ evidence, wallet recovery leases and separate SELL journals. Ordinary clients
cannot access financial tables/RPCs. The application service role **cannot issue
policy assessments**. A trusted provider/policy issuer is not connected or seeded
here; actual permission references, fees, sponsorship and finality are required.
OPEN also requires a current supported money-out assessment. Kill switches are
`GAMBO_TRADING_ENABLED` and separately `GAMBO_EXITS_ENABLED`; true is not permission.
All 14 migrations are local source only; remote application needs separate approval.

## Verification / what is still pending

Backend/native/web TypeScript and lint pass. All **131 serialized source checks**
pass with no failures/skips, including seven focused actual-SDK HTTP/cryptographic/
PostgreSQL cases: missing fee rejection, wrong derived Combo rejection, preserved
HMAC envelopes, purpose-specific SELL consent, real atomic claims, a lost original
purchase response with exactly one network POST, and receipt-only recovery.
Provider facts, HTTP data, balances/finality are explicit test fixtures—not hosted
account, jurisdiction, fee-policy, transaction or device acceptance. Disabled worker
entrypoint was executed successfully; no enabled provider polling was started.

Still pending: trusted issuer ingestion and actual provider/fee/account acceptance;
hosted scheduling/SQL; broader owned-portfolio materialization and complete fill/basis
history; no-reference wallet investigation; Slice 3 Expo signing/funding/off-ramp
coverage and pre-auth Save/Lock In refinements; dependency remediation and connected
hosted/device/production journeys. Legacy condition-wide redemption, collateral-return
execution and Basket aggregate execution remain unavailable. No custom bank payout
backend is planned for v1. Deposits remain disabled. Current production builds,
browser journeys and physical acceptance were not rerun in this backend slice.

Receipt ABI reference: [Polymarket CTF Exchange V2 ITrading.sol](https://github.com/Polymarket/ctf-exchange-v2/blob/ccc0596074f4dfd62c944fbca4de252893b82b4b/src/exchange/interfaces/ITrading.sol).
Unsupported event layouts cannot produce synthetic fills; live V3 acceptance is
still an independent check. Combo identity layout follows pinned SDK 0.14.0
`src/protocol.ts` (MIT) using Viem because those functions are not public exports.
