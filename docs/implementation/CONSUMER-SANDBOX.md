# Consumer slip + local execution sandbox

> Historical checkpoint `7da1e86`. The later [Supertake/Squad checkpoint](SUPERTAKE-SQUADS.md) supersedes its two-column UI, missing Sandbox Baskets/Rooms and test counts. The live financial boundaries below remain in force.

## Run

```sh
npm run solo:local
# http://localhost:8081 — API http://127.0.0.1:3010
npm run test:e2e:sandbox
```

`solo:local` defaults `SANDBOX_EXECUTION_MODE=true`. Set it to `false` before starting the profile to use the ordinary Privy client instead. The supervisor supplies the corresponding public **boolean** to Metro, not server credentials. Stop only the owned stack with `npm run solo:stop`; its database and practice accounts persist.

## Consumer UI

- Dollar presentation, **Stake ($)**, $10/$25/$50/$100 chips and lossless custom stakes.
- Local draft autosave on edits and picks; no manual Save buttons in Create.
- One main CTA: **Select a Market Above to Build Slip** (disabled), **Continue to Lock In ($20)** (guest), or **Lock In Supertake ($20)** (authenticated).
- Exact picks, Single/Combo, implied multiplier/estimated payout, collapsed spread/builder fee, and secondary selection sharing. Incoming public shares still recheck exact terms without copying the publisher's stake or authority.
- Guest sign-in opens a fresh confirmation; it does not place a bet. An authenticated Sandbox Lock In can execute the displayed preview only when the server's fresh fingerprint matches. Changed pricing opens confirmation instead.
- My Bets supports cash-out and explicitly simulated win/loss settlement. Account supports practice top-ups, recipient withdrawals and durable activity.

## Sandbox is a separate execution realm

This is an explicitly requested **virtual-money development environment**, not mocked success from the real venue. Every app screen identifies Sandbox/virtual dollars. A new locally signed account starts with $1,000 in practice funds, stored under `gambo_sandbox_*` in actual local PostgreSQL. Existing practice accounts are not reset on login/restart.

- Real client secp256k1 signatures use **Gambo Local Sandbox / chain 31337 / SandboxAction**. They cannot be used as Polygon DepositWallet or BUY/SELL signatures.
- Client and server verify the original review, owner, amount, expiry and signature. The client checks the signed operation ID and quote hash, including destination/position/settlement terms.
- Pre-sign/submission references persist. SQL row locks, version/CAS checks and unique durable operation receipts prevent duplicate debit. A lost acknowledgement is recovered by reading the original receipt, without another signing/submission attempt.
- Sandbox auth/session/storage are separate from Privy, live slip ownership, credentials, financial journals and balances. No server-held live EOA key, real funding hook, relayer submission or real withdrawal runs through this realm.
- API requires all of: explicit sandbox mode, local profile, loopback API host and loopback database. Ordinary `npm run dev`/production does not enable it. The supervisor still forces real BUY/SELL flags off and keeps the real read-only recovery worker separate.
- Live/cached Gamma prices can supply **reference inputs**. Explicitly labeled practice NFL/CFB/NBA fixtures are also available. All sandbox execution prices are models: 50-bps builder fee, probability spread, a labeled joint Combo model, and 99%-of-principal cash-out. These are not CLOB liquidity, venue RFQs, real settlement, sponsorship or eligibility.
- Take matching in Sandbox is deterministic team-win/loss matching, not a connected paid AI model. Unsupported/ambiguous props require explicit market selection.

`tools/sandbox-schema.sql` is local-only development infrastructure, not a migration that seeds balances into real accounts. The separate immutable financial migrations now number **15**; all are applied/verified on local `gambo_local` only. No hosted target was changed or policy approvals seeded.

## Requested CollateralOfframp executor

The ordinary Node wallet-action runtime now supports `unwrap_collateral_to_usdce` through **`0x2957922Eb93258b93368531d39fAcCA3B4dC5854`** on Polygon 137. This is an actual official-SDK Batch preparation/submission path in the existing journal, not the sandbox ledger:

1. Exact bounded collateral approval to the pinned offramp.
2. `unwrap(0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174, recipient, amount)`.
3. Clear the allowance to zero.

The documented asset is **USDC.e**, not native Polygon USDC and not a bank payout. No token/address substitution occurs. The API accepts `recipientAddress` for this purpose; independent purpose-specific policy must bind the exact wallet, amount, asset/network and accepted destination. Server application credentials cannot issue that evidence.

Before preparation and execution, read-only checks verify current chain/block, deployed offramp, collateral getter, current pinned UUPS implementation, wrapper role, pause gate, vault balance/allowance, decimals and code identities. Execution rechecks sponsorship, owned unreserved funds, original EOA signature, original calls/nonce/deadline and deployment terms. It submits the sole original envelope through the existing wallet-wide debit lock. Status recovery does not refresh or rebroadcast it.

Confirmation requires canonical receipt/finality, exact wallet collateral debit, burn, vault-to-recipient USDC.e delivery, matching `Unwrapped`, and cleared approval. Acknowledgements do not credit balances. SDK/ABI/EIP-712/PostgreSQL tests pass with explicitly fixture deployment/acceptance facts. **No live unwrap or provider acceptance was performed.** Wallet setup/issuer ingestion and real funding/off-ramp acceptance remain unfinished; Sandbox does not bypass them.

Official references:
- <https://docs.polymarket.com/resources/contracts.md>
- <https://docs.polymarket.com/concepts/pusd.md>
- `Polymarket/ctf-exchange-v2@ccc0596074f4dfd62c944fbca4de252893b82b4b`: `CollateralOfframp`, `CollateralToken`, `Pausable` ABIs/events.

## Dependency security and evidence

Root and client now pin **Zod 4.6.7**, with the requested root override `"zod": "$zod"`. A fresh dependency resolution removed stale nested Zod 3 installations. **`npm audit`: 0 vulnerabilities.** No forced solver flags, renamed vulnerable packages, audit suppression or unsafe `zod/v3` compatibility routing were used. Actual wallet iframe/RPC/theme schemas, Privy module construction, bounded-collection early rejection and original SDK signing/protocol checks pass. See [security triage](../review/SECURITY-TRIAGE.md).

Current evidence: **147 source/SDK/cryptographic/PostgreSQL checks**, backend/native/web types and lint; **8 full sandbox browser journeys**, **12 non-sandbox Expo browser regressions**, **14 production-backed legacy regressions**; Next production build; iOS/Android/web JS/Hermes exports; Expo compatibility check; clean audit. Browser suites run one worker and use separate test ports. Sandbox journeys use actual local SQL/EIP-712, not HTTP success fixtures.

Exports are not a current custom native binary or physical iOS/Android/provider acceptance. Historical simulator captures predate these dependency/UI changes. Real-money purchase-to-withdrawal, hosted identity/scheduling, complete portfolio accounting, funding conversion/client off-ramp and financial/device acceptance remain separate work. Main is not promoted by this checkpoint.
