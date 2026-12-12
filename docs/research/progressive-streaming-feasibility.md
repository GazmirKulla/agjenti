# Phase 5: Progressive Streaming feasibility study

Date: 2026-12-12 · Base: `main` 67b2fce7 · Research only: no code changed, no model call, no production write.
Production evidence came from read-only `select`s on `capability_events` (last 30 days) and two `GET`s to `www.agjenti.app`.

> **Superseded in part (2026-12-12).** `progressive-streaming-platform-impact.md` (§11) and `progressive-streaming-m0-contract.md` correct this report:
> - There is no Model Port move for Phase 5.
> - There are no ALS carriers: the signal and progress travel explicitly.
> - A disconnect is not Stop; Stop is an explicit request answered `stopping | detached | unknown`.
> - Time to first output is not measurable while the model call is not streamed.
> - Rollout uses `ASSISTANT_STREAM=off|admins|on`.
> - 5B is not approved.
> The production measurements in §3 stay valid.

## 1. Verdict

| Question | Answer |
|---|---|
| How feasible is it? | **Feasible as a transport and presentation change.** Real execution statuses can stream now. Narrative text can stream for one well-defined class of answers. Progressive streaming of components gives little measured benefit and is not recommended. |
| Can it be done without changing the core intelligence? | **Yes for A and B.** The planner loop, prompts, schema, readers, validation, composition, signing and confirmation stay as they are. B only switches the existing answer call to `stream: true` and reads the same JSON as it arrives. C and D would need changes to the composition contract and the citation numbering. |
| More model calls or tokens? | **None for A, B or C.** Streaming bills the same tokens. Only D might tempt an extra "narrate first" call; this study rejects that. |
| Smallest valuable implementation? | **A:** real stage statuses ("Po lexoj porositë…", "Po përgatit përgjigjen…") emitted from the existing `atStage` points, plus a real server-side stop for read-only turns, over one SSE response that ends with exactly today's JSON. |
| Is full progressive GenUI worth it? | **No, not now.** Readers take about 140 ms; nearly all of the wait is model time (§3). Components are bound by dataset id, so the model outputs little component JSON and C/D would save little time at high cost. |
| Blockers before starting? | **Yes, two must be fixed first.** (1) Usage metering records **zero** tokens for a streamed OpenAI response. (2) Stop is client-only today; the server never sees it. Also open: the proxy behaviour for SSE is unverified (§7). |

## 2. Current architecture (as built)

```mermaid
flowchart TD
  P[panel.tsx analyze → request<br/>one fetch, JSON, AbortSignal.timeout 100s<br/>typing dots while busy] -->|POST /api/business-assistant| R[route.ts handlePOST<br/>runtime nodejs, maxDuration 300<br/>meteredRoute ALS scope]
  R --> Q[request.ts answerAssistantRequest]
  Q -->|mode confirm| C[confirmChange → persistedTurn → executeTicket]
  Q -->|mode plan| M[answerMessage → planMessage]
  M --> PT[persistence.ts persistedTurn<br/>begin → run → finish / fail<br/>withAssistantRequest ALS: requestId, effect flag]
  PT --> PR[service.ts planRequest]
  PR --> L{{planAttempts: ≤5 attempts}}
  L --> AM[askModel: responses.create NON-streaming<br/>strict json_schema business_action]
  AM --> HP[handleProposal]
  HP -->|search| RS[runSearch → runReader / searchContext<br/>datasets into planning.readers] --> L
  HP -->|clarify| F[finish: composeReply → composedSurface<br/>applyCitations, currencyParts, formatOwnerReply<br/>signedCalculations]
  HP -->|operation/product/…| PC[prepareChange → signed ticket / form<br/>markPossibleEffect]
  F --> PT
  PC --> PT
  PT -->|whole JSON| P
  AM -. meteredFetch: usage from JSON body .-> U[(record_ai_usage)]
```

Evidence for each claim:

