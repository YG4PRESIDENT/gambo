# Gambo — target architecture, integration gates and acceptance plan

> Background engineering research, not the product scope or a required services architecture. The [concise product contract](PRD.md) takes precedence. Earlier numbered decisions/section references below relate to the expanded draft preserved in `archive/PRD-expanded-2026-10-23.md`.

**Status:** Proposed technical plan supporting [PRD v0.1](PRD.md), 2026-10-23. Not permission to implement. No application code is changed by authoring this plan.  
**Evidence:** [Provider audit](PROVIDER-AUDIT.md).  
**Current model:** solo picks or true parlays; optional group mode pools picks and money. D01/D02 and pick/submit ownership under D09 are confirmed. Main remaining gates are D03/D05/D13/D14. [The visual atlas](diagrams/gambo-product-suite.html) captures the latest scope. Independent-leg material in §6.4 is historical, not a selected implementation path.

## 1. Architecture goals and target components

| Responsibility | Target | Approval / verification condition |
|---|---|---|
| Link-first client and backend-for-frontend | Next.js App Router, TypeScript, mobile web/PWA | User-supplied Phase 1 direction; implementation version must be pinned/tested |
| User identity and signer | Privy React SDK, Apple/SMS/passkeys, user-owned embedded wallet | Prove ownership, typed config, MFA/consent, recovery and supported payment/device behavior |
| Trading | Official unified `@polymarket/client` | Verify actual builder account, protocol/wallet mode and permitted operating model; no legacy CLOB client |
| Gasless supported wallet operations | Polymarket V2 Relayer | Verify operation support, rate/quota entitlements and authorized signing |
| Real combined bets, if D01 chooses them | Approved non-custodial Combo/RFQ path | Required onboarding, market compatibility, actual quotes and sell/redemption behavior |
| Persistent social/operation records | Supabase Postgres | Reviewed schema, membership policies, backups, audit and identity mapping |
| Realtime Rooms | Supabase Realtime private channels | Prove compatible Privy identity/token handling, membership and revocation |
| Long-running financial tasks | Separate durable worker backed by persistent queue/outbox | Specific queue/hosting choice follows an architecture decision, not an edge-function timeout workaround |
| Market/reference ingestion | Shared server-side feed adapters and caches | Supported/authorized source access, schemas, sequences, quotas and data rights |
| AI | Provider-neutral structured generation/tool interface | Model selection, data retention, latency/cost evaluation and constrained tools remain open |
| Fiat funding and withdrawal | One proved provider route through the target Privy interfaces where supported | Actual app/provider acceptance, user coverage, exact asset/address route, costs and recovery |
| Fuel payments | Separately approved web payment integration | Product underwriting, tax/receipt/refund and credit-ledger design |
| Push | Supported Web Push with server subscriptions and durable notification events | HTTPS, manifest/install/device support, user permission and secure subscription handling |

No stack component is considered financially integrated merely because its package can be installed. Builder/operator credentials are normal server-side setup; “no API keys” refers to the customer journey, not absence of infrastructure credentials.

## 2. System map

```mermaid
flowchart TB
  M[Messages / shared link] --> W[Mobile web / installed PWA]
  W --> A[Privy auth and user-controlled signer]
  W --> B[Authenticated Gambo API]
  B --> E[Eligibility and authorization policy]
  B --> T[Take interpreter and canonical market resolver]
  T --> Q[Quote and allocation engine]
  B --> P[Supabase Postgres: identities, Rooms, takes, intents, events]
  P --> R[Private Realtime channels]
  R --> W
  P --> O[Transactional outbox and durable work queue]
  O --> K[Financial / reconciliation workers]
  Q --> C[Polymarket catalog and market data]
  Q --> KR[Kalshi read-only reference adapter]
  W --> S[User-authorized SDK signing]
  S --> X[Intent-bound submission coordinator]
  X --> EX[Supported Polymarket execution endpoint]
  X --> RL[Supported Relayer operations]
  X --> RFQ[Approved Combo Gateway if selected]
  B --> F[Approved fiat funding/payout route]
  EX --> K
  RL --> K
  RFQ --> K
  F --> K
  K --> P
  O --> N[Notification worker]
  N --> W
```

