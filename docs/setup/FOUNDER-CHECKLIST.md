# Owner setup — starting from zero

**Current state: local implementation plus an authorized private GitHub backup. No Gambo auth/database/financial/hosting accounts, credentials, verified domain, provider/entity/territory approval, deployed service or store listing is assumed.** This checklist authorizes nothing. The human owner must approve each signup, business agreement, payment, deployment, migration and live-money test separately. An assistant must not accept terms or supply invented company/identity details.

## Ownership and spending gate

- [ ] Name the existing LLC's authorized representative, billing owner and security/recovery owner. Gather accurate registration/address/tax/beneficial-owner information privately. Have qualified counsel assess the actual sports/derivatives interface, customer territories, age/location controls, privacy and store classification. “Non-custodial” is not clearance.
- [ ] Use owner-controlled email, hardware/passkey MFA, recovery codes and a password manager. Set a per-service monthly cap and alerts **before** enabling billing. Record current prices from the vendor at approval time; no free tier, credit, reward or fixed margin is assumed.
- [ ] Keep a private register: service, legal account owner, recovery contacts, permitted use/territories, billing cap, renewal, approval evidence and revocation process. Do not put identity documents, secret values or recovery codes in the repository or chat.

## Accounts, in dependency order

| Owner action (not performed) | Identity / cost / approval gate |
| --- | --- |
| Private `YG4PRESIDENT/gambo` now exists and source is committed/pushed with owner authorization. Review MFA, recovery, branch protection and available secret scanning. | Uses the owner's existing GitHub account/authentication. No new paid plan, collaborator or agent-owned account/token. Account-level controls are not attested. |
| Create a Supabase organization/project in a reviewed permitted region. | Owner accepts data-processing terms and budget, chooses backup/retention requirements. Developer prepares migrations; owner explicitly approves their application. Never make a private table public to fix auth. |
| Create a Privy application with separate development/production environments and native client IDs. | Owner submits accurate business/use-case information and approves plan/MAU costs and permitted auth methods. Configure exact web origins, callback URLs, iOS/Android identifiers and recovery/MFA policy. SDK installation is not approval. |
| Apply to the actual financial venue/builder, Relayer and Combo gateway; separately assess funding and payout providers. | The LLC and end users need real acceptance/entitlements and action-specific territory policies. Verify fee attribution, contract deployments, sponsorship quotas, gas/collateral costs and data-use terms. No London/Toronto proxy, VPN or location-header workaround. |
| If desired, create an owner-controlled OpenAI project for constrained interpretation. | Review provider policy/data retention, approve model and token budget, set usage limits. AI stays off until explicitly configured and reviewed; chat is never spending consent. No financial provider credentials or signing payloads go into prompts. |
| Create an owner-controlled hosting project (Vercel is a candidate, not an approved venue route). | Approve plan/usage caps, data residency and provider-permitted deployment path. Backend location is not end-user eligibility. No deploy or public preview is implied. |
| Acquire/verify a domain only after owner approval. | Owner approves purchase/renewal and proves DNS/HTTPS control; no assumed ownership of gambo.app or api.gambo.app. Configure same-origin routing or a strict web CORS allowlist, never wildcard credentialed CORS. |
| Create Expo/EAS organization if cloud builds are chosen; Apple Developer and Google Play Console organization accounts for distribution. | Authorized representative supplies organization verification (including D-U-N-S if required), approves current membership/build/store charges and actual financial/gaming permissions. Reserve bundle/package IDs, configure signing and protect credentials. No store acceptance, binary build or submission has happened. |

