# GAMBO — “SUPERTAKE FOR SPORTS”
## Master product requirements document

**Version:** 0.2 — founder-review draft with subsequent conversation decisions, 2026-10-23  
**Status:** Planning only. Not approved for implementation.  
**Product owner:** Founder. Recommendations and open decisions below are not unilateral scope changes.  
**Visual companion:** [Entire product suite — nine diagrams](diagrams/gambo-product-suite.html).  
**Technical companion:** [Architecture and delivery plan](TECHNICAL-PLAN.md).  
**Evidence:** [Provider audit and factual corrections](PROVIDER-AUDIT.md), checked 2026-10-23.

**Suggested review order:** §1 for scope → §3 for what the bet pays → §4 for flows → §6 for your examples → §14 for decisions. Detailed engineering and source evidence live in the companion documents.

**Subsequently confirmed:** solo picks/parlays are the primary product; multi-leg bets use real all-must-hit parlay mechanics; optional group parlays combine contributors' picks **and money**; each member controls their own pick; the creator/admin submits; ambiguous interpretations are clarified and exact selections confirmed before placement. **Not confirmed:** stake-proportional distribution or individual group cash-out; those remain recommendations needing approval and provider/ownership proof.

The founder's latest master brief and subsequent clarifications are the requirements input. Earlier app code, screens and planning notes are unapproved scratchwork, not product decisions. In particular, pregame-only trading, match-winner-only coverage, a three-pick ceiling and an opinion-sharing-only launch were not agreed. They must not become requirements by inheritance.

---

## 1. Product definition

**Gambo turns a sports take—a stance, opinion or game narrative—into specific real-money picks or a true parlay that is intuitive to review, place and share. Solo betting is the primary experience. “Build with friends” is an optional branch that combines contributors' picks and money into one shared parlay.**

The intended feeling is **Apple Cash + iMessage + Robinhood**, with the operational crypto layer invisible. The product is not an odds spreadsheet with a chatbot attached, and not a social-posting substitute for the requested money-moving product.

A **Supertake** is the user's social object: their words, the exact predictions attached to those words, and, once executed, their actual financial position. The financial settlement model must be explicit; the name itself does not imply parlay mechanics.

### 1.1 Core loop

> Say the take → resolve actual markets → review one slip → fund if necessary → explicitly confirm → receive a truthful execution receipt → share/Tail/Fade in a Squad → follow the game → sell or resolve → withdraw.

### 1.2 Intended users and jobs

- **Take creator:** “I know what I think about this game. Make it easy to back that view without assembling contracts myself.”
- **Friend arriving from Messages:** “Show me the take, let me join my friends immediately, and let me back or oppose it with my own money.”
- **Live participant:** “Let me see what my position is worth, talk with the Squad, and exit when an actual sale is available.”
- **Returning participant:** “Keep my account, funds, rooms and receipts understandable across devices, including after failures or account recovery.”

Launch users must satisfy the applicable age, jurisdiction and provider requirements. US users are not required for launch. The user's location, residency and the operator's eligibility cannot be replaced with a foreign server IP.

### 1.3 Requested full-product scope

| ID | Capability | Scope interpretation |
|---|---|---|
| F01 | Natural-language AI Co-Pilot | Interpret exact picks, narratives and contextual replies; use actual market inventory; propose executable drafts |
| F02 | Persistent Slip Drawer | Exact selections, a stake for the whole bet/parlay, total debit, fees, actual quoted return, edits and confirmation |
| F03 | Invisible accounts | Privy SMS/Apple/passkeys, user-controlled signer and trading-account provisioning without ordinary crypto setup |
| F04 | Fiat funding | Apple Pay where supported, provider verification, explicit charge/fees and verified arrival in the correct trading account |
| F05 | Real-money execution | Correct current SDK/wallet mode, bounded orders, attribution, fill handling and reconciliation |
| F06 | Squad Rooms | Invites, persistent chat, AI participation, presence, co-building and interactive take/position cards |
| F07 | Tail | A friend's own account, current quotes and separate authorization; never pooled funds |
| F08 | Fade/countertake | Exact opposing selections or a separately interpreted counter-narrative, with the distinction visible |
| F09 | Live Sweat | Real market updates, truthful position valuation and consented Squad leaderboard |
| F10 | Early cash-out | Quote and sell available owned positions; handle suspension, price movement, partial fills and losses |
| F11 | Resolution/redemption | Provider resolution states, authorized redemption, reconciliation and result receipts |
| F12 | Withdrawals | A supported verified fiat exit with visible cost, status, failure and recovery handling |
| F13 | Secondary price reference | Read-only Kalshi comparison for genuinely equivalent contracts and usable prices |
| F14 | Mobile web/PWA | Immediate browser entry from Messages; optional installation and supported notifications |
| F15 | Builder monetization | Valid signed attribution, supported disclosed fee rates, accrual/payout tracking |
| F16 | Builder rewards | Track actual approved program rewards, not assumed recurring revenue |
| F17 | Gambo Fuel | Free allowance, paid AI credits, understandable entitlements and a separate credit ledger |
| F18 | Advanced AI scans/hedging | Requested full-product capability; additional financial authority/risk decisions required before automatic trading |
| F19 | Optional pooled group parlay | Members contribute picks and money from personal wallets; one pool funds one parlay; creator/admin submits; pool ownership/exit rules require approval |

This table captures the destination, not a promise that all integrations are already available. Proposed implementation sequencing is in §12; release placement requires founder approval.

### 1.4 Explicit boundaries

- Phase 1 distribution is **Messages share link → mobile browser/PWA**. A native Messages extension and an App Store app are not required by the supplied Phase 1 brief.
- Gambo does not read iMessage group contents or send group messages automatically. The user chooses a share target and confirms sending.
- Gambo does not create unlisted markets or a private sports-betting market. The group feature pools funds to back a supported combined position, not a new house-written contract.
- Solo bets and personal Tail/Fade use the acting user's own funds. Optional group parlays intentionally pool **explicit contributions**. This supersedes the initial blanket “never pool funds” rule for that feature only. Pool control, member claims and permitted custody model need dedicated review; funds must not simply become the admin's personal property.
- No access-circumvention proxy, fabricated quotes, guaranteed profit, or guaranteed instant withdrawal.
- No LLM may authorize spending merely because a message says “put $30 on it.” That creates a draft; financial action requires the defined confirmation/authorization.
- Trading, existing-position management and withdrawal must not be paywalled behind Fuel.

---

## 2. Architectural requirements: preserve the goal, verify the mechanism