A backend submission coordinator is allowed only for a supported, eligible-user operating model. It is not an open proxy or a way to change the apparent jurisdiction of an excluded user. Deployment regions are chosen for contractual support, data residency, latency and reliability—not access circumvention.

## 3. Trust boundaries and identities

### 3.1 Identity and authorization are not the same operation

1. Privy proves the authenticated application user/session.
2. Gambo maps that identity to a stable internal principal and owned account records.
3. Room membership authorizes social data access.
4. Eligibility policy authorizes the specific financial action under the applicable policy version.
5. Wallet/signing policy authorizes the exact operation.
6. Venue/relayer/payment authentication authorizes the provider request.
7. User-reviewed intent bounds what Gambo may cause, regardless of which SDK performs a step.

An authenticated room member is not automatically eligible to trade. An eligible trader is not authorized to use another user's wallet. A trading session is not automatically authorized to withdraw or redeem. A provider API key does not establish any of those user-level permissions.

### 3.2 Address/account registry

Store separate, verified fields for:
- Internal user ID and provider identity ID.
- User-controlled embedded signer and owner relationship.
- Polymarket Deposit Wallet and its supported signature/protocol context.
- Any intermediary deposit/bridge address and its destination mapping.
- Payout entity/destination identifiers and ownership verification.

Uniqueness and idempotent provisioning prevent duplicate accounts after repeated login callbacks. A token symbol or an `0x` prefix is insufficient to establish the right chain, asset, wallet or owner.

### 3.3 Privy + Supabase is a verification gate

Before choosing the final integration:
- Verify the supported JWT/OIDC/discovery mechanism, issuer, audience, signing algorithm, key IDs/rotation and claim mapping.
- Verify how Supabase recognizes the principal in RLS and Realtime. Do not assume a Privy DID can be used wherever a UUID-based `auth.uid()` policy is expected.
- Test token refresh, logout, membership revocation, blocked users and active sockets across devices.
- Use a supported third-party identity path or explicitly approved bridge. If incompatible, record an architecture decision rather than exposing service credentials or disabling RLS.
- Keep all browser permissions constrained to the authenticated user/room. Service-role secrets remain on trusted infrastructure.

### 3.4 Optional pooled-group financial boundary

The founder confirmed real pooled contributions, not independent Tail copies. Each member starts with a personal wallet but commits only a specified amount into the approved group vehicle. This requires a separately verified pool controller, contributor claim records, contribution/quote authorization, permitted custody model, refund policy and distribution/exit mechanism. It is not an automatic property of a standard user-owned Deposit Wallet.

The creator/admin submits the finalized parlay; they must not receive arbitrary control of participants' personal wallets or unbounded discretion over pooled money. Members control their own picks; there is no unanimous pick veto. Pool financial permissions are separate from draft-edit rights. Stake-proportional distribution and own-share cash-out remain proposals. Prove supported combined-position partial sales/claim allocation before promising the latter; an exit never removes a leg. Provider/legal acceptance of this pooled operating model is an additional gate beyond solo trading.

## 4. Data model and sources of truth

Illustrative entities, not migration-ready SQL:

