# Progressive streaming M1: server status stream (implementation record)

2026-12-16 · Branch `feat/assistant-streaming-m1` from `main` **54758296** (= `origin/main`). Local only: not pushed,
not deployed. No paid model call, production write or migration. **Streaming stays off** (`ASSISTANT_STREAM` unset).
Scope and design: `progressive-streaming-m0-rebase-verification.md` §4–5, §8, §11–12; contract `progressive-streaming-m0-contract.md` (§13 amendments).

## 1. What was built

| File | Change |
|---|---|
| `src/lib/business-assistant/stream-status.ts` (new) | `observedTiming(timing, emit)`: the approved decorator of the request's `TurnTiming`. It emits a stage at the start of a mapped phase, and `begun` once when `begin` ends without throwing (D1). `close()` silences it. Measuring is delegated unchanged; a throwing `emit` is ignored. |
| `src/lib/business-assistant/stream-response.ts` (new) | `answerAsStream`: starts the turn synchronously inside the route's request scope. The answer becomes a stream at `begun`. One `settle` writes exactly one terminal event, clears the heartbeat, closes the decorator and calls `ended` once. A client that disconnects only stops the writing. |
| `src/app/api/business-assistant/route.ts` | `errorAnswer` returns `{status, body}`; the JSON path and the `error` event use it. A `streamEligible` branch is added. A streamed answer writes its `[assistant.timing]` line at its terminal event, with an extra `stream` field. `assistant.stream` is recorded. Otherwise the JSON path is unchanged. |
| `src/lib/tracking/capabilities.ts`, registry snapshot | `assistant.stream` added (`completed` = success, `failed` = neutral, `disconnected` = failure). The snapshot diff is only this entry. |
| `src/lib/agent-report/capabilities.ts` | Assistant entry "Hapat e punës gjatë përgjigjes", rated `jo`: the server exists but is off and the panel (M2) does not show it. |
| `.dependency-cruiser-known-violations.json` | The two M0 `reachable-from-app` entries are removed; the route now imports `stream-policy` and `stream-protocol`. |
| Tests | `route.stream.test.ts`: the 16 M1 todos are real tests, plus 3 bookkeeping tests; the 11 M2 todos are unchanged. New `stream-response.test.ts` (10). |

**No edit** to `service.ts`, `request.ts`, `persistence.ts`, `turn-timing.ts`, `model.ts`, `src/lib/ai/**`, prompts,
presentation or the customer path. There is no AsyncLocalStorage, no timer other than the protocol heartbeat, no model text
and no extra model call. D1 and the protocol are unchanged.

### One clarification of the approved design: the response opens at `begun`

The turn starts before the `Response` exists, as approved. The `Response` itself is returned when the decorator emits
`begun`:
- **If the turn ends before `begun`, it answers with today's JSON**, status and body (T-JSON-5). This covers allowance,
  body size, attachments and a refused `begin` such as a stale revision.
- **From `begun` on, it is a stream:** `ready`, `begun`, statuses, then one terminal event.

The ordering in `request.ts` (allowance → switches → briefing_intent → materials → begin) puts no mapped phase before
`begin`, so no status is lost.

Consequence: before `begun`, the client receives nothing, the same as with JSON today. A slow `materials` phase
(attachments) therefore gets no heartbeat. That is not a regression, but it is a limit (§4).

### Status mapping (as implemented)

| Status | Phase(s) |
|---|---|
| `begun` | end of a successful `begin` (once) |
| `chart` | `chart_intent`, `chart` |
| `relation` | `relation` |
| `prior_plan` | `prior_plan` |
| `context` | `context` |
| `model` | `planner_model` |
| `search` | `reader` (no reader kind) |
| `proposal` | `configuration_review`, `configuration_execute` |

No status comes from `allowance`, `switches`, `briefing_intent`, `materials`, `title`, `persist`, `fail` or `billing`.
No `briefing` status (G2).

## 2. Verification

### Deterministic tests

The route tests run the real route, `request.ts` and `persistence.ts` against an in-memory `write_assistant_conversation`.
The planner is mocked and enters its phases through the request's `TurnTiming`.

