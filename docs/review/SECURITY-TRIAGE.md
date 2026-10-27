# Dependency security — compatible patches, remaining Zod blocker

**Partially remediated; release remains blocked.** The latest pre-change audit reported **35 propagated vulnerable package entries (22 high, 13 moderate)**; the earlier native-review snapshot reported 36. After compatible dependency remediation, the fresh audit reports **25 high, 0 moderate, 0 critical**. All remaining entries propagate the Zod advisory below; these are package-path counts, **not 25 independent CVEs**. Audit still exits nonzero. Nothing was waived, suppressed or marked clean.

## Remediated resolutions

| Advisory family | Actual installed replacement | Compatibility treatment |
|---|---|---|
| `ws` 8.x memory disclosure / fragment DoS — [GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx), [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p) | **8.22.0** for affected 8.x paths | Narrow 8.x override; 7.x consumers remain on patched **7.5.13**, not forced across a major. SDK/network/browser checks rerun. |
| `node-forge` RSA DigestAlgorithm verification — [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) | **1.4.2** | Actual upstream patch for Expo certificate-tooling dependencies; no signing assets were replaced or generated. |
| `uuid` output-buffer bounds — [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) | **11.1.1** | Explicitly scoped to old 8.x/9.x dependency paths. Retains the consumed named CommonJS/ESM APIs; round-trip/v4 behavior and wallet/browser checks pass. No UUID or crypto stub. |
| URI decoder malformed-percent DoS — [GHSA-vcc3-ghjq-m6fr](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) | **decode-uri-component 0.5.1** | Upstream fixed implementation, not a copied old decoder. `query-string@7.1.3` expects a callable CJS import; tracked `tools/dependency-compat.mjs` applies a narrow default-export interop binding at postinstall, refuses unknown versions/bindings, and tests the fixed API. Malformed-input and ordinary query round-trips pass. |

The lockfile was regenerated without `--force` or `--legacy-peer-deps`, because npm initially retained stale nested resolutions despite the overrides. Installed dependency consumers, changed resolutions and peer checks were reviewed. The same-generation Expo matrix was aligned to **Expo 58.0.20 / dev-client 58.0.16 / Router 58.0.27 / web-browser 58.0.7**; `expo install --check` passes. Privy Expo 0.76.0 / React Auth 3.47.0 and Viem 2.56.5 remain pinned. Native transitive patches require a rebuilt custom client; JavaScript exports do not validate the previous binary.

## Remaining blocker

**Zod 3.22.4 / 3.25.76** remains in SDK/peer dependencies. [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) reports affected versions `<4.6.6`: oversized constrained collections can allocate per-element errors before rejecting size bounds. Gambo's application contracts use **4.6.7** independently; that does not remediate legacy SDK paths.

The inspected upstream fix, [`a0ebf970f2d752e5f58527cd2942ff48be4f46bd`](https://github.com/colinhacks/zod/commit/a0ebf970f2d752e5f58527cd2942ff48be4f46bd), changes the **v4** collection interpreter/compiler. Simply swapping SDKs to a Zod-4 package's `v3` compatibility entry is not accepted as a fix. Nor is globally forcing Zod-3 consumers onto incompatible Zod-4 APIs, falsifying package versions, deleting dependencies from audit output, or treating absent production credentials as a security waiver.

Remaining engineering: a supplier-supported compatible update or reviewed, reproducible security backport with bounded-collection regressions across all affected entry points and wallet/SDK peers. Repeat audit and release checks afterward. Current request-body/domain limits are useful defenses, not proof that every SDK/network parse path is protected.

## Verification and release boundary

137 serialized source/SDK/cryptographic/PostgreSQL checks, backend/native/web types, lint, current Next build, 12 Expo browser journeys, 14 legacy browser regressions and iOS/Android/web JS/Hermes exports pass. These do not convert the outstanding audit to a pass and do not establish hosted identity, device signing, provider/legal acceptance or a financial journey.

No disruptive Expo 58→54 / Privy backwards-major solver recommendations were adopted. No public release, financial activation or actual money movement occurred. Founder account setup cannot fix this remaining engineering blocker.
