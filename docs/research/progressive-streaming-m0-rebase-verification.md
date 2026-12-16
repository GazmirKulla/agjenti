# Progressive streaming: M0 rebase verification and Phase 1 status contract

Date 2026-12-16 · Branch `feat/assistant-streaming-m0` · Local only: no push, no merge, no deploy, no migration, no paid
model call. Production was read with `select`s only.

## 1. Repository state

| Item | Value |
|---|---|
| `main` HEAD = `origin/main` HEAD | `0dcbc71c` (feat(stock)…), includes P0 merge `2e10f83d` and billing merge `ef0a3175` |
| M0 before | `67a42aab`, based on `abd121f8`, **95** commits behind `main` (the checkpoint said 92) |
| Backup | local branch `backup/assistant-streaming-m0-67a42aab` → `67a42aab` |
| M0 after rebase | `5787b0c5` on `0dcbc71c` (M0 commit); this report and the checkpoint are committed on top |
| Worktree | `.claude/worktrees/stream-m0` (isolated; `node_modules` is a symlink to the main checkout) |
| Uncommitted in the main checkout | owner/other files, left untouched: `.claude/`, `.idea/`, two Barriera HTML reports, `business-assistant-information-coverage-audit.md`, `progressive-streaming-phase1-checkpoint.md`, and two **older** untracked copies of `progressive-streaming-feasibility.md` / `-platform-impact.md` (the M0 commit holds the newer versions; delete the untracked copies before M0 is ever merged, or git will refuse the checkout) |

## 2. Rebase and conflicts

- **Textual conflicts: none.** M0 adds 14 new files and appends two entries to `.dependency-cruiser-known-violations.json`;
  the 95 commits on `main` touch none of the M0 files.
- **Semantic review** (M0 claims re-checked against `main`):

| M0 assumption | On `main` now | Effect |
|---|---|---|
| 7 `new AsyncLocalStorage` stores | Still exactly the same 7 | Boundary test passes unchanged |
| `handleProposal` marks the effect first, no `await` before it (contract §4.4 cites `service.ts:926`) | Same invariant, now `service.ts:934` | Line reference drift only |
| The reply is charged by `consumeAssistantMessage` after `run` (contract §4.5) | Charged by `counted()` → `consume_assistant_reply(business, conversation, request)` (idempotent per request), falling back to `consume_assistant_message` outside a conversation; a recovered resend charges nothing new | Stronger than M0 assumed; a streamed recovered resend cannot double-charge |
| `persistedTurn` duplicate → 409 / recovered without running | Unchanged; `begin` is now inside `timed(access, "begin")` | Baseline test passes unchanged |
| Allowance refused before the turn | Unchanged, plus a resend that only recovers a stored reply is allowed when messages ran out (`recoversStoredReply`) | T-JSON-5 still holds; recovery path is JSON-or-stream-neutral |
| `Access.session` = `{slug, request}` | `{slug, request, timing?}` (Phase 0) | Reused for statuses (§4); no `turn` field needed in Phase 1 |
| Fulfillment revision checked in the save's lock (`1ae55ed0`) | New on `main`, inside `executeTicket`/operations | Not on the streamed path (`confirm` never streams) |
| Protocol is SSE framing (`text/event-stream`) | Unchanged in M0 | The checkpoint's "NDJSON" wording was wrong; corrected |

No characterization snapshot was regenerated. No M0 file was edited by the rebase.

## 3. Test results (worktree, rebased)

| Check | Result |
|---|---|
| The 7 M0 files (`stream-protocol`, `stream-policy`, `streaming-baseline`, `streaming-boundaries`, `streaming-metering.baseline`, `route.stream`, `stream-client`) | **5 passed, 2 skipped (todo only); 38 passed, 42 todo** — identical to M0 |
| Full `vitest run` | **608 files passed, 21 skipped; 4810 tests passed, 165 skipped, 42 todo** |
| `tsc --noEmit` | clean |
| `depcruise --ignore-known` | 1 error, **a worktree artifact**: `transcription.ts → openai` resolves through the symlinked `node_modules` as `../../../node_modules/…`, so the baseline entry (`node_modules/…`) reads as stale and the same edge as new. On the main checkout the same command reports no violation. The 2 M0 `reachable-from-app` entries are still needed |
| Not run | `aib:smoke` (known failing since f4e20eba), `module-pairs` (known failing), `next build` |