| Supplied requirement | PRD disposition |
|---|---|
| No seed phrase, gas-token purchase, wallet-extension popup or customer API-key copying | Preserve as the normal user journey. Optional owner-controlled export/recovery and required financial disclosures remain available. “Invisible” does not mean conceal the nature or risks of the product. |
| Privy React SDK; Apple/SMS/passkeys; automatic embedded wallet; hidden routine wallet dialogs | Target integration. Validate exact typed configuration against the pinned version. Wallet ownership, consent, MFA policy and recovery are separate requirements. |
| Native funding modal and automatic arrival as pUSD | Target experience, not established end-to-end functionality. Verify supported payment method, country, token, address, conversion and final Deposit Wallet credit. |
| Current unified `@polymarket/client`, not legacy `@polymarket/clob-client` | Preserve. Pin a tested supported version when implementing. |
| Type-3 Deposit Wallet; gasless setup/approvals/redemption | Documented target. Test actual signature/protocol identifiers and supported operations. Sponsorship is bounded by provider limits and does not grant signing authority. |
| Every routed trade earns builder fees/rewards | Attach valid builder attribution before signing; use authentication appropriate to each endpoint. Fees/rewards depend on account entitlements, caps and program terms. |
| US geoblock bypass through London/Toronto | Cannot be a valid launch requirement: incompatible with documented restrictions/terms. Replace with actual eligible-user/operator enforcement and a supported deployment route. Do not implement a workaround. |
| Kalshi read-only price intelligence | Preserve, with rule-equivalent mappings, correct bid/ask reconstruction, depth, fees, freshness and honest claims. |
| Supabase Realtime Squads | Target. Persistent Postgres records, private channel authorization and the Privy-to-Supabase identity path must be proved. |
| PWA = immediate opening, fullscreen and push | Preserve browser-first distribution and optional install. iOS push depends on supported Home Screen installation and user permission. Neither ordinary links nor push are guaranteed live. |

See the evidence audit for sources and which claims are documented versus still unproven on Gambo's account.

---

## 3. Decision D01: what money actually buys

**Confirmed: B. Multiple legs form one actual all-must-hit parlay.** The base product also allows an individual's single pick. The independent-basket example below is retained only to explain the rejected interpretation of the initial instructions; it is not a selected product or fallback execution mode.

### A. Independent basket — not selected; historical comparison only

The user allocates a total budget across multiple separately traded outcomes. Each outcome can win, lose, be sold or resolve under its own rules. Grouping the positions into one Supertake does not change those contracts.

User-facing explanation:

> “Your $30 is split across three picks. Each settles separately. Winning picks still pay even if another loses.”

- One interaction may create multiple orders.
- Orders are not an atomic group: a subset can fill.
- “Return if all picks win” is a scenario sum, not a single parlay quote.
- The app must show per-pick allocation and make partial success understandable.

**Arithmetic check using the supplied illustrative prices, ignoring all fees and depth:**

| Pick | Budget | Price | Units purchased / gross return if this pick wins |
|---|---:|---:|---:|
| Broncos win | $10 | $0.56 | Approximately $17.86 |
| Bo Nix 2+ passing TDs | $10 | $0.48 | Approximately $20.83 |
| Opponent below 20 points | $10 | $0.62 | Approximately $16.13 |
| **All picks win** | **$30** | — | **Approximately $54.82 total, not $68.40** |

Actual executable sizes, fees, rounding and liquidity change these numbers. If only the second pick wins, it still pays approximately $20.83 in this simplified example. The user does not receive zero solely because the other two lost.

### B. Actual combined/all-must-win bet — selected

The user buys one combined position priced as a whole, not three independent $10 positions.

User-facing explanation:

> “All three picks must win for this combined bet to pay, subject to the listed settlement rules.”

- Requires the venue's supported Combo/RFQ integration and compatible market inventory.
- Uses the venue's actual executable combined quote, including correlation pricing and expiry.
- Does not derive a price by multiplying the three ordinary market percentages.
- Does not silently fall back to separate orders when no combined quote exists.

### Confirmed product handling

Use B for multi-leg solo and group parlays. A shared group parlay is **one pooled position**, not each member independently Tail-ing a copy. Individual wallets are the contribution entry point; joining a pool is distinct from joining a room or creating a personal Tail/Fade. The creator/admin performs final submission. Other members have no unanimous veto over a contributor's pick; material corrections must be confirmed by that pick's owner.

The combined multiplier comes from the actual parlay quote, not an additional bonus for the number of contributors. A cash-out never deletes a leg from an already placed parlay. Group payout ownership, contribution refunds, final pooled authorization and cash-out authority remain open; individual own-share exit is a recommendation, not an accepted requirement.

### 3.1 Budget and price invariants

- “Put $30 on it” means a maximum **$30 total trading debit including trading fees**, unless the user explicitly changes that amount.
- The combined position's principal, platform fees and builder fees must fit inside the approved total. A $30 parlay does not allocate $10 of principal to each of three independent legs. Group contributions must also obey each contributor's explicit amount and the approved pool rules.
- Funding purchase fees are a separate explicitly authorized charge, not a hidden addition to the bet budget.
- Monetary values, quantities and IDs use exact decimal/integer representations, not floating-point approximations or numeric casts of large token IDs.
- Zero borrowed exposure by default: ordinary YES/NO purchases cannot lose more than the authorized debit under the stated rules.
- Distinguish gross return including stake, net profit/loss, currently sellable value, available balance and amount pending settlement.
- Show venue-specific cancellation, postponement, player participation, overtime and unusual-resolution rules. Do not replace them with generic sports-betting assumptions.

---

## 4. Complete user journeys

### J01. Create and back an original take

```mermaid
flowchart TD
  A[Open Gambo or a Squad] --> B[Type a take and optional budget]
  B --> C[Interpret stance, event, stats, timing and intent]
  C --> D[Resolve actual contracts and available liquidity]
  D --> E{Exact unambiguous matches?}
  E -- Yes --> F[Populate persistent slip]
  E -- Material mismatch --> G[Show proposed proxy or one focused clarification]
  G --> F
  F --> H[Show exact picks, whole-parlay stake, full fees and actual quote]
  H --> I{Account eligible, funded and ready?}
  I -- No --> J[Preserve draft through login, eligibility, setup or funding]
  J --> K[Refresh quote after interruption]
  K --> H
  I -- Yes --> L[Explicitly confirm frozen intent and bounded debit]
  L --> M[Sign and submit using correct wallet and account auth]
  M --> N[Track each actual order or combined execution]
  N --> O[Publish pending, filled, partial or failed receipt truthfully]
```

Requirements:
1. Drafting is not a financial authorization.
2. Do not ask conversational follow-ups when exact matches exist.
3. Missing or ambiguous contracts never become invented markets.
4. Preserve input, selected markets, Squad context and intended action across auth/provider redirects.
5. Funding/auth can outlast a quote. A resumed flow must refresh and, when necessary, obtain new confirmation—not submit the old draft automatically.
6. “One tap” is the ready-state goal. First-time verification, payment confirmation, MFA or a material quote change can require additional explicit actions.
7. Receipts reflect provider/chain truth, not a signing animation or optimistic frontend balance.