| Entity | Purpose / key invariant |
|---|---|
| `users`, `identity_links`, `profiles` | Stable app principal; verified provider identities distinct from editable profile names |
| `eligibility_decisions` | Policy/version, action scopes, reason, validity and necessary evidence references; minimize sensitive location retention |
| `wallet_accounts`, `account_permissions` | Owned signer/Deposit Wallet mappings; grant/revocation/expiry and supported capability |
| `squads`, `memberships`, `invitations` | Membership-based access; invite scope/expiry/revocation and role changes |
| `messages`, `message_replies` | Durable chat; author/room/client idempotency; user text cannot impersonate a system financial event |
| `events`, `markets`, `outcomes` | Canonical venue IDs, protocol-specific identifiers, sport/game context, rules/hash/version and lifecycle |
| `reference_market_mappings` | Reviewed Polymarket/Kalshi equivalence, rule versions, direction and match status |
| `takes`, `take_revisions`, `draft_legs` | Original text, source/reply, immutable revisions, exact/proxy/unavailable mapping and acknowledgments |
| `quotes`, `quote_legs`, `consents` | Immutable price/fee/depth assumptions, expiry/observed state, allocation and user-reviewed intent hash |
| `trade_intents`, `orders`, `fills` | Durable parent/per-leg state, provider order hashes/IDs, actual amounts/fees and deduplication |
| `position_lots`, `position_allocations` | Attribute real wallet holdings to takes; prevent overlapping sales and double-counted results |
| `funding_operations`, `sale_operations`, `redemption_operations`, `payout_operations` | Distinct external financial state machines with authorization, destination and reconciliation references |
| `financial_events`, `provider_event_inbox` | Immutable operation journal, verified webhook/event dedupe and provider/raw status provenance |
| `outbox`, `jobs`, `reconciliation_breaks` | Durable scheduled work, retries, dead letters and operator investigation |
| `ai_requests`, `generation_results` | Scoped context, requested action, model/tools, usage/cost and outcome; no secrets in prompts/logs |
| `fuel_purchases`, `fuel_ledger`, `fuel_reservations` | Separate credit accounting; verified purchases and idempotent consume/release/refund |
| `notification_preferences`, `push_subscriptions`, `notifications` | Durable notification source events and user-specific delivery/privacy preferences |
| `config_versions`, `audit_events` | Versioned limits/fees/provider config and privileged action history |

### 4.1 Financial truth

- Provider/chain holdings, actual fills and settled transfers are the authority for money. Database rows are a reconciled operation/attribution view—not an invented bank balance.
- Available, reserved, pending, redeemable, marked and withdrawable values are separate concepts.
- Do not credit a wallet because a modal closed successfully, a model said a pick won, or a database job was queued.
- Wallet activity may change outside Gambo. Reconcile imported/external activity, or flag unsupported attribution rather than selling nonexistent units.
- The same outcome can appear in several takes owned by one user. Lot accounting defines which units a take-specific sale consumes; reserve units transactionally so concurrent exits cannot oversell them.
- Provider redemption for one wallet/condition can redeem both outcomes and several takes' holdings at once. Record the single financial result, then allocate it without double credit.
- Deposits and withdrawals are cash flows, not investment profit or leaderboard wins.
- Exact units/IDs stay exact through ingestion, computation, persistence and signing. Display rounding must not corrupt trade amounts or hide material sub-cent fees.

### 4.2 Access rules

- Private messages/takes readable only by authorized members; finance detail shareability is separate from room membership.
- A creator may publish a defined redacted take/receipt snapshot outside the room; the public share ID never grants private chat/account access.
- Only trusted server/workers publish verified fill/redemption/leaderboard system events. Client Broadcast messages cannot create verified receipts.
- User/client/model input cannot select another user's account, quote, job, withdrawal beneficiary or credit payer.
- Realtime Broadcast/Presence is delivery/ephemeral presence, not the database of record.

## 5. Take interpretation and matching pipeline

### 5.1 Stages

1. **Authenticate/contextualize:** actor, locale/timezone, explicit game, permitted room thread and source take revision.
2. **Extract structured intent:** action, budget, teams/players/stats, thresholds/directions, time scope and narrative constraints.
3. **Resolve canonical event:** actual schedule, league/participant identity and game timing.
4. **Discover candidates:** actual active venue inventory, including required protocol identifiers and full settlement rules.
5. **Classify mapping:** exact, equivalent wording, non-equivalent proxy, unavailable or ambiguous.
6. **Validate deterministically:** contract exists; outcome and rules correspond; side is supported; market state permits action; no contradictory legs; no invented price or player stat.
7. **Apply approved product policy:** D01 model, D02 substitution, D04 allocation, D06 market/stake/leg/in-play limits.
8. **Quote:** authoritative depth/fees or approved combined RFQ; preserve no-quote outcomes.
9. **Review:** show original intent, exact selections and all material changes; obtain required acknowledgments and consent.

The model may rank candidates and explain proposals. It is not the source of market existence, actual price, payout certainty, sports weather facts or signing authority. A model-generated confidence number alone is insufficient to permit a semantic replacement.

