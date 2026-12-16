# Phase 5: Progressive Streaming — platform impact study

Date: 2026-12-12 · Base: `main` 67b2fce7 · Builds on `docs/research/progressive-streaming-feasibility.md` (called "the feasibility report" below).
Research only: no code changed, no model call, no production read or write, no migration, no switch changed. All evidence comes from the repository and from `node_modules` (Next.js 15.5.27, openai 7.27.0).

> **Superseded in part (2026-12-16).** `progressive-streaming-m0-contract.md` §13 and `progressive-streaming-m0-rebase-verification.md` are authoritative for Phase 1: statuses come from a decorator of `access.session.timing` built in the route (no `Access.session.turn` in Phase 1; it returns only with Stop, for the signal); `begun` = the request is durably recorded (D1, approved); framing is SSE (`text/event-stream`) over a fetch POST; production runs the Coolify standalone Docker image.

> **M0 update (2026-12-12, `origin/main` abd121f8).** Rechecked against the latest main: abd121f8 adds an isolated agent-test container and admin pages and touches none of the files cited here. Refinements, with details in `progressive-streaming-m0-contract.md`:
> - The `after()` inheritance (§1) is now **proven by a test** (`streaming-baseline.test.ts`), not only read in source.
> - `persistence.ts` is **not** fully unchanged: M2 adds one optional input (`input.turn`), so the Stop handler reads the same effect state that `markPossibleEffect` sets. This reuses the existing effect tracking instead of adding a second flag (contract §4.3).
> - Stop answers `stopping | detached | unknown`, never "stopped". It binds only to `planInConversation` turns; onboarding answers and booking selections in `mode: "plan"` start with `effect = true` and answer `detached` (contract §4.4–4.5).
> - Rollout is one variable with three values (`off | admins | on`), with no migration (contract §6), replacing "global switch + admin-only" (§13, B6).
> - The stop registry across replicas and rolling deploys degrades to today's "stop waiting" (contract §7).

---

## 1. Executive summary

- **The Business Assistant is not isolated at runtime, even though it has its own route.** It shares the OpenAI client (`MeteredOpenAI`), usage metering (`meteredFetch` plus its AsyncLocalStorage scope), model-group selection, billing (`consumeAssistantMessage`), capability tracking and Realtime with the customer agent. Two couplings matter most, and the feasibility report missed both:
  1. **Next.js `after()` keeps every AsyncLocalStorage.** `after-context.js` wraps each callback in `bindSnapshot` ("preserve all currently available ALS-es"). When the owner confirms `knowledge.answer_request` in the Assistant, `operations/service.ts` schedules `after(() => continueTransport())`. `continueTransport` runs `runWorkflowQueue`, which produces **real customer replies through Meta**, and it runs *inside the Assistant request's ALS snapshot*. That snapshot includes `withAssistantRequest` and the `meteredRoute` usage scope. **Any cancellation or progress carrier placed in an ALS store that shared code reads would reach customer turns.** The design must therefore carry streaming state explicitly, never through ALS.
  2. **The Assistant route also runs the customer engine.** `mode: "workflow_test"` (`request.ts` `simulateWorkflow` → `simulateVisualWorkflow`) runs the customer conversation engine in isolated mode inside `/api/business-assistant`. A route-wide change to request handling or abort handling would reach it.
- **The Model Port (`src/lib/ai/model.ts`) is shared with the customer pipeline**: `message-batch.ts` → `fragment-observation.ts`, `turn-references.ts` → `reference-vision.ts`, and `ai-reaction-runtime.ts` → `ai-reaction-decision.ts`. The customer reply calls themselves (`orchestration/interpret.ts`, `respond.ts`) bypass the port and use `MeteredOpenAI` directly.
- **Phase 5A needs no change to shared infrastructure.** Statuses can come from explicit points in the planner. Stop can reach the planner's own OpenAI call through the SDK's per-request `signal` option (`RequestOptions.signal`). Cancellation then takes the same path in `meteredFetch` that a 45-second timeout takes today. Usage metering, the Model Port, `MeteredOpenAI`, budgets and the customer agent stay byte-for-byte unchanged.
- **Phase 5B would change shared infrastructure.** `meteredFetch.record` records **zero** tokens for a `text/event-stream` body. This affects every OpenAI call in the platform, so 5B cannot be made safe inside the Assistant alone. 5B also has no measured benefit yet.
- **Recommendation:** Option A (isolate to the Assistant) for 5A, split into **5A-1, statuses only**, and **5A-2, server Stop**. Option B (a narrow, additive branch in `usage.ts`) only if 5B is ever justified by data. Option C is not justified.
- **Verdict:** **5A: CONDITIONAL GO.** Conditions: the proxy gate, explicit carriers only, a progress sink that never throws, SSE only for `mode: "plan"`, Stop never for `confirm`/`workflow_test`, and the regression suite in §10 written first. **5B: NO-GO for now.** Reassess after 5A has produced production data on reasoning share.

---

## 2. Current platform architecture (as built)

### 2.1 Shared AI infrastructure

| Module | Function | Responsibility | Consumers |
|---|---|---|---|
| `src/lib/ai/openai.ts` | `MeteredOpenAI` | The SDK client with `fetch: meteredFetch(...)` | 26 production modules import it directly (known `model-through-port` violations in `.dependency-cruiser-known-violations.json`), including **`orchestration/interpret.ts`, `orchestration/respond.ts`** (customer agent), `catalogs/retrieval.ts`, `conversations/semantic-title.ts`, `business-assistant/service.ts` (planner), `knowledge/*`, `discovery/*`, `onboarding/*` |
| `src/lib/ai/usage.ts` | `meteredFetch` | Rewrites the `agjenti:<role>` placeholder to the business's model, asks the guard, then records usage **from a JSON body only** (`record`: otherwise `body.cancel()` and zeros). Uses `after(pending)` | Every OpenAI request in the app |
| `src/lib/ai/usage.ts` | `withAiUsage`, `meteredRoute`, `attributeAiUsage`, `guardAiRequests` | AsyncLocalStorage `scope` holding `{businessId, pending, guard}`. `withAiUsage` spreads the enclosing store (`...scope.getStore()`) | 15 routes (`meteredRoute`), the customer queue (`workflow-queue.ts:172`), `processConversationMessage`, conversation training, discovery queue, products, knowledge |
| `src/lib/ai/model.ts` | `structured`, `text` | The Model Port: strict schema, timeout without retries, `NonStreaming` types, `ModelFailure` reasons | Assistant side features (attention, briefing intent, reflection, report chart, request relation, proactive actions), campaigns, fulfillment, and the **customer pipeline**: `fragment-observation` (via `message-batch`), `reference-vision` (via `turn-references`), `ai-reaction-decision` (via `ai-reaction-runtime`), `reply-suggestion` |
| `src/lib/ai/budget.ts` | `withModelBudget` | Per-business daily reservation and settlement via `guardAiRequests`. Settles to measured usage; on `no_response`, settles at the ceiling | attention understanding/findings, proactive actions, action continuations, learning reflection, **`conversations/reference-vision.ts`** (customer turns). **Not the planner.** |
| `src/lib/ai/model-roles.ts`, `model-choice.ts` | `modelFor`, `roleOf`, `effectiveModel` | Role placeholder → the business's model group | All calls through `meteredFetch` |

