# Solo live canary: isolated stages, not an automatic money loop

Peripheral expansion remains frozen. This is engineering/source preparation for **one independently eligible non-US owner**, not launch, operator/provider/store/deployment permission. The Global adapter never authorizes US OPEN. Accepted exact money-out precedes any real deposit. No actual financial operation, paid model request, hosted migration or live-canary acceptance report was produced by this checkpoint.

## Build certification versus financial acceptance

Exact baseline **`6ce5b1a49c3e4b604d1f7ded95ae6d34b6d42a50`** passed [private production verification 41117198508](https://github.com/YG4PRESIDENT/gambo/actions/runs/41117198508): `node-docker`, `android`, `ios` all succeeded. This includes actual API + durable-worker Docker/SQL/lifecycle checks, web image, Android custom-development APK and unsigned iOS simulator compilation. It is not a physical-device/store or real-money acceptance. Changed canary/routing source must earn its own CI receipt; the baseline does not certify changed bytes.

## Automatic mixed-market routing

Use pinned `@polymarket/client` 0.14.0; never a legacy-client swap or date-based global switch.

| Explicit Gamma market version | Selected trading ID | Original signed exchange/domain | Position ledger |
| --- | --- | --- | --- |
| `v1` | parsed string `clobTokenIds` | standard / neg-risk exchange, domain `"2"` | legacy CTF |
| `v2` | array `positionIds`, even when both ID fields exist | ExchangeV3, domain `"3"` | PositionManager |

Missing version, invalid namespace/selected IDs or conflicting SDK/domain/exchange evidence is unavailable, not fallback. Mixed Baskets bind each child separately. BUY/SELL receipts select their contract from the **original signed exchange**, never Single versus Combo mode; SDK SELL refreshes `CONDITIONAL` versus `CONDITIONAL-V2`. Token/position amounts and fee floors remain six-decimal/uint256 integers. Actual Combo acceptance requires a combinatorial V2 ID, not a binary position relabeled as a Combo. Bytes31 V2 conditions accept only the documented right-zero-padding equivalence.

New setup reviews use `approvalVersion: dual-v2`, including finite pUSD and CTF permissions for legacy NegRiskAdapter `0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296`. Historical version-absent review bytes, acknowledgements, calls and recovery retain their original meaning. Existing READY wallets require explicit `prepare-renewal` for expanded approvals; status/refresh cannot silently add them. **Every displayed ERC1155 operator can transfer ALL positions in its named token contract; a finite ERC20 cap does not cap that authority.**

Mechanics were checked against first-party migration/API/contract/auth references and the installed SDK. This does not independently establish the asserted cutover calendar date, account access or legal eligibility.

## Private configuration and Stage 1 today

Merge [LIVE-CANARY-ENV.example](LIVE-CANARY-ENV.example) into the ignored root **`.env.local`**, preserving the existing encryption key; `chmod 600 .env.local`. Never paste values into chat/Git or Expo-public variables. Use **Node 24** (`.nvmrc`).

```sh
npm run verify:live-canary -- --help
npm run verify:live-canary -- --stage=1
```

Default Stage 1:
- Reads the named hosted Supabase project's actual migration names/hashes using the read-only schema RPC; no hosted SQL apply.
- Reads first-party model availability/auth only for configured exact approved IDs. No alias substitution or completion. A free DeepSeek model-list response is not parse quality/spend acceptance. There is no assumed free GLM auth-list endpoint.
- Validates actual Privy P-256/ES256 public JWKS; optionally compares a supplied static SPKI and validates a genuine supplied session. Does not sign up a customer or create a wallet.
- Reads bounded Kalshi sporting metadata or an exact selected market/book, always informational, `termsVerified:false`, `rulesDiffer:true`.
- Checks actual SDK-compatible builder HMAC construction and documented Relayer/CLOB reads. Anonymous denial followed by authenticated acceptance is required: a public HTTP200 is not authentication. `POLY_BUILDER_CODE` is bytes32, **not** `POLY_BUILDER_ADDRESS` (public EOA). Registration, personal L2 credentials and sponsorship remain unproved.
- Sanitizes errors/latencies, rejects redirects/oversized/stalled bodies, makes no financial POST, credential derivation, approval or CLOB cache refresh.

A strictly zero-completion run deliberately leaves full take parsing **unaccepted** and overall Stage 1 BLOCKED (exit2), even when its separate read-only checks pass. Infra usage remains subject to existing provider terms. Keys/model IDs that a provider does not actually accept remain unavailable.

### Optional, separately approved metered parse

A genuine LLM completion can cost money; it cannot be called a $0 test. Fill the real AI use-case/account/spend and context approval references, explicit daily/minute quota, cost opt-in and **one** selected slot from the template, then explicitly invoke:

```sh
npm run verify:live-canary -- --stage=1 --include-metered-parse
```

This obtains fresh bounded first-party NFL/NBA Gamma context, reserves an actual hosted `gambo_reserve_ai(p_id,p_daily,p_minute)` attempt, and calls the existing structured parser once. No provider retry, paid failover, Fuel debit or quota refund on unknown. GLM authentication can be established by a separately chosen metered GLM parse, not a fabricated free endpoint. One parse is a functional observation, not a measured quality/latency SLA. Stage success still reports `financialReadiness:false` and `customerEligibilityVerified:false`.

## Stage 2: original personal wallet and exact conversion

Requires an independently accepted LIVE HTTPS Node API with verified deployed migrations/worker for new actions, actual owner JWT/public verification key, original personal EOA/DepositWallet, sponsorship and purpose-specific policy facts. No new Privy signer, customer private key in Node or manual customer API-key copying. A manifest is a bound request, **not those facts or financial consent**.

Create a **0600**, owner-only manifest under ignored `.pi/state/live-canary/manifest.json`; use actual owner IDs, addresses and catalog selection. Shape only (placeholders are intentionally not executable):

```json
{
  "version": 1,
  "runId": "<fresh actual UUID>",
  "ownerId": "<existing owned UUID>",
  "ownerDid": "did:privy:<original owner>",
  "ownerEoa": "<original verified EOA>",
  "depositWallet": "<verified exact type-3 derived DepositWallet>",
  "walletId": null,
  "leg": {"eventId":"<actual event>","marketId":"<actual market>","outcomeIndex":0},
  "protocolVersion": "v2",
  "take": "<exact personal selection; no invented sporting terms>",
  "budgetUnits": "2000000",
  "sourceAsset": "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174",
  "wrapUnits": "2000000",
  "withdrawalRecipient": "<the same original owner EOA>",
  "outputAsset": "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174",
  "allowanceUnits": "2000000"
}
```

Use actual wallet UUID if already known. `protocolVersion` asserts expected metadata; it does not override automatic routing. `sourceAsset` may instead be separately accepted native Polygon USDC `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359`; this is distinct from USDC.e. `outputAsset` remains **USDC.e only**, not native USDC/bank acceptance. Budget/wrap/per-spender setup caps are at most2 source/pUSD units, with fees inside the BUY cap. Previously approved broader allowances are not silently changed by a status read.

```sh
npm run verify:live-canary -- --stage=2 --manifest=.pi/state/live-canary/manifest.json --action=prepare-setup
# Read the original private artifact; separately authorize/submit exactly its current phase.
# submit-setup -> reconcile-setup; only once VERIFIED request the next prepare-setup.
# Existing READY wallet expansion: explicit --action=prepare-renewal, not automatic.
# Separate prepare-wrap -> submit-wrap -> reconcile-wrap for the reviewed source/amount.
```

DEPLOY, APPROVALS and CREDENTIALS are separate original phases; deploy has its explicit confirmation, other phases require their own owner signature. The conversion is a separate finite approve→wrap→clear Batch. Actual original nonce/receipt/code/getters/balances/allowances/sponsorship must confirm; a cache refresh is not a conversion or proof of spendability. An unknown original is retained, never replaced.

## Stage 3: one BUY → actual inventory/FIFO → full SELL → USDC.e withdrawal

The original wrap must be confirmed. The chosen position must start empty; genuine executable size/minimums/depth and all-in fees must fit **≤2pUSD**. A venue minimum above the cap is **unavailable**, not permission to raise budget, round balances, choose another market or downsize silently.

```sh
npm run verify:live-canary -- --stage=3 --manifest=.pi/state/live-canary/manifest.json --action=prepare-buy
# Separate submit-buy -> reconcile-buy (canonical units + actual SDK Data API v2 + fee-inclusive FIFO).
# Separate prepare-sell -> submit-sell -> reconcile-sell (exact full owned canary size).
# Separate prepare-withdrawal -> submit-withdrawal -> reconcile-withdrawal.
# Only after all original confirmations:
npm run verify:live-canary -- --stage=3 --manifest=.pi/state/live-canary/manifest.json --action=verify
```

Every `submit-*` requires `--approve-review=<original64hexDigest>` and `--acknowledge-exact-action`; non-deployment submissions also require `--signature-file=<private0600JSON>` containing **only** `operationId`, `reviewHash`, `signature`. Obtain it from the original owner-controlled wallet against the exact stored challenge; **never supply an EOA private key to Node/CLI/.env**. Prefer the local `/debug` existing-owner signing controls. Signatures/tokens are never journaled or printed. No all-stage flag, automatic signature, replacement nonce, financial POST retry, substitute market, automatic unwind or inferred FX exists.

`status` never submits. For a lost **preparation** acknowledgement use `--action=reconcile-preparation`: the retained idempotency/quote key reads the original owned server journal through `/api/v1/canary/original`, without issuing another preparation, quote, signature or provider POST. A preparation never reaching the final original-request marker can be positively distinguished from an attempted original; only explicit fresh review can continue. Absent original evidence remains unconfirmed; expired reviews never gain a new nonce/expiry. Lost submission acknowledgements use only the matching `reconcile-*`. Recovery does not require renewed OPEN, signer readiness or a healthy worker merely to read originals. Original single-submit markers survive crashes; do not delete state/locks to start another copy.

Final verification rereads pinned Polygon receipts (success, chain137, canonical hashes/finality and ≥128 confirmations), original OrderFilled economics, exact gross pUSD/CTF/PositionManager custody, wallet purpose/consumed nonce/cleared transient allowance and zero customer gas debits. It reobserves actual Data API v2 closed position and indexer coverage through SELL, and rereads balanced owner/wallet/original ledger entries, fee-inclusive FIFO closure and released reservations. Unknown external basis/global history is not certified. Only then writes **`docs/acceptance/LIVE-CANARY-REPORT.md`** with actual transaction hashes and operation-scoped evidence. No placeholder/live report is generated by recorded tests. Reorgs, lag, bounds, absent history or discrepancies block a pass; fees/spread can cause real loss.

## Local `/debug` and isolation

The owned app stays Sandbox at **http://localhost:8081/debug**. The separate LIVE panel reloads the private0600 root `.env.local`, not the supervisor's loopback DB overrides, and never changes process/global app realm. Its Stage1 button is strictly read-only; metered parsing is CLI-only. Stage2/3 preparation/signing/submission requires separate `GAMBO_CANARY_DEBUG_MONEY_ENABLED=true`, a genuine original real-owner session and the private manifest. Observation/recovery remains nonfinancial. WalletProvider's `existingOnly` disables automatic/replacement wallet creation; public client IDs must separately be configured. Native/web refs retain only owner/run/operation/hash/stage; identity/account changes and cross-tab CAS block stale signatures. The displayed exact named ERC1155 operators retain all-position powers.

## Verification boundaries

Recorded focused tests use actual SDK preparation, ephemeral EIP-712 crypto, all33 composed migrations/service privileges, original pre-I/O markers, preparation + execution acknowledgement loss, mixed-version child bindings, contract-specific receipt decoding, fee-inclusive fractional FIFO and default final-verifier positive/adversarial cases. They use invented transport/finality/customer facts and isolated SQL, **not live customer/provider acceptance**. Existing33 migration bytes are unchanged; no new migration is needed. See [current Solo authority](../implementation/SOLO-FINANCIAL-LOOP.md).