### 5.2 Tool permissions

Allowed by capability and account policy:
- Read eligible catalog/schedule/rules/reference data.
- Read the requesting user's permitted position/context summaries.
- Propose a draft/revision or comparison report.
- Request a quote through a deterministic validated service.

Not granted to the ordinary Co-Pilot:
- Arbitrary HTTP/RPC, SQL, calldata or recipient construction.
- Direct order submission or transfer/redeem/withdrawal execution.
- Credential access, account ownership changes, role changes or auth bypass.
- Reading unrelated private rooms or spending another member's Fuel.

Optional auto-hedging is a separate reviewed capability, not simply another tool enabled in this prompt.

### 5.3 Evaluation suite

Include the three supplied examples plus ambiguous dates/players, negations, totals versus team totals, passing TDs versus interceptions, overtime/void differences, missing props, impossible contradictory legs, unsafe substitutions, spoofed source receipts, prompt injection, unavailable books and new in-play restrictions.

Acceptance must separately measure semantic quality, exact contract correctness, unnecessary clarification, unsafe replacement, latency and cost. Financial-policy violations—unauthorized spend, invented contracts or unacknowledged material changes—are hard failures, not tolerated as an average model-quality score.

## 6. Quotes, budgets and execution design

### 6.1 Quote types

Distinguish:
- **Indicative market data:** useful discovery information; not a guaranteed executable price.
- **CLOB depth/bounded-order preview:** intended quantity, current available depth, fees and price bounds; may fail/move before matching.
- **Provider Combo RFQ:** actual combined quote/expiry and provider-specific acceptance/last-look/fill conditions.

An executable RFQ is still not a confirmed fill. Refresh after auth/funding interruption, changed rules, changed selections, changed material fees or expiry. Separate last observed time from last changed market timestamp; a quiet unchanged book and a disconnected stale feed are not the same condition.

### 6.2 All-in budget

For the selected true-parlay model:

- The approved whole-position principal plus all trading fees must not exceed maximum debit `B`.
- Use the actual combined quote, precision, available size, fee rules and expiry—not three independent principal allocations.
- Net profit compares actual realized proceeds with actual cost basis/fees, not the deposit amount or multiplied marginal probabilities.
- Each group contribution is separately bounded and must create the approved claim/ownership record. The pool's combined stake, reserves, fees and refunds must reconcile to those commitments.
- Member payout or exit valuation must follow the approved claim rules and actual sale/redemption proceeds. No unilateral allocation by the admin is assumed.

The $54.82 independent-position comparison in the PRD is retained only to explain why the initial separate-order instructions did not describe a parlay. It is not a selected quote/execution algorithm.

### 6.3 Intent boundary

A financial intent must bind:
- Acting principal and owned account/wallet.
- Take and immutable revision; source receipt/revision where relevant.
- Financial model and each canonical contract/outcome/side.
- Current protocol/chain/verifying contract and the correct provider-specific IDs.
- Whole-position amount/quantity and total maximum debit, price/fee limits and expiry; separately approved contribution/claim permissions for a group pool.
- Valid builder attribution included before signing.
- Required proxy acknowledgments, eligibility/policy version and authorization evidence.
- Stable idempotency identity and provider submission/order hashes.

Use the tested SDK's typed signing/authentication workflow. Do not reimplement EIP-712 wrapping or interchange CTF token IDs, protocol position IDs and Combo IDs based on string similarity.

### 6.4 Independent basket coordinator — historical comparison, not selected

Do not implement this as the Supertake/parlay path or as a no-quote fallback. It illustrates why separate orders cannot satisfy the confirmed combined-instrument requirement.

1. Freeze the reviewed revision and reserve the permitted spend/units in a database transaction.
2. Obtain required signatures through the user-controlled signer; store only the appropriate protected artifacts/status references.
3. Persist per-leg submission identity and outbox work before a network result can be lost.
4. Submit permitted orders using the approved provider/account path. Choose FOK/FAK/limit behavior based on D05 and documented market support.
5. Inspect every result independently; a batch HTTP success does not mean all legs filled.
6. Track matched/settled/failed/unknown states and reconcile actual amounts.
7. Publish a truthful parent receipt reflecting every leg; release reservations only when safe.
8. Additional purchases or unwinds require the reviewed policy/consent; never represent them as a free rollback.

