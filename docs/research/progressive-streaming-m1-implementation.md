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
| `src/lib/tracking/capabilities.ts`, registry snapshot | `assistant.stream` added (`completed` = success, `failed` = neutral, `disconnected` = neutral; see §5). The snapshot diff is only this entry. |
| `src/lib/agent-report/capabilities.ts` | Assistant entry "Hapat e punës gjatë përgjigjes", rated `jo`: the server exists but is off and the panel (M2) does not show it. |
| `.dependency-cruiser-known-violations.json` | The two M0 `reachable-from-app` entries are removed; the route now imports `stream-policy` and `stream-protocol`. |
| Tests | `route.stream.test.ts`: the 16 M1 todos are real tests, plus 3 bookkeeping tests and T-ALS-3; the 11 M2 todos are unchanged. New `stream-response.test.ts` (10) and `stream-lifecycle.test.ts` (2). |
| `e2e/streaming-runtime.mjs`, `package.json` | A1 runtime harness, `yarn e2e:streaming-runtime` (§2). |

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
| T-ALS-2 | The same `after()` registrations as the JSON path, for a completed turn through the mobile app's token-bound client. |
| T-ALS-3 | No `after(callback)` is registered once the request is recorded, for plain, clarify, search, configuration, chart and error turns. A built-in control proves the check catches one registered inside the turn. |
| `stream-lifecycle.test.ts` | Static guard for the mocked planner path: every module in `src/lib` (plus the Assistant route) that imports `after` is on a reviewed list, and configuration plans exclude the operations that schedule callbacks (§4). |
| T-CHAR-1 | Through the decorator: the same phases, order and result. `plan-request.characterization` runs unchanged in the suite. |
| Bookkeeping | One timing line at the terminal event: `status` is the terminal's status, `stream` is `completed`/`failed`/`disconnected`, and it covers begin through billing. The JSON line has no `stream` field and is written once. |
| `stream-response.test.ts` | Exactly once for success, error, ended before `begun` (JSON), a failed `begin`, disconnect before the terminal, and disconnect after it. A throwing `ended`, failure mapper or synchronous `run` changes nothing. The turn starts synchronously. Decorator: stage at start, `begun` once on success, silent after `close`, failures rethrown unchanged. |

### Checks on the branch

| Check | Result |
|---|---|
| Full suite | 613 files passed, 20 skipped; **4,870 passed**, 165 skipped, 26 todo (11 M2, 15 pre-existing elsewhere) |
| `tsc --noEmit` | clean |
| `eslint src e2e/streaming-runtime.mjs` | 0 errors; 13 warnings, none in a changed file |
| `yarn e2e:streaming-runtime` (A1) | 3/3 pass |
| `depcruise` | only the known worktree artifact (`transcription.ts → openai` through the symlinked `node_modules`) |
| `module-pairs` | known `integrations <-> products`, unchanged from `main` |
| `next build` | passes |

### A1: runtime check, Next 15.5.27 standalone

Reproducible: `yarn e2e:streaming-runtime` (`e2e/streaming-runtime.mjs`, `node --test`, about 10 s). It builds a one-route app
with the repository's own `next` (`output: "standalone"`, no app source, no env file, `safeEnv()`), starts
`node server.js` on 127.0.0.1:3127 and stops it afterwards. Output stays in `.e2e-local/streaming-runtime` (ignored). The
route returns a streamed `Response` before its work is done, as M1 does at `begun`. After that, the work calls `cookies()`
twice, reads its own AsyncLocalStorage scope and registers `after()`. The harness asserts every row below, including the
limit: if a Next upgrade changes it, the harness fails and the lifecycle note (§4) must be revisited.

