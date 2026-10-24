# Product direction — v0.1

> **Superseded, unapproved assistant notes.** Use the founder-review [master PRD](PRD.md) as the planning source of truth. Limits, launch exclusions and financial semantics below were not approved and must not constrain the full product.

## The promise

**Your opinion, turned into a clear bet you can share with your people.**

That is the destination. Today's build implements the opinion → exact picks → share part, not the financial part. A take can be valuable before it is backed. The app must always distinguish an unbacked opinion from a confirmed real-money position.

A take is the social object. A venue's financial instrument is a separate thing attached to it. Never force users to understand EIP-712, Polygon, a CLOB or a token to express a take. Never hide costs, settlement rules or risk behind that simplification.

## What a Supertake means

The word does not imply a special financial instrument or better odds. A Supertake is a shareable point of view with one or more **specific, existing** predictions.

- One selection: that selection must win.
- Multiple selections, backed as one combination: all selections must win together under the venue's settlement rules. This needs an actual executable Combo quote.
- Independent bets: each can win or lose separately. This is a different product, not an implementation shortcut for a parlay. Do not add it to v1 until a clear user need exists.

No basket terminology in the primary experience. Plain-language payout rules before confirmation. A venue may reject a combination, provide no quote, or support none of the requested props. The app explains that rather than silently changing the bet.

## The feeling

A well-designed sports clubhouse: warm chalk, deep field green, sharp lime, oversized condensed sports headlines. Opinionated, tactile, fast, a little cheeky. Not neon-casino overload, not a crypto portfolio, not an AI chatbot transcript.

- The first screen asks what you think, not for a wallet connection.
- Actual games and outcomes sit one step below that opinion.
- The slip follows you, rather than sending you through multiple checkout pages.
- A shared card leads with the person's words; exact selections stay inspectable.
- A friend opens the link without making an account. A future financial action triggers the necessary eligibility and account steps.
- No fake social activity, fabricated avatars, invented liquidity or simulated receipts.
- No pressure to increase stakes, loss-chasing copy or artificial countdowns. Spend limits, cooling off and self-exclusion are prerequisites for real-money social features.

## End-state journey

1. Open a friend's take or compose your own.
2. Resolve the opinion into a shortlist of existing outcomes. Ask one clarifying question if needed. The user selects/approves exact contracts.
3. Show one real, time-bounded quote: stake, total fees, payout including stake, max loss, settlement/void rules and expiration.
4. Verify eligibility and funding; disclose deposit costs before charging.
5. Explicitly confirm and authorize precisely that order.
6. Show pending → filled/failed/partial/unknown truthfully. A timeout is not proof of failure.
7. Share a verified position card only after reconciliation. Keep unbacked takes visibly distinct.
8. A friend's Tail action obtains a **new quote** and **new authorization**, not the original execution price.
9. Clearly distinguish early sale, resolution/redemption and fiat withdrawal.

## Launch scope

Eligible international adults in specifically supported jurisdictions. Operator and funding-provider eligibility are separate checks. No assumption that excluded users will 'find a way'; no design, operational support or infrastructure for circumventing restrictions.

Read-only exploration can cover several leagues. Initial real-money integration should start with **one sport, pregame, existing match-winner markets, one supported deposit and withdrawal route**. No custom markets, automated copy-trading, leverage, pooled balances or omnibus custodial wallet.

## Gates, not imaginary dates

1. **Current:** live catalog, opinion composer, exact selections, real share links.
2. Confirm venue/operator/geography eligibility and payment-provider acceptance of this exact use case. Obtain required builder/Combo onboarding.
3. Auth, account recovery and a small supported deposit → buy → sell → withdraw with one eligible tester.
4. Reconciliation, failure/retry testing, wallet controls, spend limits and eligibility checks before opening a real-money beta.
5. Actual Combo RFQs; validate inventory, compatibility and same-game correlation handling with provider quotes—not AI probability multiplication.
6. Persistent authenticated squads, verified backed-position sharing, fresh-quote Tail and moderation.

## Still to validate with people

- Does a friend want to express a take before picking a market, or start from a game?
- Is the delight in debate, shared conviction, the receipt after a game, or all three?
- Is cross-game combination betting actually wanted, or is a great single take enough?
- How much friction can onboarding absorb without losing the group-chat context?
- Can users easily distinguish public opinion cards from verified funded positions?
