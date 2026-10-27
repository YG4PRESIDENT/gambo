# Dependency security — audit clean

**Current fresh `npm audit`: 0 vulnerabilities (0 high/moderate/critical).** The previous checkpoint had 25 high propagated Zod-dependent entries; those are now remediated, not waived. Earlier snapshots of 35/36 entries remain historical evidence, not the current result.

## Installed resolutions

| Advisory family | Actual installed replacement | Compatibility treatment |
|---|---|---|
| `ws` 8.x — GHSA-58qx-3vcg-4xpx / GHSA-96hv-2xvq-fx4p | **8.22.0** | Scoped 8.x override; patched 7.5.13 remains for 7.x consumers. |
| `node-forge` — GHSA-86w9-cpqp-85rv | **1.4.2** | Upstream patch; no signing assets replaced/generated. |
| `uuid` — GHSA-w5hq-g745-h8pq | **11.1.1** | Scoped old 8.x/9.x paths; consumed CJS/ESM APIs preserved. |
| URI decoder — GHSA-vcc3-ghjq-m6fr | **0.5.1** | Fixed upstream decoder. Tracked `tools/dependency-compat.mjs` narrowly adapts `query-string@7.1.3`'s callable CJS import to the fixed default export, refuses unknown bindings/versions and tests malformed/normal inputs. |
| Zod constrained-collection DoS — GHSA-mrhx-c7xc-m3w5 | **4.6.7 on every installed/locked Zod path** | Root/client direct pins plus requested `"zod": "$zod"` override. Actual consumers and bounded-collection behavior are tested; no vulnerable `v3` compatibility shim. |

## Zod migration

The remaining installed 3.22.4/3.25.76 paths were replaced by actual patched Zod 4.6.7, not merely hidden under another package version. npm initially kept stale nested resolutions after the override, so generated dependency trees/stale lock metadata were removed and resolution/install repeated. Source, local database, user browser sessions and signing assets were preserved.

The inspected affected consumers use supported APIs: the wallet iframe's RPC/user/network/theme schemas construct and validate with v4, including its two-argument records; the Privy dependency module constructs successfully. The official Polymarket SDK already requires v4. Explicit regression verifies oversize constrained arrays reject **before visiting children**, matching upstream security behavior. No selected Privy/Reown/WalletConnect/ABI consumer imports the vulnerable `zod/v3` compatibility entry. Application contracts continue to import `@gambo/core/validation`.

This is a reviewed dependency override across old declared constraints, not a claim that suppliers have certified every hosted/device integration. Original SDK/ABI/EIP-712 tests, server/native/web typechecks, actual Expo browser journeys, CLI peer checks, Next production build and three-platform JS/Hermes exports pass. Physical/provider signing acceptance remains separate.

The override did not use `--force`, `--legacy-peer-deps`, audit suppression, renamed/copied vulnerable packages, or disruptive Expo 58→54 / Privy backwards-major solver recommendations. Existing ws/forge/uuid/decoder fixes remain in place.

## Verification / release boundary

**147 source/SDK/cryptographic/PostgreSQL checks; 8 complete local Sandbox journeys, 12 non-sandbox Expo regressions and 14 production-backed legacy regressions; backend/native/web types, lint, Expo compatibility, Next production build and iOS/Android/web JS/Hermes exports pass.** Sandbox uses actual local SQL and sandbox-domain signatures, not real financial provider acceptance. [Exact checkpoint scope](../implementation/CONSUMER-SANDBOX.md).

The audit blocker is resolved. Real-money readiness is not: current custom native binaries/physical devices, wallet setup executors, issuer ingestion, complete funding/accounting/off-ramp, hosted identity and venue/customer/deployment acceptance still need work. No public release, actual deposit/order/unwrap/withdrawal or new vendor agreement occurred.
