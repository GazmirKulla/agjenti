# Phase 5A · M0: streaming contract (frozen before parallel work)

Date: 2026-12-12 · Branch `feat/assistant-streaming-m0` from `origin/main` abd121f8 · Approved scope: Option A, M0 only.
Reports: `progressive-streaming-feasibility.md`, `progressive-streaming-platform-impact.md` (both updated by this milestone).
Nothing here runs in production: no route, panel or planner code changed; no switch, migration, model call or production request.

> **Amended 2026-12-16 (§13):** D1 approved and the TurnTiming-decorator status source adopted. §4.2 and the `session.turn` progress field of §4.1/§10 are replaced for Phase 1; §4.3–4.4 (Stop) are unchanged and not approved. Protocol v1 is unchanged.

## 1. What M0 delivers

| Deliverable | File |
|---|---|
| Shared, versioned protocol (encoder, server writer, client decoder, Stop outcomes) | `src/lib/business-assistant/stream-protocol.ts` |
| Server rollout and eligibility policy (pure) | `src/lib/business-assistant/stream-policy.ts` |
| Fixtures (today's 200/error bodies, turn event logs, terminal-only keys) | `src/lib/business-assistant/stream.fixture.ts` |
| Protocol tests (19) | `src/lib/business-assistant/stream-protocol.test.ts` |
| Policy tests (5) | `src/lib/business-assistant/stream-policy.test.ts` |
| Baseline characterization of today's guarantees (6) | `src/lib/business-assistant/streaming-baseline.test.ts` |
| Metering baseline (3) | `src/lib/business-assistant/streaming-metering.baseline.test.ts` |
| Architecture boundaries (5) | `src/lib/business-assistant/streaming-boundaries.test.ts` |
| M1/M2 server tests, named and pending (`it.todo`, 27) | `src/app/api/business-assistant/route.stream.test.ts` |
| M1/M2 client tests, named and pending (`it.todo`, 15) | `src/components/business-assistant/stream-client.test.ts` |

`origin/main` was fetched at the start of M0: abd121f8 (Gazmir, "Agent testing on the server") adds an isolated agent-test container (`docker-compose.agent-test.yml`, its own database, no public address) and admin Intelligence Lab pages. It touches none of the Assistant, AI, tracking or customer-path files that the reports cite. No assumption in either report is invalidated by it. The test container is a separate application instance with its own data, so it does not share a Stop registry or conversations with production (§7).

## 2. Boundaries and how they are enforced

| Rule | Enforcement |
|---|---|
| R1 No AsyncLocalStorage carriers for streaming state or cancellation | `streaming-boundaries.test.ts`: the list of `new AsyncLocalStorage` in production code is frozen (7 stores). `streaming-baseline.test.ts` proves why: `after()` work keeps every store of the Assistant request (`bindSnapshot`), including the request id inside a customer turn's own attribution |
| R2 SSE only for durable `mode: "plan"` | `stream-policy.ts` `streamEligible` + tests: never `confirm`, `workflow_test`, `stop`, multipart, or a request without conversation/request id/revision |
| R3 Stop never for confirmations or after a possible effect | Contract §4.4; T-STOP-2/3/4 (pending, M2) |
| R4 The sink never throws | `createStreamWriter` + tests: a closed controller, unencodable values and invalid input are all dropped silently |
| R5 Statuses are codes | `statusEvent` accepts a known stage and a reader-kind code only; a fixture test checks every pre-terminal event against `TERMINAL_ONLY_KEYS` |
| R6 `done` = today's body, `error` = today's status + body | Writer + decoder tests; T-JSON-1/T-SSE-1 (pending, M1) |
| R7 `src/lib/ai/*` unchanged | No file there is modified; `streaming-boundaries.test.ts` forbids streaming modules from importing it, and the AI layer, customer agent, transport, background work and operations from importing streaming |

## 3. Protocol v1 (`stream-protocol.ts`)

Transport: one POST response, `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `X-Agjenti-Stream: 1`.

```
event: <type>
id: <seq>                  1, 2, 3 … per response
data: {"v":1, …payload}    one line (JSON)
<blank line>
: hb                       heartbeat comment every 15 s until the terminal event
```

| Event | Payload | When |
|---|---|---|
| `ready` | `protocol` | First write when the stream opens. **Not** durable: the turn may not have begun |
| `status` | `stage` ∈ `begun, context, chart, relation, prior_plan, briefing, model, search, proposal`; `reader` (search only, a code) | Each time the server enters that step. `begun` = the turn is durably recorded (emitted inside `persistedTurn`'s run) |
| `done` | `result` = **the exact JSON body the route returns today** | Terminal |
| `error` | `status` (400–599), `body` = **today's `errorResponse` body** (`error`, optional `outcome`, `publication`) | Terminal |

Guarantees and handling:
- **Exactly one terminal event.** The writer refuses a second one; the decoder accepts the first and counts later ones (`afterTerminal`).
- **Split chunks:** byte-at-a-time and every split point, including multi-byte UTF-8 and CRLF halves, decode identically (tested at every cut).
- **Malformed events** (invalid JSON, a non-object, missing `v`, an unknown stage, a reader that isn't a code, an error status outside 400–599) are dropped and counted. Reading continues.
- **Duplicates:** an event whose `id` is ≤ the last accepted one is dropped.
- **Forward compatibility:** unknown event types and unknown fields at the same version are ignored. A higher `v` ends with `incompatible`; the client recovers from the history and never guesses.
- **Oversized events** (> 8 MiB) break the stream: the end is `interrupted`, never a partial answer.
- **Unexpected disconnect:** `end()` returns `interrupted { begun }` with no terminal event. Only `complete` carries an answer.
- **Nothing private or actionable before the end:** pre-terminal payloads are built only from codes. Tokens, forms, calculations, previews, choices, blocks, messages, reader arguments, prompts and reasoning can exist only inside `done.result`, exactly where they are today.

Stop (M2) is not an event. It is a separate JSON request `{ mode: "stop", requestId }` → `{ stop: "stopping" | "detached" | "unknown" }` (`readStopResponse` maps anything else to `unknown`). **There is no `stopped` value:** that the server stopped is established only by the turn's own terminal event or by its stored outcome.

## 4. Server integration contract (M1, M2; owner: Claude CLI)

### 4.1 Route (`src/app/api/business-assistant/route.ts`, `handlePOST`)

Order, unchanged up to the body read: `permittedWrite` → user → `requireBusinessAccess` → (bearer `after(deliverMobileNotifications)`) → profile → multipart (JSON, as today) → `readJson`. Then:

1. `mode === "stop"` (M2) → §4.4, JSON answer.
2. `streamEligible({ rollout: streamRollout(process.env.ASSISTANT_STREAM), admin: membership.admin, accept, contentType, body })` false → **today's line, unchanged**: `json(await answerAssistantRequest(...))`.
3. Otherwise: create the `ReadableStream`, and **start `answerAssistantRequest` in the handler before returning the `Response`**, so it runs in `meteredRoute`'s scope (T-ALS-1). Give the turn `access.session.turn = { progress: writer.status }` (and `signal` in M2). On resolve → `writer.done(result)`. On reject → `writer.error(...)` with today's `errorResponse(error)` status and body (refactor `errorResponse` into one function that returns `{status, body}`, shared by both branches). Heartbeat timer cleared at the terminal event. `cancel()` of the stream (client gone) only stops writing: **it never aborts the turn**.

Errors before step 3 (auth, size, malformed body, allowance refused in `request.ts`) answer JSON exactly as today, even with `Accept: text/event-stream`. The allowance check runs inside `answerAssistantRequest`, so it arrives as an `error` event with today's status (T-JSON-5 pins whichever of the two is built; JSON is preferred, by reading the allowance before opening the stream only if that needs no new query).

### 4.2 Where statuses come from (explicit values only)

`Access.session` (`ticket.ts`) gains an optional `turn?: { progress?: (stage, reader?) => void; signal?: AbortSignal }`. It is request-scoped and never persisted or sent to a model, like the existing `session.request`. AIB adapters and tests that build `Access` without it are unaffected.

| Status | Emitted at |
|---|---|
| `begun` | First line inside the `run` callback of `planInConversation`/`answerBriefing` (`request.ts`); `persistedTurn` has begun the turn by then |
| `chart`, `relation`, `prior_plan` | Next to the existing `atStage("chart"…)`, `atStage("relation"…)`, `atStage("prior_plan"…)` in `planInConversation` |
| `briefing` | Next to `atStage("briefing"…)` |
| `context` | Before `readPlanning` in `planRequest` (`service.ts`) |
| `model` | In `planAttempts` before each `askModel` |
| `proposal` | In `planAttempts` before `handleProposal` |
| `search` + reader kind | In `runSearch` before `runReader` (`search.kind`, a contract key) / `searchContext` (no reader) |

`atStage`, `failure-stage.ts`, prompts, schema and model input are unchanged. With no `progress`, every request is byte-identical (T-CHAR-1).

### 4.3 Turn state reuse (the one change to an existing component)

`persistedTurn` (`persistence.ts`) creates `const turn = { effect: !input.readsUntilMarked }` and passes it to `withAssistantRequest`. M2 needs the route's Stop handler to read **that same object**. Contract: add an optional `input.turn?: AssistantTurnState`. When it is given, `persistedTurn` sets `turn.effect = !input.readsUntilMarked` on it and uses it in place of a new object. Default behaviour is identical. This reuses the existing effect tracking (`markPossibleEffect`) as the single source of truth; no second flag exists. The platform-impact report's "persistence.ts unchanged" is corrected accordingly (§4.3 there).

### 4.4 Stop (M2): registry, gate and the race

`src/lib/business-assistant/stop-registry.ts` (new, in-process):

```
register(requestId, businessId, userId) → gate     // route, eligible stream only; deleted in finally
gate = { controller: AbortController, state: AssistantTurnState | null, requested: boolean }
bind(gate, state)       // planInConversation only, via persistedTurn input.turn — the only stoppable turn kind
stop(requestId, businessId, userId) → StopOutcome
   no entry, or other business/user      → "unknown"   (same answer for all)
   state === null (not bound: onboarding, booking selection, confirm, briefing before bind) → "detached"
   state.effect === true                 → "detached"
   else: requested = true; controller.abort(stopReason) → "stopping"
checkpoint(gate)        // throws a controlled StopRequested (failure code "stopped") if requested && !state.effect
```

Signal: `askModel` passes `{ signal: access.session.turn.signal }` as the SDK request option (`client.responses.create(body, { signal })`). The body is unchanged, there are no retries, and `MeteredOpenAI` is unchanged. An abort is rethrown as `StopRequested`, not rewrapped as `assistant_refusal`.

Checkpoints: before each pre-planner step in `planInConversation`; at the top of each `planAttempts` iteration; and **immediately before `atStage("proposal", () => handleProposal(...))`, in the same synchronous segment.**

**The race (stop vs. check vs. mutation).** Node runs one task at a time. The Stop handler (`stop()`) is synchronous: it reads `state.effect`, then aborts. On the turn's side, the checkpoint, the call into `atStage`, the call to `handleProposal` and its first statement `markPossibleEffect()` run without an `await` between them. `atStage` calls `work()` synchronously, and `handleProposal` is a plain function whose first line marks the effect (`service.ts:926`). So each Stop lands either:
- **before the checkpoint:** `requested` is true and `effect` is false → the checkpoint throws before `markPossibleEffect`; or
- **after `markPossibleEffect`:** `stop()` sees `effect = true` → `detached`, and nothing is aborted.

There is no interleaving in which a mutation starts after Stop answered `stopping`. A Stop that lands while the turn is past its last checkpoint but still read-only (a plain clarify being composed, the reply being stored) answered `stopping`, but the turn ends `done`. The client shows the answer (T-STOP-7). This is why `stopping` never means "stopped". T-STOP-3 must exercise both orders deterministically (by resolving the mocked `askModel` and calling `stop()` in each order). M2 also adds a code comment at `service.ts:926` and at the checkpoint, naming this invariant: no `await` may be inserted between them.

Disconnect is never Stop: `request.signal` and the stream's `cancel()` are not connected to the gate (T-SSE-4).

### 4.5 Effect paths reachable from `mode: "plan"` (audit)

| Path (`request.ts`) | Writes business data? | Effect state | Stoppable |
|---|---|---|---|
| `answerOnboarding` → `onboardingTurn` → `persistedTurn` (`onboarding/assistant-chat.ts:124`, no `readsUntilMarked`) → `answerContinuation` | Yes (profile answers) | `effect = true` from the start | No (never bound) |
| `reviewBookingSelection` → `persistedTurn` (no `readsUntilMarked`) → `prepareBookingSelection` | Prepares a reviewed booking | `effect = true` from the start | No |
| `answerBriefing` (`readsUntilMarked`) → `loadBriefing` | No (reads) | false | Optional; M2 binds only `planInConversation` |
| `planInConversation`: `reportChartQuestion`/`orderChartReply`, `isIndependentRequest`, `continuePriorPlan` → `reassessPlan` | No (reads; model calls through the Model Port/own client) | false | Yes, at checkpoints |
| `planRequest`: `readPlanning`, `askModel`, `runSearch` → `runReader`/`searchContext` | No. Static scan: readers and their loaders (`loadAttention`, `loadFindings`, `loadLearning`, `readShipment`, understanding rows) issue only `select`s and permission RPCs; the write functions in the same modules (`attention.ts:97`, `attention-findings-service.ts:366`, `attention-understanding-service.ts:127`) are not on the reader path | false | Yes |
| `handleProposal` for anything but `search` or a plain `clarify` → `prepareChange`/`configuration_*`/`automation_plan`/`product_import`/`workflow_*` | May prepare, sign or save | `markPossibleEffect()` as its first statement | No (`detached`) |
| After `run`: `semanticConversationTitle`, `finish`, `counted` → `consumeAssistantMessage` | Stores the reply and charges the message | (outside the run) | No: a gate is checked only inside the run |
| Telemetry: `trackQuietly`, `recordSystem` | Events only | — | Not an effect |

Conclusion: the existing effect tracking is sufficient, provided Stop binds only to `planInConversation`'s turn. Unbound turns answer `detached`. The static scan of readers is evidence, not proof. M2's T-STOP-1 asserts that no `insert/update/upsert/delete` RPC runs on a stopped turn's mocked database.

## 5. Client integration contract (M1, M2; owner: Claude Desktop)

- **Request:** `request()` in `panel.tsx` adds `Accept: text/event-stream` only when `response.body?.getReader` and `TextDecoder` exist (feature check). Everything else in the request is unchanged. The decision to stream is the server's.
- **Response:** if `content-type` is not `text/event-stream`, today's code runs (`response.json()`, the `ok` check, `archive.accept`). Otherwise read with `createStreamDecoder()`; show the latest `status` as a label (from a client table of stage → Albanian text, the existing typing row's place, `--ui-*` tokens). On `complete`: `done.result` and `error` go through exactly today's handling as if they were the JSON body and status.
- **No automatic restart, ever.** One click sends one POST. `EventSource` is not used (it reconnects by itself and is GET-only).
- **Interrupted, `begun: true`:** the turn is stored. Say the answer will appear in the history; re-read the conversation (`archive.selectThread`, existing). The existing "Ka një kërkesë pa përgjigje…" notice covers a still-running turn. Keep `sendAttempt` so that a manual resend reuses the `requestId` (server: recovered or 409).
- **Interrupted, `begun: false`:** the server may or may not have received it. Keep the text and `sendAttempt` (same `requestId`, safe either way) and say it may not have been received.
- **This is the "not started vs interrupted" distinction:** a JSON answer means the server chose JSON (switch off, not eligible, or an error before the turn); there is no client-side "JSON retry" of the same attempt. `begun` separates a recorded turn from one that may never have been recorded.
- **`incompatible`:** stop reading and re-read the history.
- **Unmount:** aborting the connection is fine; it is not Stop (the server finishes, and the answer is in the history as today).
- **Stop (M2):** `POST { mode: "stop", requestId: sendAttempt.id }`, then keep reading the stream until its terminal event (bounded wait, then the history). Messages: `stopping` + `error read_failed` → "U ndal. Asgjë nuk u ndryshua; mund ta pyesësh përsëri" (existing retry button); `stopping` + `done` → show the answer; `detached` → "Mund të jetë duke ndryshuar diçka; rezultati shfaqet te historiku"; `unknown`/failure → "Ndalimi nuk u konfirmua", then the stream or the history decides. The UI never says it stopped unless the terminal event or the stored outcome says so.

## 6. Rollout isolation without a migration

`ASSISTANT_STREAM` has three values, read per request (`streamRollout`), failing closed:

| Value | Who gets a stream |
|---|---|
| unset / `off` / anything else | nobody |
| `admins` | only users in `platform_admins`, read from the server's own `requireBusinessAccess` result (`membership.admin`), never from the request |
| `on` | every owner |

The two requirements coexist because `admins` is its own value: turning the variable on for the admin pilot cannot widen it to owners; that needs an explicit change to `on`. The client needs no switch (it always accepts both answers), so turning streaming off is one server variable, with no client release. Per-business rollout would need a column (migration), so it is not offered. The same variable shape is used by `ASSISTANT_INTERACTIONS`.

## 7. Deployment topology and the in-process registry

- **Repository evidence:** `Dockerfile` runs one `node server.js` process. Replica count and rolling-deploy behaviour are Coolify settings outside the repository: **unverified (B2)**.
- **One instance:** the stream and the Stop request reach the same process, and the registry works.
- **Several replicas:** a Stop routed to another instance finds no entry → `unknown`. The turn runs to its end, exactly as "stop waiting" does today. Nothing wrong is reported, nothing is cancelled elsewhere, no business is affected.
- **Rolling deployment:** an instance being replaced loses its registry with its process. A turn on it either finishes or is cut off by the container stop. The latter is today's behaviour too (the turn stays pending/interrupted, and the existing history notice shows it). Registry entries hold no durable state, so there is nothing to migrate or clean up.
- **Agent-test container** (abd121f8): a separate application with its own database. It never receives production Stop requests.
- **Distributed infrastructure is not introduced:** every cross-instance failure degrades to today's behaviour, and the only cost is a Stop that is not honoured, which the UI reports as unconfirmed. Revisit only if Gate 1 shows more than one replica and Stop success (`stopping` / all stops) is low.

## 8. Usage metering (unchanged in 5A)

Today, an OpenAI request aborted before its response (SDK timeout) makes `meteredFetch` call `report("no_response")` and record **nothing** (`streaming-metering.baseline.test.ts` pins this). The provider may still have billed the processed input. Under a budget guard, the reservation settles at its ceiling (no under-count). **The planner has no budget guard**, so for the planner the gap is plain under-recording.

Stop makes this path more frequent: every Stop during a model call is an unrecorded call. Before M2, a stopped turn ran to the end and was recorded in full. After M2, the recorded totals for stopped turns drop by more than the actual cost may drop. The size of the gap is unknown (provider behaviour on abort is not documented in the repository, and no paid probe is authorized). M2 records `assistant.stream` `stopped` with the stage as a code (`model` vs. others), so the number of possibly-billed-but-unrecorded calls is visible in Shëndeti i Agjentit. **No token savings are claimed.** Changing metering is out of scope (`src/lib/ai/*` frozen).

## 9. Runtime safety: required tests

| Requirement | Test (status) |
|---|---|
| A disconnected stream cannot break a successful turn | Writer swallow test (passing); T-SSE-4 (M1) |
| `after()` callbacks keep usage attribution and behaviour | `after()` snapshot characterization (passing); T-ALS-1, T-ALS-2 (M1) |
| Customer requests never inherit Assistant cancellation/progress | R1 store freeze, import boundaries, no customer reader of Assistant turn state (passing); T-ISO-2, T-ISO-3 (M2) |
| Status sinks cannot throw into business execution | Writer tests (passing); T-SSE-5 (M1) |
| Concurrent turns isolated | Metering per business on abort (passing); T-ISO-1 (M2) |
| Confirmations and `workflow_test` unchanged | Policy tests (passing); existing `route.test.ts`/`route.steps.test.ts`; T-JSON-2 (M1) |
| Duplicate/idempotency | `persistedTurn` duplicate → 409/recovered without running (passing); T-SSE-7 (M1) |
| Effect state is synchronous | `markPossibleEffect` on the same state object (passing); T-STOP-3 (M2) |

Existing suites that must pass unchanged, with **no snapshot update**: `plan-request.characterization.test.ts`, `proposal-contract`, `small-contracts`, `review-chart-contracts`, `route.test.ts`, `route.steps.test.ts`, `persistence-chart.test.ts`, `ai/usage.test.ts`, `ai/budget.test.ts`, `ai/model.test.ts`, the customer-agent suites (`handle-inbound`, `workflow-queue`, `transport-regression`, `process-agent-turn`, `process-conversation-message`, `orchestration/__snapshots__`), `tracking/coverage.test.ts`, `send-attempt.test.ts`; plus `yarn aib:smoke` and `yarn deps:check`.

## 10. Ownership and file boundaries for parallel work

Starts only after this M0 commit is approved. `stream-protocol.ts` is then **frozen**: a change needs a new protocol version, agreed by both tracks.

| Claude CLI (server) | Claude Desktop (client) |
|---|---|
| `src/app/api/business-assistant/route.ts` | `src/components/business-assistant/panel.tsx` |
| `src/lib/business-assistant/ticket.ts` (`Access.session.turn`) | New `src/components/business-assistant/stream-client.ts` (fetch + decoder + recovery) |
| `src/lib/business-assistant/request.ts` (statuses, bind) | `src/components/business-assistant/composer.tsx` (Stop labels only) |
| `src/lib/business-assistant/service.ts` (statuses, signal, checkpoints) | Assistant CSS files, `--ui-*` tokens only |
| `src/lib/business-assistant/persistence.ts` (optional `input.turn` only) | `src/app/lab/assistant/lab.tsx` (optional SSE script for visual checks) |
| New `src/lib/business-assistant/stop-registry.ts` | `src/components/business-assistant/stream-client.test.ts` (turn todos into tests) |
| `src/lib/tracking/capabilities.ts`, `labels.ts` (`stopped`), `src/lib/agent-report/capabilities.ts` | Browser-pane visual checks against a local dev server |
| `src/app/api/business-assistant/route.stream.test.ts` (turn todos into tests) | |
| Read-only for both: `stream-protocol.ts`, `stream-policy.ts`, `stream.fixture.ts`, `streaming-*.test.ts` | |
| Untouched by both: `src/lib/ai/**`, `prompts/**`, `business-assistant/model.ts`, `presentation/**`, the customer agent, transport, cron, Chat Lab, agent testing, operations, workflows (platform-impact report §8) | |

Each track works on its own branch from the M0 commit, and the CLI branch merges first. The client can be built against fixtures (`stream.fixture.ts` logs, encoded with `encodeEvent`) before the server exists.

## 11. Acceptance criteria

**M0 (this commit):** protocol and policy implemented and tested; baseline and boundary tests passing; the 42 pending tests named; existing snapshots unchanged; full `yarn test`, `yarn deps:check` and `yarn aib:smoke` green; no file in `src/lib/ai/**` or in the customer path changed; both reports updated.

**M1:** all `M1` todos real and passing; with `ASSISTANT_STREAM` unset, every existing test and snapshot unchanged; with `admins`, only admins stream; events visibly spaced through the production proxy (Gate 1, owner); no paid model call in tests.

**M2:** all `M2` todos real and passing, T-STOP-3 covering both orders; `stopped` tracked with the stage; a Stop never reported as stopped without the terminal event; `src/lib/ai/**` still unchanged.

## 12. Unresolved blockers

| # | Blocker | Resolves |
|---|---|---|
| B1 | The Coolify proxy may buffer `text/event-stream` (configuration outside the repository) | Owner, Gate 1 |
| B2 | Replica count and rolling-deploy routing (Stop degrades safely either way, §7) | Owner confirms in Coolify |
| B3 | Native WebView: `response.body` streaming and backgrounding behave as detach (the JSON fallback covers a missing stream) | Gate 1 native check |
| B4 | Provider billing on aborted non-streaming requests (§8); not measurable without paid calls | Accepted as unknown |
| B5 | Whether the allowance refusal can be answered as JSON before the stream opens without a new query (§4.1) | CLI decides in M1; either answer keeps today's status and body |

## 13. Amendments (2026-12-16, owner-approved)

Approved with the M0 rebase (`progressive-streaming-m0-rebase-verification.md`). Protocol v1 (`stream-protocol.ts`) is
**unchanged**; its comment on `begun` ("its requestId is stored") already states the approved meaning.

**13.1 Status source (replaces §4.2 and the `progress` part of §4.1 for Phase 1).** Statuses are emitted by a decorator
of the request's existing `access.session.timing` (`TurnTiming`), built by the route only for an eligible streamed
request. Mapping and gaps: verification report §5 and §12. `Access.session.turn` is not added in Phase 1; if Stop is
ever approved it carries only the `signal` (§4.4). No `progress` call is added to `service.ts` or `request.ts`.

**13.2 D1 — meaning of `begun`.** `begun` is emitted only after the request has been durably recorded: at the end of a
`measure("begin")` that did not throw, at most once per stream. It does **not** mean that a new model execution started.
A resend of a recorded request therefore also receives `begun`, followed by today's 409 (still running) or today's
recovered body (stored), with no second planner call and no second charge. A `begin` that throws (stale revision, busy
lock, invalid ids) emits no `begun`. T-SSE-6 is reworded accordingly (not weakened: the durability condition is the
same; "inside its run" is replaced by "after the request is durably recorded"). Pinned now on today's code by
`streaming-durability.baseline.test.ts`; T-SSE-6/T-SSE-7 prove it on the stream in M1. Durability and recovery
guarantees of §3, §9 and `streaming-baseline.test.ts` are unchanged.

**13.3 Corrections of fact (main 0dcbc71c).** §4.4: `handleProposal` marks the effect at `service.ts:934` (was 926).
§4.5: after `run`, the reply is charged by `counted()` → `consume_assistant_reply(business, conversation, request)`,
idempotent per request (falls back to `consume_assistant_message` outside a conversation), not by
`consumeAssistantMessage`. §4.1: in stream mode the route writes the `[assistant.timing]` line at the terminal event.
§7: production is the Coolify standalone Docker image (`Dockerfile`; `www.agjenti.app` resolves to a VPS, no Vercel
headers); `maxDuration` has no effect there, so the proxy's timeouts bound a stream.

## 15. Amendment 3: progressive tool results, Stage 2a scope (owner decision O-S2-4, 2026-12-17)

Amendment 2 ("verified data before the terminal event") is the §14 text in
`progressive-verified-data-stage1-spec.md`. It is in production for platform administrators
(`ASSISTANT_STREAM_DATA=admins`). This amendment extends it, **for Stage 2a only**. Discovery (Stage 2b) needs a
separate decision. Design: `progressive-tool-results-stage2-spec.md`.

**15.1 Unchanged.** These stay exactly as they are, and the version is never raised:
- protocol v1, the `data` event, its payload grammar and its size bounds;
- §14's rules: display only, validated per business, never in `content`, section after Sources;
- every §3/§13 guarantee: durability, one charge per request, recovery from history, no resend.

**15.2 Readers and shapes.** Besides `analytics` (Stage 1), the server may send:
- `follow_up`: distribution;
- `order_detail`: scalar only, i.e. the order's total (owner decision R1, §15.8). Its items (records) and timeline
  (steps) are never sent before the answer.

The setting `ASSISTANT_STREAM_DATA_READERS` (read at each request) adds them. Analytics is always included. Unset,
empty or unrecognised values mean Stage 1. Any other reader needs a new amendment.

**15.3 Units.** An analytics unit is one reading with every currency part (unchanged). A `follow_up` or `order_detail`
unit is **one dataset**. A unit holds only datasets its read added to the turn, built by that reader
(`provenance.reader`).

**15.4 Eligibility (codes only).** A `follow_up` or `order_detail` read is sent and kept only when:
- (a) every fact of the read reached the model's evidence, i.e. the reason is not `evidence_budget:`;
- (b) the read's status is `read`;
- (c) **every** fact that reached the model stands `current`.

So an order pending verification with its order system is never sent early. A read that is not eligible is counted
(`skipped`) and is neither sent nor sectioned. It stays bindable by the answer as before.

**15.5 Unbound units.** As in Stage 1, a unit the answer does not show goes into the existing supplementary section
(O-S2-3), under the same F1–F4 rules. The section always yields first, and never displaces a block of the answer.

**15.6 Client duties.** As in §14, plus: provisional data is never rendered inside a live region that announces it
whole (F2). The status region says only the step and how many readings arrived.

**15.7 Not in this amendment.** Discovery and stored AI interpretations; any reader without server-built datasets;
token or planner streaming; actions, proposals, confirmations or controls before the terminal event.

**15.8 Identifiers and external text (owner decision R1, 2026-12-17).**

**Rule.** A unit is sent before the answer only when every value in it is platform-controlled, or is text the business
enters in Agjenti itself, the same class Stage 1 already sends. Text that no platform mapping controls is never sent
before the answer. That text includes:
- the business website's product names and status labels;
- the courier's event labels.

The rule is enforced by shape, in code (`READ_DATA_SHAPES.order_detail = ["scalar"]`). It does not classify, filter or
pattern-match any text. Option A (forward as text, escaped) was not approved as the contract.

| Order dataset | Carries | Control | Sent before the answer |
|---|---|---|---|
| `order<N>_total` | Order number (label, key), total, currency | Platform | **Yes** |
| `order<N>_items` | Catalog product name, **or the website's product name** (`orderItemSummary`, `item-summary.ts:18`; the source is not kept after the read, and names are not cut: a name over 300 characters drops the dataset), quantity, the order UUID per row | Business (catalog) or **external** (website) | **No** |
| `order<N>_timeline` | Platform steps, plus the website's status label (cut to 40) and the courier's **event** labels (cut to 50; a label can hold a recipient's name or a street) | Platform and **external** | **No** |
| `follow_ups` | Registry and kind labels (`detectorLabels`, `FOLLOW_UP_KIND`) and counts | Platform | Yes |

**The final answer is unchanged.** Items and timeline stay in the planner's offer and in the authorized final answer,
exactly as with Stage 2a off. Because only units can be sectioned, the supplementary section never holds them.

**Option C (canonical status codes) is not available from existing infrastructure.**
- Website status keys are defined by each website. `STATUS_KEY` (`zana.ts:502`) checks only their characters.
- Courier statuses have ids, but no trusted id-to-label mapping exists. The only constant is
  `ELITE_POST_STATUS_PICK_UP = 14`.
- A sanitized early timeline would differ from the final dataset, which breaks parity with the stored reply.

**Possible later step (not approved, not implemented).** A catalog-only items unit could be sent once
`OrderItemSummary` records where each name came from. That type is shared, so the change needs coordination with
Desktop.

**Identifiers in what is sent:**
- the business id, in provenance: the tenant check on the server (`readSurface`) and on the client
  (`readStoredSurface`, one owner);
- the order number, in the key and label: the unit's identity.

The order UUID was carried only by the items table, which is no longer sent.

**R2 (accepted limitation).** Records rows require `id: z.uuid()` (`protocol.ts:94`) because entity components link
with it (`entityPath`). The table renderer ignores it. Removing it would make `id` optional, which is a protocol change
and is not made for this.
