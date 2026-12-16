# Progressive Streaming: architecture verification and implementation readiness

Date: 2026-12-16 · Baseline: `main` **def24a36** (`def24a36b091f77fc1c758c58d431d0eff0d6783`), clean for `src/`.
Scope: research only. No application code, migration, switch, deployment, production read or write, paid model call or dependency was touched. The only new file is this report.

> **Superseded in part (2026-12-16).** `progressive-streaming-m0-contract.md` §13 and `progressive-streaming-m0-rebase-verification.md` are authoritative for Phase 1: statuses come from a decorator of `access.session.timing` built in the route (no `Access.session.turn` in Phase 1; it returns only with Stop, for the signal); `begun` = the request is durably recorded (D1, approved); framing is SSE (`text/event-stream`) over a fetch POST; production runs the Coolify standalone Docker image. Branch heads and B9 below are historical: M0 is rebased (verification report §1).

What was executed: static reading of the repository and `node_modules` (Next.js 15.5, openai SDK), and one run of existing deterministic suites (23 files, 232 tests, all passing, §13.1). No new test was written. Every claim below carries a class: **VERIFIED** (read in code or proven by an executed test), **INFERRED** (follows from verified code but was not executed), **UNVERIFIED** (no evidence available to me), **CONTRADICTED** (an earlier claim the current code disproves).

> **Independence disclosure.** All four passes (forward, reverse, adversarial, reconciliation) were done by one reviewer in one session. Pass C was a deliberate attempt to disprove my own and the earlier conclusions, but it is **not** an independent review. No second agent or person checked this report.

---

## 1. Executive summary

1. **The problem is real but only partly measured.** The Assistant shows three typing dots for the whole turn (`panel.tsx:812`), and Stop only stops the browser waiting (`panel.tsx:361–370`). The earlier latency numbers (p50 6.1 s, p90 14.2 s) **understate** what the owner waits: `trackPlanning` starts its clock *after* the context read, inside `planRequest` (`service.ts:969`). It does not count the allowance and switch reads, up to three utility model calls before the planner, `begin`, the conversation title model call, `finish` or the billing write (§12). **New.**
2. **Plan-mode turns can commit business changes without a confirmation request.** `configuration_apply` and `configuration_resume` run `executeConfigurationPlan` inside the plan turn when no authored content is involved (`service.ts:661`, `:684`), up to 16 operations (`configuration-policy.ts:6–9`). The earlier reports said mutations happen only in a separate `confirm` request. **That is contradicted.** The existing `effect` flag still covers it (`markPossibleEffect` comes first, `service.ts:929`), so the "Stop only while read-only" rule stays correct. Any design that streams *content* must still allow for a turn that has already changed data.
3. **A resend of a finished request charges another Assistant message.** `counted()` wraps `persistedTurn` (`request.ts:113–117`, `:193`). For a duplicate `requestId` whose answer is stored, `persistedTurn` returns `recovered` without throwing (`persistence.ts:146–154`), so `consume_assistant_message` runs again. That function has no request key (`20261109120000_account_message_allowance.sql:216–225`). This bug exists today. Streaming makes it more frequent, because a broken stream invites a manual resend with the same id, as the M0 contract recommends. **New, VERIFIED in code, no test covers it. It must be fixed before any stream ships.**
4. **The ALS leak through `after()` holds on current `main`.** Next binds every AsyncLocalStorage snapshot into `after()` callbacks (`after-context.js:72–77`). A confirmation of `knowledge.answer_request` still schedules customer-reply resumption from inside the Assistant request (`operations/service.ts:414`). Rule R1 from the platform-impact report stands: streaming state must never travel in AsyncLocalStorage.
5. **`main` now has a streaming precedent.** The Live Assistant partner link (`src/app/api/live-assistant/shared/[token]/route.ts`, pushed in 72e809d5) returns a `ReadableStream` (NDJSON, 8 s ping, `no-transform`, `X-Accel-Buffering: no`) and keeps an in-process registry (`rooms`). It carries the same two open questions as Assistant streaming: the production proxy behaviour, which `docs/live-assistant.md` lists as still to be checked, and the assumption of a single instance. Both blockers can be settled once for both features, at no cost.
6. **M0 is not on `main`.** It is on local, unpushed `feat/assistant-streaming-m0` (67a42aab, based on abd121f8, now 77 commits behind). Its tests have not run against current `main`. The planner characterization snapshot changed after M0's base (67b2fce7..def24a36), so M0's "no snapshot change" baseline must be re-established after a rebase.

**Verdict per capability (§19):** A. Real execution progress: **CONDITIONAL GO** (after Phase 0). B. Server-side cancellation: **CONDITIONAL GO** for read-only planner turns only, after A. C. Incremental answer text: **NO-GO** (no measured benefit; it needs a change to the shared metering). D. Progressive Generative UI: **NO-GO** (architecturally unsafe; no benefit).

**Recommended first step:** Phase 0, which carries no streaming at all. Fix the duplicate charge, add code-only turn timings (including `reasoning_tokens`), and settle the proxy and replica questions using the Live Assistant stream that is already deployed. Statuses (A) come only after those three.

---

## 2. Repository baseline

| Item | Value | Class |
|---|---|---|
| Commit | `def24a36` on `main` = `origin/main` | VERIFIED |
| Commits since the earlier studies' base (67b2fce7) | 78 | VERIFIED |
| Relevant drift since 67b2fce7 | `service.ts` (+9/−3: variant prices in `productQuery`, reader internals only); characterization snapshot (84 lines); `src/lib/ai/realtime-call.ts` (new, Live Assistant); `operations/service.ts` (1 line); new `live-assistant` routes | VERIFIED (`git diff --stat`) |
| Drift at the streaming integration points (`route.ts`, `request.ts`, `persistence.ts`, `usage.ts`, `assistant-request.ts`, `panel.tsx`) | **None** | VERIFIED |
| Stack | Next.js ^15.5.9 (the earlier report read 15.5.27 in `node_modules`), React 19.1, openai ^7.26, Node 22, `output: "standalone"` Docker image, one `node server.js` (`Dockerfile`), Coolify on a VPS | VERIFIED (repo); replica count UNVERIFIED |
| Earlier research files | `progressive-streaming-feasibility.md`, `…-platform-impact.md`: **untracked on `main`**. The M0 contract exists only on `feat/assistant-streaming-m0` | VERIFIED (`git status`, `git show`) |
| Project phase (AGENTS.md, 13 Dec) | The current priority is the **customer agent, test group 1 (Informacione)**. Assistant streaming is outside that phase and is scheduled only by the owner's direct request | VERIFIED |
| Worktrees | 21 worktrees; `stream-m0` at 67a42aab. None modified | VERIFIED |

---

## 3. Previous findings versus current findings