| Test | Proves |
|---|---|
| T-JSON-1 | With streaming on and no `Accept`, the bytes, status and content type equal streaming off for answered, clarify, error, 409 and recovered turns. Each case is checked to really be that kind of turn. |
| T-JSON-2 | `confirm`, `workflow_test`, `stop` and multipart audio with `Accept: text/event-stream` get identical JSON. |
| T-JSON-3 | No conversation, request id or revision means JSON. |
| T-JSON-4 | `admins`: an owner gets JSON, an admin gets a stream. Unset, empty, unknown or `ON ` with trailing space fail closed. |
| T-JSON-5 | Origin, session, membership, size, allowance and a refused `begin` all get JSON with today's status. There is no planner call and no `assistant.stream` event. |
| T-SSE-1 | `ready` comes first, then `begun`. The headers are correct. `done.result` deep-equals the JSON body, and the stored messages are equal, for plain, clarify, search, configuration and chart-question turns. The exact stage sequences are checked. |
| T-SSE-2 | An error at each of context, chart, relation, prior_plan, model, search, proposal and storage gives an `error` event equal to the JSON status and body, and the same stored outcome. chart and storage fail at their real sites; the others fail inside a phase entered through `TurnTiming`. |
| T-SSE-3 | No pre-terminal event carries a `TERMINAL_ONLY_KEYS` key, or any key other than `protocol`/`stage`. A refusal's contract issues never appear on the wire. |
| T-SSE-4 | After a disconnect mid-turn, the turn finishes and stores its reply. It is charged once. `assistant.stream` records `disconnected`, and the timing line is written once. |
| T-SSE-5 | A sink that throws on every call gives the same result, stored messages and phases. |
| T-SSE-6 | `begun` is emitted once, after the request is stored. A duplicate in progress gives `begun` then 409. A stored request gives `begun` then the recovered body (keys `message, persistence, recovered, saved`). There is one planner call and one charge. A failed `begin` gives JSON 409 and no stream. |
| T-SSE-7 | A duplicate on the stream ends with the same 409 or recovered answer as JSON, without planning. |
| T-SSE-8 | Heartbeats are written every `HEARTBEAT_MS` while the turn runs and stop before the terminal event. No timer is left. |
| T-ALS-1 | The metering scope's business is visible to the turn after the `Response` was returned. |
| T-ALS-2 | The same `after()` registrations as the JSON path. |
| T-CHAR-1 | Through the decorator: the same phases, order and result. `plan-request.characterization` runs unchanged in the suite. |
| Bookkeeping | One timing line at the terminal event: `status` is the terminal's status, `stream` is `completed`/`failed`/`disconnected`, and it covers begin through billing. The JSON line has no `stream` field and is written once. |
| `stream-response.test.ts` | Exactly once for success, error, ended before `begun` (JSON), a failed `begin`, disconnect before the terminal, and disconnect after it. A throwing `ended`, failure mapper or synchronous `run` changes nothing. The turn starts synchronously. Decorator: stage at start, `begun` once on success, silent after `close`, failures rethrown unchanged. |

### Checks on the branch

| Check | Result |
|---|---|
| Full suite | 612 files passed, 20 skipped; **4,867 passed**, 165 skipped, 26 todo (11 M2, 15 pre-existing elsewhere) |
| `tsc --noEmit` | clean |
| `eslint src` | 0 errors; 14 warnings, none in a changed file |
| `depcruise` | only the known worktree artifact (`transcription.ts → openai` through the symlinked `node_modules`) |
| `module-pairs` | known `integrations <-> products`, unchanged from `main` |
| `next build` | passes |

### A1: runtime check, Next 15.5.27 standalone

A minimal standalone app was built from the repository's own `node_modules` (`next build`, `node server.js`). Its route
returns a streamed `Response` before its work is done, as M1 does at `begun`. After that, the work calls `cookies()`
twice, reads its own AsyncLocalStorage scope and registers `after()`. The probe stayed in the session scratchpad; it is
not part of the repository.

| Question | Result |
|---|---|
| `cookies()` after the `Response` was returned | **works**, both early and late in the work |
| AsyncLocalStorage (the metering scope) after return | **kept** (`business` visible) |
| Events arrive incrementally, with no buffering or compression by Next, even with `Accept-Encoding: gzip` | **yes**: chunked, with no `content-encoding`; `ready` and `status` arrive before `done` |
| `after(callback)` registered mid-stream | **runs** after the stream ends |
| `after(promise)` (how `meteredFetch` records usage) registered after a client disconnect | **settles** |
| `after(callback)` first registered after a client disconnect | **does not run** (known Next behaviour). The plan path registers none after `begin`: the mobile notification callback is registered before the turn starts. |
| Work after a disconnect | **continues**; writes are dropped quietly |

**Not done:** the full app against a local database. The local e2e stacks are 182–196 migrations behind (newest 74 of
256), and replaying the chain into a fresh stack was out of scope. The real route's request stores after return are
therefore proven by this runtime probe plus the deterministic tests, not by an end-to-end run.

## 3. Production baseline and rollout

- **Off by default.** With `ASSISTANT_STREAM` unset, no request streams. The `[assistant.timing]` lines, the JSON bodies
  and the metrics are exactly as before (T-JSON-1, bookkeeping test). Deploying this code does not start a new timing
  segment by itself; it does restart the container, so copy the Coolify log before deploying.
- **Streamed lines are separable.** They carry a `stream` field, and their `totalMs` covers the whole turn. Never mix
  them with JSON lines.
- **Gates (unchanged, owner-run):** deploy with streaming off; set `ASSISTANT_STREAM=admins`; B1b with a real long stream
  through Traefik; read `assistant.stream` (`disconnected` share); then M2 (client), and only after that `on`.

## 4. Limits (kept on purpose or out of scope)

- No client: the panel (M2) does not read the stream yet, so an owner sees nothing different even when it is on.
- No Stop, no text streaming, no progressive Generative UI.
- G1 (`handleProposal`, composition), G2 (`loadBriefing`) and G3 (`executeReviewed`) are untimed, so a long proposal
  preparation stays on `model`. There is no `briefing` status and no finalization status.
- Before `begun` no bytes are sent, so a slow attachment phase has no heartbeat (as with JSON today).
- `maxDuration = 300` has no effect on the standalone server. Long turns are bounded by the proxy, and a real
  long-stream test through Traefik is still open (B1b). On a rolling deploy, an open stream ends `interrupted` and
  recovers from the history (B2b, open).