- **Route** `src/app/api/business-assistant/route.ts`: `runtime = "nodejs"`, `maxDuration = 300`, returns `Response.json(...)` once; `errorResponse` maps `AssistantError`/`OperationError`/`PersistenceError` to visible text and status codes.
- **Dispatcher** `src/lib/business-assistant/request.ts`: `answerAssistantRequest` → `confirmChange` | `answerMessage` → `planInConversation` (durable, through `persistedTurn`) or `planWithoutConversation` (legacy).
- **Planner** `src/lib/business-assistant/service.ts`: `planRequest` → `planAttempts` (5 attempts) → `askModel` → `handleProposal` → `runSearch` (returns `RETRY` with results in context; `MAX_SEARCHES = 3`) or `prepareChange` / `finish`.
- **Model call** `askModel` calls `client.responses.create` directly, without `stream`, with a strict `json_schema` built by `proposalModelSchema` (`model.ts:100`). Note that it does **not** go through the Model Port (`src/lib/ai/model.ts`, `structured()`), which is typed `ResponseCreateParamsNonStreaming` and excludes `stream`.
- **Schema key order** (`proposalModelSchema`): `planRelation, automation, choices, action, id, message, changes, presentation`. With strict structured output the model writes keys in this order. So `automation` and `action` are known **before** `message` starts, and `message` is complete **before** `presentation` starts. Approach B depends on this order.
- **Validation** `readProposal` (`model.ts:130`) checks staged Zod contracts against the whole parsed object. A failure triggers `repairProposal` and the next attempt (another model call that already exists in the loop).
- **Composition** `composedSurface` (`src/lib/presentation/composition.ts:249`) is **whole-surface**: contract parse of the full `presentation`, then `normalizeLayout`, `completeParts` (adds the missing currency parts), `finishSurface` (resolves prose, drops unbacked controls), then `readSurface`. If validation fails, the reply keeps its text (`composeReply` tracks `rejected`).
- **Citations** `applyCitations` (`citations.ts:24`) is a pure substitution over a marker set that is fixed when the final call starts (`turn.citations`, `turn.quotes`). Unknown markers are removed. Numbering follows reading order (the shown prose first, then the message).
- **Mutation safety**: `prepareChange` creates signed tickets and forms; `signedCalculations` signs calculator descriptors; `markPossibleEffect` (`src/lib/tracking/assistant-request.ts`) flips `effect` before any step that could change data. Confirmation is a separate request (`mode: "confirm"`, `/operation`, `/interaction`). None of these are produced before `finish`/`prepareChange` return.
- **Persistence** `persistedTurn` (`persistence.ts:132`): `begin` (idempotent on `requestId`, duplicate → recovered or 409), run, `finish` with message, blocks and plan snapshot. On error it calls `fail` with `read_failed` (read-only turn, safe to retry) or uncertain `interrupted`. The panel already shows a retry for `read_failed` (`panel.tsx:357`, `:792`).
- **Cancellation today**: `stopWaiting` (`panel.tsx:360`) only stops waiting in the browser: "the server may still finish". The route never reads `request.signal`. The OpenAI client in `planRequest` has `timeout: 45_000, maxRetries: 0`.
- **Status UI today**: `busy === "plan"` → three typing dots (`panel.tsx:812`). Nothing reflects actual progress.
- **Customer agent** (`src/lib/orchestration/interpret.ts`, `respond.ts`) answers Meta webhooks (`src/app/api/webhooks/meta`). Replies leave whole through the channel APIs, and there is no web chat widget. **Streaming does not apply to the customer agent.** The Chat Lab (`/api/agent-test`) is an owner tool and is out of scope here.

### Existing realtime and streaming mechanisms

- **No SSE, `ReadableStream` response, `EventSource` or WebSocket code** exists in `src/` (searched).
- **Supabase Realtime broadcast** (`src/lib/realtime/browser.ts`, `wait.ts`, `invalidation.ts`): private `updates:{user}` channel, with an `assistant` resource. Its documented rule is that *payloads are hints, never business data*, and the client re-reads its API. That fits "history changed", not token text. It is **not** the right carrier for a response stream: it would be a second transport, a second ordering problem and a second authorization path. It is still useful as it is today: when a stream breaks, the existing `assistant` invalidation and the history re-read bring the stored outcome.
- **Next.js 15.5.27** route handlers can return a `ReadableStream`. Verified in `node_modules/next/dist/server/pipe-readable.js:69–79`: headers are flushed, and `res.flush()` is called per chunk even under compression. The bundled `compression` skips any response with `Cache-Control: no-transform`.

## 3. Where the wait actually goes (production, last 30 days)