| # | Earlier claim (source) | Current status | Evidence |
|---|---|---|---|
| P1 | No SSE, `ReadableStream`, `EventSource` or WebSocket in `src/` (feasibility §2) | **CONTRADICTED (outdated)**: the Live Assistant streams NDJSON from a route and uses WebRTC in the browser | `live-assistant/shared/[token]/route.ts:21–34`, `live-assistant/client.ts:206` |
| P2 | Mutations are produced only after `finish`/`prepareChange`; confirmation is a separate request (feasibility §2, §4) | **CONTRADICTED in part**: configuration plans execute inside the plan turn | `service.ts:651–664`, `:667–686` |
| P3 | `planRequest` p50 6.1 s etc. is "where the wait goes" (feasibility §3) | **Lower bound only**: the timer excludes context, pre-planner model calls, persistence, title and billing | `service.ts:954–969`; `request.ts:128–133`, `:206`, `:211`; `persistence.ts:144`, `:178–194` |
| P4 | Streamed OpenAI responses record zero usage | **VERIFIED, unchanged** | `usage.ts:72–77` |
| P5 | Stop is client-only; the route never reads `request.signal` | **VERIFIED, unchanged** | `route.ts:57–87`; `panel.tsx:360–370` |
| P6 | `after()` keeps all ALS; `knowledge.answer_request` → `continueTransport` runs in the Assistant snapshot (impact §1) | **VERIFIED, unchanged** | `after-context.js:72–77`; `operations/service.ts:414`; `knowledge/request-actions.ts:49` |
| P7 | `workflow_test` runs the customer engine inside the Assistant route | **VERIFIED, unchanged** | `request.ts:40`, `:51–56` |
| P8 | Disconnect must be "detach", never Stop (impact Q7) | **VERIFIED and reinforced**: Next aborts `request.signal` on `close` (`next-request.js:45–55`); the panel aborts on unmount (`panel.tsx:248–253`) | as cited |
| P9 | An aborted request takes the `no_response` path (no record) | **VERIFIED in code** (`usage.ts:100–101`); the M0 branch has a test for it, not run on `main` | — |
| P10 | Usage is unaffected while the response body is being read | **Refined (INFERRED)**: an abort *after* headers but during the body read makes `record()`'s `response.json()` fail on the clone, and a row with **zero tokens and model `unknown`** is written | `usage.ts:74–84`, `:112` |
| P11 | `persistedTurn` idempotency protects resends | **Partially CONTRADICTED**: the run is not repeated, but billing is (finding 3 in §1) | `request.ts:113–117`; SQL `:216–225` |
| P12 | The conversation lock protects concurrent turns | **Refined**: `migo_busy` holds only for **2 minutes** (`…context_conversation_titles.sql:28`). After that a new `begin` marks the old turn `interrupted` while it may still be running. Its `finish` then fails with `migo_request_conflict` | SQL `:28–31`, `:38–39` |
| P13 | `after()` callbacks run after the response closes | **Refined (VERIFIED in source, untested)**: `onClose` attaches a `'close'` listener (`base-http/node.js:141–143`). If the *first* `after(fn)` of a request is registered after the response has closed, its listener never fires and the callback never runs. Promises given to `after()` are unaffected (`waitUntil`). Today this can drop `after(continueTransport)` when an owner disconnects during a `knowledge.answer_request` confirmation; the cron recovers the work | `after-context.js:33–39`, `:66–70`, `:88–90` |
| P14 | 5A needs no change in `src/lib/ai/*` | **VERIFIED** (still true) | §7 |
| P15 | 5B needs an additive branch in shared `usage.ts` | **VERIFIED** | `usage.ts:74` |
| P16 | Moving the planner onto the Model Port is not small | **VERIFIED** (impact Q1 stands): `askModel` needs `rawProposal` for repair (`service.ts:542–550`) | — |
| P17 | Stop race is safe because `checkpoint → atStage → handleProposal → markPossibleEffect` has no `await` (M0 §4.4) | **VERIFIED for current code**: `atStage` calls `work()` synchronously (`failure-stage.ts:8–10`), and `handleProposal`'s first statement marks the effect (`service.ts:929`). It is fragile: it depends on keeping that segment free of `await` | — |
| P18 | All planner model calls are `askModel` | **CONTRADICTED**: the plan path also calls `briefingQuestion`, `reportChartQuestion` and `isIndependentRequest` (Model Port), `reviewConfigurationRequest` (own client, 20 s), `reviewWorkflowRequest` (own client, **`maxRetries: 1`**) and `semanticConversationTitle` (5 s, after `run`) | `request.ts:133`, `:206`, `:211`; `configuration-review.ts:64`; `workflow-request.ts:42`; `persistence.ts:179` |

---

## 4. Verified current architecture (Business Assistant, `mode: "plan"`)

```mermaid
flowchart TD
  C[panel.tsx analyze → request<br/>fetch POST JSON · AbortSignal.any(unmount, 100 s)] --> R
  R[route.ts handlePOST · meteredRoute ALS<br/>permittedWrite → getRequestUser → requireBusinessAccess<br/>→ bearer after(deliverMobileNotifications) → loadDashboardProfile → readJson] --> D
  D[request.ts answerAssistantRequest] -->|workflow_test| WT[simulateVisualWorkflow · customer engine isolated]
  D -->|confirm| CF[persistedTurn → executeTicket → operations<br/>after(continueTransport) for knowledge.answer_request]
  D -->|plan| AM[answerMessage: answerOnboarding → assertAllowance<br/>→ composedAnswersOn → briefingQuestion*]
  AM --> PM[planMessage: resolveMaterials → counted(planInConversation)]
  PM --> PT[persistedTurn: begin (idempotent, 2-min lock) → readConversation<br/>withAssistantRequest ALS {requestId, effect}]
  PT --> PIC[chart* → relation* → prior_plan → planRequest]
  PIC --> PR[readPlanning · assistantDisplay · client 45 s, 0 retries]
  PR --> L{{planAttempts ≤5}}
  L --> AK[askModel: responses.create non-streaming, strict schema]
  AK --> HP[handleProposal: markPossibleEffect unless search/plain clarify]
  HP -->|search| RS[runSearch → runReader/searchContext ≤3] --> L
  HP -->|clarify / change| FIN[prepareChange → finish/composeReply · tickets · forms<br/>OR configuration: review* → executeConfigurationPlan (COMMITS)]
  FIN --> PT2[title* → finish → readConversation]
  PT2 --> BILL[consume_assistant_message]
  BILL --> RESP[Response.json]
  RESP --> C
  AK -. meteredFetch → record_ai_usage via after(promise) .-> U[(ai usage)]
  PT2 -. realtime 'assistant' invalidation .-> H[history.tsx subscribeChanges → re-read]
```
`*` = an additional model call. Evidence for every box is in §6.

---

## 5. End-to-end sequence diagrams

### 5.1 Today: read-only plan turn

```mermaid
sequenceDiagram
  participant P as panel
  participant R as route (meteredRoute)
  participant Q as request.ts
  participant T as persistedTurn
  participant S as planner
  participant O as OpenAI
  participant DB as Supabase
  P->>R: POST plan {conversationId, requestId, revision}
  R->>DB: user, membership, profile
  R->>Q: answerAssistantRequest
  Q->>DB: allowance, assistant_surfaces
  opt composed off
    Q->>O: briefingQuestion (utility, 5 s)
  end
  Q->>T: counted(planInConversation)
  T->>DB: write_assistant_conversation begin (pending_request)
  T->>DB: readConversation
  opt no materials & composed off
    T->>O: reportChartQuestion (5 s)
  end
  opt prior plan
    T->>O: isIndependentRequest (10 s)
  end
  T->>S: planRequest
  S->>DB: readPlanning, assistantDisplay
  loop ≤5 attempts
    S->>O: askModel (45 s, non-streaming)
    alt search
      S->>DB: runReader (~0.14 s p50, earlier data)
    end
  end
  S-->>T: PlanResult
  opt untitled conversation
    T->>O: semanticConversationTitle (5 s)
  end
  T->>DB: finish → readConversation
  Q->>DB: consume_assistant_message
  R-->>P: JSON (whole)
  Note over P: three dots until here
```