### 2.2 Assistant-only infrastructure

| Module | Function | Responsibility |
|---|---|---|
| `src/app/api/business-assistant/route.ts` | `handlePOST` (wrapped in `meteredRoute`) | Origin, user, membership, profile → `answerAssistantRequest`; a single `Response.json`; `errorResponse`. Bearer callers (native app) also get `after(deliverMobileNotifications)` |
| `src/lib/business-assistant/request.ts` | `answerAssistantRequest` | Dispatch: `workflow_test` → `simulateWorkflow` (**customer engine, isolated**); `confirm` → `confirmChange` → `persistedTurn` → `executeReviewed`/`executeTicket`; otherwise `answerMessage` → onboarding, allowance, booking selection, briefing, `planMessage` → `planInConversation` (durable) / `planWithoutConversation` (legacy) |
| `src/lib/business-assistant/persistence.ts` | `persistedTurn` | `begin` (idempotent on `requestId`: a duplicate → recovered history or 409), `withAssistantRequest(requestId, run, turn)`, then `semanticConversationTitle` (a model call), `finish`, re-read. On error: `fail` with `read_failed` when `!turn.effect`, otherwise uncertain, then `recordSystem("assistant.turn", …)` |
| `src/lib/tracking/assistant-request.ts` | `withAssistantRequest`, `markPossibleEffect`, `assistantRequestId` | ALS `{requestId, state:{effect}}`. The only caller of `markPossibleEffect` is `service.ts:926` |
| `src/lib/business-assistant/service.ts` | `planRequest` → `planAttempts` → `askModel` → `handleProposal` → `runSearch`/`prepareChange`/`finish` | Its own `MeteredOpenAI` (`timeout 45_000, maxRetries 0`), `client.responses.create` without streaming. Every non-`AssistantError` is rewrapped as `AssistantError` (so an abort is recorded as `assistant_refusal`). In-memory `planning.usage` is filled from `response.usage` for the `[assistant.planning]` log |
| `src/lib/business-assistant/failure-stage.ts` | `atStage` | Tags thrown errors with a stage name. Emits nothing |
| `src/components/business-assistant/panel.tsx` | `request`, `analyze`, `stopWaiting` | One `fetch` with `AbortSignal.any([abort, timeout(100000)])`. `stopWaiting` **does not abort the fetch**: it only bumps generations. The panel's `AbortController` is aborted **on unmount** (`panel.tsx:249–253`), which disconnects the request |
| `src/components/business-assistant/send-attempt.ts` | `sendAttemptFor` | The same `requestId` for a resend after an unknown outcome; a new id for a `read_failed` retry |
| `src/components/business-assistant/workflow-card.tsx` | `send` | Calls the same route with `mode: "workflow_test"` and expects JSON |
| `src/app/lab/assistant/lab.tsx` | `stub` | A scripted in-browser server for `/api/business-assistant?` (JSON) |
| `benchmark/adapters/assistant.ts`, `benchmark/assistant-step1b/step1b.eval.ts` | — | Call `planRequest` directly. `yarn build` runs `aib:smoke` |

### 2.3 Customer agent (Instagram and WhatsApp)

```
POST /api/webhooks/meta (maxDuration 180, no meteredRoute)
  → verifyMetaSignature → parse (Instagram / WhatsApp) → enqueueWorkflowMessage (withAiUsage(conn.business_id) → fragmentKind → Model Port)
  → after(continueTransport)
continueTransport → closeStaleStaffSends, closeExpiredKnowledgeWaits → runWorkflowQueue
  → claim_workflow_transport (lease) → withAiUsage(job.business_id, …) → handleInbound / processConversationMessage
      → processConversation → interpret.ts (MeteredOpenAI, own timeout) → respond.ts (MeteredOpenAI, own timeout)
      → begin_workflow_send → instagram/send.ts | whatsapp/api.ts → provider receipts
  → hop: fetch /api/cron/workflow-inbound (CRON_SECRET) for leftover work
/api/cron/workflow-inbound recovers lost hand-offs on a schedule
```

Separate HTTP requests, separate ALS roots, and a queue with leases (`claim_workflow_transport`, `begin_workflow_send`) give the customer path its own lifecycle. **Except** in the two places where the Assistant reaches it:

| Entry from the Assistant | Evidence | What runs |
|---|---|---|
| Confirming `knowledge.answer_request` | `actions/operations/service.ts:414` `after(async () => (await import(".../continue")).continueTransport())`; also `knowledge/request-actions.ts:49` | Real customer replies resumed (`knowledge-resume.ts` → `processConversationMessage`), **inside the Assistant request's ALS snapshot** (`after-context.js` `bindSnapshot`) |
| `mode: "workflow_test"` | `request.ts:39` → `simulateVisualWorkflow` | The customer engine in isolated test mode, inside the Assistant route's request |

### 2.4 Other platforms that share infrastructure

| Capability | Entry | Shared with the Assistant | Isolated by |
|---|---|---|---|
| Chat Lab / agent testing | `/api/agent-test/turns`, `/api/agent-real/turns`, `agents/test-chat/execute-turn.ts`, `agents/panel-chat`, test transport in `workflow-queue.ts` | `MeteredOpenAI`, usage ALS, `semanticConversationTitle`, `processConversationMessage` (`runIsolated`) | Separate routes and queue kinds (`test`, `panel`), `isIsolatedExecution` |
| Background jobs | `src/app/api/cron/*` (20 jobs: attention, findings, learning-reflection, knowledge-review, live-sources, workflow-inbound, …) | `MeteredOpenAI`, Model Port, `withModelBudget`, `recordSystem` | Separate HTTP requests with their own ALS roots |
| Knowledge extraction, customer understanding, learning, reflection | `knowledge/*`, `conversations/understanding`, `business-assistant/learning-service.ts`, `reflection.ts` | Model Port, budgets, metering | Own entry points |
| Workflow execution and automation | `workflows/*`, `conversations/workflow-reply.ts`, `capabilities/workflow-semantics.ts` | Customer engine, `MeteredOpenAI` | Queue + leases |
| Operations and confirmation | `actions/operations/service.ts`, `executeTicket` | Called by the Assistant's `confirm` mode | Signed tickets, separate request |
| AI Automation Designer | `business-assistant/workflow-request.ts`, `capabilities/workflow-semantics.ts` | `MeteredOpenAI` | Own calls |
| Realtime | `src/lib/realtime/*` (`assistant` resource; hints, never data) | Browser channel | Payloads carry no data |
| Billing | `billing/service.ts` `consumeAssistantMessage` (`request.ts` `counted`) | Counts after the work succeeds | Not called on failure |