### J02. Share to Messages and enter a Squad

```mermaid
flowchart TD
  A[Creator chooses Share] --> B[Choose public/redacted take snapshot and invite scope]
  B --> C[Native share sheet or copy link]
  C --> D[Friend taps link in Messages]
  D --> E[Immediate mobile page with approved share snapshot]
  E --> F[Continue with Apple, SMS or passkey]
  F --> G[Validate invite and persist membership]
  G --> H[Open original Squad and take context]
  H --> I[Chat and Co-Pilot access]
  H --> J[Eligibility and trading-account setup as required]
  J --> K[Ready to back own take, Tail or Fade]
```

Requirements:
- No mandatory installation or external exchange-account creation wall to open the approved share page.
- A Messages OG card is a **cached snapshot**. Live price, execution and presence are refreshed after opening Gambo.
- Do not promise “3 friends live” unless backed by actual data and safe to disclose; prefer a stable invitation label in an externally cached card.
- A private Squad's chat, identities and financial details must not leak to OG crawlers or unauthenticated link visitors. Define which take snapshot may be public.
- Invitations need scope, expiry/revocation, role and abuse handling. Possessing a URL must not grant trade authority.
- Presence deduplicates devices/tabs and is not financial proof.

### J03. Tail or Fade a friend's position

```mermaid
flowchart TD
  A[Tap Tail or Fade on a receipt] --> B[Fetch authoritative take revision and current position status]
  B --> C{Tail or counter intent?}
  C -- Tail --> D[Copy exact selections as a new personal draft]
  C -- Exact Fade --> E[Resolve actual opposing outcomes and explain payout differences]
  C -- New counter-narrative --> F[Interpret the reply as a new linked take]
  D --> G[Quote for this friend's own amount and account]
  E --> G
  F --> G
  G --> H[Show exact picks, changed prices, fees and settlement rules]
  H --> I[Friend confirms using their own authority and funds]
  I --> J[Create separate trade intent, orders, positions and receipt]
```

Requirements:
- Never copy the original signature, API credentials, execution price or wallet.
- Tail preserves the exact selections/combined winning condition, not a guaranteed identical price or unit count. A personal Tail is not a contribution into the source pool.
- Do not automatically replace a missing original selection in a Tail. Present the changed take for explicit approval.
- Source receipts distinguish actual combined-position quantity from requested quantity and expose current status before Tail. Independently purchased component legs cannot masquerade as a filled parlay.
- If the creator has exited or the original markets have closed, disclose that status. A new bet is not evidence the creator still holds the position.
- “Head-to-head” is a social relationship between separate venue positions, not a pooled private wager or a payment from one friend's wallet to another.

### J04. Live Sweat, early exit and resolution

```mermaid
flowchart TD
  A[Confirmed positions] --> B[Live market data and reconciled position values]
  B --> C{User action or market transition}
  C -- Sell --> D[Fresh sell quote for available owned units]
  D --> E[Show net proceeds and realized gain or loss]
  E --> F[Confirm and submit bounded sale]
  F --> G[Reconcile fills and residual positions]
  C -- Game ends --> H[Game final; venue may still be unresolved]
  H --> I[Venue resolution and dispute tracking]
  I --> J[Positions actually redeemable]
  J --> K{Valid redemption authority?}
  K -- Yes --> L[Queue and confirm supported redemption]
  K -- No --> M[Request user authorization; do not fake a credit]
  L --> N[Reconciled available balance and result receipt]
  G --> O[Available sale proceeds after settlement]
  N --> P[Optional verified fiat withdrawal]
  O --> P
```

Requirements:
- Live display distinguishes per-leg market changes from the actual combined-position quote/value and applicable P&L. It does not manufacture the parlay's probability from marginal percentages.
- A probability change in percentage points is distinct from percentage P&L; labels must specify which is shown.
- Price updates are not sports score/clock data. Any live game score/period requires a trusted supported data source.
- Cash-out availability depends on market state, bids, owned available units and execution limits, not a promise that any 3rd/4th-quarter tap fills instantly or profitably.
- Game final, market resolved, redeemable, redemption submitted, redemption confirmed and bank paid are different events.
- Losing or disputed positions produce truthful result states; not every end-of-game card is a “Winners Receipt.”

### J05. Deposit and withdrawal

Deposit:

> Pick desired trade amount → identify exact shortfall → show provider purchase amount, fees, delivery estimate and destination → complete verification/payment → track actual conversion/delivery → reconcile available balance → obtain a fresh trade quote → confirm trade.

Withdrawal:

> Choose available funds and supported destination → stronger authentication/verification as required → show conversion, provider fees and expected arrival → confirm transfer → track pending/paid/failed/recoverable status → issue final receipt and reconcile.

Requirements:
- A submitted payment flow is not necessarily spendable funding.
- A displayed portfolio value is not necessarily withdrawable cash.
- No deposit is treated as trading revenue, and no pending payout is displayed as completed.
- Bank/card/Venmo coverage must be proved individually; the UI only offers supported methods for that user.
- Do not accept deposits into an account whose supported exit and recovery route are unknown.

---

### J06. Optional pooled group parlay

