# Gambo — implementation loop

Core: **take → exact slip → personal approval/funds → explicit Lock In → owned bet → money out**. The primary app is Expo native/web. iMessage shares a non-financial snapshot/link; it is not a bot with trading authority. Solo first; no pooled money.

## How to run

Start Pi in this repository (`cd ~/Projects/gambo && pi`), grant project trust after reviewing `.pi/prompts/go.md`, then use `/go` or `/go 2`. In an existing session already rooted here, `/reload` discovers the template. A session rooted in the home directory will not discover this project-local command.

`/go` is a prompt-driven, **bounded in-session implement/check/commit/push loop**, default three checkpoints, maximum five. It is not an unattended daemon, timer or separate process. It stops at the bound, interruption, or when only owner/provider blockers remain. It does not grant spending, deployment, signup, remote-SQL or money authority.

## Locked implementation order

**Option A: Expo → full Node API + durable Node worker → managed Postgres.** Keep Privy/SQL locks/real rails; no edge-runtime/vendor rewrite. Guest take/market parsing and slip customization precede identity. Silent guest autosave precedes the Continue/Lock In login boundary; explicit funding is contextual, never purchase consent. Work in order: **Node money-out → live purchase → uncertain submission**, then native/web hooks, then dependency security/connected E2E. [Current consumer/sandbox checkpoint](implementation/CONSUMER-SANDBOX.md) · [Node financial foundations](implementation/SLICE-2-NODE.md).

## Queue

| ID | Status | Connected outcome / acceptance |
|---|---|---|
| W01 | DONE | Private source backup: `https://github.com/YG4PRESIDENT/gambo`, main baseline `293b3ec`; secret-pattern review before upload; bounded `/go` workflow. MFA/branch protection are separate owner settings, not attested. |
| W02 | LOCAL JOURNEYS PASS; hosted restore pending | Owned list/history and explicit resume contracts implemented. Current browser save/reload/blank/shared-copy journeys pass; native exact save/cold-restart restore observed. Real authenticated cross-device history still needs W05. Unknown operations block blanking/replacement. |
| W03 | IMPLEMENTED; local SQL checks | Enforce one purchase intent across quotes/revisions of the same owned draft; atomic revocation only before submission, no cancellation/clearing of unknown outcomes; explicit terminal-status acknowledgement. |
| W04 | CONSUMER WEB PASS; native rebuild pending | Dollar stakes/chips, silent autosave, one Continue/Lock In CTA, exact picks, estimates/collapsed fees and secondary sharing. Current desktop/mobile-web journeys pass. Eight native captures remain historical, not current UI/binary or physical acceptance. |
| W05 | LOCAL POSTGRES MIGRATED; identity/hosting blocked | All 15 financial migrations applied/verified on actual local PostgreSQL 17. No hosted target or Privy configuration exists. No live customer/policy fixtures seeded; Sandbox accounts use separate local tables. Hosted identity/storage/link acceptance remains pending; local database success is not hosted setup. |
| W06 | NODE PURCHASE WIRED; provider acceptance pending | Real SDK Single/Combo quote factories and original authorized submissions, explicit fee evidence/expiry and fresh funds checks are wired. Trusted policy issuer, actual account/fee/route acceptance and wallet setup execution remain pending. App env geo filters cannot authorize global-route US trading. [Slice 2](implementation/SLICE-2-NODE.md). |
| W07 | BLOCKED: provider/spend approval | Connect the constrained AI adapter/model after use-case and API spend approval. Manual exact-term clarification remains usable meanwhile. |
| W08 | CLIENT MONEY-OUT + LOCAL WORKER WIRED; acceptance pending | Separate BUY/SELL/Batch signing, durable pre-sign references, no automatic re-sign/replay, original status recovery and exact review UI. Bounded canonical on-chain portfolio reads remain partial; reservations/FIFO/redemption scope and complete history are unfinished. Exact approved recipient USDC.e unwrap now joins the owner transfer journal, with official SDK/ABI/SQL checks; no live unwrap acceptance. Real funding/client off-ramp still fails closed; Sandbox is separate. User explicitly requested a running read-only local worker; no live order or provider acceptance. |
| W09 | AUDIT CLEAN; device/financial acceptance pending | All installed Zod paths now 4.6.7 after requested, compatibility-tested override. Fresh audit: 0 vulnerabilities; no forced solver flags, vulnerable v3 shim or suppression. 147 source checks, types/lint, Expo compatibility, Next production build, 12 ordinary Expo + 14 legacy regressions and all-platform JS/Hermes exports pass. Native rebuild/physical/hosted/financial acceptance remain pending. |
| W10 | LOCAL SANDBOX FULL FLOW PASS | Explicit separate virtual-money realm, local EIP-712 identity/signing, PostgreSQL CAS/receipts, Single/Combo purchase → My Bets → cash-out/settlement → top-up/recipient withdrawal. Eight real local browser journeys pass, including guest login without buying and lost-ack read-only recovery. Does not enable or prove real provider finance. |

