# Gambo — build checklist

**Proposed sequence, based on [the core PRD](PRD.md).** Groups remain included. Building them second does not automatically mean launching without them; the founder decides whether public launch follows Phase 1 or Phase 2. This checklist is not approval to deploy or move money.

## 0. Now: verify the foundation

- [ ] Founder: choose the first customer country and intended operator/entity; identify initial sports/market coverage to verify. No unapproved hard limits on bet types or leg counts.
- [ ] Engineering/provider: confirm actual account eligibility, current SDK paths, market inventory and access to real combined-parlay quotes/execution. Report missing capabilities rather than substitute independent leg purchases.
- [ ] Engineering/provider: verify the complete personal-account funding → trade → proceeds → withdrawal route, including actual assets, addresses, costs and required verification. Any live-money test needs explicit approval of the account, action and amount.
- [ ] In parallel, assess provider/legal acceptance and a protected ownership/control mechanism for pooled group funds. Personal wallets alone are not proof. Record blockers before promising the feature.

**Exit:** a concrete supported solo route with documented evidence, required access and remaining blockers. Solo integration is gated on its own route; group production is gated separately. Do not reopen settled product questions merely because an integration is difficult.

## 1. Build the complete solo product

- [ ] Align the existing repo with the approved core; retain useful code without inheriting the unapproved preview's design or limitations.
- [ ] Build Create + persistent slip, My Bets and Account for mobile web.
- [ ] Integrate sign-in, user-controlled wallet/account setup, recovery and correct-account funding.
- [ ] Connect real market discovery, manual picks and AI interpretation; ask focused clarifications and preserve the user's intended statistic/outcome.
- [ ] Implement actual single-bet and combined-parlay quotes, fees, budget bounds, expiry and exact user confirmation.
- [ ] Implement durable placement, truthful receipts, status reconciliation and duplicate-safe retries. No filled-state claims from submission alone.
- [ ] Implement active/settled bets, available cash-out, actual resolution/claiming and supported withdrawal.
- [ ] Add contextual Messages share links; opening a link never spends money. Sharing remains separate from pooled betting.
- [ ] Test the full journey on mobile, including interrupted login/funding, changed quotes, failed/unknown orders, account authorization and withdrawal failures. Complete security/readiness checks before any real-user release.

**Done:** an eligible user can make a single bet or real parlay, fund/place it, manage the actual position and obtain available proceeds through a supported withdrawal route. Not merely a read/share demo.

## 2. Add optional pooled group parlays

- [ ] Agree contribution/ownership/payout rules, final-quote permissions, cutoffs, failed-pool refunds and cash-out authority. Own-share cash-out is still a proposal to validate, not approved functionality.
- [ ] Prove the permitted pool/controller, protected contributor claims and venue execution/distribution route before collecting group money. Do not put the pool under unrestricted admin ownership.
- [ ] Add Build with Friends, invites and a shared draft/status page.
- [ ] Let each member control their own pick and authorize a bounded contribution; AI clarifies with that pick's owner. No unanimous pick veto.
- [ ] Let the creator/admin finalize and submit one real combined parlay using only the authorized contributions and permissions.
- [ ] Implement contribution failure/refunds, shared position tracking, approved exits and distributions, with per-member receipts and reconciliation.
- [ ] Test multiple real accounts, admin absence, quote changes, failed submission, refunds and the agreed exit rules. Cashing out must never remove a placed parlay leg.

**Done:** friends contribute picks and money to one protected shared parlay and receive the correct proceeds. Independently Tail-ing copies does not satisfy this phase.

## 3. Keep extensions off the critical path

Squad chat, richer Tail/Fade, social live features, Kalshi comparison, Fuel and advanced automation remain in the wider vision. Agree their release placement separately; do not expand the main interaction or assume new trading authority. Core operational safety is not a later feature.

## Immediate next step

Confirm the first customer country/operator and sports coverage, then complete the provider/access checks in Phase 0. Engineering owns validation/build; the founder supplies business choices and approved provider access; providers control their entitlements. Estimate implementation dates after these checks, not before.