---

## 3. Cross-platform impact matrix

Legend for "Isolable": **Yes**, the change is reached only by the Assistant's `mode: "plan"` SSE path. **Additive**, a new branch that existing inputs never take. **No**, every consumer passes through the change.

### Phase 5A (statuses + server Stop)

| Module · function | Current responsibility | Consumers | Proposed change | Possible regressions | Isolable | Regression tests |
|---|---|---|---|---|---|---|
| `app/api/business-assistant/route.ts` · `handlePOST` | JSON response, error mapping | Panel, workflow card, native bearer app, lab | SSE branch **only** when `Accept: text/event-stream` **and** `mode === "plan"` **and** the server switch is on; `done` = today's body, `error` = today's `errorResponse` body + status. The work promise starts inside the handler (inside `meteredRoute`) before the `Response` is returned | ALS lost if the work starts in `pull()`; `after()` timing; `workflow_test`/`confirm` accidentally streamed; transcription multipart accidentally streamed | Yes | Existing `route.test.ts` + `route.steps.test.ts` unchanged; new: JSON byte-equality with the switch on and no `Accept`; `workflow_test`/`confirm`/multipart never stream; usage attributed during a streamed turn |
| `business-assistant/ticket.ts` · `Access.session` | Request-scoped `{slug, request}` for readers | Planner, readers | Add an optional `turn?: { progress?(e): void; signal?: AbortSignal }`. **Explicit**, not ALS | Optional field → AIB adapters unaffected | Yes | Type-level + AIB smoke unchanged |
| `business-assistant/service.ts` · `planAttempts`, `runSearch`, `askModel` | Planner loop | Route, AIB adapters | `progress?.({stage:"model"})` before `askModel`; `progress?.({stage:"search", reader: kind})` in `runSearch`; `client.responses.create(body, { signal })` (5A-2); a stop check between attempts | A throwing sink fails the turn; an abort mislabeled as `assistant_refusal`; the characterization snapshot changes | Yes | `plan-request.characterization.test.ts` snapshot **must not change**; new: a sink that throws changes nothing; abort → a controlled `stopped` code; no signal → identical request |
| `business-assistant/request.ts` · `planInConversation` | Pre-planner steps (`chart`, `relation`, `prior_plan`) | Route | Optional statuses at the same `atStage` sites, through `req.access.session.turn` | Same as above | Yes | Status order test |
| `business-assistant/persistence.ts` · `persistedTurn` | begin/run/finish/fail | Plan, confirm, booking, briefing, onboarding (`onboarding/assistant-chat.ts:124`) | One optional input (`input.turn`, M2): the caller's state object is used, with `effect` still set from `readsUntilMarked`. A stopped read-only turn already takes the `read_failed` path | A default other than today's | Yes (optional) | `persistence-*.test.ts` unchanged; new: a stop → `read_failed`; a stop after `markPossibleEffect` never aborts |
| `tracking/assistant-request.ts` | `effect` flag | Persistence, planner | **Unchanged.** The stop handler reads `turn.effect` through a reference held by the route, not through ALS | — | n/a | — |
| `ai/openai.ts`, `ai/usage.ts`, `ai/model.ts`, `ai/budget.ts` | Shared | Everyone | **Unchanged** | none | n/a | `usage.test.ts`, `budget.test.ts`, `model.test.ts` unchanged; new: an aborted planner request takes the existing `no_response` path (no record, no throw) |
| `tracking/capabilities.ts`, `agent-report/capabilities.ts` | Registry, owner-facing assessment | Coverage test, Shëndeti | Register `assistant.stream` exits (`completed`, `stopped`, `detached`, `failed`) and add `stopped` to `controlledReasons` | Coverage test fails if forgotten | Yes | `tracking/coverage.test.ts` |
| `components/business-assistant/panel.tsx` · `request`, `stopWaiting`, typing dots | One JSON fetch; client-only stop | All panel turns | Stream reader, used only if `response.body` exists **and** the content-type is `text/event-stream`; otherwise today's `response.json()`. A status line replaces the dots. Stop → a stop request (5A-2) | Unmount behavior; the WebView without `ReadableStream`; double handling of `done` | Yes | Panel unit tests on a recorded event log; `send-attempt.test.ts` unchanged; browser check in the pane |
| `components/business-assistant/composer.tsx` · `onStop` | Stop button ("Ndalo pritjen") | Panel | Label/aria text only, through the existing `onStop`/`stopping` props | none | Yes | Visual check |
| New: `business-assistant/stream-protocol.ts` | — | Route + panel | Event types, encoder/decoder | — | Yes | Encoding round trip, split chunks |
| New (5A-2): `business-assistant/stop-registry.ts` | — | Route | In-process `Map<requestId, {businessId, userId, controller, turn}>`, an entry deleted in `finally` | A leak if not deleted; a stop for another tenant | Yes | Concurrency/tenant tests (§10) |

### Phase 5B (streamed plain-answer text), for comparison

