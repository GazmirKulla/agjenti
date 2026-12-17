# Progressive streaming: Phase 1 checkpoint

Updated 2026-12-16, 18:00 UTC. **`main` = `origin/main` = `f465f404`, deployed** (Coolify, webhook, Success,
live at 17:49:12 UTC). It contains M1, the narrative branch, M2 and two product commits from `origin`. **`ASSISTANT_STREAM=admins`**
since 17:51 UTC (runtime only, applied by a restart). The production results are in §8. Sources of truth:
- `progressive-streaming-m0-contract.md`: the frozen protocol v1 and its §13 amendments (decorator, D1);
- `progressive-streaming-m0-rebase-verification.md`: status mapping §5, M1 scope §8, assumptions §11, label rules §12;
- `progressive-streaming-m1-implementation.md`: what M1 is, its evidence, lifecycle §4, tracking §5, verdict §6.

> **Update 2026-12-17.** The deployment workstream reports that production now runs **`ASSISTANT_STREAM=on`**: status
> streaming reaches every owner, not only platform admins. This document was not re-verified against Coolify by the
> research that records this note. Gate 3 results (real panel turns) are still not recorded here. See
> `full-progressive-response-rendering-feasibility.md`, addendum §A6.

> **Update 2026-12-17, 01:30 UTC.** Production runs `c70e8be2`, which adds Progressive Verified Data Stage 1.
> `ASSISTANT_STREAM_DATA=admins` since 01:18:50 UTC. The status-streaming switch was not changed. Smoke test and open
> items: `progressive-verified-data-stage1-production-validation.md`.

## 1. State

| Milestone | State |
|---|---|
| Phase 0 (billing, timing) | in production since 2026-12-16 10:48 UTC |
| M0 (protocol, policy, baselines) | in `main`, deployed; adds no runtime path |
| M1 (server status stream) | **in production** (`f465f404`), on for platform admins; Gate 2 partly passed (§8) |
| M2 (client) | **in production** (`6344a2da` in `f465f404`), on for platform admins; not yet seen in a real turn (§8) |
| Stop, text streaming, progressive Generative UI | not approved |
| Local E2E stack | **deferred** as its own task: `e2e-local-stack-docker29.md` |

## 2. M1 integration readiness (final review, 2026-12-16)

Checked against the approved design (decorator of `session.timing`, D1, response opened at `begun`, one terminal event):

| Claim | Evidence |
|---|---|
| Off by default | `streamRollout` fails closed: unset, empty, unknown or `ON ` means off (T-JSON-4). The branch runs only for `mode: "plan"` with conversation, request id, revision and an SSE `Accept` (T-JSON-2/3). |
| JSON unchanged | Only refactor: `errorResponse` → `errorAnswer` + `json`, with the same key order and statuses. Byte equality of body, status and content type with streaming on but not requested, for answered, clarify, error, 409 and recovered (T-JSON-1). The JSON timing line has no `stream` field and is written once. |
| Billing, persistence, recovery, confirmation | `service.ts`, `request.ts`, `persistence.ts`, billing, prompts and `src/lib/ai/**` are **not changed** (empty diff from `54758296`). One charge per request after a disconnect (T-SSE-4) and on duplicates (T-SSE-6/7). `confirm`, `workflow_test`, `stop` and audio always get JSON (T-JSON-2). |
| Customer Agent, shared AI | No file under `src/lib/conversations`, `src/lib/orchestration` or `src/lib/ai` changed. Only this request's `access` carries the decorator. |
| Disconnect is not cancel | No code in the turn reads `request.signal`. `cancel()` only stops writing, and the turn finishes and is stored (T-SSE-4, A1 harness). No `after(callback)` is registered after `begin` (T-ALS-3 with a control, `stream-lifecycle.test.ts`). |
| Exactly once | One terminal event, one timing line, no timer left, `ended` once (`stream-response.test.ts`, T-SSE-8, bookkeeping tests). `recordCapabilityEvents` catches its own errors. |
| Checks (`acee9782`; later commits are docs only) | full suite 4,870 passed; `tsc` clean; eslint 0 errors; `next build` passes; `yarn e2e:streaming-runtime` 3/3 |