No database transaction can make separate external CLOB orders atomic. Per-order FOK does not solve group atomicity. Do not promise a method that the provider does not expose.

### 6.5 Combined path — selected for multi-leg bets

Use approved Combo request/accept/status flows, compatible underlying IDs and provider quote expiry. Solo uses the acting user's approved account/authority. The pooled group feature additionally requires §3.4's reviewed controller and contributor-claim architecture; neither the provider's ordinary personal-wallet example nor its omnibus/custodial example establishes that this design is supported.

No usable quote, maker decline, expiry and execution failure are explicit business states. Timeout requires status recovery, not assuming failure/retrying a new purchase. Early exit/redemption must follow the actual combined instrument's supported lifecycle rather than treating it as independently owned component tokens.

### 6.6 Submission security

The proposed `/api/execute-supertake` accepts only a validated, intent-bound operation. It is not a generic route that forwards arbitrary signed JSON, paths, calldata or headers.

Verify session, account ownership, intent/quote status, permissions, policy, signature/artifact correspondence and exact allowed provider action. Request-supplied countries, wallet addresses, builder codes and price fields are not trusted authority.

CLOB user account auth, builder attribution, Relayer/Gateway builder auth and wallet signatures are different layers. Keep provider secrets server-side with encryption/rotation/access auditing as appropriate. Do not expose user private keys or an unrestricted builder-signing oracle to the client/model.

## 7. Lifecycle state machines

### 7.1 Draft / quote / consent

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Interpreting
  Interpreting --> NeedsClarification
  Interpreting --> NeedsProxyApproval
  Interpreting --> Unavailable
  Interpreting --> Quoting
  NeedsClarification --> Draft
  NeedsProxyApproval --> Quoting
  Quoting --> Reviewable
  Quoting --> NoQuote
  Reviewable --> Expired
  Reviewable --> Draft: User edits
  Reviewable --> Authorized: Explicit confirmation
  Expired --> Quoting
  NoQuote --> Draft
  Authorized --> TradeIntent
```

Any material edit invalidates prior quote/consent. No arbitrary prompt text or resumed app session can advance directly from Draft to TradeIntent.

### 7.2 Trade intent, normalized across provider-specific states

```mermaid
stateDiagram-v2
  [*] --> Created
  Created --> Validated
  Validated --> AwaitingSignature
  AwaitingSignature --> Submitted
  AwaitingSignature --> Canceled
  Submitted --> Reconciling
  Submitted --> Failed: Definitive no-fill failure
  Reconciling --> Filled
  Reconciling --> PartiallyFilled
  Reconciling --> Failed
  Reconciling --> Unknown
  Unknown --> Reconciling: Recover provider state
