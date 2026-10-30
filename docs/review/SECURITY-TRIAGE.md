# Dependency security — 7 low, 0 moderate/high/critical

**Fresh 2026-10-29 `npm audit`: 7 low entries, 0 moderate/high/critical.** These propagate one newly reported `deepmerge` advisory through Expo configuration dependencies. The earlier `7da1e86` audit was genuinely clean; the historical Supertake/Squad work added no dependencies. The later live-adapter pass applied four supported Expo patches, not new provider SDKs. The former 25 high Zod-dependent entries remain remediated, not waived.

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

The inspected affected consumers use supported APIs: the wallet iframe's RPC/user/network/theme schemas construct and validate with v4, including its two-argument records; the Privy dependency module constructs successfully. The official Polymarket SDK already requires v4. Explicit regression verifies oversize constrained arrays reject **before visiting children**, matching upstream security behavior. No selected Privy/Reown/WalletConnect/ABI consumer imports the vulnerable `zod/v3` compatibility entry. Application contracts continue to import `@gambo/core/validation`. The newer Expo CLI initially introduced a nested 3.25.76 path during workspace installation; it was removed from generated resolution metadata and explicitly scoped to `$zod`, with actual plugin/command schemas tested on 4.6.7. All paths are again patched; no high entry was accepted or suppressed.

This is a reviewed dependency override across old declared constraints, not a claim that suppliers have certified every hosted/device integration. Original SDK/ABI/EIP-712 tests, server/native/web typechecks, actual Expo browser journeys, CLI peer checks, Next production build and three-platform JS/Hermes exports pass. Physical/provider signing acceptance remains separate.

The override did not use `--force`, `--legacy-peer-deps`, audit suppression, renamed/copied vulnerable packages, or disruptive Expo 58→54 / Privy backwards-major solver recommendations. Existing ws/forge/uuid/decoder fixes remain in place.

## New low-severity advisory — no patched upstream release

**GHSA-gcqx-w48m-w2h4**: `deepmerge` 4.2.0–4.3.1 `mergeObject()` can poison prototypes of returned objects. The locked path is `deepmerge@4.3.1` → `@expo/config`, propagated through Expo CLI/Metro/prebuild/local-build-cache/Expo, producing 7 audit entries for one underlying advisory. This is not a new Zod regression.

Registry inspection confirms latest `deepmerge` is still 4.3.1 and 4.3.2 is unavailable. npm proposes a disruptive Expo 58→51 downgrade, not a compatible patched deepmerge release. No forced downgrade, vulnerable-version relabel, audit suppression or unreviewed patch was applied. Treat project/Expo configuration inputs as trusted code; do not merge untrusted downloaded configuration. This path through configuration tooling is not a proof of universal unreachability. Revisit the upstream fix and run consumer/Expo/native checks before accepting a dependency change.

Evidence: `/tmp/gambo-squads-final-audit.json` (nonzero audit exit retained). The current result must not be described as 0 vulnerabilities.

## Verification / release boundary

**Historical `1826db2`: 162 source/SDK/cryptographic/PostgreSQL checks; 14 complete local Sandbox journeys, 12 non-sandbox Expo regressions and 14 production-backed legacy regressions; backend/native/web types, lint, Expo compatibility, Next production build and iOS/Android/web JS/Hermes exports pass.** Sandbox uses actual local SQL and sandbox-domain signatures, not real financial provider acceptance. [Exact current checkpoint scope](../implementation/LIVE-ADAPTERS.md). Current open-weights/canonical/gasless-persistence changes add no AI SDK dependencies and pass 170 checks, all 40 browser journeys, types/lint/peers/exports, actual API/web Docker + worker lifecycle and Android APK/unsigned iOS simulator compilation; actual local SQL verifies 20 immutable migrations and denies app issuance of financial/billing facts/direct Fuel balance writes. [Actual green private CI on source `f814163`](https://github.com/YG4PRESIDENT/gambo/actions/runs/40849424539) proves builds, not physical/store/provider/financial acceptance. [Current evidence and open engineering](../implementation/OPEN-WEIGHTS-CUTOVER.md). The earlier guarded live adapter/mode/Fuel/deployment pass applies Expo 58.0.21/dev-client 58.0.17/linking 58.0.15/Router 58.0.28 compatibility patches and does not activate live billing/trading; read-only Kalshi connectivity is not verified cross-venue equivalence.

The previous high-severity dependency families are resolved; the new low advisory remains open. Real-money readiness is not established: current custom native binaries/physical devices, wallet setup executors, issuer ingestion, complete funding/accounting/off-ramp, hosted identity and venue/customer/deployment acceptance still need work. No public release, actual deposit/order/unwrap/withdrawal or new vendor agreement occurred.