**No open defect blocks integration with streaming off.** Kept as a condition (report §6): the full-application database
check (real login, RLS, the real `write_assistant_conversation` and `consume_assistant_reply`) is **not** proven by the
deterministic tests or by the standalone probe. It must pass Gate 2 (§4) before any switch-on.

**Integration (on approval).** `main` is still `54758296`, the M1 base, so the merge is a fast-forward:
`git -C <main checkout> merge --ff-only feat/assistant-streaming-m1`. Then the full suite and the build. No push.

### Overlap with the parallel Claude CLI work

`fix/assistant-narrative-persistence` (`faaec1d0`: P1.1 narrative persistence, S1–S3 analytical completeness; based on
`54758296`; not changed here) shares one file with M1: `src/lib/agent-report/capabilities.ts`. They are different lines
and Git merges them automatically. A trial merge in a throwaway worktree (since removed) passed `tsc` and 107 affected
test files / 1,093 tests (route, `business-assistant`, tracking, registry, agent-report). Semantically, it changes
`service.ts`, `format-reply.ts`, `blocks.ts`, `presentation/text.ts` and the characterization snapshot. M1 only relays the
same answer body, so the `done.result` / JSON parity holds by construction. Order: either branch can go first, and the
second is then no longer a fast-forward but merges without conflict. Re-run the streaming files after the second. M2
touches `panel.tsx`, which that branch does not touch.

## 3. Production baseline and logs

- `[assistant.timing]` lines live only in container stdout and are lost at every redeploy. **Before each deploy or env
  change**, the owner saves them: Coolify → the app → Logs, then copy or download the full range, or on the server
  `docker logs <container> 2>&1 | grep '\[assistant.timing\]' > timing-YYYYMMDD-HHMM.log`. Keep the file next to the
  deploy time. `capability_events` keeps the tracked exits across deploys.
- Segments: the current one starts at the `54758296` deploy. Deploying M1 with streaming off changes no line, but it
  restarts the container, so save first. Setting `ASSISTANT_STREAM` also restarts. Streamed lines carry `stream`, and
  their `totalMs` covers the whole turn: never mix them with JSON lines.

## 4. Remaining gates (each a separate approval)

| Gate | What | Where |
|---|---|---|
| 1 | Merge M1 into local `main` (streaming off), full suite + build | **done locally** (`efda4c50`, with the narrative branch) |
| 2 | **Admin-only production verification** (below); closes the end-to-end condition and B1b | **partly passed** (§8): every check without a model call passed; the real-turn checks are open |
| 3 | M2 reviewed and merged; a real panel turn as an admin | M2 deployed; **open**, needs real turns (§8) |
| 4 | Owners (`on`) | after Gate 3 and a week of `assistant.stream` data |
| — | Local E2E stack | deferred task, not a gate |

**Gate 2 (smallest controlled check).** Preconditions: Gate 1 done and the owner has pushed with streaming off. Save the
logs (§3) before the deploy and before each env change. One platform-admin account, a **new conversation** in the test
business (Zana Store), about 6 paid turns, a 15-minute window, and rollback by unsetting the variable.
1. Off check: one panel turn. The answer is the same as today, and the timing line has no `stream` field.
2. Set `ASSISTANT_STREAM=admins` in Coolify and restart. From the browser console on `agjenti.app` (the panel still sends
   JSON until M2), POST `/api/business-assistant?slug=…` with `Accept: text/event-stream` and a plan body
   (conversationId, new requestId, revision).
   - **Real login and RLS:** the cookie session works. The same body with another business's conversation id, or a slug
     the admin cannot open, ends with today's JSON error, with no stream.
   - **Framing through Traefik:** the response is `text/event-stream` with no `content-encoding`. In the Network panel's
     EventStream/Timing view, `ready`, `begun` and the statuses arrive spaced. On a turn longer than 15 s a heartbeat
     appears; one turn that reads data (search) should run more than 60 s if possible. The stream ends with `done`, equal
     to what the history shows after a reload.
   - **Durable begin:** a read-only SQL query shows the user message stored with that `request_id` while the turn is
     still running.
   - **Disconnect:** abort the fetch after `begun`. Reloading the conversation shows the answer. Its
     `assistant_messages.billing` marks one charge, and `business_usage` rose by one. `assistant.stream` shows
     `disconnected` (neutral).
   - **Duplicate:** send the same body twice at once. The second gets `begun`, then 409 (or `recovered` after the first
     finishes). One charge.
   - **Owner account (if one is available):** gets JSON.
   - **Diagnostics:** no event other than `done`/`error` carries anything except `protocol`/`stage`. The timing line is
     written once per streamed turn, with `stream`.
