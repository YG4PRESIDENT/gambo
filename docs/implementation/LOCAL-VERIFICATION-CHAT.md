# Local visual verification and group-chat integration

Current continuation after `146258a`. The founder gives standing authorization for **all current/future LOCAL `gambo_local` migrations**, preserving immutable migration bytes and existing data. **Always leave the owned stack at http://localhost:8081, including /debug, running at the end of a turn.** Hosted/customer SQL, signup, billing, real money, store submission and public deployment remain separate.

## Click it in the browser

- **http://localhost:8081/debug** — dev header “Verify / Chat”, actual subsystem probes, latency, checked time and bounded sanitized last payload. Green LIVE means the particular read-only probe succeeded, not customer/trading permission. Missing provider evidence is unavailable, not fabricated green.
- All five one-click diagnostics run **in the browser** with actual chain-31337 practice signatures and actual local SQL. No customer/private EOA key enters Node. They show owned operation/account/virtual-ledger rows, identifiers, steps and per-asset invariant results. The server rereads and validates the scenario rather than trusting client-provided receipts or a “passed” flag.
- Tests cover exact AI/catalog interpretation → unsigned quote + public informational Kalshi probe; $10 virtual buy → position → independent sale → explicitly modeled unwrap boundary → signed virtual withdrawal; dropped acknowledgement with original-reference lock/read recovery; three independent browser signers co-drafting/Tailing/legwise Fading with personal stakes, marks and one-person exit; $4.99 virtual purchase → exactly +20 Fuel with balanced, once-only SQL postings.
- **Unwrap is not secretly executed.** The debug test discloses that no CollateralOfframp contract, actual USDC.e, bank payout, real funds or live order was used. Likewise a practice fixture is not assigned a fictitious Kalshi price, live Combo RFQ or paid DeepSeek response.

The separate `gambo_sandbox_ledger_entries` uses `gambo:sandbox:virtual-usd` and `gambo:sandbox:fuel`, never actual pUSD/USDC/Fuel assets. An immutable SQL trigger posts only committed original Sandbox receipts in the same transaction. Existing balances/history are not reset or replaced. Debug evidence is local-only and owner-authenticated; it never returns signing keys, signatures, JWTs, credentials or another account's raw balance.

## Chat simulator and cards

The `/debug` Chat Simulator and a **“💬 Preview Group Chat Bot”** drawer in Squad Rooms support three separately persisted iMessage/WhatsApp/Telegram preview threads. Type `@Gambo Lakers ML + LeBron 25+ pts for $20`: blue bubbles, animated typing, reaction, actual rendered card, deep room link and explicit personal Tail/Fade. The practice LeBron points fixture is labeled fictional, exact to 25+, and never enters live inventory. Ambiguous Bo Nix TDs still require passing/rushing clarification; unsupported clauses do not disappear.

Cards are immutable social snapshots, rendered as real **1200×630 SVG and PNG** at `/api/og/slip/<id>.svg` / `.png`, with escaped text, all selected legs, exact cent prices, stake/potential return and Rules differ. Practice payouts are labeled MODELED. Live unowned chat context promises no executable Combo payout. A room may acquire a newer co-draft revision; its actual creator lock/fresh personal review remains authoritative.

`?action=tail` / `?action=fade` opens context only. It does not join, lock, sign or buy. An explicit load preserves the recipient's personal stake and never copies the author's stake silently. Confirmation still uses the ordinary review/Lock In path. SQL-triggered opted-in own receipt cards reach the local transcript on buy/fade/early exit/settlement; other members' positions stay unchanged. Confetti animates locally for lock-in/positive settlement, never as proof of provider delivery.

## Actual Flow protocol, not guessed SDK behavior

`FlowMessagingAdapter` implements the REST protocol used by `@flow-engineer/messaging` without installing a second AI framework or running its init/signup CLI:

