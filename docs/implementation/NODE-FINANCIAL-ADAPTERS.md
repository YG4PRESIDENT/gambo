# Option A — Node financial adapters

## Decision and order

Founder-locked: **Expo → full Node API + durable Node worker → managed Postgres**.
Retain Privy, PostgreSQL row locks and real deposit/withdrawal rails. No Workers
compatibility experiment or Better Auth/D1/Superwall replacement. The existing
Next Node handlers remain HTTP adapters, not the universal client or durable worker.

Implementation order: **money out → live purchase → uncertain submission**, then
Expo native/web hooks, then security remediation and connected E2E. Guest take
entry, real-market parsing and persistent-slip editing stay before identity;
owned Save/Lock In gates Privy, with funding only when needed and explicitly
requested. Indicative public prices are not executable quotes or spending consent.

**Checkpoint note:** this records `e8b6944`. Current purchase/SELL/worker wiring,
v1 scope decisions and validation are in [Slice 2](SLICE-2-NODE.md).

## First money-out slice — implemented, not live accepted

- Pinned official `@polymarket/client@0.14.0`, full Node ≥24.
- `POST /api/v1/wallet/actions`: strict prepare/execute/revoke/reconcile requests;
  GET reads only the authenticated owner's original operation ID. Bounded JSON,
  existing JWT/owner mapping/CORS/no-store handling; no arbitrary RPC forwarding.
- Immutable owner EIP-712 DepositWallet `Batch` review, nonce, deadline, calls and
  sponsorship approval reference. Native/web can use the framework-free v4 signing
  helper; the actual platform screen/hook connection is still next-step work.
- Exact pinned-collateral transfer **only to that wallet's verified personal EOA**.
  On-chain balance and open-order checks precede claims; no arbitrary destination,
  operator collection wallet, bank payout or implicit currency conversion.
- SDK redemption preparation with exact owned/unreserved snapshot and matching
  SDK calls. Only amount-bounded V2 redemptions are connected. Legacy CTF
  condition-wide redemption could burn newly received, unreviewed balances and
  therefore fails closed. No approvals or AutoRedeemer authority are inferred.
- Generators stop at their signing boundary, before submission. After verification
  and a PostgreSQL claim, a restricted transport permits one exact original WALLET
  envelope. No fresh nonce/deadline, hidden provisioning, SDK re-sign/retry workflow
  or automatic rebroadcast on a lost/malformed response.
- Twelfth local migration adds service-only immutable reviews and wallet-action
  journal; wallet-row locks arbitrate wallet debits against pending BUY challenges.
  Digest reuse is blocked. Transport uncertainty stays attached to the original ID.
  Only `awaiting_signature` can be revoked; this is server-side revocation, **not**
  on-chain cancellation, refund or invalidation of a signature copied elsewhere.
- Read-only status uses the original provider reference without L2 decryption,
  current signer recovery or fresh OPEN permission. A separate trusted READ policy
  still applies. No-reference unknowns remain unknown: nonce/event investigation
  and the general durable reconciliation worker are not connected yet.
- Relayer acknowledgement/confirmation alone does not prove delivery. Independent
  Polygon receipt/finality/canonical-block and expected collateral/burn log checks
  are required, with unique receipt identity. Operation views never credit balances
  and always expose `mayResubmit:false` / `balanceCredited:false`.
- Data API v2 position/Combo inventory reads are bounded and explicitly indicative,
  not chain holdings, reservations, available balance or execution evidence.
- SDK collateral-return plans disclose consumed/created positions, required input
  and truncation. **Inspection only:** no loop automatically signs their router
  calls or silently sells/splits/merges positions to produce cash.

Files: `packages/core/src/wallet-actions.ts`,
`src/lib/server/withdrawals/{sdk,journal,receipt,runtime}.ts`,
`src/app/api/v1/wallet/actions/route.ts`,
`supabase/migrations/20261026110000_wallet_action_journal.sql`.

## Verification and remaining gates

`tests/wallet-actions.test.ts` exercises the actual SDK schemas/workflows, ephemeral
EOA typed-data signing/verification, HTTP envelopes and all composed migrations in
PGlite. Provider eligibility, deployment, sponsorship, balances/status/receipts and
transport are **explicit fixtures**. These checks do not establish live acceptance.
The transfer envelope parity check invokes the high-level SDK only in the test;
production deliberately avoids its retry/re-sign workflow.

Validation at `e8b6944`: backend and native/web typechecks plus lint pass; all 124
serialized source/domain/SDK/PostgreSQL checks pass with no failures/skips. The new
checks cover both BUY↔wallet-debit exclusion directions, revoked-digest non-reuse,
exact transfer and burn receipts, concurrent reconciliation and lost-response
non-rebroadcast. Production browser/build/export and physical acceptance were not
rerun in this backend checkpoint.

At `e8b6944` the HTTP constructor had **no default policy adapter**. Slice 2 now
wires a read-only independently issued assessment adapter; no issuer is connected
or seeded, and the application role cannot approve itself. Preparing/submitting remains
closed until actual operator/customer/deployment permissions, purpose-specific gas
sponsorship and receipt finality are supplied by a trusted adapter. Env toggles,
client location claims, London/Toronto placement and builder credentials alone
cannot provide those permissions. Existing operation reads/unused revocation do
not acquire spending authority. No region pin or geographic bypass was installed.

The first checkpoint started Step 1. Slice 2 now wires the Node quote/submission,
SELL and leased recovery paths; see its status for current engineering/acceptance
gaps. Custom backend ACH/card payout is **not v1 scope**. Arbitrary-recipient/USDC
transfer and client-hosted off-ramp coverage are not established by this owner-EOA
collateral transfer. Deposits stay off.
No accounts, deployment, remote SQL, live signatures or money movements were made.