3. Unset the variable (rollback) unless Gate 3 follows directly. Record the results in the M1 report.

What Gate 2 needs from the owner: approval to deploy, to change the env twice, about 6 paid turns, and production writes
limited to the new test conversation and its charges. Nothing in Gate 2 is automated.

## 5. M2: client-side integration

### Result (2026-12-16, `feat/assistant-streaming-m2`, based on local `main` `efda4c50`)

**What changed (as planned, no server, protocol, tracking or migration change):**
- `stream-reader.ts` is new and pure:
  - `postAnswer` makes the one POST and adds `Accept: text/event-stream, application/json` only when asked;
  - `readAnswer` reads with `createStreamDecoder` and hands only step codes to the indicator;
  - `settle` turns `done`/`error` into today's `{ok, body}`, and an `interrupted`/`incompatible` stream into an
    Error with the history-recovery text;
  - `canStream` is a feature check;
  - `progressLabel` maps codes to labels.
- `panel.tsx`:
  - `request()` asks for a stream only for `mode: "plan"` with a JSON body in a browser that can read one. Confirm,
    forms, audio and every other caller send no stream `Accept`.
  - After `settle`, the code is today's, line for line: `archive.accept`, publication and outcome errors, live actions,
    `setResult`, blocks and Generative UI.
  - An interruption takes today's error branch: its text, a re-read of the thread, and `sendAttempt` kept, so a
    manual resend reuses the request id and is recovered.
  - The existing `.chat-typing` element (`role="status"`) shows the latest step's label next to the dots. The label
    is reset on a new request, on finish and on `stopWaiting`, and a stopped request can no longer update it.
- `globals.css`: one rule, `.chat-typing-step`, using `--ui-text-sm` and `--ink-muted`.
- `messages.ts`: the six English labels.

**Briefing:** the `briefing` stage, also emitted, shares the "reading" label.

**Acceptance:**

| Criterion | Result |
|---|---|
| C-1…C-10 | real tests in `stream-client.test.ts`, 11 passed. They use the real wire encoder; only fetch is a stand-in, so every test counts the POSTs: always one. They cover JSON parity (200/409/403); `done` with the full body, including split chunks and multi-byte characters; `error` with publication and outcome; labels from codes only; the `Accept` header only for plan with a JSON body; feature off without `ReadableStream`; cut after and before `begun`; protocol v2; fetch failure; abort. C-11…C-15 (Stop) stay todo. |
| Streaming off | The route never streams without the switch, and every JSON answer goes through `readAnswer`'s JSON branch, which is `response.json()` as before. |
| Existing panel tests | `send-attempt`, `resume`, `presentation`, `history-drawer`, `request-context` pass unchanged |
| Full suite | 618 files, **4,917 passed** (+11), 165 skipped, 16 todo |
| `tsc`, eslint, depcruise, build | clean; 0 errors, the same 17 warnings; no new violation; passes |
| Visual | The indicator was rendered alone, with the real CSS rules and tokens, at desktop and 375 px. The label is readable and nothing overflows: the longest, English one is 325 px at 375 px. The bubble grows once, by 11 px (26 → 37 px), when the first step arrives at the start of the response. After that the height is constant. **The whole panel was not run locally** (needs the database; the local E2E stack is deferred). |
| Gate 3 | not run (production, separate approval) |

