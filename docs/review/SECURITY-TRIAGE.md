# Dependency advisory triage — native review checkpoint

**Release blocker remains. Not remediated.** A fresh read-only `npm audit --json` against the current unchanged lockfile reports **36 vulnerable package entries: 23 high, 13 moderate, 0 critical**. These are propagated package counts, not 36 independent CVEs. No `npm audit fix`, install, override or lockfile change was performed.

## Underlying advisories observed

| Package / installed affected versions | Actual reported issue | Required engineering work |
|---|---|---|
| Zod **3.22.4 / 3.25.76** | [Oversized constrained-collection validation can exhaust memory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); reported range `<4.6.6`. | Vendor/compatibility remediation for SDK-owned Zod 3. Our shared application contracts already use **4.6.7**, outside that reported range; this does **not** fix the wallet dependencies. Do not globally force their Zod 3 APIs to Zod 4. |
| `ws` **8.18.0 / 8.18.3** | [Uninitialized-memory disclosure](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) and [fragment/chunk memory-exhaustion DoS](https://github.com/advisories/GHSA-96hv-2xvq-fx4p); aggregate affected range through 8.20.1. | Evaluate a compatible patched 8.x dependency resolution, inspect actual server consumers, and rerun SDK/signing/native-web checks. No unreviewed global override. |
| `node-forge` **1.4.0** | [RSA PKCS#1 v1.5 verification accepts extra nested DigestAlgorithm elements](https://github.com/advisories/GHSA-86w9-cpqp-85rv); reported `<=1.4.0`. | Track a real supplier fix/compatible certificate-tooling update. The audit reports wildcard vulnerability propagation, not proof that its suggested Expo change is safe. |
| `uuid` **8.3.2 / 9.0.1** | [Missing v3/v5/v6 output-buffer bounds check](https://github.com/advisories/GHSA-w5hq-g745-h8pq); `<11.1.1`. | Review SDK consumers and compatible upgrades without breaking their ESM/CommonJS/API expectations. Gambo's own injected/native UUID generation does not establish safety of all SDK paths. |
| `decode-uri-component` **0.2.2** | [Exponential malformed-percent decoding DoS](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr); reported `<=0.4.2`. | Review WalletConnect/query-string consumers and a real patched resolution. Do not replace URL semantics with a stub. |

Propagation includes Privy API/core/Expo/React Auth, WalletConnect/Reown/Wagmi, x402/Coinbase and Expo CLI/certificate tooling. Development-tool versus runtime exposure must be inspected per path; the app being unconfigured today is not a release mitigation once services are enabled.

## Why no automatic fix

The audit's solver proposes disruptive backwards-major substitutions, including Expo **58 → 54.0.38**, Privy React Auth **3.47 → 2.16.0** and Privy Expo **0.76 → 0.5.5**, as well as a root Zod major change. Those suggestions are **not** a compatible, verified remediation plan. This repository deliberately matches native/wallet peers and separates application Zod 4 from SDK Zod 3.

Next steps are engineering work: inspect exact dependency/consumer paths, select supplier-supported patches or narrowly justified compatible resolutions, rebuild the peer matrix without force/legacy-peer-deps, and repeat focused cryptographic/API/native/web checks plus the full build/export pass. Full dependency/native rebuilds wait for adequate disk headroom. Nothing is waived or marked clean.

This triage is independent of the founder's account setup. The [setup blitz](../setup/BLITZ.md) cannot fix it by supplying credentials. No public release or financial enablement is approved.
