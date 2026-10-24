# Gambo — visual product atlas

> **SUPERSEDED EXPLORATION.** The pooled-group diagrams below are explicitly rejected by the current requirements. Phase 2 is collaborative drafting plus independently funded/executed personal positions—no pool or admin custody. Use the [current product contract](../PRD.md) and [implementation tasks](../BUILD-PLAN.md), not this atlas, to build. The historical artifact is preserved, not a current blueprint.

Open **[gambo-product-suite.html](gambo-product-suite.html)** in a browser. It is one self-contained planning document with nine inline SVG diagrams, not an app demo or money-moving implementation.

## Chapters

1. Entire suite: solo first, optional shared parlay, common capabilities.
2. Solo journey: what the customer sees versus the hidden service work.
3. AI interpretation: exact matching, clarification and the reviewed slip.
4. Group journey: own picks/contributions and creator/admin submission.
5. Pool ownership: personal funding → actual pool → one parlay → member proceeds.
6. Social participation: sharing, private Rooms, joining a pool versus personal Tail/Fade.
7. Position lifecycle: pending/fills, exits, venue resolution, redemption and bank payout.
8. Technical foundation: target providers, policy, data, workers and unresolved pool design.
9. Monetization: builder fees, Fuel and contingent program rewards.

The final table distinguishes confirmed direction, proposed policies, provider gates and actual implementation gaps.

## Historical context — superseded

Historical direction captured when this atlas was authored (now superseded): solo picks/parlays are the main product; group building is optional; members contribute picks and money; multiple legs form a real all-must-hit parlay; a contributor owns their own pick; no unanimous pick veto; creator/admin finalizes/submits; AI clarifies meaning before financial confirmation.

Those former pool-ownership/payout/exit questions are no longer current requirements. The replacement is one shared Squad draft with independently authorized personal positions and independent user exits. No multi-owner pool is being implemented.

## Style and provenance

Approach: [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design). Editorial hierarchy, one focal accent, hairlines, absolute 4px-grid geometry, orthogonal connectors and accessible SVG title/description pairs. The neutral reference styling is for this document; it is not a Gambo brand approval or a copy of the earlier unapproved app preview.

System serif/sans/mono fallbacks are intentional. The atlas has no JavaScript, external fonts/images or network requests. Each full-width diagram scrolls locally on a narrow display instead of shrinking the type or overflowing the page. Browser printing has a landscape layout.

## Regenerate / verify

These scripts generate/check documentation only; they do not touch `src/`, start the app, invoke providers or place trades.

```sh
python3 docs/diagrams/build_atlas.py
node docs/diagrams/check_atlas.mjs
```

The checker uses the project's existing Playwright installation. Its screenshots/report default to `/tmp/gambo-product-atlas/`; override with `ATLAS_SCREENSHOTS` if desired. It checks text bounds, node overflow, connectors through nodes, primary-node/edge budgets, mobile scroll behavior, browser exceptions and unexpected network requests.

The repository's packaged `self_check.py --offline` was also run against the final HTML. It passed SVG accessibility, source-safety and viewBox checks.

## Deliberate compression

The diagrams show the whole product, not every API, database entity, retry loop or permission attribute. Low-level details remain in [the PRD](../PRD.md), [technical plan](../TECHNICAL-PLAN.md) and [provider audit](../PROVIDER-AUDIT.md). No requested major product area was silently dropped; unsettled financial rules stay visibly unsettled.