**Not done (out of scope):** Stop, streamed answer text, progressive Generative UI, protocol v2. The capability report
line stays "jo" until Gate 3.

### Plan (as approved)

**Goal.** The panel's plan turns use the stream: they show the turn's real steps in the existing waiting indicator,
then handle the answer exactly as today. There is no new chat architecture, no fake progress and no delays.

**Design.**
- **One reader, `stream-reader.ts` (new, pure, in `src/components/business-assistant/`).** `readAnswer(response,
  onStatus)` returns one of these:
  - `{ kind: "json", status, data }` for any non-SSE response, which is today's path;
  - `{ kind: "done", data }` and `{ kind: "error", status, data }`, carrying the terminal's body unchanged;
  - `{ kind: "interrupted", begun }`;
  - `{ kind: "incompatible" }`.

  It uses `createStreamDecoder` from `stream-protocol.ts`, which has no imports and so can run in the browser.
  `onStatus` receives only the latest stage code and never any server text.
- **`panel.tsx` `request()`.** Only for `mode: "plan"` with JSON bodies (not audio or forms), and only when
  `response.body?.getReader` exists (a feature check), it adds `Accept: text/event-stream, application/json`.
  - After `readAnswer`, `done` and `json` take the **existing** code path unchanged: `archive.accept`, publication and
    `outcome` errors, `setResult`, live actions, blocks and Generative UI rendering.
  - `error` goes through the same branch as a non-ok JSON response.
  - The other callers (`lab.tsx`, `home-ask.tsx`, attention, actions, mobile Bearer clients) are untouched and keep JSON.
- **Waiting indicator.** The existing `busy === "plan"` `.chat-typing` element (`role="status"`) shows the label of the
  latest stage as visible text, keeping the dots. Its `aria-label` becomes that label. A label changes only on a new
  stage, and there are no timers. The labels follow §12 of the verification report:
  - `ready` → "Po punoj…"
  - `begun` → "Kërkesa u regjistrua"
  - `context`, `relation`, `prior_plan`, `chart` → "Po lexoj biznesin dhe bisedën"
  - `model` → "Po përgatis përgjigjen"
  - `search` → "Po lexoj të dhënat"
  - `proposal` → "Po përgatis ndryshimin"
  - The English copies go in `src/lib/dashboard/language/messages.ts` and are applied with the existing translator.
  - The labels are UI text only, never interpreted.
- **Recovery (never an automatic resend).**
  - `interrupted` after `begun`: "Përgjigjja do të shfaqet te historiku", then re-read the thread
    (`archive.selectThread`); `sendAttempt` is kept, so a manual resend reuses the request id and is recovered, not run
    twice.
  - `interrupted` before `begun`: today's error path, with the text and `sendAttempt` kept.
  - `incompatible`: stop reading and re-read the thread.
  - The existing `pending_request` notice and `stopWaiting()` are unchanged. Unmounting aborts the connection only.
- **History and realtime.** `archive.inFlight` stays true until the terminal event, as it does today until the JSON
  arrives, so the realtime sync cannot overwrite the thread mid-stream. `done.result.persistence` then goes through
  `archive.accept` as today.
- **Duplicates.** A 409 after `begun` arrives as an `error` event and is shown exactly like today's JSON 409. A recovered
  answer arrives as `done`, with `recovered: true`.
- **Timeout.** The existing `AbortSignal.timeout(100000)` is kept for parity. When it fires after `begun`, it now takes
  the history-recovery path instead of a bare error. This improves the client only; the server behaves the same.
- **Mobile and desktop.** The same panel serves both. The native app (Bearer) does not send `Accept: text/event-stream`
  and keeps JSON.