**Characterization drift: none in tests.** Drift exists only in prose: the contract's line numbers and its billing
function name (§2 above). The contract stays frozen; this report records the correction.

## 4. Execution carrier: reuse `session.timing`, add nothing to the turn

`turn-timing.ts` already gives one request-scoped, explicit object (`access.session.timing`) whose `measure(phase, work)`
wraps every execution boundary that matters. The smallest compatible status source is **a decorator of that object,
built in the route only for an eligible streamed request**:

```
observedTiming(timing, onPhase) → TurnTiming   // new file stream-status.ts (streaming-owned)
  measure(phase, work): onPhase(phase) (try/catch, never throws), then timing.measure(phase, work)
  planner/repair/summary: delegate unchanged
  close(): later phases emit nothing (called at the terminal event)
```

- **No edit** to `service.ts`, `request.ts`, `persistence.ts`, `ticket.ts`, `turn-timing.ts`, `model.ts` or `src/lib/ai/*`.
  All files of the reliability workstream stay untouched; M1 depends only on the phase names in `TURN_PHASES`.
- No second hook set, no ALS, no timers other than the protocol heartbeat, no model text, no extra model call.
- **Isolation of `after()` work:** customer turns resumed by a confirmation build their own `Access` without `session`;
  only the Assistant `access` object carries the decorator, and `confirm` never streams. `close()` at the terminal event
  makes any late `measure` silent. The 7-store freeze and the import boundaries keep being enforced by M0 tests.
- **Consequence:** `Access.session.turn` (progress + signal) is **not needed for Phase 1**. It returns only with Stop
  (later phase, not approved), for the signal.
- **Required with it:** in stream mode the `[assistant.timing]` line must be written at the terminal event, not when the
  `Response` is returned (otherwise `totalMs` would measure only the time to open the stream).

## 5. Proposed Phase 1 status mapping (protocol v1 stages, unchanged)

Statuses come only from `measure` starts (and one end, `begin`). A status stays shown until the next one; the client
label is a fixed Albanian text per stage. Private in every case: no text, ids, reader arguments, model output,
amounts or error detail — a stage code only (the `reader` field is left out: the decorator cannot see the kind, and
Phase 1 does not need it).

| Status | Execution boundary (existing hook) | Starts | Ends / changes | Repeats | On failure | On recovery (duplicate id) | During confirmations |
|---|---|---|---|---|---|---|---|
| (`ready`) | stream opened, before any phase | first write | next status | no | terminal `error` | — | n/a: `confirm` is JSON |
| `begun` | **end** of `measure("begin")` without throwing (`persistence.ts` begin + conversation read) | turn row written | next phase | no | a `begin` that throws emits nothing; `error` 409/400 follows | **emitted** (the request is stored from the first attempt), then `done` recovered or `error` 409 — see §7 decision D1 | n/a |
| `chart` | start of `chart_intent`, `chart` | each start | next phase | yes (2 phases) | `error` with today's status/body | not reached | n/a |
| `relation` | start of `relation` (model) | phase start | next | no | as above | not reached | n/a |
| `prior_plan` | start of `prior_plan` | phase start | next | no | as above | not reached | n/a |
| `context` | start of `context` (twice: planning read, display settings) | each start | next | yes | as above | not reached | n/a |
| `model` | start of `planner_model` (each `askModel`) | each attempt | next phase; stays shown while the proposal is handled (untimed, see gap G1) | yes, ≤ 5 per plan | as above; a repair simply re-emits `model` | not reached | n/a |
| `search` | start of `reader` (readers and catalog search) | each read | next | yes | as above | not reached | n/a |
| `proposal` | start of `configuration_review`, `configuration_execute` | phase start | next | yes | as above; a turn that may have written fails with today's "rezultati nuk u konfirmua" body | not reached | plan-mode configuration only; the label must not say "asgjë nuk ndryshoi" |
| `briefing` | none: `loadBriefing` is not timed (gap G2) | — | — | — | — | — | — |
| — (no status) | `allowance`, `switches`, `briefing_intent`, `materials`, `title`, `persist`, `fail`, `billing` | — | the previous label stays | — | — | `billing` runs on a recovered reply (charges nothing new) | — |

Gaps, all left as they are (no new timing in reliability-owned files without coordination):
- **G1** `handleProposal` (non-configuration preparation: tickets, previews) and composition are untimed: their time is in
  `otherMs` and the label stays on `model`.