### 5.2 Today: Stop and disconnect

```mermaid
sequenceDiagram
  participant P as panel
  participant R as route
  participant W as turn (server)
  P->>R: POST plan
  R->>W: running
  P->>P: Stop → stopWaiting(): generation++ (fetch NOT aborted)
  Note over P: "U ndal pritja këtu…"
  W-->>R: finishes, stores, bills
  R-->>P: JSON ignored (generation changed)
  W-->>P: realtime 'assistant' → history re-read shows answer
  P->>P: unmount → abort.current.abort() → connection closed
  Note over R: Next aborts request.signal; nobody reads it; turn continues
```

---

## 6. Architectural node inventory

Columns: **Sync** = awaited in the request path. **SE** = side effects. **Int** = can be safely interrupted. **Prog** = can safely emit a progress event. **Cust** = shared with the customer agent. **Fail** = what happens on failure. **Twice** = what happens if it runs twice.

| # | Node (file:line) | Responsibility · in → out | Sync | SE | Int | Prog | Cust | Fail | Twice |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `panel.tsx:331–354` `request` | One POST, `AbortSignal.any(unmount, 100 s)`; JSON → `archive.accept` | async | none | yes (client) | n/a | no | throws → error text, history re-read (`:455`) | new request; same `requestId` if `sendAttempt` was kept |
| 2 | `panel.tsx:361–370` `stopWaiting` | Unlocks the UI; the server is not told | sync | none | — | — | no | — | idempotent |
| 3 | `route.ts:57–87` `handlePOST` | Origin, auth, tenant, profile, size-limited body → JSON | async | bearer `after()` | client disconnect is ignored | no (single JSON today) | **route hosts `workflow_test`** | `errorResponse` (`:45–56`) | n/a |
| 4 | `usage.ts:41–43` `meteredRoute` | ALS `{businessId}` for all OpenAI calls of the request | — | none | — | — | **shared** | — | — |
| 5 | `tenant/access` `requireBusinessAccess` | Membership → business; also names the usage scope | async | none | yes | no | shared | 403 | read-only |
| 6 | `request.ts:38–43` dispatch | `workflow_test` / `confirm` / `plan` | sync | — | — | — | partly | `AssistantError` 400 | — |
| 7 | `request.ts:146–163` `answerOnboarding` | Stores onboarding answers (`persistedTurn`, effect true from the start) | async | **writes profile** | no | no | no | 409/400 | duplicate → recovered |
| 8 | `request.ts:108–112` `assertAllowance` | Reads remaining messages | async | none | yes | yes | billing shared | 400 text | read-only |
| 9 | `request.ts:133` `briefingQuestion` | Model Port call (when composed answers are off) | async | AI cost | yes (no signal today) | yes ("understanding") | Model Port shared | throws → 500 | extra cost |
| 10 | `request.ts:192` `resolveMaterials` | Attachments/links → text | async | may fetch URLs | yes | yes | no | error | re-fetch |
| 11 | `persistence.ts:144` `begin` | Idempotent on `requestId`; 2-min busy lock; supersedes a stale pending turn | async | **writes user message, pending** | no (atomic RPC) | after it: "begun" | no | 409/404/403 | duplicate → recovered or 409 |
| 12 | `persistence.ts:160` `withAssistantRequest` | ALS `{requestId, state.effect}` | — | — | — | — | **leaks into `after()`** | — | — |
| 13 | `request.ts:206–207` chart | `reportChartQuestion` (model) + `orderChartReply` | async | AI cost | yes | yes | Model Port | `atStage("chart")` | cost |
| 14 | `request.ts:211` relation | `isIndependentRequest` (model, 10 s) | async | AI cost | yes | yes | Model Port | `atStage("relation")` | cost |
| 15 | `request.ts:212`, `persistence.ts:89–129` `reassessPlan` | Read-only recheck of a stored plan | async | none | yes | yes | no | 409 | read-only |
| 16 | `service.ts:954` `readPlanning` + `:958` `assistantDisplay` | Context, settings, switches | async | none | yes | yes ("context") | no | `atStage("context")` | read-only |
| 17 | `service.ts:963–967` client | `MeteredOpenAI`, timeout 45 s, 0 retries | — | — | — | — | class shared | — | — |
| 18 | `service.ts:999–1011` `planAttempts` | ≤5 attempts: ask → handle; `RETRY` loops | async | — | between iterations | yes ("model", "proposal") | no | `AssistantError` / null | n/a |
| 19 | `service.ts:479–556` `askModel` | Strict JSON proposal; usage into `planning.usage`; repair on invalid | async | **AI cost** | yes, via SDK `signal` (not wired) | before/after only | no (own client) | any non-`AssistantError` is rewrapped as `AssistantError` 400 (`:551–555`), so an abort looks like a refusal | cost twice |
| 20 | `service.ts:927–937` `handleProposal` | **`markPossibleEffect()` first** (`:929`), then dispatch | sync start | flag | — | — | no | — | — |
| 21 | `service.ts:762–818` `runSearch` | ≤3 reads, contract-checked; results into context | async | telemetry only (INFERRED: readers issue only selects, per the M0 scan) | yes | yes ("search:kind") | no | `OperationError invalid_input` → repair; else throw | read-only |
| 22 | `service.ts:891+` `prepareChange` / `finish` / `composeReply` | Signed tickets, forms, calculations, composed surface, citations | async | signs tickets; may write previews/plans | **no** (effect set) | no content before the end | no | uncertain outcome | may prepare twice (tickets expire) |
| 23 | `service.ts:651–686` configuration | Model review (`configuration-review.ts:64`, 20 s) → `prepareConfigurationPlan` → **`executeConfigurationPlan` commits up to 16 operations** | async | **business mutations** | **no** | no | operations shared | per-step outcome; uncertain | operations claim-based (`executeOperation` claim, `operations/service.ts:498+`); INFERRED idempotent per claim |
| 24 | `workflow-apply.ts` → `workflow-request.ts:42` | Workflow review model call with **`maxRetries: 1`** | async | AI cost | — | — | no | — | the SDK may send it twice (both metered if completed) |
| 25 | `persistence.ts:178–179` title | `semanticConversationTitle` (5 s) after `run` | async | AI cost | yes, but no carrier | no | `semantic-title.ts` shared with Chat Lab | `deferred` event | cost |
| 26 | `persistence.ts:180–194` `finish` + re-read | Stores reply, blocks, snapshot; clears pending | async | **writes** | no | no | no | catch → `fail` (`read_failed` or uncertain) | `migo_request_conflict` |
| 27 | `persistence.ts:203–226` fail path | `read_failed` when `!turn.effect`; records `assistant.turn` | async | writes | no | — | no | swallowed second write | — |
| 28 | `request.ts:113–117` `counted` | `consume_assistant_message` after success | async | **billing** | no | no | billing shared | `true` on error (`billing/service.ts:78–81`) | **charges again** (no request key) |
| 29 | `usage.ts:90–127` `meteredFetch` | Model rewrite, guard, `record` from a JSON body via `after(promise)` | async | **usage rows** | — | — | **every OpenAI call** | `no_response` → nothing recorded | one row per completed HTTP response |
| 30 | `history.tsx:113` realtime | `subscribeChanges(["assistant"])` → re-read | async | none | — | the recovery path | Realtime shared | — | idempotent |
| 31 | `operations/service.ts:414` | `after(continueTransport)` for `knowledge.answer_request` (confirm only) | deferred | **customer replies via Meta** | no | — | **yes** | cron recovers (`/api/cron/workflow-inbound`) | queue leases dedupe |