| Capability | n | p50 | p90 | max |
|---|---|---|---|---|
| `assistant.planning` answered | 143 | **6.1 s** | **14.2 s** | 53.6 s |
| …with 0 reads | 58 | 4.3 s | 11.7 s | |
| …with 1 read | 72 | 6.9 s | 9.8 s | |
| …with 2 reads | 9 | 14.1 s | 17.8 s | |
| …with 3 reads | 4 | 17.9 s | 26.7 s | |
| `assistant.reader` read | 104 | 0.14 s | 0.21 s | 0.82 s |
| `assistant.analytics` read | 80 | 0.014 s | 0.019 s | |

Presentation outcomes: composed 56, declined 17, rejected 9 (82 of 143 answered turns were offered datasets). Turns: `interrupted` 21, `read_failed` 5.

Conclusions:
1. **Model calls take nearly all the time.** Each read adds roughly one more model call (about 3–7 s each). Data access is negligible. So "render components as soon as data is ready" saves almost nothing: the data is ready within milliseconds, then waits for the model's single final answer.
2. **Multi-call turns are where statuses help.** Every reader call is a real boundary between calls ("read orders", then "preparing the answer").
3. **What streaming text can save is unknown until measured.** The planner sets no `reasoning` effort and uses `gpt-5.6-luna`, a reasoning model. Hidden reasoning comes before the first output token, and streaming only hides the output-generation part. `reasoning_tokens` is not recorded anywhere today (`usageFrom` keeps input, output and cached only). This must be measured (Milestone 1 adds the code-only metric) before B is committed to.

## 4. The core challenge: streaming vs. structured outputs and validation

| Question | Finding |
|---|---|
| Can the provider stream structured outputs? | Yes. The Responses API with `stream: true` and a strict `json_schema` emits `response.output_text.delta` fragments of the JSON, then `response.completed` with `usage` (SDK 7.27.0 types, `node_modules/openai/resources/responses/responses.d.ts`). The final text is identical to today's `output_text`. |
| Can the planner stay unchanged? | Yes. `planAttempts`, `handleProposal`, `readProposal`, `finish` and `composeReply` still receive the **complete** proposal. Streaming adds an observer on the side; it does not replace the parse. |
| Can narrative stream independently of components? | Partly. `message` comes before `presentation` in the schema, so it can be extracted while it is written. **But when a surface is composed, the shown text is the surface's prose, not `message`** (`finish`: `shownText = surface?.narrative ? prose : message`; PRESENTATION_GUIDE: "A composed surface replaces your message"). Streaming `message` and then swapping it for the prose would change the text under the reader, and stored text would no longer equal what was shown first. So text streaming is clean only when **no datasets are offered** (no `presentation` field exists). That was 61 of 143 answered turns. Plain answers where the model then declines a surface are only known after `message`. |
| Can complete components be emitted incrementally? | Not with today's validator. `composedSurface` validates the whole `presentation`. `completeParts` needs every component to decide which currency parts are missing. `normalizeLayout` needs the whole tree, and citation numbers depend on the reading order of all prose. Emitting components early means per-component validation plus a later "completion" pass that can add components. That is a second validation path, which this study must avoid. |
| Must the whole composition validate before anything shows? | Today, yes: one `readSurface` on the finished surface. This should stay. |
| Partial JSON, invalid output, interrupted streams? | Only one field is streamed: the `message` string value. A small incremental reader of JSON string escapes is enough; it parses the format, not meaning. The full text is still parsed by `JSON.parse` + `readProposal` exactly as now. If the proposal then fails validation (`RETRY`), the server sends `draft_reset`, and the client discards the draft and shows the status of the next attempt. An interrupted stream never produces a stored reply: `persistedTurn` writes `read_failed` as it does today. |
| Currency completeness, provenance, dataset consistency? | Untouched, because surfaces are not streamed. Streamed text goes through the same `applyCitations` substitution incrementally: marker set fixed, unknown markers dropped, and an unfinished `[` held back until it closes. Numbering in streamed text equals the final numbering because no prose comes before it. |
| Persistence if interrupted? | No partial text is stored. A read-only turn → `fail` with `read_failed` (the existing retry button). A turn after `markPossibleEffect` is never aborted by a client stop (see below). The final `done` event carries today's response (with `persistence`), so `archive.accept` works unchanged. |
| Mutation-capable components? | Forms, calculators, tickets, previews and `choices` are sent only in the final `done` event, after `prepareChange`/`finish` and signing, exactly as today. Text is streamed only when `action === "clarify" && automation === null`, the same condition that `handleProposal` uses to leave `effect` false. |

