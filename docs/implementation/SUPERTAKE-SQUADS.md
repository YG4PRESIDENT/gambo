# Supertake polish + local multiplayer Squad Rooms

> Historical checkpoint `51892f6`. Later [guarded live-adapter preparation](LIVE-ADAPTERS.md) adds explicit execution realms, provider adapters, live Fuel infrastructure and 20-credit new packs. This document records that earlier 10-credit/local-only checkpoint; its financial acceptance boundaries remain in force.

Continues `7da1e86` on `feat/solo-recovery`. This checkpoint makes the requested consumer and multiplayer loop testable at **http://localhost:8081**. It is **not launch-ready real-money Solo/Squads, a connected paid LLM, or accepted Fuel billing**.

## Consumer layout / co-pilot

- Conversational take stream, quick TNF/favorite-fade/three-leg prompts, exact-match response cards and the market matrix replace the numbered two-box form.
- One persistent bottom Slip Drawer works across Expo routes, collapses/expands, retains exact six-decimal stakes and exposes price/payout, probability, fee details, stake chips, sharing and explicit Lock In. Navigation does not leave a large expanded drawer obscuring another screen.
- The local catalog co-pilot matches existing terms, preserves explicit budgets and asks about ambiguities. “Bo Nix 2+ TDs” requires passing-TD clarification; opponent team total is not game total. Different-market alternatives are labeled, separately accepted and cannot clear unresolved statistic questions. No unsupported deeper-liquidity claim is invented. Additional requested clauses are not silently dropped.
- The co-pilot uses deterministic catalog logic, not a configured paid language model. Its UI labels the local catalog engine. Prompts do not create spending authority or promise a safe winning parlay.
- Basket presets are probability-weighted **Safe Floor**, **Equal Split** and **Max Heater** allocations. Safe Floor favors higher implied probabilities, not guaranteed returns. Largest-remainder accounting preserves every stake/fee unit. All-hit potential return is labeled separately from independent leg settlement. Equal Split needs no guessed prices. Cold restore preserves exact basis-point weights but requires explicit nonfinancial re-review; it never restores purchase consent.
- Sandbox Baskets create separate owned child positions. Each child can close or settle without closing its siblings. They are not synthetic Combos or pooled assets.

## Kalshi Sharp Edge reference

The read-only client accesses the official public v2 service at `api.elections.kalshi.com/trade-api/v2`. Bounded responses, timeouts, fixed origins, strict ticker validation and caching apply; no Kalshi trading/authentication endpoint is used.

`orderbook_fp.yes_dollars` / `no_dollars` are parsed as **fixed-point dollar strings**, never float/integer cents. YES ask is `1 - highest NO bid`; NO ask is `1 - highest YES bid`. Empty books, invalid quantities and missing evidence do not become zero fees/prices.

A live badge requires a reviewed cross-venue pair binding exact fixture, statistic, threshold, period/outcome and settlement rules, including tie/overtime/postponement treatment. Both rule fingerprints and a fresh book are rechecked. **The current reviewed-pair registry is empty.** Public NFL inventory connectivity is wired, but similar team names do not establish same-settlement coverage.

- `/api/v1/reference` exposes public feed status.
- Its owner-authenticated `quoteId` read uses stored Single/Basket execution evidence for the actual effective execution price. It never changes the signed quote or blocks it on background reference I/O. Expired terms are rejected. A Combo is not compared to multiplied marginal Kalshi quotes.
- Sandbox uses deterministic reference spreads when no reviewed live counterpart exists. Badges explicitly say **Simulated Sharp Edge · model reference**, not “vs. Kalshi.” Slip advantage is a gross legwise/model comparison, excludes reference fees/depth, and is not guaranteed execution savings or a Kalshi Combo payout.

References inspected: Kalshi `getting_started/orderbook_responses.md`, `fixed_point_migration.md`, `api-reference/market/get-market-orderbook.md`; public sports-market metadata was read without credentials.

## Squad Rooms

Route: **`/squad/[roomId]`**. The implemented financial multiplayer loop is isolated to the existing **local Sandbox realm**, using actual local PostgreSQL, HTTP/SSE and personal sandbox-domain EIP-712 signatures. It does not introduce group custody or bypass the unfinished live-provider stack.

### Durable co-draft

`gambo_sandbox_rooms`, `gambo_sandbox_room_members` and `gambo_sandbox_room_events` are service-only, RLS-protected local tables. No live financial migration or hosted target was changed. Invitations are unlisted high-entropy room links; explicitly creating/sharing a room publishes its pick context. Personal take text, wallet/EOA, credentials and balance are omitted from public room DTOs/previews.

- Authenticated creator publishes exact picks/mode. Other members explicitly join with display names; link opening neither joins nor trades.
- Members add/toggle **their own** picks. They cannot veto/overwrite someone else’s pick. Every edit increments revision with optimistic CAS; stale concurrent edits fail rather than overwrite.
- Only the creator locks the current revision. That lock is not anyone’s financial authorization. Current UI does not silently reopen locked rounds.
- Each member explicitly loads that revision, chooses a personal stake and independently signs fresh terms. The signed quote includes room/revision/stance/source-receipt identity. Client references persist before signing; uncertain outcomes cannot be automatically replaced.
- SQL checks membership, exact locked revision, legs/mode/weights and original quote **inside the personal debit transaction**. Room → personal-account lock order avoids a revision/funds TOCTOU and lock-order inversion. One member purchase per locked round prevents duplicate room exposure; original receipts remain idempotent.

