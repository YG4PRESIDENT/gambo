# What I need from you next

The core is the app, not an iMessage betting bot. First make **one person's take → reviewed personal bet → money out** reliable. Sharing a slip through Messages comes alongside that; opening a message never signs or spends.

## Already handled

- Source is committed and backed up to **private** [YG4PRESIDENT/gambo](https://github.com/YG4PRESIDENT/gambo). No GitHub account creation is needed. Please keep account MFA/recovery secure; branch protection and secret scanning availability still need owner review.
- Your paired iPhone 17 Pro Max is visible to Xcode, and existing Apple signing identities/native team configuration are present. Existing app profiles/entitlements still need verification; no new membership purchase is assumed. This grants no permission to move funds.
- **Local resource blocker:** this 8 GiB Mac is heavily swapping with under 200 MiB free. Please close other heavy simulator/agent work or free at least 15–20 GiB before physical-device builds. Only stale Gambo-generated intermediates and an old Gambo QA server were cleaned/stopped; other apps, source and signing assets were left alone.

## Two setup actions now

1. **Supabase development project:** create the owner-controlled organization/project at [supabase.com](https://supabase.com/). Choose the permitted data region and approve any plan/budget yourself. Put its URL and server service-role key in the ignored root `.env.local` as `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never put the service-role key in Expo. Tell me “Supabase dev is created” when ready. I will prepare/review the migration step; we will not apply remote SQL without your explicit approval.
2. **Privy development app and native client:** create/configure the app at [dashboard.privy.io](https://dashboard.privy.io/), accurately disclose the intended sports/financial use case, and review permitted use/plan costs. Set the actual development web origins and native bundle/package identifiers. Backend `.env.local`: `PRIVY_APP_ID`, public `PRIVY_VERIFICATION_KEY`; client `apps/client/.env.local`: `EXPO_PUBLIC_PRIVY_APP_ID`, `EXPO_PUBLIC_PRIVY_NATIVE_CLIENT_ID`. Put keys directly into those ignored files, not chat. Tell me which login methods you approved. No Apple-login/store membership purchase is needed just to continue local code.

Use `.env.example` and `apps/client/.env.example` as the naming references. Do not overwrite already configured files. Public app IDs are not secrets, but do not paste private keys, service tokens, recovery codes or company identity documents into chat.

## Decision needed in parallel

Tell me the **intended customer countries/states** and who represents the existing US LLC. This determines legitimate venue/builder/payment and store feasibility; it cannot be solved by choosing a foreign server. Actual provider acceptance and legal advice are needed before money is enabled. Do not create every payment account or fund a wallet yet. We must establish money-out first.

## What I keep doing inside

- Finish safe saved-slip recovery, repeat-use/new-slip behavior and terminal/unknown operation handling.
- Connect the actual client/backend paths, make the normal app language simple, and preserve exact terms and explicit authorization.
- Implement/review real provider adapters where facts are established; keep unsupported execution, funding, SELL/redemption and Basket paths disabled rather than faking success.
- Run focused safety/journey checks and commit/push reviewed checkpoints. Keep native builds serial because local disk space is limited.

## Physical testing

Use a **custom Expo development client**, not Expo Go. Once disk space is available and the existing owner-controlled Apple team/profiles are verified, build/install on the paired iPhone and test restore, login/recovery, background/resume, deep links, exact money display and guarded confirmation. Do not buy Apple/EAS memberships or use cloud builds without approval. Until signing is established, local browser/simulator checks help but are not physical-native acceptance. No live trade, deposit or withdrawal is part of ordinary UI testing.

Optional later: owner-approved AI project/model/budget, approved venue/builder access, verified money routes and domain/hosting/store setup. These are later gates—not an instruction to sign up or spend on everything now.
