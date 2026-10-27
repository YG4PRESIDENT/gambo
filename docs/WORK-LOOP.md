# Gambo — implementation loop

Core: **take → exact slip → personal approval/funds → explicit Lock In → owned bet → money out**. The primary app is Expo native/web. iMessage shares a non-financial snapshot/link; it is not a bot with trading authority. Solo first; no pooled money.

## How to run

Start Pi in this repository (`cd ~/Projects/gambo && pi`), grant project trust after reviewing `.pi/prompts/go.md`, then use `/go` or `/go 2`. In an existing session already rooted here, `/reload` discovers the template. A session rooted in the home directory will not discover this project-local command.

`/go` is a prompt-driven, **bounded in-session implement/check/commit/push loop**, default three checkpoints, maximum five. It is not an unattended daemon, timer or separate process. It stops at the bound, interruption, or when only owner/provider blockers remain. It does not grant spending, deployment, signup, remote-SQL or money authority.

## Locked implementation order

**Option A: Expo → full Node API + durable Node worker → managed Postgres.** Keep Privy/SQL locks/real rails; no edge-runtime/vendor rewrite. Guest take/market parsing and slip customization precede identity. Owned Save/Lock In gates login; explicit funding is contextual, never purchase consent. Work in order: **Node money-out → live purchase → uncertain submission**, then native/web hooks, then dependency security/connected E2E. [Node slice status](implementation/NODE-FINANCIAL-ADAPTERS.md).

## Queue

| ID | Status | Connected outcome / acceptance |
|---|---|---|
| W01 | DONE | Private source backup: `https://github.com/YG4PRESIDENT/gambo`, main baseline `293b3ec`; secret-pattern review before upload; bounded `/go` workflow. MFA/branch protection are separate owner settings, not attested. |
| W02 | LOCAL JOURNEYS PASS; hosted restore pending | Owned list/history and explicit resume contracts implemented. Current browser save/reload/blank/shared-copy journeys pass; native exact save/cold-restart restore observed. Real authenticated cross-device history still needs W05. Unknown operations block blanking/replacement. |
| W03 | IMPLEMENTED; local SQL checks | Enforce one purchase intent across quotes/revisions of the same owned draft; atomic revocation only before submission, no cancellation/clearing of unknown outcomes; explicit terminal-status acknowledgement. |
| W04 | LOCAL NATIVE/WEB REVIEW PASS | Take-first Create, dedicated real-market discovery/rules/outcome screen, manual picks without inventing an opinion, explicit modes/cap/save and collapsed publication controls. Human-readable account/recovery/candidate terms retained. Eight actual native screenshots and terminal flows in `docs/review/`; physical/provider acceptance pending. |
| W05 | BLOCKED: owner setup | Hosted Privy identity + Supabase draft/link acceptance. See [the two immediate setup actions](setup/FOUNDER-NEXT.md). No remote SQL without approval. |
| W06 | NODE PURCHASE WIRED; provider acceptance pending | Real SDK Single/Combo quote factories and original authorized submissions, explicit fee evidence/expiry and fresh funds checks are wired. Trusted policy issuer, actual account/fee/route acceptance and wallet setup execution remain pending. App env geo filters cannot authorize global-route US trading. [Slice 2](implementation/SLICE-2-NODE.md). |
| W07 | BLOCKED: provider/spend approval | Connect the constrained AI adapter/model after use-case and API spend approval. Manual exact-term clarification remains usable meanwhile. |
| W08 | NODE SELL + DURABLE WORKER WIRED; acceptance pending | Separate side-1 CLOB FOK/actual Combo SELL RFQ reviews/submissions; shared BUY/SELL/wallet locks; leased read-only Data API/Relayer/chain receipt recovery. Existing owner-EOA transfer/bounded redemption retained. No custom backend bank payout in v1. Hosted scheduling, complete portfolio/basis materialization, additional crypto/client off-ramp coverage and deposits/conversion remain unfinished. Collateral return stays inspection-only. |
| W09 | TRIAGE + BOUNDED BROWSER DONE; full builds/device still BLOCKED | Fresh audit confirms 36 vulnerable package entries (23 high / 13 moderate); engineering remediation is still a release blocker, not a founder-account task. Current 8 desktop/mobile-web flows pass against local Metro without a Next build; native storage/restart captured using a reused simulator shell. Latest checkpoint: 5.2 GiB disk free and about 15 GiB swap used; recheck resources, serialize work and free adequate build headroom before full builds. Verify existing physical profiles; no membership purchase/provisioning update. Android tooling remains incomplete. |

## Checkpoint rules

- Work on one connected outcome, run focused checks, update this queue, review/stage explicit files, commit and push the verified **private** owner repository. Do not commit only paperwork while unblocked product work exists.
- No force pushes, secret/build commits or deployment side effects. Stop on unexplained dirty user work or a changed/unverified remote. Confirm push success before reporting it.
- Keep tests proportional to money/ownership/semantics and the changed journey. No broad test-count expansion; one coordinated final build/export/browser pass per batch.
- A coded interface, configured key, local signature, simulator build or green test is not a working financial provider, permitted customer jurisdiction or store approval.
- An uncertain submission stays uncertain. No client reset, copied link, AI response or funding callback may grant a retry purchase or erase operation identity.

## Latest evidence / owner boundary

Before this loop: all 11 specialist slices integrated; 116 domain/API/PostgreSQL/cryptographic checks, 8 Expo browser and 14 legacy browser flows, typechecks/lint/Next build and three-platform JS exports passed. The earlier unsigned iOS simulator binary predates that integration. New checkpoints must record their own affected checks rather than treating that baseline as proof of new behavior.

Recovery adds owned full-history restore, explicit local replacement/blank flow, strict terminal acknowledgement, pre-submission-only atomic revocation and a current-revision/draft-locked purchase guard. The native review checkpoint then simplifies Create/market selection, fixes manual-only composition and supplies actual screenshots/full flow diagrams. Current 119 serialized source checks, backend/native/web types and lint pass. All 8 desktop/mobile-web flows pass with one worker against existing local Metro (explicit catalog/share fixtures; zero API POSTs in save/blank/shared-copy journeys); this is not the still-pending production-backed browser/build/export pass. Real Gamma selection and native SecureStore six-decimal save/cold-restart restoration were observed in an existing simulator development shell, with its original native dylib retained. No new full native build or physical/hosted/provider acceptance is claimed. Fresh advisory triage remains a release blocker. Review evidence and limitations: [app review](review/README.md). Source stays on `feat/solo-recovery`; stable `main` is not silently promoted.

Latest Node checkpoint: backend/native/web types and lint pass; all 131 serialized source checks pass, with explicit SDK/provider fixtures distinguished from acceptance. Disabled worker CLI boots successfully; no enabled worker was started. Production browser/build/export and physical acceptance were not rerun. Slice 3 remains native/web signing/funding/off-ramp and guest Save/Lock In connection plus dependency remediation/connected E2E. Current provider/issuer acceptance and hosted scheduling are separate unfinished work, not solved by env allowlists.

GitHub source backup is now real; hosted Privy/Supabase, verified domain, AI/payment/venue accounts and approvals are not assumed. No public deployment, remote migration, new billing, store submission or real-money action has occurred. Founder controls accounts, accurate company/identity information, agreements and spending. [One coordinated outside-setup blitz](setup/BLITZ.md) separates founder account/approval decisions from unfinished engineering; [full later gates](setup/FOUNDER-CHECKLIST.md).