- **G2** `loadBriefing` in the plan path is untimed: no `briefing` status.
- **G3** `executeReviewed` (confirm mode) is untimed: its time is in `otherMs` of `confirm` lines. **It does not affect
  Phase 1**, because confirmations never stream; it matters for the baseline (confirm `otherMs`) and for any future status
  on confirmations or Stop. Closing G1–G3 needs one `timed()` each in `service.ts`/`request.ts`: owned by the
  reliability workstream, to be added there (new phase names), after which the decorator picks them up for free.
- `materials` (attachment transcription) can be slow and has no protocol stage; it shows `ready`. A new stage would need
  protocol v2 — not proposed.

## 6. Production baseline (read-only)

`[assistant.timing]` lines exist only in the server log (Coolify); this session has no access to it. **Phase/planner
breakdowns, `otherMs`, repairs and planner tokens are therefore not available here.** Database evidence since the
deploy (2026-12-16 10:48 UTC to 13:49 UTC):

| Measure | Value |
|---|---|
| Turns begun | 34, in **1 business, 2 conversations** (looks like admin testing; not representative) |
| Completed / failed | 33 replies / 1 `read_failed` (reason `assistant_refusal`, 11:45:53) |
| Begin → stored reply (DB timestamps; excludes auth, body, allowance, materials before `begin` and billing after) | median **8.4 s**, p90 ≈ **17.9 s**, max 42.3 s (n = 33) |
| `assistant.planning` duration_ms | median **6.9 s**, p90 **15.8 s**, max 40.5 s (n = 33) |
| Readers | 27 `assistant.reader` events (24 read, 2 repeated, 1 invalid) |
| Failure example | the interrupted turn ran **71.3 s** begin→fail (11:44:41 → 11:45:53). Kept as a failure example for the reliability workstream, **excluded** from latency figures |

Not a baseline: n = 33 from one business. **Deployment boundaries** for any later comparison: `ef0a3175` (10:48 UTC,
timing begins) is the start of B4; every reliability/response-contract deploy that changes planner input, repair or
validation starts a new segment and must be named with its time. Compare only within one segment.

**Owner-run, to read B4** (server shell; prints codes and numbers only):
```bash
docker logs --since 2026-12-16T10:48:00Z <app-container> 2>&1 | grep '\[assistant.timing\]' > /tmp/assistant-timing.log && wc -l /tmp/assistant-timing.log
```
Each line carries `totalMs`, `otherMs`, `phases.{planner_model,reader,context,begin,persist,billing,…}.ms/n/failed`,
`modelPhases`, and `planner.{started,completed,usageUnknown,repairs,tokens}`.

## 7. Infrastructure prerequisites (none performed here)