**Out of scope:** Stop (C-11…C-15 stay `todo`), streamed answer text, progressive Generative UI, new statuses,
protocol v2 and the timing gaps G1–G3 (§7).

**Expected file changes.**
- New: `src/components/business-assistant/stream-reader.ts`.
- Changed:
  - `src/components/business-assistant/panel.tsx`: `request()`, the waiting indicator and the recovery branch;
  - `src/components/business-assistant/stream-client.test.ts`: C-1…C-10 become real tests;
  - `src/lib/dashboard/language/messages.ts`: English labels;
  - possibly one existing rule in the chat CSS for the visible label, using `--ui-*` tokens only;
  - `src/lib/agent-report/capabilities.ts`: the line stays "jo" until Gate 3.
- No server, protocol, tracking or migration change.

**Regression and acceptance criteria.**
- C-1…C-10 pass:
  - a JSON response is handled byte for byte as today;
  - `done` is handled like today's 200 body, including persistence, blocks, Generative UI, live actions and briefing;
  - `error` is handled like today's non-ok body, including `publication` and `outcome`;
  - only the latest label is shown, and no server text before `done`;
  - the feature check works;
  - both kinds of `interrupted` and `incompatible` re-read the thread without a second POST;
  - unmounting never sends Stop.
- With `ASSISTANT_STREAM` off, the panel's requests and UI are unchanged (no SSE response is possible).
- The full suite, `tsc`, eslint and `next build` pass, and the existing panel tests (`send-attempt`, `resume`,
  `presentation`, `history-drawer`, `request-context`) pass unchanged.
- **Visual check** on desktop and mobile widths: the label is readable, takes no extra layout space, and screen readers
  announce label changes (`role="status"`, polite).
- **Gate 3:** as an admin in production, a real panel turn shows real steps and then the same answer as the history after
  a reload.

## 6. Mechanisms to reuse

- `turn-timing.ts` and `access.session.timing`: the only status source.
- `request.ts` (request id, recovered resend, `counted()`), `persistence.ts` (`persistedTurn`).
- `stream-protocol.ts` (writer, decoder, `STATUS_STAGES`), `stream-policy.ts`, `stream-response.ts`, `stream-status.ts`.
- Panel: `request()`, `sendAttempt`, `archive` (`accept`, `inFlight`, `selectThread`), `stopWaiting`, the
  `pending_request` notice, `.chat-typing`, `useDashboardTranslator`.
- Hard limits: no AsyncLocalStorage carrier; no change to `src/lib/ai/**`; `confirm` never streams; no `after(callback)`
  after `begin` (guarded).

## 7. Parallel reliability workstream

It owns `model.ts`, `service.ts`, planner validation and repair, telemetry, timing instrumentation, presentation and
persistence. Streaming edits none of them. The G1 (`handleProposal`), G2 (`loadBriefing`) and G3 (`executeReviewed`)
timing gaps close only there, as new `timed()` phases, which the decorator then picks up. Any deploy that changes planner
input, repair or validation starts a new timing segment.

## 8. Production rollout (2026-12-16)

**Integration.**
- Backup branch: `backup/main-pre-rollout-2026-12-16` → `477f97af`.
- `main` was fast-forwarded to M2 (`6344a2da`). Then `origin/main` (`263191d3`, `93eaf56b`: products, disjoint files,
  no migration) was merged with `--no-ff` → **`f465f404`**.
- Checks on `f465f404`:
  - full suite 4,922 passed;
  - streaming files 208 passed;
  - `e2e:streaming-runtime` 3/3;
  - `tsc` clean; eslint 0 errors; depcruise no new violation; `next build` passes;
  - `module-pairs`: known baseline failure.
- The first build failed on a stale `.next/cache` in the main checkout (webpack `WasmHash`). The cache was set aside as
  `.next/cache.aside-20261216-rollout` and the next build passed.

**Deploy.**
- The container logs before the deploy held only the segment since the `93eaf56b` deploy, because earlier lines were lost
  at that restart. Its 4 `[assistant.timing]` lines are saved in
  `/Users/miqail/repos/agjenti-untracked-backup-20261216/timing-20261216-pre-rollout.log`.
