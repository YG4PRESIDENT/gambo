# Gambo — outside-the-app setup blitz

**One checklist, not a request to create every account.** Start with **A**. Provider/legal acceptance in **B** can take longer than one session. Account setup alone will not finish the financial engineering.

## Already handled by engineering

- [x] Verified owner-controlled **private** [GitHub backup](https://github.com/YG4PRESIDENT/gambo), feature branch and draft PR. GitHub MFA/recovery/branch protection are not attested.
- [x] Ignored root/client `.env.local` files prepared without overwriting existing files; owner-only file permissions. A fresh local server credential-encryption key was generated privately. It is **not a wallet key** and enables no provider.
- [x] Current native JavaScript rendered in a custom simulator development client; real NFL outcome selection, six-decimal cap, immutable save and cold-restart restore exercised. [Real screenshots](../review/README.md).
- [x] Local draft/ownership/purchase-intent/recovery contracts and **14 SQL migrations** implemented and locally checked. **No remote migration applied.**

Use `npm run setup:check` for **presence-only**, value-redacted configuration status. `npm run setup:local` only creates missing ignored templates; it never replaces your configuration or contacts providers. Keep the local encryption key private and preserve it securely before storing any real encrypted credentials. Future hosting must use managed server secrets, not a committed environment file.

## A. First coordinated session: development identity + persistence

| Done | Outside action / your decision | What I handle after your approval |
|---|---|---|
| [ ] | Free **15–20 GiB** of disk headroom / close competing heavy work. This 8 GiB Mac still swaps heavily; the review only reused a native shell, not a full build. | Serial builds/tests; verify existing Apple profiles without buying membership or automatically updating provisioning. No unrelated apps/files are removed. |
| [ ] | Log in to [Supabase](https://supabase.com/dashboard). Reuse or create an owner-controlled **development** project; approve organization, permitted region, terms and any budget. | Configure server-only persistence, inspect the named dev project, review all 14 migrations and request **separate explicit remote-SQL approval**, then test owned drafts/history and ordinary-client denial. |
| [ ] | Log in to [Privy](https://dashboard.privy.io/). Reuse or create a **development** app/native client; accurately disclose sports/financial use, approve permitted use, login methods and plan/budget. | Configure allowed development origins and `app.gambo.mobile` native identifiers; connect JWT verification, native/web sign-in/recovery and owner-scoped synchronization. No wallet replacement after a recovery error. |
| [ ] | Enter provider values directly into the ignored files below, or use a separately approved secure configuration session. **Do not paste secrets into chat.** | Check matching app/client IDs, configured origins and real hosted acceptance. A presence check is not connection proof. |
| [ ] | After review, approve remote application **only to the named Supabase development project**. This approval has not been given. | Apply the specifically reviewed migrations, verify permissions and hosted recovery; no production migration, funding or trade. |

**Configuration handoff (names only):**

- Root `.env.local`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PRIVY_APP_ID`, public `PRIVY_VERIFICATION_KEY`.
- `apps/client/.env.local`: public `EXPO_PUBLIC_PRIVY_APP_ID`, `EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID`.
- Naming references: root and client `.env.example`. Service-role, AI, builder and encryption secrets never belong in Expo public variables.
- We configure actual permitted web origins; native devices need a reachable development API, not their own `127.0.0.1`. Use an appropriate trusted HTTPS development endpoint for authenticated cross-device testing.

**A is finished when:** one real development user signs in, saves an owned immutable slip, closes/reopens the app, and explicitly restores that same owned history on another client. No quote, signature or financial action occurs during recovery.

## B. Legitimate financial route: establish feasibility before funding

| Done | Founder / provider decision | Engineering still required |
|---|---|---|
| [ ] | Identify intended customer **countries/states**, actual US LLC/operator details and authorized representative. Obtain appropriate legal advice and provider acceptance for that operator/use case. Foreign hosting is not clearance. | Implement trustworthy, current, owner/action-specific eligibility and restricted/close-only behavior. A kill switch or guessed request header cannot supply approval. |
| [ ] | Obtain accepted venue/builder access, market/data rights, CLOB/Combo entitlements and authoritative fee/rounding/compatibility information. Approve actual agreements and costs. | Connect reviewed type-3 wallet deployment, bounded approvals and L2 setup; actual Single/Combo quote/submission/receipt adapters and read-only reconciliation. Credentials alone do not make these work. |
| [ ] | V1 scope is **supported crypto withdrawal and a supported client-hosted off-ramp, not custom backend ACH/card payout**. Verify actual asset/chain/destination/widget coverage, fees and provider identity requirements. Do not fund a wallet yet. | Implement and verify exact personal payout/transfer plans and receipts; independently implement SELL/redemption. Then connect supported funding/conversion into spendable pUSD. USDC delivery is not pUSD balance proof. |
| [ ] | Separately approve any scoped provider test and its explicit spending limit, if ever needed. Ordinary UI testing gives no such approval. | Run only the approved test, preserve original operation identity and report actual outcomes. Unknown submissions are not retried as new purchases. |

**B is finished only when:** accepted operator/customer use, personal wallet readiness, actual executable terms/fills and a supported money-out path have independent evidence. Deposits stay disabled until that path is proven. No pooled wallets or group custody.

## C. Other outside decisions — only when needed

| Done | Your approval / account action | What I handle |
|---|---|---|
| [ ] | **AI:** owner-controlled API project/key, permitted use, chosen model and explicit budget/cap. A ChatGPT/Pi subscription is not automatic API-spending approval. | Actual constrained structured-provider integration and failure handling. AI may suggest exact candidates, never sign or invent authority. Manual selection already works. |
| [ ] | **HTTPS/domain/hosting:** identify an owned domain and approved hosting plan/region/budget; specifically approve any deployment. No domain purchase or public deployment is assumed. | Server configuration, secret isolation, web/native origins, verified link association, deployment checks and real Messages share/recipient acceptance. |
| [ ] | **Physical iPhone:** approve use of the existing Apple team/profile for the paired device. We first verify its suitability; existing certificates do not prove provisioning. | Build/install a current **custom Expo development client**, then test storage, login/recovery, background/resume, links, money display and guarded confirmation. No financial transaction implied. |
| [ ] | **Distribution, later:** appropriate Apple/Google account ownership, real-money product classification, territories/age/legal/provider permission, privacy/support details, terms and any enrollment/submission spend. | Native release hardening, Android toolchain/device verification, store metadata/build preparation and approved submissions. No WebView/billing disguise or assumed store approval. |

## Not founder chores / not finished just by adding keys

Node quote/submission/SELL adapters and leased read-only observers are now coded ([Slice 2](../implementation/SLICE-2-NODE.md)); accepted provider/fee/policy integration is not attested. Remaining engineering includes hosted observers/receipt acceptance, missing money-route coverage/client hooks, Basket aggregate execution/partial recovery, authenticated/device acceptance, security-advisory remediation, abuse controls, observability and release verification. Custom backend ACH/card payout is not a v1 task. Missing access blocks real acceptance; it does not turn unfinished code into a working provider.

We can drive the approved configuration together while you handle login/OTP, accurate company/identity facts, agreements and spending decisions. **No signup/terms acceptance, purchase, billing change, public deployment, remote migration, store submission or live-money action is authorized by this checklist.**

Detailed later gates: [Founder checklist](FOUNDER-CHECKLIST.md). Current engineering queue: [Work loop](../WORK-LOOP.md).
