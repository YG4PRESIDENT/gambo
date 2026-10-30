# Gambo — actual app review

- **[Open the screenshot gallery](index.html)** (`open docs/review/index.html` locally).
- **[Four-screen native walkthrough](contact-sheet.png)**; full-resolution originals below.
- **[Full flows as terminal diagrams](FLOWS.txt)**.
- **[One outside-setup blitz checklist](../setup/BLITZ.md)**, with founder decisions separated from engineering.

## What changed

Create now starts with the take, not a wall of account/setup controls. Manual discovery has its own **Choose outcomes** screen: real league-scoped inventory, exact outcome selection, rules disclosure, search and an explicit return to the slip. Single/Combo/Basket remain explicit. An empty-take manual choice receives an honest “no written take” note rather than inventing an opinion or dead-ending Save; an existing take is never overwritten. Publishing controls open only when requested; shared-recipient context remains visible independently.

The slip retains a personal all-in cap, exact selections, immutable save and a separate sign-in/fresh-quote path. No quote or purchase is created by saving. No fake balance, executable odds or successful financial journey was added.

## Real native screenshots

| Capture | What it proves / shows |
|---|---|
| [01 Create](screenshots/native/01-create.png) | Actual take entry in current React Native UI. |
| [02 Markets](screenshots/native/02-markets.png) | Actual public Gamma NFL inventory; explicit Steelers outcome selection, not test-fixture odds. |
| [03 Saved slip](screenshots/native/03-saved-slip.png) | Same exact selection, **30.000001 pUSD** cap and immutable revision 1. No quote/bet created. |
| [04 After restart](screenshots/native/04-restored-slip.png) | App process terminated/relaunched; native SecureStore restored selection, revision 1 and **30.000001** without a restore/purchase action. |
| [05 Account](screenshots/native/05-account.png) | Sign-in disabled without real Privy configuration; local revision retained. Funding/withdrawal are unavailable. |
| [06 My Bets](screenshots/native/06-my-bets.png) | Missing account/position evidence is disclosed, not presented as a zero balance or fabricated holding. |
| [07 Money](screenshots/native/07-money.png) | Actual disabled funding/transfer/payout UI and the money-out-before-deposits gate. |
| [08 Saved slips](screenshots/native/08-saved-slips.png) | Local saved take/revision versus authenticated server history; explicit blank-slip action. No hosted draft list is invented. |

These are **actual iPhone 17 Pro / iOS 26.5 simulator captures**, not design mockups, a physical-iPhone run or App Store screenshots. Privy was deliberately unconfigured and trading disabled. The example take/cap are local input, not an executed position. Full-resolution captures are unretouched; the contact sheet only scales/composes those images and adds labels outside them.

### Native-shell limitation and reproduction

The Mac lacked headroom for a new native build. Current Metro JavaScript used an existing custom development-client native dylib, which predates the integrated source/native configuration. Its old unsigned executor omitted the simulator Keychain entitlements and initially failed SecureStore. `tools/prepare-simulator-review.py` reproducibly copies that **simulator-only** build, relinks only Xcode's debug executor with simulated Keychain entitlements, and ad-hoc signs the review copy. The original Xcode product/native dylib is not changed; app storage checks are **not bypassed**. Review-only SDK preferences hide the development overlay/onboarding; no financial safeguard is hidden or disabled.

```sh
python3 tools/prepare-simulator-review.py --help
# Requires an existing Gambo Debug-iphonesimulator/Gambo.app and actual local team ID.
# Install the resulting copy only on the dedicated simulator; start Next + Metro.
# Run AXe describe-ui / tap / type / screenshot against the actual UI.
```

The helper was actually exercised, installed and used for these captures. Native capture exercised the written-take path; the final empty-take/manual-note path was separately verified in desktop/mobile-web journeys. A read-only accessibility check after cold restart matched the amount field's exact `30.000001` value, the original outcome and saved revision 1. Source, signing assets and other simulators/apps were retained. The dedicated QA simulator was shut down after capture. This is **not** a fresh complete native build, hardware Keychain/recovery acceptance, valid physical profile, hosted Privy login, verified HTTPS association or financial-provider evidence. Custom-scheme navigation can show iOS opening confirmations; those are not treated as financial consent. No HTTPS link/device acceptance is claimed.

`.asc/shots.settings.json` disables framing/upload. Its experimental single-screen plan captures the current foreground screen only; the eight reviewed journey captures were authored interactively with AXe. No ASC upload, provisioning update, account creation, purchase, remote SQL, public deployment or money action occurred.

## Fresh verification for this checkpoint

- Backend + native/web TypeScript and lint passed.
- **119 serialized source/domain/API/cryptographic/PostgreSQL checks** passed, no failures/skips. Venue acknowledgements in these tests remain explicit doubles.
- **8 Expo desktop/mobile-web journeys** passed against local Metro, one browser worker and no Next production build, with explicit catalog/share fixtures. Empty-take manual composition, written-take preservation, exact outcome replacement, save/reload/explicit blanking, shared-copy budget preservation, unconfigured sign-in and outage behavior were exercised. The save/blank/share journeys made **zero API POSTs**.
- Native UI/manual-market/save/cold-restart evidence above uses current JavaScript and actual public data, not browser fixture data.
- Full current production-backed browser rerun, Next build, three-platform exports, physical-device/Android acceptance and hosted/provider journeys are **still pending**. Disk headroom fluctuated around 4–6 GiB; full builds need 15–20 GiB. Earlier baseline builds do not certify new source.

Low-memory browser review is reproducible **only with explicitly started local development servers, trading off and blank Privy public IDs**:

```sh
GAMBO_E2E_RUNNING_CLIENT_URL=http://localhost:8087 npm run test:e2e:client
```

The optional URL is restricted to local HTTP development origins. With no override, the normal production-backed browser configuration is unchanged. Do not treat the lightweight run as the pending production-build check.

Fresh [dependency security triage](SECURITY-TRIAGE.md) still reports 36 vulnerable package entries (23 high / 13 moderate); no automatic downgrade/override was applied. This remains engineering-owned release work.

**Still not a connected real-money app:** hosted identity/persistence, real wallet setup, action-specific eligibility, authoritative quote/fill adapters, observers, supported money-out, deposits/conversion, SELL/redemption and Basket execution need their actual integrations/acceptance. [External approvals and engineering responsibilities](../setup/BLITZ.md).