| Question | Result |
|---|---|
| `cookies()` after the `Response` was returned | **works**, both early and late in the work |
| AsyncLocalStorage (the metering scope) after return | **kept** (`business` visible) |
| Events arrive incrementally, with no buffering or compression by Next, even with `Accept-Encoding: gzip` | **yes**: chunked, with no `content-encoding`; `ready` and `status` arrive before `done` |
| `after(callback)` registered mid-stream | **runs** after the stream ends |
| `after(promise)` (how `meteredFetch` records usage) registered after a client disconnect | **settles** |
| `after(callback)` first registered after a client disconnect | **does not run** (known Next behaviour). The plan path registers none after `begin`: the mobile notification callback is registered before the turn starts. |
| Work after a disconnect | **continues**; writes are dropped quietly |

### Full application against a local database: blocked

Attempted: `E2E_INSTANCE=stream-m1-20261216 node e2e/local.mjs up`, a fresh instance from the existing migration and
fixture mechanism. The existing stacks were neither reset nor touched.

**Blocker (precise).** Docker Desktop **29.7.2** does not publish host ports for containers on an `--internal` network.
The e2e design (`e2e/local.mjs`) attaches every Supabase container only to an internal network and reaches it via
127.0.0.1 ports. `supabase start` (CLI 2.121.0) created the containers, then could not connect to `127.0.0.1:55322`
(`ECONNREFUSED`) and stopped them. The existing default stack has the same symptom: `HostConfig.PortBindings` requests
`55322`/`55321`, `NetworkSettings.Ports` is empty, and both ports refuse connections. So **no** e2e suite that needs the
local stack can run on this machine today; this is not specific to M1. Clean-up: the empty network and the instance
folder this attempt created were removed. Nothing else changed.

