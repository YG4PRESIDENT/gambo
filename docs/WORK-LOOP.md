# Gambo — implementation loop

Core: **take → exact slip → personal approval/funds → explicit Lock In → owned bet → money out**. The primary app is Expo native/web. iMessage shares a non-financial snapshot/link; it is not a bot with trading authority. Solo first; no pooled money.

## How to run

Start Pi in this repository (`cd ~/Projects/gambo && pi`), grant project trust after reviewing `.pi/prompts/go.md`, then use `/go` or `/go 2`. In an existing session already rooted here, `/reload` discovers the template. A session rooted in the home directory will not discover this project-local command.

`/go` is a prompt-driven, **bounded in-session implement/check/commit/push loop**, default three checkpoints, maximum five. It is not an unattended daemon, timer or separate process. It stops at the bound, interruption, or when only owner/provider blockers remain. It does not grant spending, deployment, signup, remote-SQL or money authority.

## Queue

| ID | Status | Connected outcome / acceptance |
|---|---|---|
| W01 | DONE | Private source backup: `https://github.com/YG4PRESIDENT/gambo`, main baseline `293b3ec`; secret-pattern review before upload; bounded `/go` workflow. MFA/branch protection are separate owner settings, not attested. |
| W02 | IMPLEMENTED; final journey recheck pending | Owned saved-slip list/history and explicit resume; restart/account conflicts retain the local slip, fresh review required, no automatic quote or purchase. Safe explicit blank-slip flow must not erase an uncertain operation. |
| W03 | IMPLEMENTED; local SQL checks | Enforce one purchase intent across quotes/revisions of the same owned draft; atomic revocation only before submission, no cancellation/clearing of unknown outcomes; explicit terminal-status acknowledgement. |
| W04 | LOCAL USABILITY PASS IMPLEMENTED | Take/clarification, wallet ownership and operation-recovery screens now use human-readable terms/status rather than raw JSON. Full exact candidate/settlement text remains visible; physical usability acceptance is pending. |
| W05 | BLOCKED: owner setup | Hosted Privy identity + Supabase draft/link acceptance. See [the two immediate setup actions](setup/FOUNDER-NEXT.md). No remote SQL without approval. |
| W06 | BLOCKED: provider facts/access | Reviewed type-3 deployment/approvals/L2 executor, actual OPEN policy and authoritative quote/fee/depth factories. Default financial routes remain disabled; a flag is not approval. |
| W07 | BLOCKED: provider/spend approval | Connect the constrained AI adapter/model after use-case and API spend approval. Manual exact-term clarification remains usable meanwhile. |
| W08 | BLOCKED: approved money routes | Actual redemption, supported money-out and then deposits/conversion, venue observers and scheduled reconciliation. SELL, Basket execution and confirmed spendable funds need their actual purpose-specific integrations. |
| W09 | LIGHTWEIGHT TRIAGE READY; builds/device BLOCKED by disk | Triage release security advisories; finish targeted browser/lifecycle checks. Paired iPhone and existing Apple signing identities are available. Verify permitted existing profiles; no new membership purchase/provisioning updates. The 8 GiB Mac has over 16 GiB swap and under 200 MiB free; close other heavy work/free disk before another native build. Android tooling remains incomplete. |

## Checkpoint rules

- Work on one connected outcome, run focused checks, update this queue, review/stage explicit files, commit and push the verified **private** owner repository. Do not commit only paperwork while unblocked product work exists.
- No force pushes, secret/build commits or deployment side effects. Stop on unexplained dirty user work or a changed/unverified remote. Confirm push success before reporting it.
- Keep tests proportional to money/ownership/semantics and the changed journey. No broad test-count expansion; one coordinated final build/export/browser pass per batch.
- A coded interface, configured key, local signature, simulator build or green test is not a working financial provider, permitted customer jurisdiction or store approval.
- An uncertain submission stays uncertain. No client reset, copied link, AI response or funding callback may grant a retry purchase or erase operation identity.

## Latest evidence / owner boundary

Before this loop: all 11 specialist slices integrated; 116 domain/API/PostgreSQL/cryptographic checks, 8 Expo browser and 14 legacy browser flows, typechecks/lint/Next build and three-platform JS exports passed. The earlier unsigned iOS simulator binary predates that integration. New checkpoints must record their own affected checks rather than treating that baseline as proof of new behavior.

This checkpoint adds owned full-history restore, explicit local replacement/blank flow, strict terminal acknowledgement, pre-submission-only atomic revocation, and a database-locked purchase guard across quotes/revisions. Older saved-revision signatures cannot claim after a newer edit. Account wallet/operation screens no longer dump raw JSON. Final serialized source checks passed (119 checks, native/web/backend types, lint), including current-revision/draft-wide claim safety and revoke-versus-claim tests. The first browser pass had 6 passes and 2 locator ambiguities, now corrected but final rerun is pending due to disk pressure. Recovery work is backed up on `feat/solo-recovery`; stable `main` retains the baseline/workflow until final journey checks permit merging. No new physical-native acceptance is claimed. Validation workers are now bounded/serialized to reduce swapping; no safety validation is disabled.

GitHub source backup is now real; hosted Privy/Supabase, verified domain, AI/payment/venue accounts and approvals are not assumed. No public deployment, remote migration, new billing, store submission or real-money action has occurred. Founder controls accounts, accurate company/identity information, agreements and spending. [Immediate owner actions](setup/FOUNDER-NEXT.md); [full later gates](setup/FOUNDER-CHECKLIST.md).