- Push without force: 17:35:56 UTC. Coolify deploy: Success after 13m02s, live at 17:49:12 UTC. Checked by the new
  `.chat-typing-step` rule in the public CSS, the home page returning 200, and an unauthenticated stream request
  answered with JSON 403.
- `ASSISTANT_STREAM=admins` was added as runtime only ("not available during build"), then a Coolify restart: no build,
  Success in 19 s. No assistant turn ran between the deploy and the restart, so no log line was lost.

**Measurement boundaries.**
- **17:49:12 UTC** (the `f465f404` deploy): a new `[assistant.timing]` / cached-prefix segment, because the static
  prompt grew by +1,277. From the same moment `assistant.presentation` may carry `message_kept:N`,
  `narrative_too_long` and `replaced:M:P`.
- **17:51 UTC** (restart with `admins`): streamed lines carry `stream`. Compare them only with each other, never with
  JSON lines.

**Gate 2 results (no model call).** The method replays a recorded request: the platform admin's own answered request
`b7f99f06`, with its stored content and context. Its fingerprint was checked offline against the stored hash before
sending. It exercises real login, RLS, the real `write_assistant_conversation` and Traefik. The function only finds
the duplicate, so nothing is written.

| Check | Result |
|---|---|
| JSON fallback | Without a stream `Accept`: 200 `application/json` with today's recovered body. Unauthenticated: 403 JSON. |
| SSE through Traefik | `text/event-stream`, **no `content-encoding`**, `cache-control: no-cache, no-transform`, `x-agjenti-stream: 1`. Events: `ready`, `begun` (98 bytes, in their own chunk before the rest), then `done` with exactly the JSON body. |
| Real login and tenant isolation | Another user's conversation in the same business: 404 JSON, no stream, its conversation unchanged (22 messages, revision 22). Unknown conversation: 404 JSON. Unknown business: 403 JSON. |
| Duplicate prevention | Two identical requests at once: both `begun`, then the recovered answer. No message added (48 before and after). |
| Billing | `business_usage.used` 359 before and after 6 replays. The timing lines show `billing` ran and `modelPhases.started: 0`, so no model call. |
| Tracking and logs | 4 `assistant.stream completed` events (one per streamed request). Timing lines carry `"stream":"completed"`, written once each. |
| Durable record | Shown indirectly: `begun` is sent only after the stored request was found. A new turn's record while it runs is not shown. |

**Not verified (needs a real turn, which means a paid model call; not authorized):**
- real statuses in the panel during a turn (`context`, `model`, `search`);
- spaced delivery and heartbeats over a turn longer than 15 s;
- the user message stored while a new turn runs;
- disconnect after `begun` of a new turn, then history recovery;
- exactly one charge for a new streamed turn;
- answer and Generative UI rendering in the panel after `done`;
- the panel's layout during a real turn on desktop and mobile (only the isolated indicator was checked, §5);
- confirmation operations (confirm never streams; covered by tests);
- the Customer Agent, which had no traffic after the deploy at the time of the check.

**Decision.** Global activation (`on`) was **not** done. The mandatory real-turn checks need a paid model call. The
switch stays `admins`.

**Next step.** The owner, as a platform admin, sends a few ordinary panel turns, including one that reads data and one
long one. Then check:
- the steps showed in the panel;
- the answer equals the history after a reload;
- one `assistant.stream completed` per turn;
- one charge per turn;
- one disconnect test: close the tab after "Kërkesa u regjistrua", reopen, and the answer is in the history.

Then set `on` (Gate 4).

**Rollback.** In Coolify → agjenti → Environment Variables, set `ASSISTANT_STREAM` to `off`, or delete it, then use
**Restart** (no build, about 20 s). Every request then gets JSON exactly as before M1. The client needs no change:
without a stream response it takes the JSON path. Rolling back the code is `git revert` of the merges, which is not
needed for a switch-off.
