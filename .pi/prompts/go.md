---
description: Advance Gambo through bounded implement/check/commit/push checkpoints
argument-hint: "[checkpoints=3, maximum 5]"
---
Continue implementing Gambo, not just planning it. Run up to ${1:-3} useful engineering checkpoints (integer 1–5), stopping earlier for a genuine blocker or user interruption. This is a bounded in-session work loop, not a background daemon or authority to incur costs.

Read AGENTS.md, docs/PRD.md, docs/WORK-LOOP.md and the current relevant source. Focus on the solo core: take → exact slip → personal account/funding → explicit reviewed authorization → actual position → exit/redemption/withdrawal. iMessage is sharing/discovery, not a replacement trading surface. Squads come later; never pool funds.

For each checkpoint:
1. Inspect Git status and the next READY task in docs/WORK-LOOP.md. Preserve unrelated user work. Verify origin is the owner-controlled private YG4PRESIDENT/gambo repository before any push. Never force-push, rewrite shared history, publish the repository or commit secrets/generated builds.
2. Implement a useful connected slice against actual installed SDK/contracts. Read installed Next guides before Next changes. No new speculative frameworks, fake provider success, broad test-count projects, silent Single/Combo/Basket substitution, automatic financial signing or retry of an uncertain purchase.
3. Run the narrow ownership/money/semantic checks affected, plus relevant typechecks/lint. Run browser or native acceptance when the changed flow needs it; do expensive exports/builds once per coordinated batch, not in eleven workspaces. A test fixture is not a provider connection or live-money acceptance.
4. Update docs/WORK-LOOP.md honestly: completed code, local evidence, still-unconnected adapters and exact owner blockers. Review the diff and secret exclusions; stage only reviewed task files, commit descriptively, then push the verified private origin. Confirm local HEAD equals origin/main (or the explicitly agreed task branch). If push fails, retain the local commit and report it rather than claiming backup succeeded.
5. Continue to the next READY engineering task within the checkpoint bound. If a task needs founder action, mark it BLOCKED and move to another independent READY task. Stop rather than repeatedly polling, fabricating approval or expanding scope when nothing useful is unblocked.

No signup/terms acceptance, billing change, purchase, public hosting/deployment, remote migration, store submission or live-money action without specific separate approval. Git commits/pushes to the verified private owner repository are authorized. Secrets belong only in ignored local files/managed server configuration, never chat or Expo public variables. Prove money-out before enabling deposits. Preserve uncertain operation identity on restart, account change and links.

At the end, report briefly: what actually works now, checks run, commit/push state, next READY task, and only the founder actions currently needed. Do not claim a loop remains running after this bounded run ends.