- `POST /api/messaging/flow-webhook` verifies **raw-byte** `Flow-Signature`: HMAC-SHA256 over `t.<unix>.<raw body>`, literal `whsec_...` key, ±300-second tolerance, constant-time comparison, bounded rotation signatures/body, and no Bearer/cookie bypass. Semantic `app:event` identity dedupes replay; different original message content conflicts. Non-message/media events are not interpreted as takes.
- A durable inbox acknowledges quickly; a bounded worker parses take context with the existing catalog/Co-Pilot. Paid model slots require their existing independent approvals/quota **and** explicit `FLOW_MESSAGING_AI_ENABLED`. No tools/signatures/trading authority come from a message.
- A chat sender is **not assumed to be a verified Privy owner**. The bot creates an immutable contextual proposal; an actual authenticated member explicitly claims/joins its Squad through `/api/v1/messaging/claim`, opting only their own public receipt cards into the linked conversation. Unverified phone/contact identities cannot overwrite an owned or locked draft. A new message creates new proposal context rather than silently modifying another author's picks.
- Exact `/v0/conversations/<conv>/basic|reaction|typing|effect` requests, server-only Bearer key, stable bounded `Idempotency-Key`, redirects forbidden, sole claimed POST, no automatic unknown-send retry. Accepted HTTP, actual provider sent/delivered/read events, failed and unknown stay distinct.
- Receipt announcements originate from canonical protected live room events, require per-member own-receipt opt-in, and fan out idempotently to every explicitly linked conversation. They expose public context, not private keys/wallet/signing identities. Sandbox announcements use a separate local SQL trigger and **never** flush to a phone later when a key appears.
- Missing key → durable **local transcript**, not claimed delivery. Keys alone do not enable sends: `FLOW_MESSAGING_SEND_ENABLED` is false by default. External card delivery also needs the actual configured public HTTPS origin. No Flow key/project/sender/plan was created, no real group was contacted and no provider terms/billing were accepted.

### Important provider limitations

The current actual Flow OpenAPI documents **real group chats only on dedicated iMessage lines**. WhatsApp/Telegram direct-chat REST adapters exist, but their group chat behavior here is a **local simulator**, not promised provider support. Flow also explicitly refuses **typing/tapbacks/read receipts in iMessage groups** (`group_unsupported`): live outbox records those unsupported rather than blindly POSTing or claiming they worked. Confetti is an iMessage effect only; WhatsApp/Telegram receive basic receipt text instead. Device/network effect rendering is not guaranteed.

Read-only sources: https://flow.engineer/imessage-agents · https://api.flow.engineer/llms.txt · https://api.flow.engineer/openapi.yaml (contract version 2026-11-01) · https://api.flow.engineer/docs/quickstart.md. No external CLI/setup script or key-creation endpoint was executed.

## Local stack, SQL and verification

- Original migrations 1–24 retain their hashes. **25–26** add private social inbox/outbox/context, delivery capabilities and own-receipt consent. All **26** are applied/verified on actual local PostgreSQL; separate `tools/sandbox-debug-schema.sql` adds only local virtual ledger/receipt-preview behavior.
- `npm run solo:migrate` verifies the current supervisor PID/command/cwd, exact owned Postgres data directory and `gambo_local`, applies only new immutable migrations and reloads PostgREST without stopping the app. It cannot target a hosted database.
- The supervisor sanitizes Metro to public-only configuration and honors process-only dotenv isolation. It runs the API, bounded money-recovery worker and local-only social transcript delivery; no paid model or real send is enabled by local Sandbox mode.
- Local verification: **180/180 checks**, backend/native/web types, lint, Expo peer check, all-platform JS/Hermes exports and **44/44 browser journeys** (18 Sandbox including the new dashboard/chat journeys, 12 ordinary Expo, 14 legacy). PNG tests inspect actual signature/IHDR/dimensions; tests assert no real financial POSTs from chat/debug. Fresh source CI/native receipts are recorded separately once complete.
- No hosted/customer migration, public deployment, paid model, real charge/deposit/wager/unwrap, real phone message, store submission or main promotion is claimed.