Useful vendor entry points: [GitHub](https://github.com/), [Supabase](https://supabase.com/), [Privy](https://dashboard.privy.io/), [OpenAI](https://platform.openai.com/), [Vercel](https://vercel.com/), [Expo](https://expo.dev/), [Apple](https://developer.apple.com/programs/enroll/), [Google Play](https://play.google.com/console/about/). The owner, not an agent, must review and accept any agreements.

## Configuration without leaking secrets

- Backend only: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PRIVY_APP_ID`, `PRIVY_VERIFICATION_KEY`, `GAMBO_CREDENTIALS_ENCRYPTION_KEY`, `POLY_BUILDER_API_KEY`, `POLY_BUILDER_SECRET`, `POLY_BUILDER_PASSPHRASE`, `POLY_BUILDER_CODE`. Combo gateway is pinned by the SDK, not an arbitrary proxy URL.
- Universal-web CORS: `GAMBO_CLIENT_ORIGINS`. Client API origin: `EXPO_PUBLIC_API_URL`. Only public client identifiers/origins belong in Expo-public configuration. Never put service-role/builder keys or encrypted account credentials there.
- Optional reviewed AI adapter: `OPENAI_API_KEY` (confirm actual adapter requirements before configuration).
- Public associations: `GAMBO_VERIFIED_LINK_ORIGIN`, `APPLE_TEAM_ID`, `APPLE_BUNDLE_ID`, `ANDROID_PACKAGE`, `ANDROID_SHA256_FINGERPRINTS`. These are public identifiers, not evidence of legal/store approval. Populate only from actual owner-controlled resources.
- `/api/v1/readiness` returns coarse configuration presence and remaining blockers only. It does not validate keys, contact vendors, establish legal clearance or switch on financial actions. Do not replace its blockers with an “approved=true” environment flag.

## Database / security acceptance before any release

- [ ] Review all migrations locally, including `20261025091100_public_sharing_security.sql`. Explicit owner approval is required before applying SQL to a real project. Verify service-only grants, denied ordinary client roles, immutable revisions, ownership checks, encrypted credential storage and backup restore.
- [ ] Demonstrate Privy session verification, DID → user mapping, session expiry/revocation and actual owner-controlled wallet recovery. The backend must never receive a user private key or generic signing oracle.
- [ ] Configure edge/WAF request and connection limits. The sharing limiter is a durable DB budget (5 publication attempts/owner/minute, 30 revocations/owner/minute, 600 public reads globally/minute), not DDoS protection or a trusted client-IP detector. Do not trust caller-supplied geo/IP headers. Define budget/audit retention and service-only cleanup; do not log bodies, tokens, URLs/query strings, signatures or provider credentials.
- [ ] Triage installed advisories; review RLS, CORS, redacted telemetry, encrypted-key rotation and incident response. No test/build has been run by this workstream.

## Links and safe public sharing

1. Export the new `@gambo/core/sharing` leaf; integrate the share API and universal `/s/[slipId]` screen. Publishing requires a verified owned immutable revision and explicit public-sharing consent. Explain that exact public fixture/selection/rules and Basket weights become bearer-link readable; original take text, budget, identity, wallet and all prices are intentionally omitted.
2. Configure the real HTTPS client origin. `apps/client/app.json` deliberately has no associated domains/Android intent hosts. After verification, add **only the actual host** to iOS `applinks:` and Android HTTPS `/s/` intent filters; use matching identifiers and the real distribution certificate fingerprint. Bundle/package strings in source are not proof of reserved IDs.
3. Serve the association routes at that exact public host, without redirects. If the Expo host and Next API differ, owner-configure `.well-known` routing to Next preserving the public request origin (or serve reviewed static association files on the client host). No hardcoded guessed API/domain rewrites remain.
4. Verify installed and uninstalled iOS/Android links, cold and warm starts, browser fallback and accessibility/safe areas. Opening a link or resuming never signs/places. Create must preserve `sharedSlipId` as provenance and re-resolve exact selections with a fresh owned draft, not reuse another person's financial authority.
5. Owner-authenticated DELETE removes a snapshot from future API reads; copies/screenshots and recipient caches cannot be recalled. No Phase 2 Squad/custody routes are enabled.

## Money-in gate: prove money-out first

- [ ] Implement trusted **separate read/open/close/withdraw** assessments of user, owner, provider entitlements, operator and real jurisdiction; no global legal-clearance flag. Existing financial routes must invoke these assessments before enablement. Keep status reads/recovery available independently of an open restriction where policy permits.
- [ ] Prove a personal Polygon type-3 Deposit Wallet and narrowly reviewed signatures on actual devices. Original order nonces/authenticated bytes and unknown-submission reconciliation must survive interruptions.
- [ ] Prove actual owned external transfer and, separately, supported bank/card payout with provider approval, required verification, pUSD conversion, fees and durable status. Cash-out, venue settlement, redemption and payout are separate events.
- [ ] Only then prove native `useFundWallet` and web `useDepositFunds` destinations/conversion using server-owned plans. USDC support or modal completion does not prove pUSD balance in a Deposit Wallet. No operator collection wallet.
- [ ] Register recovery ports in review/My Bets/money screens. Background/offline transitions invalidate review; foreground refreshes owned status first, then quote terms for a new review. A stale/unknown outcome never initiates a second buy. Verify physical-device and browser behavior before release.

No deposits, execution, publishing, remote SQL, account signup, build service, public hosting or store submission is authorized by checking off source-code tasks.