| Module · function | Proposed change | Why it is not isolable |
|---|---|---|
| `ai/usage.ts` · `record` | Parse `response.completed` from a `text/event-stream` clone | **No**: `meteredFetch` wraps *every* OpenAI request (customer agent included). It can be made **additive** (a new branch keyed on content-type that no current call produces), but a defect in the branch selection reaches everyone |
| `ai/budget.ts` | None, provided `record` returns correct usage. Today a streamed request would settle at **0** | Shared by `reference-vision` (customer turns) |
| `business-assistant/service.ts` · `askModel` | `stream: true`, `planning.usage` from the final response, message-field extractor, `draft_reset` | Isolable, but it grows a known `model-through-port` violation (architecture audit P1-3) |
| `ai/model.ts` | (The feasibility report's proposal: an `onDelta` on `structured()`) | Shared with the customer pipeline; see §11 |

---

## 4. Customer-agent regression risk assessment

All items: **5A changes no file on the customer path.** The column "Shared surface" names what the two paths have in common at runtime. The column "Guarantee" says why 5A cannot change it.

| Area | Customer path (evidence) | Shared surface with the Assistant | Risk from 5A | Guarantee |
|---|---|---|---|---|
| Message interpretation | `orchestration/interpret.ts` (`MeteredOpenAI`, own timeout) | `meteredFetch` | None | `usage.ts`, `openai.ts` unchanged |
| Response generation and validation | `orchestration/respond.ts`, reply contracts (`orchestration/__snapshots__/reply-contract.test.ts.snap`) | `meteredFetch` | None | Same |
| Complete replies through Meta | `instagram/send.ts`, `whatsapp/api.ts` after `begin_workflow_send` | none | None | Untouched |
| Handoff and escalation | `conversations/escalation.ts`, `pause-reason.ts` | none | None | Untouched |
| Silent suspension | missing-knowledge waits, `knowledge-resume.ts` | **`after(continueTransport)` from an Assistant confirmation** | None **as long as** streaming state is never in ALS and `confirm` is never stoppable | Design rule R1 + R3 (§6.3), a test in §10 |
| Pending messages / conversation state | `workflow_inbound_queue`, leases | none | None | Untouched |
| Customer facts / knowledge extraction | `knowledge/*`, `conversations/understanding` | Model Port | None | `model.ts` unchanged |
| Product recommendations / interest | `conversations/product-interest.ts`, `catalogs/retrieval.ts` | `MeteredOpenAI` (retrieval) | None | Unchanged |
| Orders and bookings | `orchestration/booking*.ts`, order domains | Operations executed by the Assistant's `confirm` | None | `confirm` mode never streams or stops (R3) |
| Duplicate prevention | queue leases, provider IDs (`transport-regression.test.ts`) | none | None | Untouched |
| Retry and recovery | `/api/cron/workflow-inbound`, `continueTransport` hops | none | None | Untouched |
| Ordering and delivery | per-chat queue order, `batch_parent_id` | none | None | Untouched |
| Usage and token limits | `withAiUsage(job.business_id)`, `withModelBudget` in `reference-vision` | `usage.ts` scope, budget | None (5A); **real** in 5B (`record` change) | 5A does not touch `usage.ts` |
| Concurrent conversations | separate requests and jobs | the Node process | None: an SSE stream holds a socket and one 15 s timer, no CPU | Load note in §12 |
| Workflow test in the Assistant route | `simulateVisualWorkflow` | the route | None if the SSE branch is limited to `mode === "plan"` | R2, a route test |

**Can a Business Assistant Stop affect a customer request, another conversation, another business or background work?**
Not with the recommended design, by construction:
- The `AbortController` is created per request in the route, is stored in a registry keyed by the `requestId`, and is checked against the authenticated `businessId` and `userId`. It is passed **only** as the `signal` argument of the planner's own `responses.create`.
- It is never stored in an ALS that shared code reads. So it cannot reach `after()` callbacks (`continueTransport`), customer turns (`withAiUsage` spreads the enclosing store), the Model Port, or `meteredFetch`.
- **Today's infrastructure does not guarantee this by itself.** The ALS stores *do* leak into `after()` work (§1). The guarantee comes from the design rule, and a test enforces it (§10, T-ISO-3).

---

## 5. Existing component reuse matrix

| Capability | Existing implementation | Class | Notes |
|---|---|---|---|
| Request lifecycle, idempotency | `persistedTurn` begin/finish/fail, `requestId` dedupe → recovered/409 | **1 · Reuse unchanged** | It already handles a resend after a broken stream |
| Effect tracking | `withAssistantRequest` + `markPossibleEffect` (`turn.effect`) | **1** | The stop handler keeps a reference to the same `turn` object that the route passes in. No new flag |
| Read-only failure + retry | `fail` with `read_failed`; panel `retryText` / "Pyet përsëri"; `sendAttemptFor(fresh)` | **1** | A stopped read-only turn becomes `read_failed` |
| Stage names | `atStage` call sites (`context`, `model`, `search`, `proposal`, `chart`, `relation`, `prior_plan`, `briefing`) | **2 · Extend** | The same sites emit an optional status; `atStage` itself stays as it is |
| Timeout / cancellation | SDK `timeout` + `maxRetries: 0`; SDK `RequestOptions.signal`; panel `AbortSignal.any` | **3 · Adapt** | A per-request `signal` argument; the panel's existing `AbortController` |
| Model invocation | `askModel` (own client) | **5 · Leave untouched** in 5A | 5A changes only the options argument (`{ signal }`) |
| Model Port | `ai/model.ts` | **5** | Shared with the customer pipeline |
| Metering | `meteredFetch`, `record_ai_usage` | **1** (5A) / **2** additive (5B) | An abort takes the existing "no response" path |
| Budgets | `withModelBudget` | **5** | The planner is not under a budget; no change |
| Billing | `counted` → `consumeAssistantMessage` | **1** | A stopped turn is not counted, like `read_failed` today |
| Capability events | `trackQuietly`, `recordSystem`, `capabilities.ts` registry | **2** | New `assistant.stream` exits; a `stopped` controlled reason |
| Error contract | `errorResponse` (status + `{error, outcome?, publication?}`) | **1** | Wrapped once as an `error` event |
| Realtime | `assistant` resource invalidation | **1** | After a broken stream, the history re-read shows the stored outcome. Not a carrier for status |
| Conversation UI | `panel.tsx` history, `message-blocks.tsx`, `presentation-surface.tsx`, `rich-prose.tsx` | **1** | `done` carries today's body; rendering is unchanged |
| Loading indicator | `.chat-typing` dots (`panel.tsx:812`) | **2** | The same slot, with the status text when known; dots otherwise |
| Stop control | `AssistantComposer onStop/stopping` | **2** | Same button; the text says what happened (stopped vs. detached) |
| Confirmation / tickets / forms / signing | `prepareChange`, `openTicket`, `signedCalculations`, `/operation`, `/interaction` | **5** | Sent only in `done`, as today |
| Generative UI | `composedSurface`, `readSurface` | **5** | Not streamed |
| SSE framing | none in `src/` | **4 · New** | No existing transport streams to the browser. Realtime is hint-only by contract (`invalidation.ts`: "Payloads are hints, never business data") |
| Stop registry | none | **4 · New** (5A-2) | The route must find the controller of a request that is running on another HTTP connection. `persistedTurn` keeps no in-memory handle, and the DB has no "stop requested" field (adding one would need a migration and a poll) |

Why the two new components are needed:
- **`stream-protocol.ts`**: one shared definition of the events, so the server and the client cannot drift. Nothing existing frames events over HTTP.
- **`stop-registry.ts`**: Stop must reach a request that is still running on its own connection. The alternatives are worse. (a) Treating a disconnect as Stop changes today's behaviour for closed panels and backgrounded WebViews (§8, Q7). (b) A DB flag needs a migration and polling. The registry **fails safe**: a stop that reaches another instance, or arrives too late, does nothing. That is exactly today's "stop waiting" behaviour.

---

## 6. Architectural options and recommended boundaries

### 6.1 Comparison

| Criterion | **A. Assistant isolation** | **B. Shared extension, opt-in** | **C. Platform refactor** |
|---|---|---|---|
| What it means for 5A | SSE + status + Stop confined to `route.ts` (plan mode), `service.ts`/`request.ts` (optional emits), the panel, two new Assistant modules | A cancellation/progress context in `usage.ts` ALS or `model.ts` options, used by the Assistant | A platform request-context (signal, progress, effect) for all AI work; planner onto the port; streaming port |
| Blast radius | Assistant `plan` turns only | Every OpenAI call reads the new context; the ALS leak through `after()` puts customer turns in range | Whole platform |
| Regression risk | Low | Medium: default-off, but the code path runs for everyone | High |
| Code reuse | High (lifecycle, effect, retry, errors, metering unchanged) | High | Rewrites working code |
| Maintainability | One more optional field on `Access.session` | A new implicit context to reason about | Cleaner in theory |
| Complexity | Low | Medium | High |
| Backward compatibility | Full: JSON default; SSE only on request + switch | Full if defaults hold | Migration needed |
| Performance | +ms framing; one 15 s timer per open stream | Same + a check in every request | Unknown |
| Token / API cost | 0 extra; Stop saves tokens | Same | Same |
| Testability | Unit + route tests; no shared fixtures change | Needs cross-consumer tests | Large |
| Rollback | Switch off → JSON path; code dormant | Switch off, but shared code stays changed | Hard |
| Future extensibility | Enough for 5B (adds one additive `usage.ts` branch) | More general | Most general, no current need |

### 6.2 Recommendation

- **Phase 5A → Option A.** There is no repository evidence that any other consumer needs streaming or cancellation. Option B's main mechanism (ALS) is the one proven to leak into customer turns.
- **Phase 5B → Option A + one additive Option-B change** (the `text/event-stream` branch in `usage.ts` `record`), *only if* the gate data justifies 5B. The planner keeps its own call (`service.ts`); see §11 on the Model Port.
- **Option C → not recommended.** The only C-shaped item with its own merit is moving the planner onto the Model Port (architecture audit P1-3). It is independent of streaming and should stay a separate decision.

### 6.3 Boundary rules (non-negotiable for implementation)

- **R1 · No ALS carriers.** The progress sink and the abort signal travel only as explicit values (`access.session.turn`, `responses.create(body, { signal })`). Nothing is added to `usage.ts` `scope`, `assistant-request.ts`, or any other AsyncLocalStorage.
- **R2 · SSE only for `mode: "plan"`.** `workflow_test`, `confirm`, multipart audio and requests without the `Accept` header keep today's JSON code path unchanged.
- **R3 · Stop never applies to `confirm`**, and it never aborts after `turn.effect === true`. After an effect, Stop only detaches the client.
- **R4 · The sink never throws.** Enqueuing on a closed or cancelled stream is swallowed. Emitting a status can never fail or slow a turn.
- **R5 · Statuses are codes.** A stage name and a reader kind, nothing else: no text, arguments, prompts or reasoning.
- **R6 · `done` = today's body; `error` = today's `errorResponse` body and status.** Only the framing differs.
- **R7 · The shared AI layer stays unchanged in 5A:** `src/lib/ai/*` has zero diff.

---

## 7. Exact modules and files requiring changes (5A)

**Must change**
| File | Function | Change |
|---|---|---|
| `src/app/api/business-assistant/route.ts` | `handlePOST` (+ a small `streamed()` helper in the same file) | SSE branch (R2), `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, 15 s heartbeat comment, the work started inside the handler; 5A-2: `mode: "stop"` handled before the planner (auth as today, registry lookup) |
| `src/lib/business-assistant/ticket.ts` | `Access` | Optional `session.turn?: { progress?, signal? }` |
| `src/lib/business-assistant/service.ts` | `planAttempts`, `runSearch`, `askModel`, `planRequest` | Optional emits; `{ signal }` request option (5A-2); a controlled `stopped` error instead of `assistant_refusal` when the signal fired; `reasoning_tokens` (from `usage.output_tokens_details`) added to the existing `[assistant.planning]` log (code and number only) |
| `src/lib/business-assistant/request.ts` | `planInConversation` | Optional emits at the existing `atStage` sites |
| `src/components/business-assistant/panel.tsx` | `request`, `stopWaiting`, the typing row | Stream reader with a JSON fallback; status line; Stop → a stop request (5A-2) |
| `src/lib/tracking/capabilities.ts`, `src/lib/tracking/labels.ts` | registry, `controlledReasons` | `assistant.stream` exits; `stopped` |
| `src/lib/agent-report/capabilities.ts` | assessment | Updated in the same change (AGENTS.md) |

**New**
`src/lib/business-assistant/stream-protocol.ts` (5A-1), `src/lib/business-assistant/stop-registry.ts` (5A-2), and their tests.

**May change**
`src/components/business-assistant/composer.tsx` (Stop label/aria), the panel CSS (status line, `--ui-*` tokens only), `src/app/lab/assistant/lab.tsx` (an optional SSE script for visual checks; JSON keeps working).

**Shared, but must stay unchanged in 5A**
`src/lib/ai/openai.ts`, `usage.ts`, `model.ts`, `budget.ts`, `model-choice.ts`, `model-roles.ts`; `src/lib/business-assistant/persistence.ts` (apart from the optional `input.turn` in M2, contract §4.3); `src/lib/tracking/assistant-request.ts`, `failure-stage.ts`, `events.ts`, `system-events.ts`; `src/lib/realtime/*`; `src/lib/billing/*`; `src/components/business-assistant/send-attempt.ts`, `message-blocks.tsx`, `presentation-*.tsx`, `rich-prose.tsx`; `src/lib/presentation/*`; `benchmark/adapters/assistant.ts`.

---

## 8. Modules that must not be touched

- **Customer agent and transport:** `src/app/api/webhooks/meta/route.ts`, `src/lib/orchestration/**`, `src/lib/conversations/**` (in particular `workflow-queue.ts`, `continue.ts`, `handle-inbound.ts`, `process-conversation-message.ts`, `knowledge-resume.ts`, `fragment-observation.ts`, `reference-vision.ts`, `ai-reaction-*.ts`), `src/lib/instagram/**`, `src/lib/whatsapp/**`, `src/app/api/cron/**`.
- **Chat Lab and agent testing:** `src/app/api/agent-test/**`, `src/app/api/agent-real/**`, `src/lib/agents/test-chat/**`, `src/lib/agents/panel-chat/**`, `src/lib/chat-lab/**`, `src/lib/agent-testing/**`.
- **Operations and workflows:** `src/lib/actions/**`, `src/lib/workflows/**` (`simulateVisualWorkflow` included).
- **Prompts and contracts:** `prompts/**`, `src/lib/business-assistant/model.ts` (the proposal schema and its key order), `src/lib/presentation/**`.
- **Background intelligence:** `knowledge/**`, `business-assistant/learning-service.ts`, `reflection.ts`, `attention-*`, `proactive-actions*`.

---

## 9. Dependency and blast-radius diagrams

### 9.1 Current shared architecture

```mermaid
flowchart LR
  subgraph Owner["Owner HTTP request (meteredRoute ALS)"]
    PANEL[panel.tsx] --> ROUTE[/api/business-assistant/]
    WFC[workflow-card.tsx] --> ROUTE
    NATIVE[native app · bearer JSON] --> ROUTE
    ROUTE --> REQ[request.ts]
    REQ -->|plan| PT[persistedTurn<br/>withAssistantRequest ALS]
    REQ -->|confirm| PT
    REQ -->|workflow_test| SIM[simulateVisualWorkflow]
    PT --> PLAN[service.ts planRequest<br/>own MeteredOpenAI]
    PT --> EXEC[executeTicket → operations]
    EXEC -. "after() + ALS snapshot" .-> CT
  end
  subgraph Customer["Customer path (own requests)"]
    META[/webhooks/meta/] --> ENQ[enqueueWorkflowMessage]
    ENQ -. after .-> CT[continueTransport → runWorkflowQueue]
    CRON[/cron/workflow-inbound/] --> CT
    CT --> ENGINE[processConversation<br/>interpret.ts · respond.ts]
    ENGINE --> SEND[instagram/send · whatsapp/api]
  end
  SIM --> ENGINE
  subgraph Shared["Shared AI layer"]
    OAI[ai/openai.ts MeteredOpenAI]
    MF[ai/usage.ts meteredFetch + scope ALS]
    PORT[ai/model.ts Model Port]
    BUD[ai/budget.ts]
  end
  PLAN --> OAI
  ENGINE --> OAI
  ENQ --> PORT
  ENGINE --> PORT
  PORT --> OAI --> MF
  BUD --> MF
```

### 9.2 Proposed 5A architecture

```mermaid
flowchart LR
  PANEL[panel.tsx<br/>Accept: text/event-stream] -->|mode plan| ROUTE
  PANEL -->|Stop: mode stop + requestId| ROUTE
  ROUTE[route.ts handlePOST] -->|plan + Accept + switch| SSE[SSE branch<br/>work starts in handler scope]
  ROUTE -->|everything else| JSON[JSON branch · unchanged]
  ROUTE -->|stop| REG[stop-registry<br/>requestId+business+user]
  SSE --> REQ[request.ts] --> PT[persistedTurn · unchanged]
  PT --> PLAN[service.ts]
  SSE -. "explicit access.session.turn<br/>progress() never throws" .-> PLAN
  REG -. "signal only if turn.effect=false" .-> AM[askModel<br/>responses.create(body, {signal})]
  PLAN --> AM --> OAI[MeteredOpenAI · unchanged]
  PT -->|done: today's body| SSE
  classDef unchanged fill:#eee,stroke:#999;
  class PT,OAI,JSON unchanged;
```

### 9.3 Dependency map

```mermaid
flowchart TB
  subgraph MUST["Must change (5A)"]
    route[route.ts] ; svc[service.ts emits/signal] ; reqts[request.ts emits] ; access[ticket.ts Access.session.turn]
    panel[panel.tsx] ; caps[tracking/capabilities.ts + labels.ts] ; report[agent-report/capabilities.ts]
    proto[NEW stream-protocol.ts] ; reg[NEW stop-registry.ts]
  end
  subgraph MAY["May change"]
    composer[composer.tsx] ; css[panel CSS tokens] ; lab[lab/assistant/lab.tsx]
  end
  subgraph SHARED["Shared — unchanged"]
    openai[ai/openai.ts] ; usage[ai/usage.ts] ; model[ai/model.ts] ; budget[ai/budget.ts]
    persist[persistence.ts] ; areq[assistant-request.ts] ; rt[realtime/*] ; bill[billing/*] ; pres[presentation/*]
  end
  subgraph FORBID["Must not be touched"]
    orch[orchestration/**] ; conv[conversations/**] ; ig[instagram/** whatsapp/**]
    webhook[webhooks/meta] ; cron[cron/**] ; lab2[agent-test / chat-lab] ; ops[actions/**] ; wf[workflows/**] ; prompts[prompts/**]
  end
  route --> proto ; route --> reg ; panel --> proto
  svc --> openai ; conv --> openai ; conv --> model ; orch --> openai
  openai --> usage ; model --> usage ; budget --> usage
```

### 9.4 The boundary

The boundary is the **`signal` argument of a single `responses.create` call in `service.ts` `askModel`**, plus a **closure on `access.session.turn`**. Neither is reachable from the customer path. The customer path never receives an `Access` object from the Assistant, and `after()` snapshots only ALS stores, not closure values that the work itself never passes on.

---

## 10. Deterministic regression test plan

No paid model calls. All model answers are fixtures (as in `plan-request.characterization.test.ts`, which mocks `openai`).

### 10.1 Existing tests to reuse (must pass unchanged, with no snapshot update)

| Area | Tests |
|---|---|
| Planner behaviour | `business-assistant/plan-request.characterization.test.ts` (+ `.snap`), `plan-request.forms.test.ts`, `service.test.ts`, `proposal-repair.test.ts`, `search-repair.test.ts`, `proposal-contract.test.ts` (+ snap), `small-contracts.test.ts`, `review-chart-contracts.test.ts` |
| Route contract | `app/api/business-assistant/route.test.ts` (origin, auth, tenant, size, `workflow_test` gating, confirm, error leakage), `route.steps.test.ts` |
| Persistence / idempotency | `persistence-errors.test.ts`, `persistence-model.test.ts`, `persistence-chart.test.ts`, `history.test.ts` |
| GenUI | `generative-ui.integration.test.ts`, `phase4b.test.ts`, `components/business-assistant/presentation.test.ts` |
| Metering / budgets | `ai/usage.test.ts` (concurrent businesses, no record on failure, guard), `ai/budget.test.ts`, `ai/model.test.ts` |
| Customer agent | `conversations/handle-inbound.test.ts` (55), `workflow-queue.test.ts` (44), `transport-regression.test.ts`, `process-agent-turn.test.ts`, `process-conversation-message.test.ts`, `orchestration/__snapshots__/reply-contract`, `observation-contract`, `effective-prompts` |
| Tracking | `tracking/coverage.test.ts`, `agent-report/capabilities.test.ts` |
| Client | `send-attempt.test.ts`, `resume.test.ts`, `history-drawer.test.ts` |
| Architecture | `yarn deps:check` (no new `model-through-port` pair; 5A adds no OpenAI import) |
| AIB | `yarn aib:smoke` (calls `planRequest` without `session.turn`) |
| E2E (manual/local, no paid calls) | `e2e/isolation.test.mjs`, `realtime-isolation.test.mjs`, `recovery-gate.spec.mjs`, `personal-assistant.spec.mjs` |

### 10.2 New deterministic tests

| ID | Scenario | Assertion |
|---|---|---|
| T-JSON-1 | Switch on, no `Accept` header | Response bytes and status equal today's for answered, clarify, error, 409, recovered |
| T-JSON-2 | `workflow_test`, `confirm`, multipart audio, with `Accept: text/event-stream` | JSON, never SSE (R2) |
| T-SSE-1 | Streamed plan turn | Event order: statuses … `done`; `done.data` deep-equals the JSON body of the same fixture |
| T-SSE-2 | Error at each `atStage` | `error` event with today's status and body |
| T-SSE-3 | Event log over all fixtures | No event before `done` contains `token`, `form`, `calculations`, `preview`, `choices`, reader args, prompt text (R5) |
| T-SSE-4 | Client cancels the stream mid-turn (read-only) | Turn continues and finishes; `finish` stored; no exception from the sink (R4) |
| T-SSE-5 | Sink that throws on every call | Turn result identical to no sink |
| T-ALS-1 | Streamed turn | `record_ai_usage` called with the turn's business (work started inside `meteredRoute`) |
| T-STOP-1 | Stop before `markPossibleEffect` | The planner's `responses.create` got an aborted signal; turn stored `read_failed`; `assistant.turn` reason `stopped`; no `consumeAssistantMessage` |
| T-STOP-2 | Stop after `markPossibleEffect` | Signal not aborted; turn completes; stop response says `detached` |
| T-STOP-3 | Stop for `confirm` | Refused (no registry entry) |
| T-STOP-4 | Stop with another user's or business's `requestId` | No effect; same answer as an unknown id (no existence oracle) |
| T-STOP-5 | Stop after the turn finished / before it registered | No effect; registry empty after `finally` |
| T-ISO-1 | Two concurrent turns, two businesses; stop one | The other's signal is never aborted, its usage is recorded to its business |
| T-ISO-2 | Concurrent customer turn (`processConversationMessage` with a mocked OpenAI) during an Assistant stop | Customer request has no signal from the Assistant; result unchanged |
| T-ISO-3 | Confirm `knowledge.answer_request` in a streamed session, then run the `after()` callbacks | The `continueTransport` mock observes no Assistant signal or sink (asserts R1: nothing in ALS) |
| T-METER-1 | Aborted planner request (fetch throws) | `meteredFetch` records nothing and does not throw (existing `no_response` path); `planning.usage` unchanged |
| T-DUP-1 | Stream breaks, client resends with the same `requestId` | `begin` duplicate → recovered or 409; planner called once |
| T-HIST-1 | Historical conversations rendered | No status or draft stored; `storableBlocks` input unchanged |
| T-WEB-1 | Client without `response.body` streaming | Falls back to JSON (feature check, not user agent) |

### 10.3 Checks that are not unit tests

- **Proxy gate (manual, owner-run):** `curl -N` timing through `www.agjenti.app` with the switch on for one admin only. Gaps between events must be visible.
- **Native WebView:** open the panel inside the app, run one streamed turn, background the app mid-turn, return. Expected: the answer is in the history (disconnect = detach).
- **Browser pane:** visual check of the status line and Stop against a local dev server with fixture data.

---

## 11. Challenging the feasibility report

| # | Question | Finding | Correction to the feasibility report |
|---|---|---|---|
| Q1 | Is moving the planner onto the Model Port necessary for 5A? | **No.** 5A makes no streamed model call. For 5B it is not necessary either, and it is **not "small"**: `structured()` returns `{ok:false, reason:"invalid"}` without the raw output, but `askModel` needs `rawProposal` for `repairProposal`/`repairWorkflow`. The port also has no `max_output_tokens`/`AssistantError` mapping for this loop, and it serves the customer pipeline. | §8.3 called it "a small, bounded move". **Corrected:** a separate decision (audit P1-3), not part of Phase 5. |
| Q2 | Can SSE statuses be implemented without changing how the model is invoked? | **Yes.** Statuses come from explicit points around `askModel`/`runSearch`; the request body and options stay identical when there is no signal. | Confirmed. The report's "statuses from `atStage`" is refined: `atStage` stays unchanged, and the emits sit next to its call sites, explicitly. |
| Q3 | Can cancellation be request-scoped without modifying unrelated consumers? | **Yes**, through the SDK's per-request `signal` (`openai/internal/request-options.d.ts` `RequestOptions.signal`). **Not** through ALS: `after()` copies ALS into customer turns. | The report proposed a "progress sink + signal in the request store" (`tracking/assistant-request.ts`, ALS). **Rejected:** that is the exact leak path. Use explicit carriers. |
| Q4 | Can non-streaming usage metering stay completely unchanged in 5A? | **Yes.** An aborted request makes `inner()` throw → `report("no_response")` → no record, which is the same path as today's 45 s timeout. The planner has no budget guard, so no reservation is involved. | Confirmed. Note: OpenAI may bill the aborted part. That is unrecorded today for timeouts too (pre-existing, unchanged). |
| Q5 | How can time-to-first-output be measured when the model request is non-streaming? | **It cannot, at token level.** What can be measured without streaming: (a) `reasoning_tokens` vs `output_tokens` per call from `usage.output_tokens_details` (non-streaming responses carry it); (b) the server time from turn start to the first status and to `done`; (c) the number of model calls per turn (already logged). Output time is then **estimated** from the non-reasoning output tokens. | The report said M1 "records time-to-first-output". **Corrected:** M1 records reasoning share and stage timings; TTFT is only known if 5B is built. |
| Q6 | Could an SSE disconnect accidentally trigger a duplicate request? | **Not on the server:** `persistedTurn` `begin` is idempotent on `requestId` (duplicate → recovered or 409). On the client: a `fetch` stream never retries by itself (do not use `EventSource`, which reconnects and is GET-only). The panel keeps `sendAttempt` on failure, so a manual resend reuses the id. | Confirmed, with the client rules made explicit. `planWithoutConversation` (legacy) has no idempotency; no current UI calls it, and SSE is only offered with a `conversationId`. |
| Q7 | Can the server safely finish after the client disconnects, when an effect may already have happened? | **Yes, if the sink never throws.** Next aborts `request.signal` on `close` before finish (`next-request.js` `createAbortController`, used for route handlers in `app-route.js:204`), and cancels the response stream; nothing in the turn reads either one. **Risk found:** writing to a cancelled `ReadableStream` controller throws. An unguarded `progress()` would turn a finished, effectful turn into a false "interrupted". Hence R4. | New. The report also implied disconnect = Stop. **Corrected:** disconnect = detach. Otherwise closing the panel (it aborts on unmount, `panel.tsx:249–253`) or a backgrounded WebView would turn answers that today arrive in the history into `read_failed`. |
| Q8 | Can shared infrastructure changes wait until 5B, if 5B is justified? | **Yes, entirely.** 5A's diff in `src/lib/ai/*` is zero. 5B needs one additive branch in `usage.ts` `record` (content-type `text/event-stream`) and the streaming call in `service.ts`. | Confirmed and made stricter. |
| — | Stop wiring | `stopWaiting` today does not even abort the fetch; the server is never told. | The report's "abort while `effect === false`" stays, but through an explicit stop request + registry (fails safe), not through disconnect. |
| — | Customer agent "out of scope" | The report said "streaming does not apply to the customer agent". True for transport, but the Assistant route **hosts** the customer engine (`workflow_test`) and **triggers** customer replies (`knowledge.answer_request` → `after(continueTransport)`). | Corrected in §2.3 and R1–R3. |

---

## 12. Revised milestones and effort

| Milestone | Content | Files | Effort |
|---|---|---|---|
| **M0 · Protocol + tests first** | `stream-protocol.ts`; the new tests from §10.2 written against stubs (red); the existing suites listed in §10.1 confirmed green as the baseline | 2 new + tests | 0.5–1 d |
| **M1 · 5A-1 statuses** | Route SSE branch (R2, R4, R6), `Access.session.turn.progress`, emits in `service.ts`/`request.ts`, `reasoning_tokens` in the planning log, panel stream reader + status line + JSON fallback, tracking + report, env switch (`ASSISTANT_STREAM`, same pattern as `ASSISTANT_INTERACTIONS`: no migration) | ~7 changed, 1 new | 2–3 d |
| **Gate 1** | Owner deploys with the switch off, then turns it on for a test; proxy timing check; native WebView check; 7 days of data (reasoning share, stage timings) | — | calendar |
| **M2 · 5A-2 server Stop** | `stop-registry.ts`, `mode: "stop"` in the route, `{ signal }` in `askModel`, controlled `stopped` code, panel Stop → stop request + honest message (stopped vs. detached) | ~5 changed, 1 new | 1.5–2 d |
| **Gate 2 (5B decision)** | Only if Gate 1 shows that visible output is a large share of plain-answer time | — | — |
| **M3 · 5B (only if justified)** | Additive `usage.ts` SSE branch + parity tests over all consumers; streamed `askModel`; extractor; incremental citations; `draft_reset`; draft bubble | ~8 | 4–5 d |

5A total: **about 4–6 working days** (M0–M2), plus calendar time for Gate 1. The feasibility report estimated 3–4 d for M1 including Stop; splitting Stop out adds about 1 day, for a smaller blast radius per step.

Load note: one open SSE connection per active owner turn, plus a 15 s heartbeat timer. Owner turns are low-volume (143 answered turns in 30 days, per the feasibility report §3), so no capacity concern.

---

## 13. Remaining blockers and unverified assumptions

| # | Item | Status | Who resolves |
|---|---|---|---|
| B1 | The Coolify reverse proxy does not buffer `text/event-stream` | **Unverified, blocks 5A user value** (configuration outside the repo) | Owner, at Gate 1 |
| B2 | Production runs **one** app instance (the registry is in-process) | **Unverified.** `Dockerfile` runs a single `node server.js`, but replicas are set in Coolify. With several instances, Stop fails safe (detach only) | Owner confirms the Coolify replica count |
| B3 | The iOS/Android WebView exposes `response.body` streaming, and backgrounding behaves as detach | Unverified; the JSON fallback covers the first part | Gate 1 native check |
| B4 | `after()` callbacks registered after a client disconnect still run in standalone mode (`meteredFetch` `after(pending)` during a detached turn) | Read in source (`after-context.js`: `waitUntil` + `onClose`); not exercised by a test | T-SSE-4 + T-ALS-1 |
| B5 | OpenAI stops generating (and billing) when a non-streaming request is aborted | Unknown (provider behaviour). Stop is still correct for the owner; token savings are unproven | Not testable without paid calls; leave as an assumption |
| B6 | No per-business switch exists without a migration | **Resolved in M0:** `ASSISTANT_STREAM=off\|admins\|on`; `admins` uses the server's `membership.admin`. Per-business rollout still needs a migration and is not offered | — |
| A1 | `assistantRequestId()` is visible inside `after()` customer turns started from an Assistant confirmation | **Pre-existing**, found here; harmless today (only Assistant capabilities read it). Not changed by this phase | Note for the architecture audit |

---

## 14. Division of work: Claude CLI and Claude Desktop

Prerequisite for parallel work: **M0 committed** (the protocol and the red tests are the shared contract).

| Track | Scope | Why there |
|---|---|---|
| **CLI** | `route.ts` SSE branch and stop mode, `ticket.ts`, `service.ts`/`request.ts` emits and signal, `stop-registry.ts`, tracking + report, all server tests in §10.2, `yarn build` (tests + `aib:smoke` + `deps:check` + `next build`) | Server code, no UI to see; the full build must run before any push |
| **Desktop** | `panel.tsx` stream reader, status line, Stop messages, `composer.tsx` labels, CSS with `--ui-*` tokens, optional SSE script in `lab/assistant/lab.tsx`; visual check in the browser pane against a local dev server | Needs eyes on the UI; the lab page gives a deterministic, synthetic server |
| **Owner** | Deploy, switch, proxy timing, native WebView check, Coolify replica count, Gate decisions | Production and configuration outside the repository |

The tracks touch disjoint files. The one shared file is `stream-protocol.ts` (M0, then frozen).

---

## 15. Verdict

| Phase | Verdict | Conditions |
|---|---|---|
| **5A** (statuses + server Stop) | **CONDITIONAL GO** | (1) Option A boundaries R1–R7; (2) M0 tests written first, existing suites in §10.1 green with **no snapshot change**; (3) 5A-1 and 5A-2 shipped as separate commits, each behind the switch; (4) Gate 1 proves SSE through the production proxy before the switch is turned on for owners. If B1 fails, stop after M0 and do not fall back to Realtime or polling; (5) B2 confirmed, or the fail-safe Stop message accepted |
| **5B** (streamed plain-answer text) | **NO-GO for now** | Benefit unmeasured (Q5); requires a change to `usage.ts`, which every OpenAI call shares; needs the Model Port decision (Q1). Re-evaluate with Gate 1 data; if reasoning dominates plain-answer time, drop 5B permanently |

### Heuristics check (AGENTS.md)

The touched flow interprets no owner text: statuses are stage and reader-kind codes; Stop is a button and a `requestId`; the SSE parser reads the event format. Existing items in the flow, not changed by this phase: `panel.tsx:409` (a URL regex for pasted links, format parsing), `linksInText` (URL format), `complete.ts` (quote trimming, format). Model-based routing (`reportChartQuestion`, `briefingQuestion`, `isIndependentRequest`) is untouched.