## 5. Approaches compared

| | **A. Real statuses, atomic answer** | **B. A + streamed plain-answer text** | **C. Validated components progressively** | **D. Full progressive composition** |
|---|---|---|---|---|
| Fit with current architecture | Very high: observer on existing `atStage` points and the request ALS | High: same JSON, `stream: true` on one call, observer on one field | Low: whole-surface validator, currency completion and citation order all assume a finished surface | Very low: prose order, citation numbering and the "message vs prose" duality must be redesigned |
| Reuse | `atStage`, `withAssistantRequest` store, `markPossibleEffect`, `persistedTurn` fail/`read_failed`, panel retry, `errorResponse` | A + `applyCitations` logic, `formatOwnerReply`, `rich-prose.tsx` renderer | B + `composedSurface` pieces | Little |
| Backend | SSE helper; route branch on `Accept: text/event-stream`; progress sink in the request store; abort wiring (read-only phase only) | A + streaming `askModel`; message-field extractor; incremental citation resolver; `draft_reset`; **streamed usage metering** | B + per-component validator, staged `completeParts`, layout streaming | C + new contract (ordered blocks), new citation numbering |
| Frontend | Stream reader in `request()`; status line instead of dots; real Stop | A + draft bubble that is replaced by the final message | B + incremental surface mount and placeholders | C + streaming layout engine |
| Complexity | Low | Medium | High | Very high |
| Perceived responsiveness | Good on multi-call turns (≈40% of turns make ≥1 read): visible, true progress instead of dots | Better for plain answers (≈43% of turns get no dataset offer); size depends on the reasoning share (unmeasured) | Small: data is ready in ≈0.15 s but its placement comes from the final model call | Marginal over C |
| Actual latency | Unchanged (+ms of framing) | Total unchanged; time to first text drops by the output-generation time of the message | Unchanged | Unchanged, or worse if an extra narration call is added |
| Token/API cost | None | None (same call, streamed) | None | None, unless an extra call is added (rejected) |
| Security/consistency risk | Low: statuses are server stage codes and reader kinds, never queries, arguments, prompts or reasoning | Medium-low: shown draft text may later be replaced if the proposal fails validation; mitigated by `draft_reset` and kept to the `clarify` path | High: partially valid surfaces, currency "one part as the whole" | High |
| Cancel/recovery | Real stop while `effect === false` → abort the OpenAI request → `read_failed` → retry; after `effect`, stop only detaches the client (server finishes, history shows it) | Same | Same + half-mounted surfaces | Same + half-written layouts |
| Tests | Protocol encoding; status ordering; error → `error` event with today's status/body; abort before/after `effect`; JSON path unchanged for non-SSE callers | + extractor over escapes/unicode/splits at any byte; citation hold-back; reset on RETRY; usage from `response.completed`; no streaming when offered/automation/non-clarify | + per-component validation parity with `composedSurface` | Large |
| Extra model calls | No | No | No | Not necessarily, but tempting |

## 6. Recommendation

**Build A, then B behind a switch after a measurement gate. Do not build C or D.**

- A gives true progress for the slowest turns (2–3 reads, p50 14–18 s) and a real, safe Stop. The stream ends with **today's JSON response verbatim**, so the panel's result handling, `archive.accept`, live actions, recovery and the native WebView all keep working. Callers that do not send `Accept: text/event-stream` (legacy, tests, the native bearer path) get plain JSON unchanged.
- B is worth it only if measurement shows that the `message` output time is a meaningful part of a plain answer's wait. Milestone 1 records `reasoning_tokens` and time-to-first-output as codes and numbers, so this is decided from production data without paid evaluation calls.
- Full progressive GenUI does not pay off: the bottleneck is the model's single answer, not data, and C/D would require exactly what this phase forbids (a second validation path, a changed composition contract).

### Proposed streaming architecture (A + B)

