# Architecture decisions

> **Superseded, unapproved assistant notes.** These are not accepted architecture decisions. Read the [master PRD](PRD.md), [target technical plan](TECHNICAL-PLAN.md) and [provider audit](PROVIDER-AUDIT.md). No existing code/vendor choice is approved merely because it appears below.

## 1. Mobile web first

Next.js App Router + TypeScript. One codebase for link-first UI, server-owned market APIs and future authenticated backend routes. Native apps can follow actual demand; the React funding integration is not assumed to have identical native-provider support.

CSS is deliberately small, explicit and tokenized rather than a component-library theme. Local variable DM Sans and condensed Barlow keep typography consistent without third-party font requests. Motion respects reduced-motion preferences. Native dialogs provide focus trapping and Escape handling.

## 2. A take is not an order

`SharedTake` contains only version, opinion text, canonical outcome references and preview stake. It contains no price, wallet, secret, signed order, deposit status, author verification or execution claim.

The URL is a bounded, validated, public, unsigned document. A recipient re-fetches canonical market data. If even one original selection is unavailable, the app blocks remixing instead of silently producing a different take.

Local saves are an optional device convenience. Real authenticated squad membership and publication will require a database and access control; we do not fake them with sample users.

## 3. Read adapter now; separate execution adapter later

Current fixed upstreams:

- Gamma `/sports`: derive the active league series rather than assuming permanent season IDs.
- Gamma `/events`: active, future, open, accepting-orders match-winner markets.
- Gamma `/events/{id}`: re-resolve a shared selection.
- Public CLOB `/book`: an optional single-outcome depth preview.

The server accepts IDs, never arbitrary upstream URLs. Request bodies and identifiers are bounded. Browser-provided token IDs and prices are rejected. No configured region is used to change apparent user eligibility.

Catalog snapshots are cached for 30 seconds. The browser polls every 45 seconds and disables new selections if data is older than 90 seconds. Errors never replace real markets with fixtures. Tests intercept client requests; their fixtures are not imported into production.

The public CLOB may be unavailable/restricted from the development connection. There is deliberately no proxy-region workaround. We show no return estimate in that case.

An estimate is a fresh ask-side depth snapshot using integer micro-units, excluding fees, not a firm executable quote. Minimum size/depth and timestamp are checked. Multi-outcome take prices are never derived by multiplying marginal odds.

## 4. Proposed real-money stack, subject to acceptance

- **Privy:** user-controlled embedded signer, authentication, passkeys/MFA, export/recovery. ShowWalletUIs suppression is not an authorization policy.
- **Polymarket unified SDK:** correct Deposit Wallet/signature mode, authenticated order actions, provider state and reconciliation. Keep builder secrets server-side. Don't copy legacy Safe examples as current protocol guidance.
- **Approved Combo Builder Gateway:** canonical compatible leg position IDs, executable RFQ, expiry, total-budget quote, acceptance and final status. Onboarding is a gate, not a self-serve assumption.
- **One verified fiat route:** supported onramp asset → supported conversion/bridge → correct Deposit Wallet pUSD. Track actual arrival. Verify provider acceptance, fees and minimums. Sponsorship covers only supported operations, not universal free funding.
- **One verified withdrawal route:** wallet entity verification/provider setup, supported source token and external bank, asynchronous payout status.
- **Postgres:** users, linked identities, accounts, squads, memberships, takes, immutable intent snapshots, orders, fills, provider events and withdrawal operations. Display reconciled provider/wallet funds, not an invented internal cash balance.
- **Durable worker:** pending deposits, submitted orders, settlement, redemptions, withdrawals and event reconciliation. Not solely request-bound serverless tasks.

Do not install/configure money-moving providers until the eligible launch route is established. The current repository intentionally contains none of their credentials or money-moving code.

## 5. Future order safety contract

Every action must bind user, wallet, canonical market/version, selected outcome, side, maximum total debit **including all fees**, quote/order identity, expiry, builder attribution and applicable execution limits.

- Explicit confirmation and scoped authorization; least privilege for delegated/background tasks.
- Idempotent trade intent and order-hash reconciliation. A request timeout must not trigger a blind duplicate purchase.
- One combination is one actual venue-supported combined instrument. Per-order FOK does not imply an atomic multi-order basket.
- Accepted/submitted is not filled; filled is not necessarily settled.
- Retry only operations known to be safe to retry. Preserve unknown outcome states for reconciliation.
- Validate actual end-user/operator eligibility server-side, using trusted location inputs and required identity/provider checks. Never mistake a backend-IP geoblock check for an end-user eligibility decision.
- No API proxy that accepts arbitrary caller paths, calldata, signed orders or recipient addresses.
- Keep arbitrary withdrawal/recovery/export actions behind stronger authentication. Finite spend/approval scopes where supported.
- Signed webhooks, replay protection, redacted logs, secret rotation, audit trails, provider rate limits and abuse controls before public money movement.

## 6. Production gaps

This is a working read/share foundation, not a production real-money launch. Still needed: authenticated persistence, abuse/rate limiting for public APIs, wallet lifecycle/security review, real integration tests with eligible accounts, compliance/provider approvals, responsible-gaming controls, moderation, monitoring, operational support, payment/withdrawal failure recovery and a legal review of the chosen jurisdictions and operating model.

No environment variable can enable live trading in this build. `/api/execute` returns 409 until a separately reviewed adapter and its eligibility/security gates exist.