| # | Check | Owner-run instructions | Needed for |
|---|---|---|---|
| B1a | Proxy does not buffer chunked responses; idle connection survives > 180 s | `progressive-streaming-phase0.md` §4.1 steps 1–5 (Live Assistant partner stream, `curl -N`, arrival times only) | **Phase 1 statuses** |
| B1b | Same for the real `POST text/event-stream` | Only possible after M1 is deployed with `ASSISTANT_STREAM=admins`: in the browser Network panel, the `/api/business-assistant` response must show `content-type: text/event-stream`, no `content-encoding`, and events arriving spaced (EventStream/Timing tab), not all at the end. `phase0.md` §4.3 explains why B1a alone is not proof | **Phase 1 activation** for admins → owners |
| B2a | Replica count, Swarm vs single Docker | `phase0.md` §4.2 (Coolify UI + `docker ps` filter) | Phase 1: only to know whether a broken stream's resend can reach another instance (harmless: history + request id recover it) |
| B2b | Rolling-deploy window | `phase0.md` §4.2 (`watch -n1 docker ps`) | Phase 1: a stream cut by the old container ends `interrupted`, recovered from history (today's behaviour). **Server-side Stop:** decides whether the in-process registry is enough |
| B4 | ≥ ~1 week of timing lines | §6 command | Phase 1 activation decision (status value vs. typical wait) |

Stop-specific only (not Phase 1): B2 affecting `unknown` Stop answers; provider billing on aborted calls; the stop registry.

## 8. Exact M1 scope (server status stream; not started)

1. New `src/lib/business-assistant/stream-status.ts`: `observedTiming` decorator and the phase→stage table of §5.
2. `src/app/api/business-assistant/route.ts`: `errorResponse` returning `{status, body}` shared by JSON and stream;
   `streamEligible` branch; `ReadableStream` + `createStreamWriter` + heartbeat; start `answerAssistantRequest` before
   returning the `Response` (inside `meteredRoute`); `session.timing` = the decorator; `done`/`error` at the end; client
   `cancel()` only stops writing; the `[assistant.timing]` line moves to the terminal event in stream mode.
3. `route.stream.test.ts`: the 16 M1 server todos made real (none weakened).
4. Tracking: `assistant.stream` registered in `tracking/capabilities.ts` (codes: `completed`, `failed`, `disconnected`)
   and `agent-report/capabilities.ts` updated, per AGENTS.md.
5. Remove the two M0 `reachable-from-app` baseline entries once the route imports the modules.
6. Unchanged: everything listed in §4, prompts, `presentation/**`, the customer path, `ASSISTANT_STREAM` default (off).

**D1, owner decision needed before M1** — todo T-SSE-6 says `begun` is written "inside its run". With the
`measure`-based source, `begun` is written when `begin` ends, which is also true of a duplicate request (stored by the
first attempt). Options: (a) accept and reword T-SSE-6 to "only after the turn is durably stored (`begin` succeeded)"
— no new hook; or (b) keep the wording, which needs one explicit hook in `request.ts` (reliability-adjacent).
Recommended: **(a)**.

## 9. Recommendation

**CONDITIONAL GO for M1 code**, behind `ASSISTANT_STREAM` (default off), on these conditions:
1. D1 decided by the owner.
2. The reliability workstream's `model.ts`/`service.ts`/telemetry changes land first; M0 rebases again and the 7 M0
   files plus the full suite are re-run (the decorator design keeps the overlap to the `TURN_PHASES` names).
3. Activation (`admins`) only after B1a passes and ~1 week of B4 lines is read; `on` only after B1b.

NO-GO for M2 client streaming, server-side Stop, text streaming and progressive Generative UI in this phase.

---

# Part 2 — approval follow-up (2026-12-16)

Owner approved the rebase, the TurnTiming decorator and D1 option (a). M1 waits for the Response Contract Reliability
workstream to be verified and integrated; then M0 is rebased once more.

## 10. D1 recorded

- T-SSE-6 reworded in `route.stream.test.ts` (todo; M1 makes it real). Contract amendment: `m0-contract.md` §13.2.
- New `streaming-durability.baseline.test.ts` (5 tests, passing) pins on today's code, through the real `request.ts` and
  `persistence.ts` with an in-memory conversation store, that the end of a successful `begin` happens:
  - for a new request: once, after the user message is stored, before the planner runs;
  - for a duplicate still running: after the first attempt stored it, followed by today's 409; planner once, charged once;
  - for a recovered stored reply: followed by today's recovered body (`message, persistence, recovered, saved`); no
    planning; the charge keyed by the same request, counted once; no legacy charge;
  - never for a `begin` that throws (stale revision): nothing stored, planned or charged;
  - for a recorded request that fails later: its interrupted outcome is in the history, uncharged.
- Billing idempotency itself stays proven by `request-billing.test.ts` and the SQL tests (unchanged).

## 11. Architectural assumptions for "Response first, turn later"

M1 returns the `Response` (with the stream) before `answerAssistantRequest` settles. Checked against the code:

| Area | Finding | Status |
|---|---|---|
| `meteredRoute` (`ai/usage.ts`) | `withAiUsage(undefined, handler)` = `scope.run(store, …)`; nothing is finalized when the handler returns. Work started synchronously inside the handler keeps the store for its whole async life (Node context propagation); `attributeAiUsage` already mutated that store with the business | **Verified (source)**. T-ALS-1 proves it on the stream |
| Usage recording (`meteredFetch`) | Each response's record is a promise pushed to `after(pending)` → `waitUntil`; independent of the handler's return. `guardAiRequests` is not used by the planner. An `after()` that throws is caught | **Verified (source)** |
| `after(fn)` callbacks | Next registers the run-on-close listener when the first callback is added; one first added after the response closed never runs (pre-existing, phase0 §5). The plan path adds no `after(fn)` after the body is read; `deliverMobileNotifications` is added before. While the stream is open the response is not closed, so mid-turn callbacks are added before close | **Verified (source)** for the plan path; T-ALS-2 |
| Request-scoped Next stores (`cookies()` in `createServerSupabase`, used by `readConversation` and readers) after the handler returned | Not provable from source alone; Next keeps the work-unit store in async context, but the behaviour of a route handler's request store after its `Response` is returned must be exercised | **Assumption A1 → M1 test against a local `next build` standalone server** (no model key needed: a turn that fails in the planner still begins, reads the conversation through cookies and stores `fail`) |
| `TurnTiming` | `summary()` is computed on demand; `measure` finalizes each phase in its own `finally`. The only premature finalization would be the route's log line | **Verified**; M1 moves the line to the terminal event |
| Billing | `counted()` is awaited inside `answerAssistantRequest`, so the charge settles before the result exists, i.e. before `done` | **Verified (source + tests)** |
| Durable persistence | begin/finish/fail are inside `answerAssistantRequest`; nothing depends on the `Response` | **Verified** |
| Disconnect / cancel | `cancel()` sets "gone"; the writer swallows enqueue after close (M0 test). `request.signal` is not connected to the turn. The turn keeps running in the Node process | Writer: **verified (M0)**; turn completion after disconnect: **T-SSE-4** |
| Terminal and cleanup exactly once | Design: one `settle(outcome)` guarded by a flag, called from the turn promise's `then/catch`; it writes `done` or `error` (the writer refuses a second terminal), closes the decorator, clears the heartbeat, writes the timing line once, closes the controller. `cancel()` never calls it | **M1 tests required**: success, error, disconnect before terminal, disconnect after terminal, throwing sink → one timing line, one terminal, no timer left |
| `maxDuration = 300` | Vercel-only; on the standalone server it does nothing. Long turns are bounded by the proxy timeouts (B1) | **Verified (runtime)**; proxy part open |
| Rolling deploy | Whether Next standalone waits for open streams on SIGTERM is unknown; a cut stream ends `interrupted` and recovers from history | **Open (B2b)** |

No change to `src/lib/ai/**` is needed for any of this.

## 12. Status accuracy

`persist`, `title` and `billing` are real boundaries, but protocol v1 has no stage for them, and reusing one (e.g.
`proposal`) would be false. **Phase 1 has no separate finalization status.** Honesty therefore comes from the client
labels (M2), which must describe the current step *and everything that may follow it until the answer*:

| Stage | Label rule (Albanian copy decided in M2) | Covers truthfully |
|---|---|---|
| `ready` | generic "working" | allowance, switches, attachment processing (`materials`), briefing intent |
| `begun` | "the request is recorded", nothing about thinking | plan-path briefing load (untimed), and the 409/recovered paths |
| `context`, `relation`, `prior_plan`, `chart` | "reading your business / conversation" | their phase only (always followed by another status or the end) |
| `model` | "preparing the answer" — never "thinking" alone | planner call, untimed proposal preparation and composition, title, persistence, billing |
| `search` | "reading the data" | readers; always followed by `model` |
| `proposal` | "preparing the change" — never "nothing changed" | configuration review and execution (may write), then persistence |

Genuine Phase 1 limitations (kept): no finalization status; no `briefing` status (G2); attachment processing shows
only `ready`; long proposal preparation shows `model` (G1); a planner repair is a repeated `model`, indistinguishable by
design (private). Closing G1/G2 needs `timed()` phases in reliability-owned files; a finalization stage needs protocol
v2. Neither is proposed now.

## 13. Runtime and infrastructure readiness

**Runtime (verified, read-only):** the Business Assistant endpoint is served by the Next.js **standalone** image
(`Dockerfile`: "deployed by Coolify on our VPS", `node server.js`). `www.agjenti.app` and `agjenti.app` resolve to
2.24.151.54 (a VPS, not a Vercel address); responses carry HTTP/2, `alt-svc: h3` and `x-powered-by: Next.js`, and no
`x-vercel-*`/`server: Vercel` header.

**Vercel inconsistency.** `vercel.json` (`git.deploymentEnabled.main: true`, 20 crons) and
`agent-core-intelligence-audit/HANDOVER.md` ("`vercel.json` deploys main") refer to Vercel. The streaming reports refer to
Coolify, which is what serves production. `docs/realtime.md` calls the Vercel cron entries a compatibility fallback.
**Owner to confirm** whether a Vercel project still builds `main`; if it does, it is not on the production domain but
could run the crons a second time. Not changed here (not streaming-owned).

**Where `[assistant.timing]` is:** `console.info` → container stdout → Coolify (application → Logs) and `docker logs`.
**A redeploy replaces the container; its log goes with it** unless Coolify keeps it. Collect before each redeploy.

### Owner-run checks

**Pre-deployment (now, nothing changes):**
1. Timing logs — on the server:
   ```bash
   docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | grep -i agjenti
   ```
   ```bash
   docker logs <container> 2>&1 | grep '\[assistant.timing\]' > ~/assistant-timing-$(date +%F).log && wc -l ~/assistant-timing-$(date +%F).log
   ```
   The file holds codes and numbers only; hand it over for analysis. Repeat before every redeploy.
2. Proxy buffering and idle survival — `progressive-streaming-phase0.md` §4.1 steps 1–5 (Live Assistant partner link,
   `curl -N`, arrival times only; 180 s run). Pass: lines spaced at ~8 s, no `content-encoding`, `curl` alive at 180 s.
3. Topology — Coolify application → configuration: replica count, "Docker Swarm" or single server; on the server the
   `docker ps` line above (one container = one instance). During a redeploy:
   ```bash
   watch -n1 "docker ps --format '{{.Names}}\t{{.Status}}' | grep -i agjenti"
   ```
   Two app containers at once = a rolling window; note how long it lasts.
4. Coolify proxy: note whether it is Traefik or Caddy and whether a compression/gzip middleware is enabled for the app
   (compression of `text/event-stream` can buffer).

**Admin-only canary (after M1 is merged and deployed, switch still off):** the owner sets `ASSISTANT_STREAM=admins` in
Coolify. Ordinary owners are unaffected by construction: the policy fails closed, admin status comes from the server's
own `platform_admins` check, and the panel always accepts JSON. As a platform admin, in the browser's Network panel:
the `/api/business-assistant` response has `content-type: text/event-stream`, no `content-encoding`, and events arrive
spaced (EventStream/Timing), not at the end; a turn longer than 60 s stays connected; closing the tab mid-turn leaves the
answer in the history; the timing line appears once per streamed request. Unset the variable to roll back (no client
release).

**Owner rollout gate (`on`):** the canary checks pass; about a week of timing lines read within one deploy segment; no
increase in `assistant.turn` failures or 409s in Shëndeti during the canary.

**Testing the real SSE transport without owners:** (1) locally against `next build` + the standalone server (Next's
own flushing, A1, cleanup tests); (2) in production only through `admins` as above. A separate Coolify app on the same
proxy (as the agent-test container) would allow testing the proxy without touching production settings, if the owner
wants it; not required.

| Gate | Phase 1 statuses | Future server-side Stop |
|---|---|---|
| Proxy no buffering, idle > 180 s (B1a, B1b) | **required** | required |
| Replica count / Swarm (B2a) | informative only (history + request id recover any cut) | **required** (in-process registry) |
| Rolling-deploy window, SIGTERM behaviour (B2b) | informative only | **required** |
| Timing baseline (B4) | required before `on` | required |
| Provider billing on abort | n/a | required (accepted unknown) |

## 14. Final readiness checklist

| Item | State |
|---|---|
| M0 rebased onto `0dcbc71c`, 7 M0 files + full suite green | **done** (re-run after the reliability merge) |
| TurnTiming decorator design | **approved** |
| D1 | **approved**, contract §13.2, T-SSE-6 reworded, baseline tests added |
| Docs reconciled (SSE, decorator, D1, rebase) | **done** on the branch: contract §13, banners on phase0 / architecture-verification / platform-impact, checkpoint |
| Response Contract Reliability workstream verified and integrated | **waiting** (blocks the final rebase and M1) |
| A1 request-scoped stores after Response | open → M1 local standalone test |
| Exactly-once terminal/cleanup/timing line | designed → M1 tests |
| B1a proxy check, B2 topology, timing log collection | **open, owner-run** |
| Vercel project still building `main`? | **owner to confirm** |
| M1 / M2 / Stop / text streaming | **not started** (as instructed) |

**Recommendation unchanged: CONDITIONAL GO for M1** once the reliability workstream is integrated and M0 is rebased and
re-verified; activation gates as in §13.