```mermaid
flowchart TD
  P[panel.tsx request<br/>Accept: text/event-stream<br/>fetch body reader] -->|POST same route| R[route.ts<br/>SSE branch → ReadableStream<br/>JSON branch unchanged]
  R --> Q[answerAssistantRequest unchanged]
  Q --> PT[persistedTurn unchanged<br/>withAssistantRequest store + progress sink + abort signal]
  PT --> PR[planRequest / planAttempts unchanged]
  PR --> S1[atStage → status event<br/>context · model · search:kind · proposal]
  PR --> AM[askModel stream:true<br/>same schema, same final JSON.parse/readProposal]
  AM -->|action=clarify ∧ automation=null ∧ no offer| X[message-field extractor → incremental citations → draft events]
  AM -->|RETRY| RST[draft_reset]
  AM -. response.completed usage .-> U[(record_ai_usage)]
  PR --> F[finish / prepareChange unchanged]
  F --> PT
  PT -->|done: today's JSON body| P
  R -->|error: today's errorResponse body + status| P
  P -->|Stop, effect=false| AB[request.signal → OpenAI abort → fail read_failed]
```

Event protocol (one module shared by server and client):
`status {stage, reader?}`, `draft {text}`, `draft_reset`, `done {…today's 200 body}`, `error {status, …today's error body}`, plus a comment heartbeat every 15 s. No event carries prompts, reasoning, reader arguments, queries, tokens or signed descriptors before `done`.

## 7. Deployment compatibility

| Layer | Status |
|---|---|
| Runtime | **Verified.** Next.js 15.5.27 standalone (`Dockerfile`, `next.config.ts` `output: "standalone"`), Node 22, route `runtime = "nodejs"`, `maxDuration = 300`. A long-lived Node process, not serverless: streams are not cut by a platform function limit. |
| Next compression | **Verified in source.** Compression is on (live `content-encoding: gzip`). `pipe-readable.js` flushes the compressor per chunk. Sending `Cache-Control: no-cache, no-transform` skips compression for the stream entirely. |
| Reverse proxy (Coolify) | **Not verified.** DNS points straight to the VPS (2.24.151.54, no CDN). Responses carry `alt-svc: h3=":443"; ma=2592000`, which both Traefik and Caddy send, so the proxy cannot be identified from outside. By default neither buffers proxied responses, but a Coolify setting or label could. The proxy configuration lives outside the repository. **Gate:** the first deployment of Milestone 1, with its switch off for everyone but an admin, must show events arriving with time gaps through `www.agjenti.app` (curl `-N` timing). Add `X-Accel-Buffering: no` (harmless where it is not understood). |
| Timeouts | Observed max turn 53.6 s; client `AbortSignal.timeout(100000)`; server `maxDuration` 300 s; OpenAI 45 s per call. A 15 s heartbeat covers proxy idle timeouts, which are not known. |
| Native shell | The app's WebView runs the same panel. SSE is requested only by the web panel. If a WebView does not expose `response.body`, the client falls back to the JSON path (feature check, not a user-agent list). |
| Mobile bearer callers | Get JSON unless they ask for the stream. |

## 8. Existing issues to resolve first (inside this scope)

1. **Usage metering drops streamed responses.** `meteredFetch` → `record()` reads usage only when `content-type` includes `application/json`; otherwise it cancels the body and records zeros (`src/lib/ai/usage.ts`, `record`). The budget guard (`guardAiRequests`, used by agent testing) would also see zero usage. A streamed call must take its usage from `response.completed`. **Required before B; A alone does not stream any model call.**
2. **Stop is client-only.** `request.signal` is never read; `stopWaiting` says so. A needs abort wiring that stops only while `effect === false`, and the OpenAI call must receive the signal.
3. **`askModel` bypasses the Model Port.** Streaming should be added once to `src/lib/ai/model.ts` (an optional `onDelta` observer on `structured()`, keeping its parse/validation) and `askModel` moved onto it. Otherwise a second, streaming-only call path grows inside `service.ts`. This is a recommendation, not a blocker. It is a small, bounded move, but it touches the most-used call; it needs its own commit and the characterization tests (`plan-request.characterization.test.ts`).
4. **Tracking duty (AGENTS.md).** The stream is a new capability exit: register `assistant.stream` points (`completed`, `stopped`, `disconnected`, `draft_reset`) in `src/lib/tracking/capabilities.ts` and update `src/lib/agent-report/capabilities.ts`.

## 9. Effort, files, milestones

