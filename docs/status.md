# Gambo — current status and next steps

> **Historical local-work snapshot; not an approved plan.** Implementation is paused. The founder requested a full PRD, not this earlier preview-first roadmap. See the [master PRD](PRD.md) for current requirements, actual gaps, proposed delivery gates and open decisions. Existing code remains unapproved scratchwork.

Updated: 2026-10-23.

## Bottom line

A fresh local mobile-web repository exists, and the first opinion → exact selections → share interaction works. This is not yet an operational real-money product, an authenticated social network, or a deployed public service.

Local preview: **http://127.0.0.1:3010**. Production server started during verification. If it is stopped, run `npm start` after `npm run build`, or use `npm run dev` for development. A localhost link is only accessible on this machine; public friend testing needs a deployment.

Repository: `/Users/yahirgonzalez/Projects/gambo`. Git initialized; no commit, GitHub publication or deployment has been performed.

## Verified now

- Production build and TypeScript checks pass.
- ESLint passes.
- 16 unit/API safety tests pass.
- 14 desktop/mobile Chromium browser tests pass against the production build, including saved-take persistence after reload.
- Real public market feed returned 16 upcoming supported games across the configured leagues, with no unavailable leagues at verification time.
- Live desktop/mobile pages load without browser exceptions; checked mobile viewport has no horizontal overflow.
- A real shared-opinion page opens, and its Open Graph image endpoint returns HTTP 200 with image/png.

Browser tests use explicit test fixtures for determinism. The separate live-feed/browser smoke check uses the actual provider. No fixtures are used as a production fallback. Safari/iOS, payment providers, wallets and financial execution have not been verified.

## Built

- Editorial sports-club visual direction and responsive mobile-web layout.
- Take composer; deterministic team-word search, not AI interpretation.
- Live pregame match-winner board, league filters, settlement-rule inspection.
- Desktop slip and mobile review sheet, strict preview amounts, one side per game and up to three games.
- Explicit all-picks-must-win explanation for multi-pick opinions; no fabricated Combo payout.
- Public unsigned opinion links, canonical market re-resolution and blocked remixing when original picks cannot be refreshed.
- Device-local saved takes, clipboard/native share support, custom link-preview images.
- Stale/outage/invalid-link states; hard-disabled execution endpoint.

## Not built

Accounts, Apple/passkey authentication, wallets, funding, fiat withdrawals, authenticated persistent takes, squads/chat, AI contract resolution, executable quotes, orders, filled-position receipts, real Combo trading and financial reconciliation.

## Stack decisions

**Selected for the current app:** Next.js 16, React 19, TypeScript, explicit CSS design tokens, Motion, Zod, Lucide; unit tests and Playwright.

**Proposed, not yet integrated or approved:** Privy for authentication/user-controlled wallets; Postgres for accounts, squads and operation records; official unified Polymarket SDK and approved Combo integration; one supported fiat deposit and withdrawal provider route; durable reconciliation worker.

Do not consider these financial providers locked in until the complete eligible-user money loop is proven.

## The next milestones

### 1. Make the core experience excellent

Review this first build on an actual phone. Shorten the path from an opinion to the exact selection. Give the recipient experience equal attention. Make the distinction between an unbacked take and a funded bet unmistakable.

Deploy an explicitly labeled private preview, then test writing → selecting → sharing → opening with a few adults. Do not collect deposits for this test.

The first design is a direction, not a final approved brand or UX.

### 2. Validate the financial path in parallel

Choose specifically supported launch jurisdictions and confirm operator, venue and payment-provider eligibility. Obtain required builder access; investigate Combo onboarding and actual supported sports/props. Confirm a withdrawal route before accepting deposits.

Catalog access currently works. Public order-book reads returned a restriction error from this development connection. This is a real integration constraint to resolve through a supported, authorized route—not by routing excluded users around restrictions.

### 3. Prove a small, complete live-money loop

For one eligible tester and one sport: authenticate → fund → buy one supported outcome → reconcile → sell → withdraw. Show total costs before confirmation and test failures, retries, unknown states and account recovery.

This is the first financial milestone. A successful deposit or order signature alone is not success.

### 4. Add persistent social and financial context

Authenticated accounts, saved takes across devices, invite-only squads and a small take/reply feed. Distinguish verified filled-position cards from unbacked opinions. Use existing group chats for distribution; avoid a full chat-platform build before the basic loop is proven.

### 5. Deliver actual multi-pick Supertakes

Integrate approved executable Combo quotes for compatible markets. All legs must win under the venue rules. Show stake, full fees, payout, expiry and failure outcomes. A friend's Tail action requires a fresh quote and their own authorization. Never substitute independent orders for one combined bet.

## Definition of the product

**Your opinion, turned into a clear bet you can share with your people.**

A take is the social object; its financial position is separate. The eventual goal remains a polished real-money experience for eligible users—not stopping at a take-sharing demo. Eligibility, provider access, recoverability and reliable execution are launch gates, not cosmetic settings.