```

Preserve raw provider statuses under normalized states. Submitted, accepted, matched and settled must not be conflated. A timeout remains Unknown/Reconciling until evidence supports a terminal result. Positions can subsequently be partially sold, sold, awaiting resolution, disputed, redeemable and redeemed.

### 7.3 Funding and payout

Model separately:
- Funding: quote → verification/payment required → provider submitted → processing/converting → target credit observed → confirmed, or failed/recovery required.
- Payout: quote → destination/verification ready → authorized → source transfer submitted → provider processing → paid, or failed/return/recovery required.

A canceled UI does not cancel an already submitted external transfer. Recovery states preserve provider IDs and display a support path rather than encouraging duplicate transfers.

### 7.4 Event identity and deduplication

Database transaction + outbox + provider event inbox, not an HTTP request chain alone. Use unique intent/leg IDs, provider order hashes, payment IDs, wallet/condition redemption IDs and webhook event IDs. Replayed events can update observations but cannot create duplicate economic effects or duplicate “you won” notifications.

## 8. Funding, redemption and withdrawal integration gates

### 8.1 Prove the complete asset route

Before accepting the first real deposit, document and test:
1. User/operator/payment jurisdiction and app/provider approval.
2. Supported fiat method, charge currency, fees, minimum and verification flow.
3. Exact delivered asset contract, chain and recipient ownership requirements.
4. Any bridge/conversion/address mapping and which component sponsors each transaction.
5. Correct pUSD/trading credit to the user's Deposit Wallet, not merely an embedded EOA balance.
6. Allowed approvals and venue readiness; no payment into a permanently untradeable account.
7. Reverse route from actual trading holdings to a provider-supported source asset/wallet and verified fiat destination.
8. Delays, failed conversions, unsupported-token prevention, minimum/dust handling, recovery and fee disclosures.

Neither “Polygon USDC” nor “Privy Crypto Orchestration” proves the entire route. The payout interface may need an attributed Privy wallet/entity rather than directly spending a separate trading smart wallet; verify exact source-wallet and conversion compatibility.

### 8.2 Gas sponsorship

Supported Relayer operations can be sponsored within account entitlements. Privy/bridge/orchestration operations outside that coverage may require app-paid gas/provider fees. Budget and monitor these costs; do not assume “gasless to the customer” means no company cost.

Inspect actual approval targets/allowance semantics of SDK helpers. If a helper grants broad allowances, record that risk and approved contract allowlist; do not claim it is a per-trade spending restriction. Plan recovery/revocation without requiring routine customers to buy POL manually.

### 8.3 Background authorization

- Routine orders: user-approved intent via embedded signer, or a separately authorized supported scoped trading session if approved.
- Auto-hedging: separately defined strategy/spend/expiry/revocation; enforce on the real authority path, not only UI sliders.
- Redemption: verify actual contract-call authority with only supported targets and owner-benefiting settlement. A CLOB session key is not assumed sufficient.
- Withdrawal/export/ownership change: separate stronger authorization; never delegated implicitly by “trade gaslessly.”

Session keys are currently beta and onboarding-dependent. Do not assume supported scopes include every desired spend cap, custom duration or redemption call. Test actual revocation and exposure. If offline redemption authority is unavailable, the user must authorize claiming; automatic redemption remains an unmet requirement until solved, not something to simulate.

## 9. Realtime, portfolio and live market architecture

- Share market subscriptions across active Rooms/positions through a supported ingestion service, rather than creating uncontrolled upstream connections for every tab.
- Keep public price data and private per-account order/fill data on distinct authorization paths.
- Recover missed sequences/reconnects with authoritative snapshots; record observed/changed timestamps and health.
- Recompute financial views from actual owned units, cost basis and supported sell-side depth/fees. An indicative mark is labeled, not passed off as guaranteed cash-out proceeds.
- Leaderboards aggregate only consented reconciled performance for the defined period. Denominator, realized versus unrealized components and fee basis are explicit; exclude funding cash flows.
- Verify a supported sports score/clock source separately from probabilities. Do not infer that a price move means a touchdown occurred.
- Private room delivery is membership-authorized. Presence is ephemeral; revoke membership promptly and test already-connected clients.
- Store message/card events durably before broadcast. User-generated messages cannot impersonate authoritative financial state.

## 10. Read-only Kalshi adapter

- Fixed, allowlisted public data endpoints only; no customer Kalshi accounts, orders or portfolio writes.
- Normalize `orderbook_fp.yes_dollars`/`no_dollars` price/quantity strings using exact units and the current supported schema.
- Reconstruct YES asks from NO bids and NO asks from YES bids, preserving depth and side.
- Match rules and outcome identity before price comparison; version and invalidate mappings when contracts/rules change.
- Compare the same payout size under explicit exchange/builder fee assumptions, available depth and synchronized fresh observations.
- A defensible comparison is `estimated cost_K(q) - estimated cost_P(q)` for equivalent payout quantity `q`, not a claim about true event probability.
- State what costs are included. Do not imply all-in savings if funding/withdrawal/other user costs were omitted or unknown.
- Suppress on incomplete depth/rules/fees/staleness; preserve timestamps and evidence used for each badge.
- Cache/poll at supported rates with backoff and legal/data-use approval. Reference-feed failure must not generate fabricated “edge.”

## 11. Proposed application API contracts

Names are planning contracts, not implemented endpoints:

| Operation | Authority / invariant |
|---|---|
| Interpret take / create revision | Authorized context only; returns structured draft, not executable permission |
| Get readiness / eligibility | Authoritative session/account policy; action-scoped status, not client-asserted country |
| Create quote | Canonical validated selection and budget; immutable snapshot with terms/expiry |
| Create trade intent | Owned account and reviewed quote/revision; stable idempotency identity |
| `POST /api/execute-supertake` | Exact validated authorized intent/artifacts; no arbitrary forwarding or region bypass |
| Tail / Fade draft | Source revision/status checked; new draft for acting user's own account |
| Read intent/order state | Owner or explicitly permitted redacted share view; authoritative reconciliation |
| Funding quote/start/status | Supported provider/destination/ownership; explicit charge consent and deduplication |
| Sale quote/execute/status | Available owned units, lot reservations, price limits and new authorization |
| Redemption authorization/status | Supported owner-benefiting call scope; no arbitrary calldata |
| Payout quote/authorize/status | Verified supported beneficiary, stronger auth and separately tracked transfer |
| Squad invite/join/messages | Membership/role/expiry controls, durable persistence and moderation |
| Fuel checkout/consume/refund | Approved fixed products/prices, explicit payer and separate credit ledger |
| Provider webhooks | Verified provider signature/event identity, bounded payload and inbox dedupe |
| Push registration/preferences | Authenticated owner/device, explicit permission and subscription lifecycle |

Apply request/body/identifier bounds, CSRF/origin controls, user and operation rate limits, schema validation, idempotency and meaningful recoverable error codes. No secrets or financial payloads in share URLs, client logs or service-worker caches.

## 12. Fuel and billing implementation boundaries

- Treat $4.99 purchases as their own approved payment product, not an onramp deposit into the betting wallet.
- Credit only from verified payment events; handle duplicate webhook, refund and chargeback consistently.
- Reserve action cost before model/tool work; consume/release once according to approved deliverable rules.
- Keep free/paid credit accounting, expiry and reversal auditable. Retrying a generation must not burn a second credit or create a second trade.
- Enforce per-request model/tool cost ceilings and capture actual direct cost; large Room context is not an unlimited token budget.
- Never bill the room owner simply because another member invoked the agent, unless a separate sponsored-credit feature is explicitly approved.
- Auto-hedging entitlement and actual wallet authority remain independent checks. Credit expiry cannot disable manual exit/withdrawal of existing funds.

## 13. Security, observability and operations

### Must exist before real-money release

- Verified token/session checks, ownership, RLS/private channel tests and permission refresh/revocation.
- Strict permitted origin/redirect/signing domains, XSS/content sanitization, appropriate CSP for actual embedded providers and controlled third-party resources.
- Secrets management, encryption/access restrictions, key rotation and no unrestricted remote-signing oracle.
- Policy-versioned eligibility and action-specific restrictions; no access bypass based on spoofed forwarded headers or backend location.
- Durable intent/event records, spend/unit reservation, reconciliation, webhook verification and replay protection.
- Separate emergency controls for new entries, automated strategies and provider operations; do not unnecessarily disable lawful existing-position access or recovery.
- Responsible-gaming controls and abuse/moderation enforcement across APIs, AI, Tail and alternate devices.
- Queue backlog/dead-letter alerts, relayer/payment/quote health, quota and sponsorship budgets.
- Audit trail for fee/config/permissions, support interventions, refunds and settlement corrections.
- Redacted structured logs and correlation IDs from take revision through quote, intent, provider event and notification.
- Tested backup/restore and financially reconstructable provider-event history; define approved retention/recovery objectives before production.
- Human support runbooks for stuck deposit, unknown order, partial basket, suspended market, disputed resolution, failed claim/payout, compromised account and wallet recovery.

Support tools can investigate and trigger reviewed recovery work; they cannot invent wallet credits or arbitrarily move customer funds. UI balances must not become a support-editable source of financial truth.

### Provider outage behavior

| Failure | Required behavior |
|---|---|
| AI unavailable | Preserve draft; explain inability; no credit burn for transport failure; never improvise a financial action |
| Catalog/book stale or suspended | Pause new quotes/entries as appropriate; display freshness; maintain accessible account/history |
| Kalshi unavailable | Remove reference badge; do not invent comparison |
| Relayer quota/outage | Queue only safe supported operations; report status; stop unready funding/setup; use documented recovery, not alternate-geo routing |
| Funding/payout delayed | Preserve provider operation ID, show pending/recovery, reconcile; no blind duplicate charge/transfer |
| Submission timeout | Mark unknown/reconciling, query by durable provider identity, do not create a new order blindly |
| Realtime disconnect | Reconnect/resnapshot; server financial tasks continue durably; no fake live indicators |
| Push unavailable | Persist in-app event; delivery failure cannot alter financial state |
| Builder configuration disabled | Diagnose entitlement/fee issue; no mutation of signed orders; maintain a supported lawful position-exit/recovery path |

## 14. Acceptance and verification matrix

| Test | Required evidence |
|---|---|
| Exact supplied game-script take | Correct game/stat/threshold/rules and total budget; no hidden proxy |
| Missing prop | Honest unavailable/proxy treatment and correct consent; no invented ID |
| Narrative contradiction | One useful clarification or labeled interpretations; no arbitrary under dressed as a shootout |
| Countertake semantics | Interceptions not equated with NO passing TDs; source revision and own funds preserved |
| Duplicate clicks/retries/events | One economic effect per authorized intent/operation |
| Wrong user/room/account | Rejected across API, RLS, Realtime and worker paths |
| Changed quote/fees/selection | Old consent/signature path invalidated or provider limits enforced without silent extra debit |
| Partial basket | Accurate fills, residues/reservations and safe next actions; no full-success receipt |
| Actual Combo | Approved non-custodial quote/accept/fill/expiry/no-quote/decline handling; no independent-order fallback |
| Tail/Fade after source exit/partial | Current source status shown and explicit policy applied |
| All-in arithmetic | Maximum debit including fees never exceeded; correct exact-unit rounding/minimums |
| Funding and exit | Real supported route, actual wallet credit, net costs and successful withdrawal plus failure recovery |
| Concurrent sells/overlapping takes | No oversold units or lost lot attribution |
| Resolution versus game final | No premature credit; disputed/unusual payouts handled correctly |
| Shared-condition redemption | One actual redemption attributed across takes without duplicate credit |
| Authorization expiry/revocation | No unauthorized later trade/redeem/transfer; real provider/signer enforcement demonstrated |
| Price badge | Rule-equivalent, same-side/payout-size, depth/fee-aware fresh comparison; off on uncertainty |
| PWA/Payments/Passkeys | Real supported iOS Safari/Home Screen and Android device tests, including redirects/resume/cancel |
| Offline/stale service worker | No cached financial authority or accidental queued order |
| Invite/OG privacy | No private chat/balance exposure; cached snapshot not advertised as live |
| Fuel purchase/generation/refund | Verified payment, exact ledger changes, no double charge, no impact on manual exits |
| Automation | Explicit approved strategy/spend/expiry/revocation bounds; no new authority merely from paid credits |
| Recovery/incident | Demonstrated account recovery, stuck-operation triage and provider/queue outage runbooks |

Existing read/share UI tests do not count as passing this matrix. Integration tests must use authorized provider environments/accounts; real financial acceptance requires separately approved small live tests after eligibility and security prerequisites.

## 15. Workstreams and sign-off

- **Product/design:** resolve decisions, define interaction and copy, approve wireflows and full release scope.
- **Financial integration/security:** prove user/operator/provider access, account ownership, money routes, limits, signatures and recovery.
- **Backend/realtime:** identity mapping, Postgres/RLS, Rooms, private events, durable operations and reconciliation.
- **AI/data:** canonical inventory, semantic matching, evaluations, reference comparisons, latency and cost.
- **Client/PWA:** reviewed flows, mobile reliability, provider redirects, sharing, notifications and accessibility.
- **Operations/compliance:** jurisdiction review, provider permissions, responsible-gaming controls, moderation, accounting, monitoring and support.

For every gate, record owner, evidence, unresolved risk and approval. Provider approvals, transactional tests, account creation, deployments and app implementation require separate authorization; this document does not perform or imply them.