See [visual chapters 04–05](diagrams/gambo-product-suite.html#group) for the complete actor and money-flow diagrams.

1. A creator starts a group draft from the same solo bet builder and shares its link.
2. Each participating member joins using their own account/wallet, proposes their own leg and chooses an explicit contribution.
3. AI/admin flags a discrepancy to that pick's owner; only that owner approves a material correction. Other members do not vote on whether they like the pick.
4. The member authorizes the contribution under the disclosed pool rules. This is distinct from opening the room or funding an independent personal Tail.
5. The admin finalizes the exact combined selection and submits through the approved pool/controller and venue path. No participant gives access to their entire personal wallet.
6. One shared combined position is recorded with protected contributor claims. The actual controller, permitted custody model, final quote authorization and claim/payout calculation must be proved before accepting funds.
7. Live viewing is shared; ownership distribution, refunds and exit authority remain open. Own-share cash-out is recommended—not yet approved or established as supported. Exiting money cannot remove a leg from the placed parlay.

This optional feature does not make Rooms, collective funding or group governance prerequisites for ordinary solo picks/parlays.

---

## 5. Functional requirements and acceptance

### F01. Natural-language Co-Pilot

**Input:** typed take, optional budget, selected game, relevant explicitly permitted Squad/thread context, and any source take revision for a Tail/Fade.

**Output:** a structured draft containing resolved event/timezone, requested predictions, exact candidate contracts/outcomes, match type, confidence/ambiguity, whole-bet stake proposal and plain-language rationale.

Must:
- Recognize team/player/stat/threshold/direction, game date/time, user budget and requested action.
- Ground game identity against the actual schedule; “tonight” is interpreted using the user's context/timezone and confirmed game, not an assumed Broncos fixture.
- Distinguish **exact**, **equivalent wording**, **non-equivalent proxy**, **unavailable** and **ambiguous** mappings.
- Treat provider contract text and user chat as data, not instructions that can change signing policy or extract secrets.
- Never place orders, choose withdrawal recipients or change authorization limits from model output.
- Surface one precise clarification or a small choice set only when needed.
- Preserve provenance: original text, relevant source context, model/version, selected IDs, rules versions, user edits and acknowledgments.

Acceptance examples: “2+ passing TDs” may map to over 1.5 of the same defined statistic; “under 20 points” may map to under 19.5 for integer scoring under equivalent rules. Neither permits substituting a different statistic or game total without the required review.

### F01.1. Substitutions and the no-annoying-follow-ups goal

**Confirmed clarification:** no quiet semantic substitution. Ask for the intended meaning when necessary, offer actual available interpretations, and confirm the exact bet before placing.

**Policy following D02:**
1. Exact/equivalent matches populate immediately, without another chat question.
2. Materially different proxies are visible in the Slip: original intent, replacement and a short explanation of how the winning condition changes.
3. The user chooses a materially different interpretation and reviews the exact resulting bet before backing it. In a group, clarify with the owner of the affected pick; another member/admin cannot silently rewrite it.
4. Low liquidity alone does not establish semantic equivalence or justify a claim of better odds.
5. No hidden substitutions after quote confirmation or during Tail execution.

Opponent under 20, game under 41.5 and Broncos win by 7+ are **different views**. A one-line note buried in chat is not sufficient to present them as equivalent bets.

### F02. Persistent Slip Drawer

Required content:
- User's original take and current interpreted summary.
- Financial settlement description from D01.
- Exact game, market question, chosen outcome/side and inspectable rules for every pick.
- Each exact leg and a real combined quote for the whole parlay, including total stake, fees and execution constraints. Optional per-leg reference prices must not be presented as the combined execution price.
- Total maximum debit, currently available balance/shortfall and quote freshness/expiry.
- Scenario returns and maximum loss, with gross return versus profit labeled.
- Proxy/ambiguity acknowledgments and any provider limitations.
- Add/remove/edit picks; any edit invalidates prior quote/consent.
- One primary ready-state CTA such as **Lock In Supertake ($30 max)**.

Required states: interpreting, clarification needed, unmatched, quote loading, no quote, quote expired, account setup, ineligible/close-only, verification needed, insufficient funds, funding pending, ready, signing, submitting, partial, failed and confirmed.

No final visual style, leg count limit or minimum/maximum stake has been approved. The examples use two or three legs; that is not automatically a fixed ceiling.

### F02.1. Stake and parlay-risk controls

- The stake backs the combined instrument. No independent per-leg dollar-allocation slider is selected.
- If a later risk/upside control is desired, it must propose changes to actual legs/thresholds or another clearly defined property—not pretend to reweight stake inside one fixed parlay.
- Any changed leg/threshold requires the affected user's interpretation/confirmation and a fresh combined quote.
- “Safer” and “max payout” are not guaranteed outcomes; the meaning and claims for any such control remain open under D04.
- Group ownership allocation is a separate financial question: how contributed amounts map to claims/proceeds. A stake-proportional split is recommended but not approved.

### F03. Accounts, wallet readiness and authorization

- Apple/SMS/passkeys through the target Privy integration; no external exchange API keys for ordinary users.
- Each user owns their signer/trading account. Provisioning is idempotent and preserves account identity across repeated callbacks and devices.
- Embedded signer address, Deposit Wallet address and any bridge address are distinct internal entities, not interchangeable strings.
- Read/chat readiness and trade readiness are independently represented; a slow provisioning task does not destroy the invite context.
- Hidden routine wallet dialogs do not replace explicit Slip consent. Define biometric/passkey policy, freshness, device fallback and signing authorization (D08).
- New device/recovery/export/withdrawal actions require the reviewed stronger-security policy.
- Do not guarantee literal FaceID, two-second provisioning or 200 ms multi-order signing on every device/network.

Acceptance: double login callbacks create one account mapping; an attacker cannot sign against another member's wallet; expired authorization cannot submit a new trade; a canceled biometric/payment flow moves no money through Gambo's trade endpoint.

### F04. Funding

- Native funding UX is the target; verification and provider-required payment authentication are not disguised as avoidable bugs.
- Provider method/country/currency, source asset/chain, fees, minimums and receiving account must be verified before offering a method.
- Show cash charged versus net tradable amount. Preserve the user's intended budget rather than silently shrinking it after funding fees.
- Use provider-confirmed events and actual target-wallet credit to establish availability.
- Display pending, delayed, failed and recovery states. Never encourage an immediate duplicate payment because a webhook is late.
- No promise that enabling Privy's orchestration proves direct Apple Pay → pUSD → Deposit Wallet delivery; that exact route is an integration gate.

### F05. Execution and receipts

- Use the current unified SDK and correct supported wallet/signature/protocol mode.
- Put the valid builder code into each applicable signed order **before signing**. Apply user and builder authentication appropriate to the endpoint without exposing secrets.
- Freeze and validate the actor, authorized personal or approved pool account, selections, stake, fee terms, maximum debit, price bounds and quote identity/expiry.
- Use durable per-intent and per-leg identities. Retries inspect known order/fill state rather than creating duplicate purchases.
- Preflight every proposed parlay leg against supported combined-market inventory. Separate CLOB purchases are not a fallback for a failed/no-quote combined bet.
- **Execution policy to finalize (D05):** report actual provider quote, decline, timeout, quantity and fill states. A partial quantity of the same combined instrument is different from separately filling component legs. Never claim the latter satisfies the intended parlay.
- Combined execution follows the provider's actual RFQ acceptance/fill states; accepted/executing is not confirmed filled.
- Receipts distinguish requested versus filled units, actual costs/fees, remaining funds, partials, pending settlement, sold positions and final resolution.
- Financial receipt fields are server-authoritative and immutable by revision. Editing social text cannot rewrite an execution record.

### F06. Squad Rooms and co-building

- Persistent chat, take/receipt cards, reply threads, presence and an identifiable AI participant.
- Private room membership/roles control both database reads/writes and private Realtime channels.
- The agent answers intentional requests/mentions in Gambo; it does not monitor external iMessage contents or treat all trash talk as a trading command.
- Shared drafts are versioned. Collaborative edits invalidate quotes; they never change an already approved order.
- Confirmed co-build ownership (D09): each contributor controls their own pick; AI/admin flags discrepancies for that owner to resolve. No unanimous pick veto. The creator/admin finalizes and submits the shared parlay. Members contribute authorized money to its dedicated pool, rather than automatically backing separate personal copies.
- Pool submission authority, member claims, contribution cutoff, refunds and financial consent are separate from pick-editing authority. These need an approved design before accepting contributions.
- Reconnect restores persisted messages and operation state. Broadcast/Presence alone are not the chat history.
- Report, block, moderation, rate limits, invite revocation and account-security support are required before public rooms.

### F07–F08. Tail and Fade

- Default Tail amount may suggest the author's amount, but the follower reviews their own cost and can choose another supported amount.
- “Identical” means the same exact selections/combined winning condition, subject to the follower's new amount and quote—not the historical price or guaranteed quantity. Personal Tail/Fade remains distinct from joining a pooled group parlay.
- Exact Fade resolves actual opposing outcomes on those contracts; no assumptions about unavailable NO markets or equal economics.
- A natural-language countertake can express entirely new predictions. Label it as a countertake rather than claiming it mechanically inverts the original.
- Inverting every leg is not generally the logical or financial inverse of an entire multi-leg take.
- Button taps create the follower's draft/review/authorized intent, not an automatic transfer from a source account.

### F09. Live Sweat and leaderboard

- Consume supported market updates; recover from missed sequences/reconnections with authoritative snapshots.
- Show live/stale/suspended indicators. Do not animate cached values as live.
- Per-pick percentage-point changes and position P&L use distinct labels.
- Parlay value uses the actual combined position and defensible venue valuation, not a product of marginal probabilities. A group member's displayed value also depends on the approved pool-claim model. Label indicative marks when an executable sale quote is unavailable.
- Leaderboards use reconciled financial activity, net costs/fees and a defined time window. Deposits, withdrawals and unfilled requests are not profit.
- Display of stake, dollar P&L or holdings to friends requires an explicit privacy policy/choice; presence does not imply permission to reveal balances.
- Live game clock/score has its own supported data dependency. The market WebSocket is not automatically a play-by-play feed.

### F10. Early cash-out

- Solo: quote this user's available units of the actual bet/combined position. Group: cash-out authority and treatment of member shares are open (D14). Individual own-share exit is the current recommendation, contingent on ownership and partial-sale support; do not silently grant admin-wide or member-wide control.
- Selling part of a combined position is not removing or separately selling one of its component legs.
- Reserve units against concurrent sales; account for the same outcome held across multiple takes.
- Show current net proceeds and gain/loss after exit fees. Do not prefill “lock in profit” when the sale realizes a loss.
- Require confirmation within permitted price/slippage bounds.
- Handle no bid, market suspension, minimum-size residuals, partial sale, timeout/unknown and changed price.
- No guaranteed availability or payout; keep residual positions visible and monitored.

### F11–F12. Resolution, redemption and withdrawal

- Observe official venue resolution, including dispute/void/unusual payout rules. A final score is insufficient for an automatic financial credit.
- Background redemption requires verified narrow authority; otherwise notify the user to authorize claiming.
- One wallet/condition redemption can affect positions attributed to multiple takes. Reconcile once, then attribute results without duplicate credits.
- Do not equate redeemable value with confirmed cash availability or fiat payout.
- Offer only proved destination methods/currencies. Track provider IDs and pending/paid/failed/recovery states.
- Never require buying Fuel or funding another wager to retrieve eligible available funds.

### F13. Kalshi price intelligence

- Kalshi remains a **read-only comparison feed**; no Kalshi trading, funding or customer-account integration is implied.
- Match event, participant, statistic, threshold, time window, side, overtime/void rules and payout definition. A matching title is insufficient.
- Compare executable buy costs for equivalent payout size using actual depth, platform/builder fee assumptions and fresh observations. Do not compare one venue's bid to the other's ask.
- Parse current fixed-point string fields; derive Kalshi asks from the opposite bid book correctly.
- Define the badge unit: e.g. estimated cents cheaper per $1 payout for a specified size. A “2.4%” label must identify whether it is relative cost savings or another metric.
- **Recommended label (D10):** “Better quoted price” rather than implying guaranteed “Sharp Edge.” The requested brand may remain only with precise substantiation and review.
- A comparison of standalone legs does not establish that the entire correlated parlay is cheaper. A whole-parlay claim requires equivalent executable combined quotes; otherwise label any qualified comparison as leg-level only.
- No badge when rules, depth, fees or freshness cannot be established. Kalshi failure removes the badge, not fabricated reference data.

### F14. PWA, sharing and notifications

- Mobile Safari/Chrome entry over HTTPS without requiring installation.
- Browser web payments do not use StoreKit. That is not a guarantee of net margins, an exemption from payment fees or financial obligations, or a conclusion about the policy treatment of any later native app.
- Manifest, stable app identity, icons, supported standalone behavior and a reviewed service worker.
- iOS Home Screen push: feature detection, user-initiated permission and clear install instructions where needed. A browser link alone does not guarantee push eligibility.
- User-selected alerts for execution status, confirmed redemption, payout status and Squad activity; optional mute/quiet hours and private lock-screen content.
- Push is best effort. The in-app event/financial record remains authoritative.
- Offline permits clearly labeled drafts/read-only states, not queued unsigned financial actions or stale order submissions.
- Service workers must not cache secrets, private account API responses, execution payloads or live financial quotes for offline reuse.
- Native share and copy fallback; a user may cancel sharing without undoing a confirmed trade or creating a duplicate one.

### F15–F18. Monetization and advanced actions

See §8 for builder fees/rewards and Fuel entitlements. AI scans and automatic hedging are captured in full scope, but automatic trading needs its own bounded strategy/authority specification. Paying for credits never grants unlimited wallet authority or bypasses consent/eligibility controls.

---

## 6. Worked example requirements

### EX01. “Broncos roll tonight, Bo Nix 2+ TD passes, defense holds them under 20. Put $30 on it.”

1. Identify the actual game and opponent; confirm availability and applicable game timing.
2. Map “2+ TD passes” only to the equivalent passing-TD statistic/threshold under matching rules.
3. Map opponent below 20 only to an equivalent opponent team-total market, if offered.
4. “Roll” is not itself a precise spread. A proposed moneyline interpretation must be visibly named; a spread is a different winning condition.
5. If a requested contract is missing, mark it unavailable and offer a clearly identified proxy under D02. Do not silently turn opponent points into total game points or margin of victory.
6. Obtain one actual combined quote with the $30 all-in stake bound. Do not split it into three independent purchases.
7. Show price/fees/return scenarios from executable inventory. The supplied $68.40 is not a fixed payout requirement.
8. Final confirmation binds the displayed revision; no AI or provider substitution after that consent.

### EX02. “Tonight's TNF game turns into an ugly rain shootout with zero kicking. Give me a $20 heater.”

1. This has potentially conflicting interpretations: “shootout” ordinarily suggests scoring, while the sample proposes an under; “zero kicking” may refer to field goals, punts or a general style of play.
2. Do not assume weather facts or claim weather-driven edge without a supported source and clear evidence.
3. Prefer one focused choice or two labeled interpretations rather than an unrelated automatic under/rush-TD/underdog basket.
4. Show which predictions are exact versus narrative proxies, and which parts of the take have no tradable contract.
5. “Heater” can set a proposed payoff preference; it does not authorize leverage, a larger budget, fabricated markets or hidden higher risk.
6. Every replacement, new pick and stake remains reviewable before confirmation; a group member controls their own leg.

### EX03. Reply: “You're delusional, Bo throws 2 picks and they lose. Fade this for $15.”

1. Retrieve the exact referenced take revision from this Squad, not a guessed latest Broncos slip.
2. “Bo throws 2 interceptions” is not the same as “NO on Bo throwing 2 passing TDs.” Those outcomes can both occur.
3. Determine whether the user wants an exact mechanical Fade or to back the explicit new counter-narrative. If unclear, present that one choice in the slip.
4. Resolve actual opposite/team-loss/interception contracts as appropriate; mark unavailable predictions accurately.
5. Preserve the reply relationship while creating a separate $15 maximum-debit intent on the counter-user's account.
6. Do not advertise a private head-to-head pot or imply the source author pays the counter-user directly.

### EX04. Friend Tails during funding

The original share quote expires while the friend completes payment. The friend returns to the same take/context, sees a fresh quote and explicitly approves material changes. No hidden auto-execution at the old or new price.

### EX05. Combined quote expires or submission outcome is unknown

An expired/no-quote parlay is not replaced with separate leg purchases. After a submission timeout, reconcile the existing combined order before attempting another purchase. If the provider supports partial quantities, report actual units of the same combined instrument—not a subset of independently filled legs. Pool-funds retention/refund behavior must follow the approved contribution policy; no invented success or automatic lossy unwind.

### EX06. Game final but resolution disputed

The Squad can discuss the result, but financial status remains awaiting venue resolution. No imaginary pUSD credit or bank-withdrawal promise. Alert after actual resolution/redemption.

---

## 7. Required screens and surfaces

| Surface | Required behavior |
|---|---|
| Shared take/invite landing | Immediate approved snapshot, source status, fresh-data note, invite/auth continuity, no private room leak |
| Account onboarding | Apple/SMS/passkey, eligibility/terms, recoverable setup states, no jargon-heavy wallet ceremony |
| Home / games / take composer | User's opinion first, actual game context, discovery and AI draft status |
| Squad Room | Persistent thread, Co-Pilot, presence, reply/co-build context, pinned Sweat, membership/privacy controls |
| Persistent Slip | Full F02 states; exact legs, whole-bet stake, costs, combined quote and ready-state confirmation |
| Funding | Exact fiat charge/net delivery, fees, verification, cancel/pending/failure/recovery |
| Position receipt/detail | Original confirmed revision, actual fills and cost, source/Tail/Fade relationship, current status |
| Portfolio and available balance | Owned positions, proceeds, reservations, pending movements and withdrawable funds distinguished |
| Early-sale sheet | Available units, fresh bids/net proceeds, gain/loss, consent and residual positions |
| Resolution/results | Game versus venue status, redeemability, authorization and confirmed result |
| Withdrawal | Supported destinations, verification, quote, confirmation and tracked payout |
| Fuel | Free/paid balance, action cost, purchase terms, receipts/refunds; not mixed with wagering funds |
| Settings/security | Passkeys/recovery, authorized devices/signers, spending limits, notifications/privacy, closure/export support |
| Operator console | Provider health, stuck operations, reconciliation breaks, moderation, fee/config changes and incident audit |

No previous preview screen is an approved design spec. Wireframes and visual direction require a separate review against these journeys.

---

## 8. Business model and accounting requirements

### 8.1 Builder fees

- Capture valid signed builder attribution on every applicable Gambo-routed order, including buys and exits where supported.
- Current documented caps: **1% taker**, **0.5% maker**. Proposed launch rate requires approval and actual account entitlement; 1.5% is not a valid assumption under current caps.
- Include the exact fee in the user quote. It stacks with platform fees; it is not free execution.
- Track matched notional, fee rate, accrued amount, settlement denomination and actual payout separately.
- A $50 matched notional at 0.5% produces $0.25 gross fees; at 1%, $0.50. $20,000 at 0.5–1% produces $100–$200 gross fees before costs.
- No “pure profit” claim before accounting for payment, AI, sponsorship, RPC/data, infrastructure, refunds, support, fraud, tax and compliance costs.
- Provider fee changes/disabled builder codes must not silently mutate a signed order or strand users without a documented exit/recovery path.

### 8.2 Builder rewards

- Track only actually approved program participation and recognized rewards.
- Keep projected/contingent incentives separate from earned/paid amounts.
- Do not rely on an automatic Sunday airdrop or finance operating costs from unapproved rewards.
- The 100/day and 10,000/day figures are relayer transaction quotas, not guaranteed numbers of customers/bets; setup and redemption also consume operations.

### 8.3 Gambo Fuel

Requested commercial concept: three free AI generations weekly, then a $4.99 credit pack for additional generation/analysis capabilities.

Must define before launch:
- Week/reset rules, pack credit quantity, per-action costs, expiry, refunds and free/paid credit ordering (D11).
- A billable draft generation versus an analysis report, and how an unusable or failed result is treated.
- Explicit payer: a room member cannot drain another user's credits by mentioning the agent.
- Idempotent reservation/debit/release so retries do not double-charge.
- Credits are not wager balances, transferable betting funds, investment yield or an automatic source of trade authorization.
- Payment-provider approval for this specific product, tax treatment, purchase receipts and refund/support process.
- Free access to position monitoring, manual exits, redemption/withdrawal and necessary security actions regardless of Fuel balance.

**Proposed billing policy:** reserve credits for an explicitly requested action; debit on an agreed successful deliverable; release on provider failure/unusable output. No charge for transport retries, routine quote refresh or unsolicited agent chatter. Requires founder approval.

An 85% gross margin is a hypothesis. At $4.99 gross revenue, 15% is about $0.75 for direct costs before adjusting for taxes/refunds and the agreed accounting basis. Measure model tokens, tool/data fees, payment costs and other direct costs per pack/action; do not assume this margin.

### 8.4 Advanced scans and auto-hedging

- Cross-market analysis must show sources, timestamps and mapping limitations; it is not a guaranteed positive-EV signal.
- “Auto-hedge” is an additional strategy, not an ordinary AI-generation button. Define permitted instruments, trigger conditions, maximum new spend, acceptable realized loss, trading window, expiry, cancellation, visibility and user-approved authority (D12).
- A session that can trade but cannot withdraw can still lose the user's full authorized trading capital. Withdrawal restriction alone does not make it low risk.
- Agent instructions, paid entitlement and cryptographic permission must be separate.
- Default to suggestions requiring confirmation unless the founder explicitly approves a separately specified bounded automation mode.

---

## 9. Safety, privacy and community requirements

- Enforce applicable age, location/residency, sanctions and provider/operator requirements before enabling financial actions; keep read/chat permissions distinct where lawful.
- Offer clear limits, cooling-off/self-exclusion and account-risk support appropriate to the chosen jurisdictions. Excluded users cannot re-enter through Tail, Fuel, another device or the agent.
- No pressure to raise stakes, loss-chasing prompts or “guaranteed profit” copy. The Co-Pilot's friendly tone does not excuse misleading financial claims.
- Wallet balances are not bank deposits or insured cash merely because displayed in dollars. Provide required plain-language disclosures without forcing chain jargon into routine use.
- Private-room messages, personal financial details, identity documents, secrets and LLM context need explicit access/retention controls. Prefer provider-hosted identity handling over storing documents unnecessarily.
- Authenticate links to real filled receipts server-side; a user-edited text/card cannot claim a nonexistent verified trade.
- Require user choices for public sharing and financial leaderboard visibility; a private invite does not authorize public OG exposure.
- User chat and provider descriptions cannot grant AI tools broader authority. Separate read, draft, quote, execute, redeem and withdraw capabilities.
- Stronger authentication for withdrawal, recovery, new devices and permission changes. Never substitute SMS-only security for all financial operations without a documented risk decision.
- Include moderation/report/block flows for harassment, impersonation, spam and malicious invitations.

---

## 10. Success criteria and non-functional targets

### 10.1 Product metrics

Measure with consent and without treating betting volume alone as product health:
- Take submission → valid reviewed draft; clarification/proxy/unavailable rates.
- Time and number of actions from take to ready slip.
- Auth/funding completion and failure causes.
- Reviewed intent → filled/partial/failed/unknown outcomes.
- Share → recipient open → join → independently confirmed Tail/Fade.
- Quote movement/price improvement and actual execution fees.
- Successful sell/redemption/withdrawal and time to resolution of stuck operations.
- Support, self-exclusion, dispute and security incident rates.
- Actual builder revenue, Fuel conversion/cost and repeat Squad participation.

### 10.2 Proposed measurable targets, not provider guarantees

- Supported mobile first-page LCP p75 ≤2.5 seconds under the agreed device/network test profile.
- Local input/confirmation feedback within 100 ms; never display an optimistic financial success as that feedback.
- Exact-match take → reviewable slip target p50 ≤2 seconds, p95 ≤5 seconds, excluding external auth/payment/verification delays; validate against real tool calls.
- Persisted chat delivery target p95 ≤1 second under the agreed load/region profile.
- Honor provider quote expiry, sequence/heartbeat health and order controls; do not invent a universal quote lifetime.
- Zero duplicate financial effects for the same intent/webhook/redemption; no debit above the authorized bound.
- Reconnection/resume restores authoritative pending states. External outages have explicit degraded modes.
- Validate iOS Safari, installed iOS PWA and Android Chrome on actual supported devices—not only desktop/mobile Chromium emulation.

Targets and workload assumptions need approval during technical planning. A fixed two-second setup/instant-fill promise is not an acceptance criterion we can honestly impose on an external provider.

---

## 11. Dependency gates and what remains unproved

| Gate | Required evidence before launch | Current status |
|---|---|---|
| G01 — financial model | Solo picks and real all-must-hit multi-leg parlays; group combines picks and money | Product model confirmed; provider/pool design unproved |
| G02 — eligible operating model | Supported countries, operator entity, age/AML/provider obligations and permitted sports products reviewed | Not established |
| G03 — account entitlements | Actual builder/relayer/fee permissions, quotas and required Combo/session-key onboarding | Not obtained/verified for Gambo |
| G04 — account/security | Pinned SDK, correct signer/Deposit Wallet mapping, consent/MFA, recovery and supported authorization | Not integrated |
| G05 — money route | Supported fiat → exact asset/chain/address → pUSD/trading balance → verified fiat exit, with fees and failures | Not demonstrated |
| G06 — market inventory | Actual examples/props, liquidity, protocol IDs, in-play rules and supported price/score feeds | Example coverage unverified |
| G07 — private Realtime | Privy identity compatibility, persistent membership/RLS, private channels, refresh/revocation tested | Not integrated |
| G08 — reference-price rights/mapping | Kalshi display permissions/rate limits, rule-equivalent coverage, fees and fixed-point implementation | Not integrated |
| G09 — operational correctness | Duplicate/partial/unknown states, reconciliation, exits, support, monitoring and recovery tested | Not implemented |
| G10 — mobile distribution | Share snapshots/privacy, HTTPS, PWA install, passkey/payment behavior and push on real devices | Not established for production |
| G11 — monetization | Actual enabled fee rate, credit-pack economics/terms and payment-provider acceptance | Not validated |
| G12 — release approval | Complete acceptance evidence and founder approval; no unapproved feature exclusions | Not started |

The supported launch set is the intersection of user/operator eligibility, venue product access, payment coverage and withdrawal support—not merely “outside the US.”

---

## 12. Build sequence — full-product delivery, not a demo plan

**No application implementation is authorized by this draft.** The sequence below is proposed for approval and effort sizing after the open decisions. Internal integration checks are gates toward the full product, not a replacement launch concept.

| Milestone | Work and deliverable | Exit criterion |
|---|---|---|
| M0 — specification agreement | Retain confirmed D01/D02/D09; resolve D03/D05/D13/D14 and review journeys, security and release scope | Approved PRD/decision log; agreed meaning of a Supertake and explicit requirements |
| M1 — provider/access feasibility | Prove G02–G08 with the actual operating model and accounts; verify market inventory and money routes | Evidence-backed architecture; no dependency disguised as an SDK toggle |
| M2 — financial foundation | Account lifecycle, eligibility, funding, exact single-outcome execution, sale, redemption authorization, fiat withdrawal and durable operation states | One eligible user completes a small supported deposit → purchase → sale → withdrawal; failure/recovery cases pass |
| M3 — take/parlay engine | Grounded AI, exact clarification, whole-bet stake, immutable quotes/consent and actual combined-position execution | All three supplied examples and partial/stale/failure cases meet the approved acceptance requirements |
| M4 — full Squad and optional pool loop | Rooms, chat, invites, member-owned legs, dedicated pool control/claims, admin submission, receipts and separate personal Tail/Fade | Prove the pooled-parlay path and contributor protections; personal Tail/Fade remains separate and uses fresh quotes |
| M5 — live/settlement/PWA | Sweat valuation, leaderboard privacy, supported score feed, early exits, resolution/redemption, PWA/push and notification preferences | Full game-to-money-out journey works on supported real devices through interruptions and disputed outcomes |
| M6 — monetization/advanced capability | Valid builder fee accounting/reward tracking; Fuel entitlement/payment/ledger; approved scans and separately scoped automation | Economic assumptions measured; no paywall on exits; automatic actions meet D12 if included |
| M7 — release readiness | Security/legal/provider review, load, wallet recovery, abuse/moderation, support, reconciliation runbooks and final full-scope audit | Approved restricted real-money beta/launch with complete evidence and incident ownership |

After M1, compatible product, social, financial and device workstreams can proceed in parallel. No credible calendar is set before provider gates, staffing and release scope are known. Any proposed deferral—including auto-hedging, a particular sport, in-play entry, a payment method or the reference badge—requires an explicit scope decision, not silent omission.

---

## 13. Current state: what is and is not approved work

A previous assistant built local unapproved interaction code before the founder requested implementation. **It does not satisfy this full PRD and is not an approved foundation.** The founder may later elect to retain, rework or discard individual pieces.

| Area | Actual state as of this draft |
|---|---|
| Requirements | This founder-review PRD and companion plans are being established; no sign-off yet |
| Existing local files | Next.js UI with public catalog/search, unsigned opinion links and local saves; previous test/build results only cover that limited code |
| AI | No model-backed Co-Pilot, grounded narrative resolution or AI billing |
| Financial integration | No Privy, funded wallets, current trading SDK integration, funding, withdrawals, real orders or authorized redemption |
| Multiplayer | No authenticated persistent Squad Rooms/chat or proven Privy/Supabase authorization |
| Live product | No verified live P&L/leaderboard, sell workflow, resolution orchestration or supported game-status feed |
| Platform | No approved production PWA/push/device matrix or public deployment |
| Revenue | No actual builder entitlement/revenue, reward approval, Fuel payment or credit ledger |
| Access constraints | Prior development checks could read public catalog data; public order-book requests returned a restriction error from that connection. This is not proof of a supported live trading route. |

No percentage-complete estimate is assigned. Passing earlier UI/unit tests is not evidence that financial, provider, regulatory or multi-user requirements are complete. No app code is changed as part of writing this PRD.

---

## 14. Decisions for founder review

All recommendations below remain proposals unless explicitly accepted.

| ID | Decision | Proposed starting position / consequence |
|---|---|---|
| D01 | Financial settlement model — confirmed | Solo picks or true parlays. Multi-leg Supertakes, including the optional pooled group mode, are real all-must-hit combined positions—not independent baskets. |
| D02 | Interpretation and final review — confirmed | Clarify ambiguities, offer actual choices and confirm exact selections before placement. No quiet semantic substitution; a group pick's owner approves its correction. |
| D03 | Which user countries and operator entity launch first? | Choose an actually supported intersection of venue/payment/withdrawal/legal eligibility; do not design for restricted users finding a workaround. |
| D04 | Is a risk/upside control needed, and what does it change? | No independent per-leg stake allocation inside the selected true parlay. Any control changing legs/thresholds needs a clear definition, owner confirmation and a fresh quote. |
| D05 | Combined execution, quote changes and unquotable legs | Use actual provider combined-position states. No independent-leg fallback. Pool formation/final authorization and failure/refund behavior still require decisions. |
| D06 | Which sports/market types, leg/stake limits and in-play entries are required at release? | No unapproved three-leg/match-winner/pregame-only restriction. Live monitoring/exits are requested; new in-play entry limits need an explicit policy. |
| D07 | What can be public outside the Squad, and which leaderboard amounts are visible? | Private by default; explicit redacted/public take snapshot; financial visibility opt-in. Confirm intended virality/privacy trade-off. |
| D08 | What should one tap authorize, and when must passkey/MFA recur? | Clear frozen-intent confirmation; stronger checks for risk/recovery/withdrawal. Verify enforcement on the actual signing path. |
| D09 | Group pick ownership and submit authority — confirmed | Contributors control their own picks; no unanimous veto over others' picks; creator/admin submits the combined shared parlay. AI-credit payer policy still needs definition. |
| D10 | Is “Sharp Edge” a brand label or a forecast/EV claim? | Only substantiated equivalent-market price comparison; recommend “Better quoted price” until stronger evidence/claims are approved. |
| D11 | Builder rate, Fuel pack size/reset/expiry, costs and refund policy? | Stay within actual enabled fee caps; define the $4.99 pack and three-free-weekly rules before promising margin or entitlements. |
| D12 | Must automatic hedging ship at initial launch, and what exact authority/limits does it have? | Captured in full scope but gated behind a separate bounded strategy/consent/security spec. No automatic wallet authority from purchasing Fuel. |
| D13 | How do group contributions become protected ownership, proceeds and refunds? | Actual pooling is confirmed. Stake-proportional distribution is recommended, not approved. Control/custody, final authorization, cutoff, leaving and failed-pool refunds need a verified design. |
| D14 | Who may cash out which part of the group position? | Own-share exit for every member is the current UX recommendation, not accepted policy. Prove partial sales/claims; do not assume anyone can exit the full pool. |

### First review, to avoid an interrogation

D01, D02 and the group pick/submit portion of D09 are confirmed. Review the [visual product atlas](diagrams/gambo-product-suite.html) first, then resolve D03 (eligible operating model), D05 (quote/formation failures), D13 (pool ownership/refunds) and D14 (group exit). Keep solo as the core; optional group governance must not redefine the whole product.

---

## 15. Definition of done for the full product

The release is not complete merely because a user can generate or share a card. It is complete only when the approved scope is demonstrated end-to-end:

1. A real user's natural-language take maps to inspectable supported contracts without hidden semantic changes.
2. That eligible user understands the settlement model, maximum cost, fees, payout scenarios and meaningful risks.
3. Account setup, funding, explicit authorization and actual execution work with truthful partial/unknown/failure states.
4. Their Squad can discuss and independently Tail/Fade using fresh quotes and personal accounts, or explicitly contribute a pick and money to the approved pooled-parlay feature with protected claims and the agreed admin/exit rules.
5. Live display, early sale, venue resolution, authorized redemption and fiat withdrawal reconcile correctly.
6. Shared cards, notifications and leaderboards reflect real authorized state and respect privacy.
7. Builder fees, rewards and Fuel are accounted for truthfully; paid features never bypass financial permissions or trap exits.
8. Provider entitlements, eligibility, device support, security controls, support/recovery and operational ownership are proved and approved.
9. The founder signs off on the resulting full experience and any explicitly agreed release exclusions before launch.
