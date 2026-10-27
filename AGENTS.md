<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Gambo working rules

- Product authority: `docs/PRD.md`; executable work queue: `docs/WORK-LOOP.md`. Solo first; Expo native/web is the primary client. Messages share context, never spending authority. No pooled funds.
- Architecture locked by founder: **Option A — Expo → full Node API + durable Node worker → managed Postgres**. Retain Privy, PostgreSQL row-locking and actual deposit/money-out rails. Do not reopen Cloudflare/edge evaluation or substitute Better Auth, D1 or subscription checkout without a new explicit decision. Guest take entry, interpretation and persistent-slip customization precede login; owned Save/Lock In gates identity, with funding only when needed and explicitly requested. Build order: Node money-out → purchase → uncertainty; platform hooks; security remediation/connected E2E.
- Commit reviewed connected checkpoints and push only to the verified private `YG4PRESIDENT/gambo` origin. Preserve unrelated user work; never force-push or commit secrets/generated binaries. Check local/remote HEAD before reporting successful backup.
- Keep checks proportional to changed money/ownership/semantic invariants and user journeys. Do not substitute scaffolding, test counts or fake provider responses for working integration.
- No account agreements, purchases, billing changes, public deployments, remote migrations, store submissions or live-money actions without separate explicit approval. Keep unsupported financial/AI actions disabled and unknown submissions non-retryable.
- V1 excludes custom backend ACH/card payouts. Do not mislabel owner-EOA pUSD transfer as arbitrary-address/USDC withdrawal or a working hosted off-ramp. Env jurisdiction lists only narrow separately verified permission; the pinned global venue is not a US integration, and no foreign proxy/header/flag may turn TX/OR/CA/FL into approved global-route customers. Node financial foundations: `docs/implementation/SLICE-2-NODE.md`; current client/local-stack scope and remaining blockers: `docs/implementation/SLICE-3-CLIENT.md`.
- Credentials belong in ignored local/server configuration, never chat or Expo-public secrets. See `docs/setup/FOUNDER-NEXT.md` for the immediate owner setup; account creation does not prove provider/legal/store approval.
