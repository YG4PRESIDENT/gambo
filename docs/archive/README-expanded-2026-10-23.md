# Gambo

> **Start with the visuals:** [Complete product suite — nine diagrams](docs/diagrams/gambo-product-suite.html).
>
> **Planning source of truth:** [Master PRD](docs/PRD.md) · [Technical plan](docs/TECHNICAL-PLAN.md) · [Provider evidence/corrections](docs/PROVIDER-AUDIT.md).
>
> Implementation is paused pending founder review. Existing app code and the local-run material below are unapproved scratchwork, not the agreed product scope, architecture or launch plan.

**Good takes. Great company.** A sports group chat with a great betting slip—not a sportsbook with chat bolted on.

Fresh mobile-web foundation. This version connects to public live Polymarket markets and makes shareable **opinions**. It does not connect a wallet, collect deposits, or execute trades. Nothing in the interface is a trade receipt.

**Current planning/status:** [PRD](docs/PRD.md), especially the current-state and decision sections. The [earlier local status note](docs/status.md) is historical, not an approved roadmap.

## Run

Node 24 LTS recommended (`.nvmrc`); Node >=24 required.

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:3010**. No credentials are needed for this slice. To view on a phone on your local network, run `npx next dev --hostname 0.0.0.0 --port 3010` and visit your computer's LAN address. This is not a production deployment.

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm start
```

## What works

- Responsive opinion composer, live pregame NFL/NBA/Premier League board, league filters and team search.
- Canonical match-winner picks, including soccer draws, and full provider settlement rules.
- One side per game; up to three games in one take. Multi-pick takes explicitly say **all picks must win**.
- Single-pick indicative returns only when a fresh public order-book snapshot is accessible. Integer arithmetic walks ask-side depth; fees are excluded. No midpoint-derived or multiplied parlay payouts.
- Public, versioned opinion links under `/take/[code]`; recipients re-resolve IDs against current markets. Unavailable picks block remixing rather than silently disappearing.
- Custom Open Graph images for shared links.
- Your takes saved on this device, native sharing where supported, clipboard sharing elsewhere.
- Real outage, stale-data, malformed-link, unavailable-quote, and expired-pick states. No production fixture fallback.
- Keyboard-operable native dialogs, focus handling, reduced-motion preferences, locally hosted open-source fonts.

**Search is currently deterministic team-word matching, not an LLM.** It does not invent player props, auto-select an outcome, or interpret an opinion as authorization to spend.

## What deliberately does not work yet

- Auth, squads/group chat, multi-device persistence.
- Apple Pay, wallet creation, stablecoin routing, withdrawals.
- Single-market execution or Combo quotes/execution.
- Automated copying or background financial actions.

`POST /api/execute` always returns **409 LIVE_TRADING_NOT_CONNECTED**. There is no flag that silently enables real money, no geography override, and no signed-order forwarding endpoint.

Catalog data comes from Gamma. Public CLOB order-book reads may fail or be restricted from the development connection; the app then shows **no return estimate**, not a made-up quote. API availability is not proof of user/operator eligibility.

## Stack

- Next.js 16 App Router, React 19, TypeScript.
- Hand-authored CSS tokens and local DM Sans / Barlow Condensed fonts for an editorial sports-club identity.
- Motion, Lucide icons, Zod validation.
- Server-owned public market adapter. No browser-provided token IDs or prices are trusted.
- Node's test runner via `tsx`; Playwright on desktop/mobile Chromium.

No database is needed for this first public-opinion-link slice. Proposed next layers are **Privy for eligible user auth/wallets**, **Postgres for squads and financial operation records**, and the **official unified Polymarket SDK for supported, authorized execution**. These are proposed integrations, not installed/working functionality.

## Important boundaries

- Public take links encode the opinion, outcome references, and preview amount. They are public, editable, and unsigned—not proof of identity, a locked price, or a filled bet. Never share private information in one.
- Local saves are not accounts and are not backed up. Other tabs on the same origin can read them.
- Current links can carry three-pick opinions even though real Combo execution is disconnected. They must not be advertised as placeable bets.
- Market percentages are indicative market-implied chances, not guarantees or executable quotes.
- Prices, selected outcomes, and settlement rules must be confirmed again before any future financial action.
- Trade eligibility must cover the actual user, operator, age, residency/location and provider rules. Hosting region does not confer eligibility. US/restricted users will not be routed around restrictions.
- No payment processing, analytics, custodial ledger or real-money functionality is provided by this repo today.

## Before connecting real money

See [the product brief](docs/product.md) and [implementation decisions](docs/architecture.md). The first live milestone is one eligible user completing a supported deposit → single purchase → sale → withdrawal. Approved Combo access follows; combinations must never silently become independent bets.

Do not commit provider secrets. Add them only to your own local environment/deployment secret store when a supported integration is selected.

## Sources checked 2026-10-22

- [Polymarket SDK](https://docs.polymarket.com/getting-started/typescript)
- [Geographic restrictions](https://docs.polymarket.com/api-reference/geoblock) and [terms](https://polymarket.com/tos)
- [Combo builder integration](https://docs.polymarket.com/trading/combos/builders)
- [Privy funding modal](https://docs.privy.io/wallets/funding/use-deposit-funds)
- [Polymarket deposits / pUSD](https://docs.polymarket.com/trading/bridge/deposit)
- [Privy fiat payout prerequisites](https://docs.privy.io/financial-flows/transfers/fiat-payouts/setup)