**Not proven end to end, therefore:** real GoTrue authentication and RLS tenant isolation on the streamed path, and the
real `write_assistant_conversation` RPC under the stream. These are covered only by the deterministic tests (real
route, `request.ts` and `persistence.ts` against an in-memory copy of the RPC's contract) and by the A1 runtime harness.

**Smallest safe alternatives** (each needs the owner's choice, as it changes test infrastructure):
1. Give the e2e stack a non-internal bridge network whose ports bind to 127.0.0.1 only. Egress protection for the app
   stays in `e2e/network-guard.cjs`; the Supabase containers themselves would gain outbound network access. This is
   one change in `e2e/local.mjs`, and it unblocks every local e2e suite.
2. Keep the internal network and run the app and its test client inside it (one Node container on the same network),
   so no host port is needed. This needs a `node` image pulled once, and `supabase start` still has to be made to
   start without its host-port health check, so it is larger than option 1.
3. Skip the local stack: run the same checks once in production as part of gate B1b, with `ASSISTANT_STREAM=admins`,
   one admin account and the Zana test business. The checks are real auth, a streamed plan turn, a reload after a
   closed tab, and one charge. This is already a planned gate, but it is a production test, not a local one.

### Option 1 attempt (2026-12-16): stopped, the requirements cannot be met safely

The owner approved option 1 on the condition that every published port binds only to 127.0.0.1. Findings, from minimal
reproductions with `redis:latest` and resources labelled `m1probe` (all removed afterwards):

| Test (Docker Desktop 29.7.2) | Result |
|---|---|
| `-p 127.0.0.1:P:6379` on an `--internal` network; port free, container answering `PONG` inside | requested binding kept, **`NetworkSettings.Ports` empty, no host listener**: the root cause. Not a port conflict, not Supabase, not readiness, not a firewall (the same container on a bridge is reachable). |
| The same on an ordinary bridge with `host_binding_ipv4=127.0.0.1` | published on 127.0.0.1, reachable |
| `-p P:6379` (no address) on a bridge with `host_binding_ipv4=127.0.0.1` | **published on `0.0.0.0` and `::`**, and it answered on the Mac's LAN address. Docker Desktop 29 ignores the network's default bind address. |
| Bridge with `enable_ip_masquerade=false` | ports still published, but **egress still open** (1.1.1.1:443, 8.8.8.8:53). Docker Desktop cannot turn off a network's egress. |

Supabase CLI 2.121.0 always publishes service ports as `hostPort:containerPort`, with no address (its `UKr` formatter),
and has no setting for one. On an ordinary bridge, therefore, the database (55322), the API gateway (55321) and the mail
catcher (55324) are published on **all interfaces**.

**What happened in the attempt.** The fresh instance `stream-m1-20261216` was started on a bridge network with the
127.0.0.1 option. The existing `verifyContainers` loopback check failed (`Non-loopback port`), and `up` stopped before
any migration ran. The three containers were reachable on all interfaces for about 26–42 s (db 16:44:21–16:45:03 UTC).
In that time the database was empty and protected only by the CLI's default local keys. Its containers, volumes,
network and folder were then removed. The `e2e/local.mjs` change was reverted, so nothing was committed. The existing
stacks (12 containers) and their databases were not touched.

**Outbound audit (holds for any variant).** Migrations create neither `pg_net` nor `pg_cron`, and make no HTTP calls.
The production schedules live in `supabase/operations/*.sql`, are applied by hand, and refuse to install without the
production Vault secrets. Local mail goes to the local catcher, and no external auth provider is configured. The app's
outbound guard (`e2e/network-guard.cjs`), `safeEnv()` and `localKeys()` (which accepts only `http://127.0.0.1:55321`)
are unaffected.

**Is option 2 necessary?** Option 2 as written is not enough on its own: `supabase start` reaches the database through
its host port, so it fails on an internal network before any in-network app could run. Every safe route needs one of
these:
- **A. A docker shim scoped to the e2e process.** `e2e/local.mjs` would put a `docker` wrapper first on `PATH`, only for
  its own `supabase` calls, rewriting `-p H:C` to `-p 127.0.0.1:H:C`. Combined with an ordinary bridge, every port is
  loopback only. The existing loopback check stays fail-closed. Containers gain egress (documented above). There is no
  host change, but it intercepts a third-party tool and has to be rechecked when the CLI is upgraded.
- **B. Docker Desktop's daemon default bind address** (`"ip": "127.0.0.1"`). This is a host-level change that affects
  every Docker project on the machine, so it is excluded by the instruction.
- **C. A Supabase CLI version that can bind to an address**, if one exists. Not verified.
- **D. Gate B1b in production** (alternative 3 above).

## 3. Production baseline and rollout

- **Off by default.** With `ASSISTANT_STREAM` unset, no request streams. The `[assistant.timing]` lines, the JSON bodies
  and the metrics are exactly as before (T-JSON-1, bookkeeping test). Deploying this code does not start a new timing
  segment by itself; it does restart the container, so copy the Coolify log before deploying.
- **Streamed lines are separable.** They carry a `stream` field, and their `totalMs` covers the whole turn. Never mix
  them with JSON lines.
- **Gates (unchanged, owner-run):** deploy with streaming off; set `ASSISTANT_STREAM=admins`; B1b with a real long stream
  through Traefik; read `assistant.stream` (`disconnected` share); then M2 (client), and only after that `on`.

## 4. Lifecycle boundaries (review, 2026-12-16)

- **`after(callback)` after a disconnect never runs.** This cannot affect a plan turn today. The only callback the plan
  route registers is the mobile notification, and it is registered before the turn starts. A plan turn writes after
  `begin` only through configuration plans (`service.ts:730,753` → `executeConfigurationPlan` → `executeOperation`).
  `configurationOperations` excludes the three operations whose executors register callbacks: `knowledge.answer_request`,
  `conversations.learn` and `sources.refresh`. `executeTicketOnce` and `executeReviewed` run on `confirm`, which is
  never streamed. The other `after()` sites (`knowledge/commands`, `knowledge/request-actions`, `source-refresh`,
  `onboarding-sources`) belong to the Knowledge UI, onboarding or their own routes. Usage recording uses
  `after(promise)`, which is safe.
- **Detection of a future change:** T-ALS-3 covers the route, `request.ts` and `persistence.ts`, with a control.
  `stream-lifecycle.test.ts` fails when any new module in `src/lib` imports `after`, or when a configuration plan
  admits one of the three operations. The runtime harness fails if Next changes the behaviour.
- **What the guard does not prove:** a reviewed module could add a new callback inside a function a plan turn already
  reaches. The list's notes say which functions were checked, so that is a review point for any change to these
  modules.

## 5. Tracking semantics: `assistant.stream`

- `completed` (success): the terminal event was written to an open stream.
- `failed` (neutral): the terminal event was an `error`, delivered with JSON parity. The turn's failure is judged by its
  own records (the stored `fail`, the request's capabilities), not by the stream.
- `disconnected` (**changed to neutral** in this review; it was failure): the terminal event could not be delivered. The
  server cannot tell an owner who closed the panel from a proxy cut, and the tracking file defines "the customer closed
  the request" as neutral. Counting it as a failure would have shown ordinary navigation as Assistant failures on the
  Health page. `reason: status_<n>` still carries the turn's own status, so a failed turn whose client left is
  `disconnected` + `status_500`, never a success. For B1b, read the `disconnected` share by point, not the failure rate.
- The turn itself is not affected by the stream's outcome: it finishes, is stored and is charged once (T-SSE-4).

## 6. Verdict for local integration: CONDITIONAL GO

**GO for merging `feat/assistant-streaming-m1` into local `main`**, with streaming off. This is not a deployment.
- With the switch off, the code path is the JSON path. Its bytes, statuses, timing lines and metrics are unchanged (T-JSON-1,
  bookkeeping). The streamed path is reachable only with `ASSISTANT_STREAM=admins|on`, `mode: "plan"` and an SSE `Accept`.
- The deterministic suite covers every listed behaviour except real auth, RLS and the real RPC. The A1 runtime
  assumptions are now reproducible.

**Condition:** before `ASSISTANT_STREAM` is set to anything other than off in any environment, the end-to-end gap must
close: A (e2e-scoped docker shim, then the local full-app run) or D (production gate B1b). Option 1 as approved could not
be done safely on Docker Desktop 29 (§2).

**Update (owner, 2026-12-16):** the local E2E fix is deferred as its own task (`e2e-local-stack-docker29.md`). The
condition is now closed by **Gate 2** in production (`progressive-streaming-phase1-checkpoint.md` §4); until then the
full-application database check remains open.

### Remaining production-only checks (owner-run)
- B1b: a real streamed turn longer than 60 s through Traefik (`gzip-sse` excludes `text/event-stream`; no custom
  timeouts). Confirm events arrive incrementally and the heartbeat keeps the connection open.
- B2b: a rolling deploy during an open stream ends `interrupted` and recovers from the history.
- Real auth, RLS and RPC on the streamed path (if alternative 1 or 2 is not chosen).
- `assistant.stream` events and the `stream` field in the `[assistant.timing]` lines appear in production logs.
  Streamed lines are kept apart from the JSON baseline.

### Proposed M2 scope (not implemented)
- The panel's Assistant client sends `Accept: text/event-stream` for plan turns. It reads with `createStreamDecoder`,
  shows the status labels, and applies `done.result` through the same code that applies the JSON body today.
- `error` goes through today's error handling. A stream that ends with no terminal event (`interrupted`) recovers by
  re-reading the conversation, as today's reload does. A JSON response (anything before `begun`) is handled unchanged.
- The 11 M2 todos in `route.stream.test.ts` (Stop, ISO) stay out unless the owner adds server-side Stop to M2.
- No text streaming and no progressive Generative UI.

## 7. Limits (kept on purpose or out of scope)

- No client: the panel (M2) does not read the stream yet, so an owner sees nothing different even when it is on.
- No Stop, no text streaming, no progressive Generative UI.
- G1 (`handleProposal`, composition), G2 (`loadBriefing`) and G3 (`executeReviewed`) are untimed, so a long proposal
  preparation stays on `model`. There is no `briefing` status and no finalization status.
- Before `begun` no bytes are sent, so a slow attachment phase has no heartbeat (as with JSON today).
- `maxDuration = 300` has no effect on the standalone server. Long turns are bounded by the proxy, and a real
  long-stream test through Traefik is still open (B1b). On a rolling deploy, an open stream ends `interrupted` and
  recovers from the history (B2b, open).
