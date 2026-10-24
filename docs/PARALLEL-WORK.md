# Coordinated Phase 1 implementation — 11 agents

User-authorized parallel implementation; not authorization for accounts, purchases, deployment, store submission or live money. Solo first; Squads remain Phase 2. The coordinator integrates all changes in the original repository and owns shared manifests, contracts and final status.

## Workstreams / ownership

| Agent | Implementation scope |
|---|---|
| 01 | Universal Create/Account/review flow, persistent guest slip and authenticated resume |
| 02 | Verified identity/bootstrap, shared v1 HTTP helpers, authenticated draft API/persistence |
| 03 | Native/web wallet adapters, user-owned wallet linking, provisioning/approval handoff |
| 04 | Market entity/stat/period normalization, durable bounded catalog indexing |
| 05 | Constrained take interpretation and focused clarification against actual candidates |
| 06 | Authoritative Single quote producer and v1 quote routing/persistence |
| 07 | True Combo RFQ quote producer and explicitly reviewed weighted Basket planning |
| 08 | Durable execution journal, submission/status/reconciliation and duplicate safety |
| 09 | Verified funding and withdrawal plans, operation tracking and money UI components |
| 10 | Owned portfolio/My Bets, personal exits, settlement and redemption |
| 11 | Safe shared snapshots/links, foreground recovery, security/readiness and owner onboarding |

Each has an isolated snapshot/worktree and enforced write ownership. Agents do not install dependencies, build native binaries, start servers, access secrets, touch shared simulators or invoke financial providers. Only the coordinator integrates and runs necessary targeted checks. Any new dependency is proposed in the handoff, not installed by an agent.

## Frozen integration rules

- Canonical product: `docs/PRD.md`, then `docs/BUILD-PLAN.md` and `docs/TECHNICAL-PLAN.md`. Archives and pooled diagrams are superseded.
- Keep React Native/Expo as the primary client and Next as backend. Use native/web adapters. Polymarket SDK, user L2 credentials and builder secrets stay backend-only.
- Reuse existing `DraftRevision`, `DraftInput`, `BuyQuote`, signing guards, exact base-unit strings and deterministic allocations. No floating-point money, fabricated inventory/quotes/fills or silent mode substitution.
- New endpoints use `/api/v1/...` and `ApiResult<T>` from `@gambo/core/api`: `{ok:true,data}` or `{ok:false,error:{code,message}}`. Existing `/api/catalog`, `/api/prepare-supertake` and `/api/execute-supertake` retain their current wire formats.
- Agent 02 supplies `src/lib/server/api-v1.ts`: `ApiError(status:number,code:string,message:string)`, `apiSuccess<T>(data:T,status?:number):Response`, `apiFailure(error:unknown):Response`, `authenticatedContext(request:Request):Promise<{actor:Actor,db:SupabaseClient}>`. `Actor` remains the existing server bridge type. Helpers fail closed without verified identity/configuration; no new unauthenticated private DB access.
- Agent 01 supplies `apiV1Request<T>(path:string,options?:{token?:string|null,body?:unknown,signal?:AbortSignal,method?:'GET'|'POST'|'PUT'|'DELETE'}):Promise<T>` in the existing client API module. It unwraps the v1 envelope; existing helpers remain compatible. The coordinator added the optional method for owner-only share revocation after isolated implementation.
- Agent 02 owns `/api/v1/account/bootstrap` and `/api/v1/drafts` (+ `[draftId]`). Draft create returns `{draft:DraftRevision}` and accepts `{revision:DraftRevision}`; update accepts `{revision:DraftRevision,expectedRevision:number}`. Server binds owner/time and enforces immutable revision/optimistic concurrency, never trusting a supplied owner.
- Agent 03 owns `/api/v1/wallet` and its setup subroutes. User DID/EOA/wallet ownership must be proven, not asserted by body/address. Preserve existing `signReviewedTrade`; new operation signatures require purpose-specific validation, not an arbitrary signing oracle.
- Agent 05 owns `/api/v1/interpret`. It accepts `{text,draft?,answers?}` and returns an explicit `resolved | clarification | unavailable | disabled` result; no model output is spending authority. AI provider usage stays disabled without reviewed policy/configuration.
- Agent 06 owns `/api/v1/quotes`, accepting only `{draftId,draftRevisionId}`. Resolve immutable owned draft, wallet and canonical markets server-side. Return `{quote:BuyQuote}`; store all internal execution details only server-side. Quote contexts/results use coordinator-owned `trading/quote-contract.ts`.
- Agent 07 exports `createComboQuote` from `trading/combos.ts` and `createBasketQuote` from `trading/baskets.ts`, each accepting `QuoteCreationContext` plus a narrow dependency-injection port and returning `Promise<ProducedQuote>`. Document the concrete dependency factory in the handoff so Agent 06/coordinator can wire it. Missing RFQ access/fee/depth data is unavailable, never an invented quote.
- Agent 08 owns `/api/v1/operations` and its status/reconciliation subroutes plus existing signing/execution bridge files. An unknown outcome never authorizes a second buy. Read/status access must not be blocked merely because opening a new position is unavailable.
- Agent 09 owns `/api/v1/funding`, `/api/v1/withdrawals` and money components. Fetch owned server plans by ID before funding; a caller-supplied address/JSON plan is not trusted. No operator collection wallet, fake pUSD conversion or modal-success balance credit. Unsupported provider routes remain explicitly disabled.
- Agent 10 owns `/api/v1/portfolio`, `/api/v1/exits`, `/api/v1/redemptions`, `app/bets.tsx` and portfolio components. No invented positions, guaranteed liquidity or score-based settlement; selling, redeeming and bank payout are separate operations.
- Agent 11 owns `/api/v1/shares`, `/api/v1/readiness`, the shared route, root navigation, lifecycle and security modules. It must preserve public share context without wallet balances/secrets, must not sign/place on link-open/resume, and must not expose Squad custody.
- New SQL migrations are uniquely assigned `2026102509XX00_*` where XX is the agent's two-digit ID. They reference existing personal tables unless an explicit handoff says otherwise. Service-only sensitive tables/RPCs, denied ordinary client access and ownership checks remain mandatory. No migration is applied remotely.
- Root package manifests/lockfile, existing core money/bets/signing files, project-wide docs and other agents' files are coordinator-owned unless explicitly assigned. Propose contract changes in the handoff rather than modifying a peer's files.

## Delivery / integration

Implement a bounded useful slice, not a speculative framework. Read installed SDK declarations and relevant installed Next guides before using their APIs. If a contract/provider fact cannot be established, expose a truthful unavailable state and name the missing work; do not invent an endpoint or claim the integration is live. No account configuration is assumed.

Each agent writes `docs/parallel/handoffs/XX.md` with changed files, concrete APIs, required integrations/dependency proposals, important money-safety assumptions, and implemented versus blocked status. Only narrow tests needed for changed money/ownership/semantic invariants are appropriate; agents do not run them. The coordinator reviews provider/authorization boundaries before integration, checks end-to-end wiring and runs the necessary checks serially. Independent patches are not counted as a working product.