### Receipts / Tail / Fade

Only committed personal operations publish trade receipt events, in the same SQL transaction as the debit. The browser cannot post an invented fill card. Receipt cards show actual virtual stake and **potential** payout, not a claim that an unsettled bet has won.

**Tail** copies exact sides; **Fade** resolves the opposite outcome of every exact binary leg. Both load a fresh personal slip, not the original quote/signature. Fade is explicitly **legwise opposition, not the whole-Combo complement**: mixed outcomes may lose both all-must-hit Combos. Unsupported/stale terms are rejected. Source receipt provenance must belong to the same locked room revision.

Web uses bounded authenticated **SSE**, reading durable PostgreSQL versions/events, with no bearer token in URLs. Disconnect/read reconnect never submits an order. Native uses the same DTO/API with bounded focused-screen polling; no unverified native EventSource dependency is assumed. Recent stream is capped at 100 events, room size at 24.

The pinned Sweat Header shows active riding/fading positions, per-member model P&L and individual exits. Marks move on 15-second **sandbox model** ticks; they are not venue marks or credited funds. Cash-out prepares and signs the member’s own exact model exit. Basket exits remain per owned child. Selling one member’s position updates their receipt/status only; friends’ balances and positions remain untouched. Room reads/marks do not need fresh OPEN inventory, and personal exits do not inherit a current-room-revision restriction.

### Sharing

The Node `/squad/[roomId]` share bridge serves SSR Open Graph metadata and a generated 1200×630 PNG with published picks, captured reference multiplier and member count, then opens the Expo route for browser users. No signature, stake authority or wallet address appears in the preview. Link IDs are validated; redirect target is fixed to the owned local client.

These are **local loopback URLs**. A verified publicly reachable domain, mobile associations and an actual iMessage/device acceptance test are still required before promising off-device rich previews. Next is the HTTP/share adapter, not a WebView replacement for Expo.

## Fuel + founder fee telemetry

- New practice accounts start with **5 Fuel**; a Deep Edge Scan or read-only Auto-Hedge Calculator consumes 1. No analysis authorizes or places a hedge/order.
- Fuel actions use durable account CAS and idempotent IDs/input fingerprints. Duplicate delivery returns the original action, not another debit. Client pending analysis references persist; refresh recovers recorded results without spending another unit. Fuel history is visible in its modal.
- The requested **$4.99 Top Up Fuel** opens a separate exact review for 10 credits and a separately signed `fuel_topup` purpose. It debits only virtual Sandbox dollars. Adding practice funds is a separate action; its callback never purchases Fuel or a wager.
- Real iOS/Android store billing or approved web compute-credit checkout is **not configured**. Wagering deposit hooks are not silently repurposed as a compliant native digital-goods checkout.
- The Founder pill is local/dev only and reports exact **virtual-dollar** builder fees from durable operation receipts (bounded to 200 known receipts), with per-trade fee inspection. It does **not** claim captured/claimable USDC.
- Real existing Single/Combo/Basket quote and order adapters retain the registered **bytes32 Builder Code** and endpoint-specific `POLY_BUILDER_*` authentication. The pinned SDK does not accept a guessed 20-byte Builder EOA as that code. No accepted live fee receipt exists here; real revenue/recipient/account setup is still unverified.

## Verification / remaining work

Source/SDK/cryptographic/PostgreSQL suite: **154 passing checks**. Browser coverage includes the exact requested flows on desktop and mobile web: co-pilot → labeled reference edge → Basket weighting → explicit purchase, and three separate authenticated browser contexts co-drafting → A buys → B Tails → C Fades → A exits independently. It also checks moving model P&L, actual SSR OG metadata, Fuel duplicate-delivery handling/top-up, and the earlier lost-ack/balance/withdrawal journeys.

Final verification records: **14 Sandbox + 12 non-sandbox Expo + 14 legacy browser journeys**, backend/native/web types, lint, production Next build, all-platform JS/Hermes exports, Expo peer compatibility and audit. Fresh audit has **7 low / 0 moderate-high-critical** entries from one new Expo/deepmerge advisory; no upstream patch is available and no forced Expo downgrade/suppression was applied. [Security triage](../review/SECURITY-TRIAGE.md). These are not current native binaries, physical signing, actual Kalshi same-terms coverage, paid model/billing acceptance, hosted scheduling, or live financial launch acceptance.

Live wallet setup/issuer ingestion, complete funding/accounting/off-ramp, genuine cross-venue pair review, a task-evaluated model, native billing/physical devices, verified sharing domain and live permission/receipt acceptance remain separate work. No vendor agreement, charge, public deployment, hosted SQL, actual financial order/unwrap/withdrawal or main promotion occurred.