---

## 7. Dependency and blast-radius matrix

Class: **BA** = Business Assistant only. **SH** = shared infrastructure. **CA** = customer-agent affecting. **PW** = platform-wide.

| Proposed change | Files | Class | Why | Verified isolation |
|---|---|---|---|---|
| Code-only timing + `reasoning_tokens` in the planning log | `service.ts` `askModel`/`trackPlanning`; `persistence.ts` phase timings (log only) | BA | Reads `response.usage.output_tokens_details`; no shared module | VERIFIED (no shared import needed) |
| Idempotent message charge per `requestId` | `request.ts` `counted`; SQL function (migration) or skip-on-`recovered` | BA + billing (SH table) | `consume_assistant_message` is also used only by the Assistant (grep: `billing/service.ts:76`, `request.ts`) | INFERRED (single caller; customer charges use reservations) |
| SSE branch for `plan` | `route.ts` | BA | Route serves panel, workflow card, native app, lab; branch gated by Accept + mode + switch | INFERRED (M0 policy designed; not on `main`) |
| Progress sink | `ticket.ts` `Access.session.turn` (explicit) | BA | Never in ALS (R1) | design rule; enforced only by M0's boundary test (unmerged) |
| Stop registry + `signal` | new module, `askModel` options, optional `persistedTurn` `input.turn` | BA | SDK per-request `signal` (`request-options.d.ts:56`); `MeteredOpenAI` unchanged | VERIFIED (option exists) |
| Signal for pre-planner Model Port calls | `src/lib/ai/model.ts` | **SH / CA** | The port serves the customer pipeline (`fragment-observation`, `reference-vision`, `ai-reaction-decision`) | Not recommended; leave these calls to finish (≤5–10 s) |
| Streamed planner call (C) | `usage.ts` `record` | **PW** | Every OpenAI request passes `meteredFetch` | VERIFIED (shared) |
| Progressive surfaces (D) | `presentation/*`, citations, schema order | BA but contract-wide | Whole-surface validation | VERIFIED (feasibility §4 still holds) |

### Impact on platform areas

| Area | Effect of A/B (as recommended) | Effect of C | Effect of D |
|---|---|---|---|
| Customer agent (Instagram, WhatsApp; `interpret.ts`, `respond.ts`, queue) | none: no file touched; separate requests | `usage.ts` change reaches every customer call | none |
| Agent Core / handoff / wait-resume | none, provided `confirm` is never streamed or stopped (`after(continueTransport)` stays in its own snapshot) | metering | none |
| Workflow execution, `workflow_test` | none if SSE eligibility excludes it | — | — |
| Orders / bookings (operations) | none: Stop never aborts after `effect`; confirm untouched | — | — |
| Product / knowledge reads | none (readers unchanged) | — | — |
| Confirmations | unchanged; still JSON | — | — |
| GenUI | unchanged; delivered whole in `done` | — | **contract change** |
| Analytics / tracking | new `assistant.stream` exits (registry + report duty) | — | — |
| Multi-tenant isolation | registry keyed by `requestId` + business + user; unknown → `unknown` | — | — |
| Feature flags | new `ASSISTANT_STREAM` env (off/admins/on) | — | — |

---

## 8. Cancellation safety matrix (Stop on a `plan` turn)

"Stop" means the proposed explicit Stop request (B), never a disconnect. Usage: "recorded" means `record_ai_usage` received the response; "unrecorded" means OpenAI may bill but nothing is written (`usage.ts:101`).

| Boundary | Can cancel | Cannot cancel | Committed | Rollback | Retry safe | User sees | Persist | Usage |
|---|---|---|---|---|---|---|---|---|
| Before `begin` (allowance, briefing intent, materials) | nothing on the server (no registry entry yet) | in-flight utility model call | nothing | n/a | yes | "Ndalimi nuk u konfirmua"; then the turn's own end | none | recorded normally |
| After `begin`, before the planner (chart, relation, prior plan) | further steps (checkpoint) | the running Model Port call (no signal: shared port) | user message + pending | n/a | yes, new id | the turn ends `read_failed` → retry button | `fail` `read_failed` | in-flight call recorded when it completes |
| During `askModel` | the HTTP request (SDK `signal`) | provider-side work already done | nothing | n/a | yes | "U ndal. Asgjë nuk u ndryshua" | `read_failed` | **unrecorded** (provider may bill; B5) |
| After `askModel`, before `handleProposal` | the next step (checkpoint in the same synchronous segment as `markPossibleEffect`) | — | nothing | n/a | yes | as above | `read_failed` | recorded |
| During a read (`runReader`) | next steps after it returns | the DB `select` (≈0.14 s) | nothing | n/a | yes | as above | `read_failed` | — |
| During a mutating step (`prepareChange`, configuration review/execute) | **nothing** (`effect = true` → `detached`) | everything | possibly some operations | per operation only | **no** (uncertain) | "Mund të jetë duke ndryshuar…; rezultati shfaqet te historiku" | the turn's own `finish`/`fail` | recorded |
| After a mutation committed | nothing | everything | yes | no | no | as above | `finish` with outcome | recorded |
| Before persistence (`title`, `finish`) | nothing (outside the run; no checkpoint) | `finish` | depends | no | — | `stopping` may still end in `done`: the answer is shown | `finish` | title recorded |
| After persistence, before billing | nothing | `consume_assistant_message` | stored reply | no | resend → **charged again** today (§1 finding 3) | the answer | — | — |
| Background (`after(promise)` metering) | nothing | runs to the end | — | — | — | — | usage rows | recorded |
| Customer resumption (`after(continueTransport)`) | **never reachable from `plan`** (confirm only, `operations/service.ts:414`) | all of it | customer messages | no | queue dedupe | — | queue | customer business scope |

What Stop can realistically guarantee: **"No new model call or read starts after Stop, and if no step that may change data had started, nothing changed and the turn is stored as `read_failed`."** It cannot guarantee that the turn stops (`stopping` may end in `done`), that provider costs end, or anything once `effect` is true. The UI must never say "stopped" without the terminal event or the stored outcome. This is the M0 contract's rule; it is VERIFIED as necessary by the boundaries above.

Interference with customer conversations, handoff, ownership or confirmed actions: **none, if** (i) the signal and sink stay explicit (R1), (ii) `confirm` is never stoppable, and (iii) Stop never aborts after `effect`. Condition (i) is the only protection: the ALS snapshot *does* reach customer work (§3 P6). Today it is protected only by a design rule and an unmerged test.

---

## 9. Transport comparison

