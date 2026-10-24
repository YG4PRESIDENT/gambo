# Gambo — core product contract

**Draft 0.3 · 2026-10-23.** This is the working PRD. Core intent is confirmed; the build sequence below is a recommendation for review, not permission to start implementation. Earlier expanded documents and diagrams are reference material, not additional scope requirements.

## 1. The product

**Tell Gambo what you think about sports. Gambo helps you turn that opinion into an exact bet, shows the price, and lets you place it simply.**

You can also choose your own picks directly. Solo picks and parlays are the main product. Building a pooled parlay with friends is an optional extension.

The experience should feel like a useful conversation followed by a clear checkout—not a trading terminal, wallet dashboard or mandatory group chat.

## 2. The main journey

**Your take → clarify if needed → review the exact bet → confirm and place → track, cash out or collect.**

1. **Say it or pick it.** Type an opinion, or choose actual available picks. A room, installed app, deposit and account are not prerequisites for exploring a bet.
2. **Clarify only what matters.** An exact take goes straight to a slip. For “Denver has a bad game,” offer the actual available interpretations—such as losing or scoring below a listed line—and let the user choose. Never silently substitute a different prediction.
3. **Show one clear slip.** Plain-English selections, the stake, total trading cost including fees, and the actual quoted return including stake. One prediction can be a straight bet; multiple legs form one real all-must-hit parlay under its settlement rules.
4. **Place deliberately.** The user confirms the exact bet and amount. If login, verification or funding is needed, handle it in context, preserve the draft and refresh the quote before placement. A text message alone is not spending authorization.
5. **Manage the real position.** Show pending, filled or failed status truthfully. Offer a current cash-out quote when available. After venue resolution and confirmed claiming, show available proceeds and a supported withdrawal route.

Example: “Bo throws 2+ interceptions. Put $20 on it.” Gambo resolves the actual fixture and equivalent interception market, shows that exact prediction and a real quote, then asks for confirmation. If that market is unavailable, it says so and offers choices; it does not switch to a touchdown prediction.

## 3. Keep the product surface small

Recommended starting structure:

| Area | Purpose |
|---|---|
| **Create** | Type a take or choose picks; clarify; review and place through a persistent slip. |
| **My bets** | See active and settled bets, receipts, current value, available cash-out and results. |
| **Account** | Sign in, add money, withdraw and manage security. This can be a sheet rather than a large destination. |

Sharing is an action on a take/bet, not a separate product to navigate. A Messages link opens the relevant Gambo context in mobile web, without an install wall. Optional PWA installation and notifications should not complicate the basic flow.

## 4. Rules we must get right

- **Faithful interpretation:** only actual supported contracts; meaningful ambiguity gets a choice; the user reviews the exact interpretation before placement.
- **A real parlay:** all selected legs must hit under the listed rules. Do not execute independent leg purchases and present them as a parlay, or manufacture its price by multiplying individual odds.
- **A bounded stake:** the approved trading amount includes trading fees. Any funding charge is separately disclosed and authorized. No debit above the approved amount.
- **Truthful execution:** signing or submitting is not filling. Expiry, rejection and unknown outcomes are real states; retries must not create duplicate purchases.
- **Truthful exits:** cash-out means selling at an available approved price, not guaranteed profit or immediate execution. Game final, venue resolution, available proceeds and bank payout are distinct.
- **Invisible plumbing, not hidden obligations:** no seed phrases, wallet-extension setup, gas-token purchases or customer API-key copying in the normal journey. Required identity, provider and financial disclosures remain explicit.
- **Supported access:** enable money movement only for eligible users/operators through approved provider routes. A different server region is not a substitute for eligibility.

No arbitrary three-leg ceiling, pregame-only limit or match-winner-only product has been approved. Establish actual supported coverage rather than quietly changing the user's take to fit it.

## 5. Optional: build with friends

From the same builder, **Build with friends** creates a group draft and share link. Each participant adds their own pick and commits money from their own wallet. AI clarifies discrepancies with the pick's owner. Other members do not vote on whether they like that pick. The creator/admin submits one combined parlay funded by the contributions.

This is real pooling—not independent copies of the same bet. It needs protected contributor ownership and an approved execution/distribution mechanism. Separate wallets at entry do not establish who controls funds afterward.

Payout splits, contribution cutoff/refunds and group cash-out authority remain open. Individual own-share cash-out is a recommendation, not an approved or proven capability. Any exit must leave the placed parlay's legs unchanged.

**These decisions belong to this optional feature. They must not make the solo product harder to use or harder to specify.**

## 6. What we build against

Keep the implementation small: one mobile-web app, one backend, one persistent store, a constrained AI interpreter and the required financial integrations. Background financial operations must be tracked reliably; that does not require inventing a separate user-facing product for each service.

The target remains Next.js, Privy and the current unified Polymarket SDK, with database-backed account/operation state. Their ability to deliver the requested journey must be demonstrated—not assumed from SDK availability. Model/provider and hosting details are implementation choices, not the customer experience.

Two external gates come before calling this a working real-money product:

1. **Executable product:** the desired single bets and true parlays exist, can be quoted/executed, and are permitted for the actual operating model and launch users.
2. **Complete money route:** a supported user can fund the correct account, place a bet, receive actual proceeds and withdraw, with visible costs and recoverable failures.

The pooled group route needs a separate ownership/provider review; it is not a free capability supplied by the solo wallet integration.

## 7. Recommended build order

1. Validate the single-bet/parlay and funding/withdrawal routes with authorized accounts before more interface polish.
2. Implement the complete solo journey: input/manual picks, clarification, real slip/quote, account/funding, confirmation, execution, position management and money out.
3. Make that path fast and intuitive; support contextual Messages sharing without turning sharing into a replacement for betting.
4. Extend the proven builder into optional pooled group parlays using explicitly agreed ownership and admin/exit rules.

This is development order, not an approved deletion of the wider vision. Squad chat, Tail/Fade, live social features, Kalshi comparison, Fuel and advanced automation remain captured ideas. They should not define the core interaction or block us from specifying it. Agree their release placement separately.

## 8. Current state and definition of done

**Today:** no live-money journey, authenticated Squads or validated pool is implemented. Earlier local read/share UI is unapproved scratchwork, not the product contract or proof of financial readiness. No app code changes accompany this PRD reset.

**The solo core works when:** an eligible user can express a take or choose picks, understand and confirm an exact supported bet/parlay, fund it, receive a real execution result, track it, and obtain available proceeds through a supported exit/settlement and withdrawal path. Interruptions and failures must not create misleading receipts, duplicate trades or lost operation state.

That is the foundation. Other features extend it; they do not redefine it.

---

Background only: [provider evidence](PROVIDER-AUDIT.md), [technical research](TECHNICAL-PLAN.md), [archived expanded PRD](archive/PRD-expanded-2026-10-23.md). These do not add unapproved requirements to this contract.