## Checkpoint rules

- Work on one connected outcome, run focused checks, update this queue, review/stage explicit files, commit and push the verified **private** owner repository. Do not commit only paperwork while unblocked product work exists.
- No force pushes, secret/build commits or deployment side effects. Stop on unexplained dirty user work or a changed/unverified remote. Confirm push success before reporting it.
- Keep tests proportional to money/ownership/semantics and the changed journey. No broad test-count expansion; one coordinated final build/export/browser pass per batch.
- A coded interface, configured key, local signature, simulator build or green test is not a working financial provider, permitted customer jurisdiction or store approval.
- An uncertain submission stays uncertain. No client reset, copied link, AI response or funding callback may grant a retry purchase or erase operation identity.

## Latest evidence / owner boundary

Before this loop: all 11 specialist slices integrated; 116 domain/API/PostgreSQL/cryptographic checks, 8 Expo browser and 14 legacy browser flows, typechecks/lint/Next build and three-platform JS exports passed. The earlier unsigned iOS simulator binary predates that integration. New checkpoints must record their own affected checks rather than treating that baseline as proof of new behavior.

Historical native review observed real Gamma selection and exact SecureStore save/cold restore in an existing simulator shell; its original native dylib predates current integration/dependency patches. Those [captures](review/README.md) are not current native-binary or physical acceptance. The current slice separately reran source/types/lint, a production Next build, Expo/Metro and legacy browser journeys, and all-platform JS exports. Guest saves/shared copies and restored uncertain money-out fixtures issue no financial POSTs. None is a live-provider financial journey.

Historical Slice 3 checkpoint (`192bd19`): 137 serialized checks, backend/native/web types, lint, Expo peer check, current Next build, 12 Expo browser + 14 legacy regressions and iOS/Android/web JS/Hermes exports pass. Four dependency advisory families are remediated; the 25-entry Zod blocker remains. All 14 migrations now exist on real local Postgres with zero financial assessments and verified application read-only policy privileges. `npm run solo:local` starts/reuses the owned local API, explicitly requested read-only worker and Expo at **http://localhost:8081**; `npm run solo:stop` preserves its database. This is not `/go` automation, hosted scheduling, live financial enablement or authority to sign. No complete Solo purchase-to-withdrawal acceptance occurred. Wallet setup executors, issuer ingestion, full portfolio/funding/redemption/off-ramp and actual provider/device coverage remain engineering work. [Exact scope](implementation/SLICE-3-CLIENT.md).

Current consumer/sandbox checkpoint: 147 checks, 8 full local Sandbox + 12 non-sandbox Expo + 14 production-backed legacy browser journeys, types/lint/compatibility/build/exports pass; audit is clean. All 15 financial migrations are local; the separately labeled Sandbox defaults on in `solo:local`. Exact recipient USDC.e unwrap is source-wired, not live accepted. [Current scope and boundaries](implementation/CONSUMER-SANDBOX.md).

GitHub source backup is now real; hosted Privy/Supabase, verified domain, AI/payment/venue accounts and approvals are not assumed. No public deployment, remote migration, new billing, store submission or real-money action has occurred. Founder controls accounts, accurate company/identity information, agreements and spending. [One coordinated outside-setup blitz](setup/BLITZ.md) separates founder account/approval decisions from unfinished engineering; [full later gates](setup/FOUNDER-CHECKLIST.md).