| Option | Fit | Complexity | Infra | Cancel | Reconnect | Mobile | Auth / tenant | Limits | Obs. | Cost | Maint. | Compat. | Blast |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Baseline** (JSON) | — | — | none | client-only | history + realtime | ok | existing | 300 s | existing | 0 | 0 | — | 0 |
| **Fetch POST + `ReadableStream` (SSE framing)** | high: same route, same auth, POST body | low–med | none new; proxy must not buffer (UNVERIFIED) | via separate Stop request | none by design; recovery from history (`begun`) | a fallback to JSON when `response.body` is missing | unchanged (same handler) | long-lived Node process, `maxDuration 300` | needs `assistant.stream` exits | 0 | one protocol module | full (Accept + switch) | BA |
| `EventSource` (GET SSE) | low: GET only, no body, auto-reconnect could re-issue work | med | same | — | automatic (unwanted) | ok | cookies only; bearer native app excluded | — | — | 0 | — | needs a second endpoint | BA |
| WebSockets | low: no WS server in the Next standalone image | high | custom server or sidecar, proxy upgrade | yes | custom | fragile | new auth path | — | new | ops cost | high | — | PW |
| Persisted events + polling | medium: needs a table (migration), writes per stage | med | DB writes | DB flag | natural | good | RLS | DB load per stage | good | DB | med | additive | BA + DB |
| Background execution + separate subscription (Realtime) | low: Realtime is hint-only by contract (`invalidation.ts`); work would need a job runner | high | queue + worker | job cancel | natural | good | channel auth | — | good | — | high | rewrite | PW |
| **Hybrid: stream for liveness, existing history + realtime for truth** | high: this is what the fetch-stream option already implies | low | none | as above | history re-read | good | unchanged | — | — | 0 | low | full | BA |

**Recommendation:** fetch POST with a `ReadableStream`, and the **existing** history plus Realtime invalidation as the source of truth after any break. That is the hybrid. The execution lifecycle (`persistedTurn`, DB `pending_request`) stays the single source of truth. The transport lifecycle is **separated** from it: a disconnect never changes execution. The coupling that remains is that the request runs inside the HTTP handler, as today. Separating execution into a background job is not justified: turns are short (observed max 53.6 s), volume is low, and the history already recovers detached turns.

Precedent on `main`: the Live Assistant stream uses NDJSON and an 8 s ping with the same headers. Reusing *its conventions* (headers, ping, a writer that swallows errors) is reasonable. Reusing *its code* is not: it is a GET, keyed by a token and room-based.

---

## 10. Execution state machine assessment

The states that exist today, derived from storage and code (VERIFIED):

```mermaid
stateDiagram-v2
  [*] --> Pending: begin (pending_request, user message)
  Pending --> Answered: finish (kind normal/backend_outcome)
  Pending --> ReadFailed: fail + outcome read_failed (effect=false)
  Pending --> Interrupted: fail without outcome (effect=true, unknown)
  Pending --> Failed: fail + outcome failed/expired (confirm)
  Pending --> Superseded: new begin after 2 min → 'interrupted' row
  Answered --> [*]
  ReadFailed --> [*]
  Interrupted --> [*]
  Failed --> [*]
  Superseded --> [*]
```
In memory: `turn.effect` (false → true, one-way, `assistant-request.ts:14`).

**Is a new formal state machine necessary? No.** The candidates map onto what exists:
- *Accepted/Running* = `pending_request` (DB). *Waiting for tool* / *Generating response* are progress **events**, not states: nothing reacts to them, so persisting them would create a second source of truth.
- *Waiting for confirmation* already exists as a stored plan snapshot + signed ticket (a finished turn), not an execution state.
- *Cancellation requested* is in-memory and best-effort (the registry `requested` flag). It must **not** be persisted: there is no cross-instance reader, and a persisted flag would need polling and a migration.
- *Cancelled* = `read_failed` with a `stopped` reason code in `assistant.turn` (tracking), **not** a new message kind.

Transitions and ownership: only `persistedTurn` writes terminal states (route/registry never write). Invalid: Stop → anything after `effect`; any terminal → pending. Idempotency: `begin` per `requestId`, `finish`/`fail` fenced by `pending_request` (`migo_request_conflict`). Concurrency: the 2-minute busy lock. **Gap:** a turn longer than 2 minutes can be superseded while it is still running (§3 P12). The current maximum is ~5×45 s + reviews ≈ 4–5 min worst case, so this is possible but has not been observed (max 53.6 s, earlier data). Streaming does not change it. A detached turn plus an immediate new message gets 409 `migo_busy` for up to 2 minutes; this must be shown honestly (§13, F2).

---

## 11. Token metering assessment