| Milestone | Content | Effort | Files (estimate) |
|---|---|---|---|
| **M0 · Protocol** | Event types + encoder/decoder (`src/lib/business-assistant/stream-protocol.ts`), tests | 0.5 d | 2 new |
| **M1 · Statuses + real stop (A)** | Route SSE branch (`route.ts`); progress sink + signal in the request store (`tracking/assistant-request.ts`); status from `atStage` (`failure-stage.ts`) and reader kind (`service.ts` `runSearch`); abort while read-only (`service.ts` client options, `persistence.ts` unchanged); `reasoning_tokens` + time-to-first-output as code-only metrics; panel stream reader + status line + Stop (`panel.tsx`, `send-attempt.ts` or a new `stream-client.ts`, CSS via `--ui-*` tokens); tracking + report; admin-only switch; tests | 3–4 d | ~10 changed, 2–3 new |
| **Gate 1** | Deploy, then prove SSE through the production proxy; 7 days of production metrics: stop rate, disconnects, reasoning share | — | — |
| **M2 · Metering for streams** | `usage.ts` reads `response.completed` from a streamed body; budget guard parity tests | 1 d | 2 |
| **M3 · Plain-answer text (B)** | Port `onDelta`; `askModel` on the port; message extractor; incremental citations; `draft_reset`; draft bubble with `rich-prose.tsx`; switch | 3–4 d | ~8 |
| **Gate 2** | Turn B on for one business only if Gate 1 data shows output time ≥ ~30% of a plain answer's wait | — | — |

Total for A+B: about 8–10 working days including tests and the two gates (not counting the gates' calendar time). C would add about 2 weeks and D about 3–4 weeks; neither is recommended.

### Acceptance criteria

- Every status corresponds to a server event that happened (a stage entered, a reader started). There are no timers and no invented stages. Turns with no reads show at most "understanding" → "answering".
- `done` is byte-for-byte today's 200 body; `error` carries today's status code and body. Non-SSE callers see no change (existing route tests pass unchanged).
- No event before `done` contains a ticket, form, calculation descriptor, signed query, preview, choice, reader argument, prompt or reasoning (asserted in tests over the event log).
- Stop while read-only → the OpenAI request is aborted, the turn is stored as `read_failed`, and the retry button appears. Stop after `markPossibleEffect` → the server completes, and the history shows the stored outcome.
- B: streamed draft text == final shown text for plain answers (same citations, same numbering); a `RETRY` produces `draft_reset`; no draft when datasets are offered, `automation` is set or the action is not `clarify`.
- Recorded usage of a streamed call equals the non-streamed recording for the same response fixture.
- Zero additional model calls per turn (`[assistant.planning].modelCalls` unchanged in distribution).

### Stopping conditions

- The proxy buffers SSE and the owner cannot change the Coolify proxy setting → stop after M0. Do not fall back to Realtime broadcast or polling for token text.
- Gate 1 shows reasoning takes most of the time for plain answers → ship A only; drop B.
- `draft_reset` rate above ~5% of streamed answers → keep B off.
- Any need to change the planner prompt, schema order, composition contract or validation to make streaming work → stop and re-scope; this is no longer a transport change.

## 10. Splitting work between Claude CLI and Claude Desktop

Safe after **M0 is committed** (the protocol is the only shared contract):
- **CLI:** backend: route SSE branch, request store sink + abort, `atStage` statuses, metering for streams, the Model Port change, tracking, all server tests.
- **Desktop:** panel stream reader, status line, Stop, draft bubble, CSS. Verified visually in the browser pane against a local dev server with the switch on.

The two tracks touch disjoint files. Gate checks in production and switch changes stay with the owner.

## 11. Risks and dependencies

- Proxy behaviour (unverified; §7) is the one external dependency.
- AsyncLocalStorage across a `ReadableStream`: the work must start inside `meteredRoute`/`withAssistantRequest` scope (start the work promise, then pipe events), or usage attribution and `after()` lose their scope. This is covered by a test that asserts `record_ai_usage` is attributed during a streamed turn.
- Unknown gain of B until reasoning time is measured.
- The legacy `planWithoutConversation` path gets statuses but no real stop: it has no durable turn to mark `read_failed`.

## 12. Heuristics check (AGENTS.md)

Nothing in this design interprets the meaning of the owner's text. Statuses come from code stages and reader kind codes. The message extractor parses the JSON string format. Stop is a button, not a phrase. The touched flow already contains `reportChartQuestion`/`briefingQuestion` routing (model-based) and `linksInText` (URL format), and `panel.tsx:422` extracts pasted links with a URL regex. These are format parsing, not intent detection, and this phase does not change them.