| Situation | Today | With A+B (recommended) | With C |
|---|---|---|---|
| Normal completion | recorded from the JSON body (`usage.ts:74–84`) | same | **zero** unless `usage.ts` parses `response.completed` |
| Request aborted before headers | `no_response` → **not recorded**; provider may bill | more frequent (each Stop during `askModel`) | same |
| Abort during body read | INFERRED: one row with **0 tokens, model `unknown`** (clone's `json()` fails) | same, rare (body ≈ KB) | n/a |
| Provider returns no usage | row with zeros (`usageFrom` defaults) | same | same |
| Partial usage | not possible for non-streaming | — | `response.incomplete`/`failed` events carry usage; unhandled |
| Tool → another model call | each call metered separately (by design) | same | same |
| Retry | planner: no SDK retries (`maxRetries: 0`); **`workflow-request.ts` has `maxRetries: 1`**: two billed attempts are possible, both recorded if completed | same | same |
| Client disconnect, work continues | recorded (`after(promise)` uses `waitUntil`, independent of close) | same | same |
| Duplicate resend (same `requestId`) | **no extra model usage**, but **an extra message charge** | must be fixed first | — |
| Tenant attribution | `meteredRoute` + `requireBusinessAccess`; promises keep ALS | the work must start in the handler (inside the scope) | same |
| Budget | the planner has no `withModelBudget` | no change | `reference-vision` budgets would settle at 0 |

Conclusions: accurate **recording** for A+B needs **no change** to the shared AI layer (VERIFIED). "Accurate" means the same as today: Stop adds unrecorded aborted calls whose provider cost is unknown (B5). Recorded usage is **actual billed usage only for completed responses**. Aborted calls are neither estimated nor recorded. If the owner wants them estimated, that is a separate, shared-layer decision. **Do not claim token savings from Stop.**

---

## 12. Generative UI compatibility

| Component | Can it be streamed? | Why | Class |
|---|---|---|---|
| Plain narrative (`message`, no datasets) | technically yes (C), measured benefit unknown | the schema key order puts `message` before `presentation` (`proposalModelSchema`); a repair `RETRY` would require retracting shown text | VERIFIED (feasibility §4 still holds) |
| Composed surface (charts, tables, prose) | **atomic** | `composedSurface` validates the whole tree; `completeParts`, `normalizeLayout` and citation numbering need all of it | VERIFIED |
| Citations | atomic with their prose | the marker set is fixed when the final call starts; numbering follows reading order | VERIFIED |
| Confirmation cards, tickets, forms, calculations, previews, `choices` | **atomic, terminal only** | signed after `prepareChange`/`finish`; actionable | VERIFIED |
| Configuration results (`saved: true`) | **atomic, terminal only** | they report committed changes | VERIFIED (new, §1 finding 2) |
| Statuses | yes | codes only, no content | design |

Final reconciliation: `done` carries the exact body that is returned today, so `archive.accept`, live actions and history rendering stay unchanged. **D: NO-GO.**

---

## 13. Failure and regression test matrix

### 13.1 Executed during this audit

`npx vitest run` on: `plan-request.characterization`, `persistence-errors`, `persistence-model`, `src/app/api/business-assistant/*` (`route.test`, `route.steps.test` and other route tests), `ai/usage`, `ai/budget`, `ai/model`, `send-attempt`, `src/lib/tracking/*`. **23 files, 232 tests, all passed** (2.6 s). These suites confirm today's behaviour. None of them tests streaming, Stop, duplicate billing or `after()` after close. No other test was run. The M0 branch tests were **not** run, and `yarn build`, `aib:smoke` and `deps:check` were not run.

### 13.2 Scenarios (expected behaviour; none executed unless marked)

| ID | Scenario | Server | Client | Persisted | Recovery | Testable now? |
|---|---|---|---|---|---|---|
| F1 | Stop pressed repeatedly | first `stop()` aborts; later ones return `stopping` (same) or `detached` | one message | one terminal | — | unit (registry), after B |
| F2 | New message while running / after detach | `begin` → `migo_busy` 409 for ≤2 min | honest "po përpunohet" text, draft kept | unchanged | wait or history | **yes today** (route + mocked RPC) |
| F3 | Refresh / close browser | turn continues (disconnect = detach); `after(promise)` metering runs | history + realtime | answer stored | re-read | partially (no Next server in unit tests) |
| F4 | Switch conversation | old turn continues; generation guard ignores its result | — | stored | history | yes (panel logic) |
| F5 | Same conversation in two tabs | second `begin` → busy or revision conflict 409 | refresh text | one turn | re-read | **yes today** (SQL logic via mocks) |
| F6 | Mobile disconnect mid-stream | as F3; `begun` decides the message | "do të shfaqet te historiku" | stored | resend with same id → recovered (**charged again today**) | decoder unit (M0) |
| F7 | Out-of-order / duplicate / missing events | decoder drops `id ≤ last`; missing terminal → `interrupted` | recover from history | — | — | M0 decoder tests (unmerged) |
| F8 | Server timeout (100 s client / 300 s server / 45 s model) | model timeout → `AssistantError` → `read_failed` if read-only | error + retry | `read_failed` | retry new id | yes (mock) |
| F9 | Provider failure | same as F8 | same | same | same | yes |
| F10 | Reader failure | `OperationError invalid_input` → repair; else throw → `read_failed` | — | — | — | yes (existing `search-repair`) |
| F11 | DB persistence failure at `finish` | `fail` attempt; if `effect` false → `read_failed`, else unknown | error | best effort | history | yes (`persistence-errors`) |
| F12 | Stop races with completion | `stopping` then `done` → answer shown | never "stopped" | answered | — | after B (deterministic order test) |
| F13 | Stop races with a committed mutation | `effect` already true → `detached` | "mund të ketë ndryshuar" | outcome stored | history | after B; **must also cover configuration execution** |
| F14 | Background work after disconnect | metering promise runs; title + finish run | — | stored | — | partially |
| F15 | Unauthorized Stop (other user/business/id) | `unknown`, identical answer | — | — | — | after B |
| F16 | Deployment during a turn | process stops; turn stays `pending` until superseded (after 2 min) or re-read shows pending | "Ka një kërkesë pa përgjigje…" | pending → interrupted on next begin | — | manual only |
| F17 | Duplicate resend after a finished turn | recovered, **no model work, but a second charge** | recovered message | unchanged | — | **yes today**, and it would fail (bug) |
| F18 | Confirm `knowledge.answer_request` while an SSE turn is open in another request | separate request/ALS; no sink or signal visible to `continueTransport` | — | — | — | after A (T-ISO-3) |
| F19 | First `after(fn)` registered after the client closed | callback never runs (Next source) | — | customer resumption deferred to cron | cron | manual / Next harness |
| F20 | Turn longer than 2 minutes + new message | old turn superseded; its `finish` → conflict → recorded as interrupted | — | `interrupted` row; effects may exist | — | yes (mock), pre-existing |

---

## 14. Implementation strategy comparison

Scoring: 1 (poor) to 5 (good) per dimension. A score is a judgement from the evidence cited, not a measurement. Where the evidence is missing, the cell says **?**.

### S0 · Baseline (no change)
`panel → route → JSON`. Advantages: zero risk. Disadvantages: dots, Stop that does not stop, a measurement gap.

### S1 · Minimal: measure + fix + honest client-only UX (no transport change)
```
panel (better wait text, unchanged JSON) → route (unchanged)
planner: code-only phase timings + reasoning_tokens in the logs
billing: counted() skips charge when persistedTurn returns recovered
```
Files: `request.ts` (`counted` with a `recovered` check), `service.ts`/`persistence.ts` (log fields), `panel.tsx` (wording only). Without a migration: skip the charge on `recovered`. That is correct, because the first execution already charged, but only if the first execution's charge succeeded (`billing/service.ts:78–81` returns `true` on error). Rollback: revert. Tests: F17, F2, the log fields.

### S2 · Incremental: S1 + real statuses (A) + explicit Stop (B) over fetch-SSE (the M0 design, corrected)
```
panel ──POST Accept:text/event-stream──▶ route (plan+switch) ─▶ same request.ts/persistedTurn
   ▲ status codes … done(today's body) | error(today's body)        │ explicit sink/signal (no ALS)
   └── POST {mode:"stop"} ──▶ registry(requestId,business,user) ───┘ abort only while effect=false
history + realtime = truth after any break
```
Files: as in the M0 contract §10, plus the S1 fixes. Rollback: `ASSISTANT_STREAM=off` → JSON path; the code stays dormant.

### S3 · Comprehensive: S2 + streamed text (C) + progressive surfaces (D)
Adds a `usage.ts` stream branch (platform-wide), a streamed `askModel`, a message extractor, incremental citations, `draft_reset`, per-component validation and a new composition contract.

| Dimension | S0 | S1 | S2 | S3 | Evidence |
|---|---|---|---|---|---|
| Correctness risk (5 = low) | 4 (billing bug stays) | 5 | 4 | 2 | §8, §11, §12 |
| Isolation from the customer agent | 5 | 5 | 4 (rule R1 is the guard) | 2 (`usage.ts`) | §7 |
| Implementation effort (5 = small) | 5 | 5 | 3 | 1 | file counts in M0 §10 |
| Operational complexity | 5 | 5 | 3 (proxy, replicas, registry) | 2 | B1, B2 |
| Perceived responsiveness | 1 | 2 | 4 on multi-call turns; **?** on 0-read turns | **?** (reasoning share unknown) | §12 of this report |
| Actual latency | = | = | = | = | none of them changes model time |
| Honest cancellation | 2 | 2 | 4 | 4 | §8 |
| Cost | 5 | 5 | 5 (no extra calls; aborted calls unrecorded) | 4 | §11 |
| Reversibility | — | 5 | 5 (env switch) | 3 (shared metering stays changed) | — |
| Maintainability | 4 | 5 | 3 | 1 | — |

**Recommendation: S1 now, then S2 in two independently switchable steps, gated on S1's measurements and on the proxy check. Not S3.**

---

## 15. Recommended architecture

1. **One execution lifecycle, unchanged:** `persistedTurn` and the DB `pending_request` remain the only source of truth. No execution-state table, no persisted cancellation flag.
2. **Transport is a view of execution:** a fetch POST returns a `ReadableStream` with code-only status events and exactly one terminal event that carries today's body. A disconnect only detaches. The history plus Realtime invalidation recover after any break.
3. **Explicit carriers only (R1):** progress and signal travel through `Access.session.turn`, and the signal goes to `responses.create(body, { signal })` of the planner alone. Pre-planner Model Port calls and the title call are left to finish (5–10 s caps), because adding a signal there means changing the shared port.
4. **Stop = best effort while read-only:** an in-process registry keyed by `requestId` + business + user. It answers `stopping`, `detached` or `unknown`, never "stopped". Checkpoints sit at the top of each attempt and in the same synchronous segment as `markPossibleEffect` (with a code comment that forbids an `await` there).
5. **Nothing actionable before the end:** tickets, forms, calculations, surfaces, choices and configuration outcomes appear only in `done`.
6. **Prerequisites fixed first:** idempotent charging per request; measurement; proxy and replica facts.

Why this is the safest choice: it reuses every existing guarantee (idempotent `begin`, the `effect` flag, the `read_failed` retry, `errorResponse`, realtime recovery). It adds no infrastructure. It changes no file in `src/lib/ai/**` or on the customer path. It is reversible with one environment variable.

---

## 16. Phased implementation roadmap

### Phase 0 · Prerequisites (no streaming) · **GO** (when the owner schedules it; it is outside the current customer-agent phase)
- **Objective:** remove a verified billing defect; measure the actual wait; settle the deployment facts.
- **Scope:** (a) `counted()` must not charge a `recovered` duplicate. The minimal fix is in code; a request-keyed charge would need a migration and the owner's approval. (b) Log code-only phase timings per turn (`begin`, pre-planner, planner, title, finish) and `reasoning_tokens` in `[assistant.planning]`. (c) The owner checks the Live Assistant partner stream through `www.agjenti.app` (it is already on `origin/main`), using `curl -N` timing, and reads the replica count in Coolify.
- **Prerequisites:** none. **Integration points:** `request.ts:113–117`, `:193`; `service.ts:533–536`, `:986–997`; `persistence.ts:144–194`.
- **Invariants:** no change to responses, prompts or schema; logs carry codes and numbers only.
- **Non-goals:** any stream, Stop or UI change beyond wording.
- **Acceptance:** F17 test passes (one charge per `requestId`); existing suites and the characterization snapshot unchanged; 7 days of timing data.
- **Zero-cost measurement available now (owner-run, read-only):** per `request_id`, `assistant.created_at − user.created_at` in `assistant_messages` gives the server time from `begin` to `finish`. Both timestamps come from `default now()` in separate RPC transactions (`20261020104503_migo_private_conversations.sql`, `created_at`). Compare it with `assistant.planning` `durationMs` to size the unmeasured part.
- **Rollback:** revert. **Observability:** existing logs + `assistant.turn`.

### Phase 1 · A: real statuses over a stream · **CONDITIONAL GO**
- **Conditions:** Phase 0 done; the proxy delivers spaced events (B1); M0 rebased on `main` with its suites green and the snapshot re-baselined by the owner's decision; the 2-minute busy case (F2) has an honest message.
- **Scope:** route SSE branch (`plan` + Accept + `ASSISTANT_STREAM`), explicit progress sink, statuses at `begun`, `chart`, `relation`, `prior_plan`, `context`, `model`, `search:kind`, `proposal`; panel stream reader with a JSON fallback; `assistant.stream` tracking + report update.
- **Invariants:** R1–R7 from the impact report; `done` is byte-equal to the JSON body; the sink never throws; `workflow_test`/`confirm`/multipart are never streamed.
- **Non-goals:** Stop, text, surfaces.
- **Acceptance:** T-JSON-1/2, T-SSE-1…5, T-ALS-1, T-ISO-3 (M0 names) pass; no change in `src/lib/ai/**`; admin-only rollout first.
- **Failure scenarios:** F3, F6, F7, F14, F18. **Rollback:** switch off. **Observability:** `completed`/`detached`/`interrupted` exits with stage codes.

### Phase 2 · B: server Stop for read-only planner turns · **CONDITIONAL GO**
- **Conditions:** Phase 1 in production ≥7 days without regressions; single instance confirmed or the `unknown` degradation accepted; the owner accepts that aborted calls are unrecorded (B5).
- **Scope:** registry, `mode: "stop"`, `{ signal }` in `askModel`, a controlled `stopped` code (not `assistant_refusal`), the optional `persistedTurn` `input.turn`, checkpoints, a code comment at `service.ts:929`.
- **Invariants:** never abort after `effect`; never for `confirm`, onboarding or booking selection; never "stopped" without the terminal event.
- **Acceptance:** F1, F12, F13 (**including configuration execution**), F15, T-STOP-1…5, T-ISO-1/2.
- **Rollback:** switch off (Stop falls back to today's `stopWaiting`).

### Phase 3 · C: streamed plain-answer text · **NO-GO**
Re-evaluate only if Phase 0 data shows that visible output generation is a large share of 0-read turns. Even then it needs an additive `usage.ts` branch (platform-wide) and parity tests over all consumers.

### Phase 4 · D: progressive surfaces · **NO-GO**
No benefit (data is ready in ms; the wait is the final model call) and it needs a second validation path.

**Reassessment of the earlier 5A/5B:** 5A is kept but split and reordered behind a new Phase 0. It is also corrected: plan turns can commit changes, and resend billing must be fixed first. 5B (= C) stays NO-GO.

---

## 17. Unresolved questions and blockers

| # | Item | Class | Blocks | Who |
|---|---|---|---|---|
| B0 | Duplicate charge on `recovered` resend | VERIFIED defect | Phase 1 | code fix (Phase 0) |
| B1 | Coolify proxy passes `text/event-stream` / NDJSON without buffering | UNVERIFIED | Phase 1 value | owner, via the Live Assistant stream already on `origin/main` |
| B2 | Number of app instances / rolling-deploy routing | UNVERIFIED | Phase 2 reliability (and the Live Assistant) | owner (Coolify) |
| B3 | Native WebView exposes `response.body`; backgrounding = detach | UNVERIFIED | Phase 1 on mobile (the JSON fallback covers it) | owner device check |
| B4 | Real share of reasoning vs output time; the unmeasured part of the wait | UNVERIFIED | Phase 3 decision, Phase 1 value sizing | Phase 0 data |
| B5 | Provider billing on aborted non-streaming requests | UNVERIFIED (no paid probe allowed) | accepted as unknown | — |
| B6 | Readers are free of writes | INFERRED (static scan in M0) | Phase 2 | T-STOP-1 asserts no write RPC |
| B7 | `after(fn)` first registered after close never runs | VERIFIED in source, not executed | none for `plan`; pre-existing for confirm | note for the architecture audit |
| B8 | Turns > 2 min can be superseded while running | VERIFIED (SQL), not observed | none new | note |
| B9 | M0 branch is unmerged, 77 commits behind; snapshot drift | VERIFIED | Phase 1 | rebase + rerun |
| B10 | `workflow-request.ts` `maxRetries: 1` may bill twice | VERIFIED setting; reachability INFERRED | none (pre-existing) | note |
| B11 | Abort during body read writes a zero-token `unknown` row | INFERRED | Phase 2 data quality | covered by a T-METER test |

---

## 18. Evidence and verification ledger

| Claim | Evidence | Pass | Class |
|---|---|---|---|
| Route is JSON-only, does not read `request.signal` | `route.ts:57–88` | A | VERIFIED |
| `meteredRoute` wraps the handler | `route.ts:88`, `usage.ts:41–43` | A | VERIFIED |
| Dispatch modes | `request.ts:38–43` | A | VERIFIED |
| Pre-planner model calls | `request.ts:133`, `:206`, `:211`; `briefing-intent.ts:25`; `report-chart.ts:40`; `request-relation.ts:23` | A | VERIFIED |
| `begin` idempotent, 2-min busy, superseding | `persistence.ts:144–154`; SQL `…context_conversation_titles.sql:20–36` | A, C | VERIFIED |
| `effect` flag + `read_failed` path | `assistant-request.ts:8–14`; `persistence.ts:157–160`, `:203–226` | A | VERIFIED |
| `markPossibleEffect` precedes non-read actions | `service.ts:929` | A, B | VERIFIED |
| Plan turn executes configuration plans | `service.ts:661`, `:684`; `configuration-policy.ts:6` | C | VERIFIED |
| `askModel` rewraps unknown errors as `AssistantError` | `service.ts:551–555` | C | VERIFIED |
| Planner client: 45 s, 0 retries; SDK `signal` option exists | `service.ts:963–967`; `openai/internal/request-options.d.ts:56` | A | VERIFIED |
| Planning timer excludes context and persistence | `service.ts:954–969` | C | VERIFIED |
| Title model call after `run` | `persistence.ts:178–179`; `semantic-title.ts:13` | A | VERIFIED |
| Duplicate resend is charged again | `request.ts:113–117`, `:193`; `persistence.ts:146–154`; SQL `…account_message_allowance.sql:216–225` | C | VERIFIED (code), not executed |
| `record` reads JSON only; streams → zeros | `usage.ts:72–77` | A | VERIFIED |
| Abort → `no_response`, nothing recorded | `usage.ts:100–101` | A | VERIFIED (code); test only on M0 branch |
| Abort during body → zero row | `usage.ts:74–84`, `:112` + undici tee semantics | C | INFERRED |
| `after()` binds all ALS | `next/dist/server/after/after-context.js:72–77` | B | VERIFIED (source) |
| `after(fn)` after close never runs | `after-context.js:66–70`, `:88–90`; `base-http/node.js:141–143` | C | VERIFIED (source), not executed |
| `request.signal` aborts on client close | `next-request.js:45–55` | B | VERIFIED (source) |
| Confirm → `after(continueTransport)` | `operations/service.ts:414`; `knowledge/request-actions.ts:49` | B | VERIFIED |
| `plan` path registers no `after(fn)` | grep of `after(` in `business-assistant/*`, `operations/service.ts` (only in `executePreparedOperation`, keys not in `configurationOperations`) | B | INFERRED |
| Panel Stop is client-only; abort on unmount; 100 s timeout | `panel.tsx:248–253`, `:331–370` | A | VERIFIED |
| Realtime history re-read | `history.tsx:113` | A | VERIFIED |
| Streaming precedent on `main` | `live-assistant/shared/[token]/route.ts:9–35`; `docs/live-assistant.md` "Për t'u provuar 1" | A | VERIFIED |
| Single process image | `Dockerfile` `CMD ["node","server.js"]` | A | VERIFIED; replicas UNVERIFIED |
| Seven ALS stores in production code | grep `AsyncLocalStorage` (7 files) | B | VERIFIED |
| Existing suites green | vitest run, 23 files / 232 tests | D | VERIFIED (executed) |
| Earlier production latency numbers | feasibility §3 | — | UNVERIFIED by me (no production access) |

Pass D reconciliation: the contradictions between passes were P2 (forward pass assumed confirm-only mutations; adversarial pass found configuration execution) and P11 (idempotency assumed to cover billing). Both were resolved by reading the code. No contradiction remains open except the UNVERIFIED items in §17.

---

## 19. Final verdict per capability

| Capability | Verdict | Conditions / reason |
|---|---|---|
| Phase 0 (measurement + billing fix + deployment facts) | **GO** | No streaming; fixes a verified defect; scheduling is the owner's call (the current phase is the customer agent) |
| A. Real execution progress | **CONDITIONAL GO** | Phase 0 done; B1 proven; M0 rebased and green; R1–R7; admin-only first |
| B. Server-side cancellation | **CONDITIONAL GO** | After A in production; read-only planner turns only; B2 known or degradation accepted; no "stopped" claims; aborted usage accepted as unrecorded |
| C. Incremental answer text | **NO-GO** | No measured benefit (B4); needs a platform-wide metering change; retraction on repair |
| D. Progressive Generative UI | **NO-GO** | Whole-surface validation, citations and signed actions are atomic; data latency is not the bottleneck |

### Final independent review (self-review; see the disclosure at the top)

- *Correct problem?* Partly unknown. The real wait is larger than measured, and what it consists of is unknown. Hence Phase 0 first.
- *Simpler solution?* Yes, for part of it: S1 fixes billing and measures at almost no cost. Statuses need a stream, and no simpler honest carrier exists (Realtime is hint-only; polling needs a table).
- *Unnecessary infrastructure?* None added: no WebSocket, queue, table or dependency.
- *Duplicated mechanisms?* No new state machine; history + Realtime stay the truth.
- *Missed shared dependency?* The Model Port and the title call are deliberately left without a signal. `after()` ALS is guarded only by rule R1 and an unmerged test. This is the weakest point, and Phase 1 must merge that test.
- *Inconsistent state from cancellation?* Not with the `effect` gate, provided the synchronous segment at `service.ts:929` is kept free of `await`. Configuration execution is after the gate.
- *Misleading partial output?* None in A/B (codes only); that is why C/D are rejected.
- *Token accounting?* Unchanged recording; more unrecorded aborted calls; no savings claimed.
- *Customer regression?* None by file; one runtime coupling (ALS through `after()`), handled by R1.
- *Safe disable?* Yes, with one environment variable; the client accepts both answers.
- *Every claim supported?* See §18; the production numbers are inherited and marked UNVERIFIED.

**Blocked items:** Phase 1 is blocked until B0 and B9 are done and B1 is answered. Phase 2 is blocked until Phase 1 has run in production.

---

## Decision summary

- **Implement:** Phase 0 now (no charge for recovered duplicates, code-only turn timings with `reasoning_tokens`, the owner's proxy and replica check through the existing Live Assistant stream). Then real status events over a fetch stream (A). Then a best-effort server Stop for read-only planner turns (B).
- **Do not implement:** streamed answer text (C), progressive surfaces (D), WebSockets, `EventSource`, background jobs, a persisted execution or cancellation state, any carrier in AsyncLocalStorage, any change to `src/lib/ai/**` or the customer path.
- **First:** the billing fix, because it is a verified money defect that streaming would make more frequent, together with the measurement, because the benefit of everything else depends on it.
- **Why this is the safest:** execution, idempotency, effect tracking, retry and recovery already exist and stay the single source of truth. The stream is an optional view of them that one environment variable switches off.
- **Evidence still missing before A starts:** proxy behaviour through production (B1); instance count (B2); actual turn composition (B4, from Phase 0 logs or the read-only `assistant_messages` timing query); M0 rebased onto `main` with its suites passing (B9).
