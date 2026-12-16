# Progressive streaming: Phase 1 continuation checkpoint

Updated 2026-12-16 (late evening, after the response-contract integration) · This branch's base: `main` **0dcbc71c**.
Local `main` is now **c49cd3e8** (response contract integrated, fast-forward from `cc572e0e`; `origin/main` is still
`cc572e0e`; not pushed, not deployed). The final M0 rebase targets `c49cd3e8` (§3). A pointer for the next session, not a new
audit. Sources of truth:
- `progressive-streaming-phase0.md` (§0 authoritative; §4 infrastructure steps; §20 timing);
- `progressive-streaming-architecture-verification.md`;
- `progressive-streaming-m0-contract.md` (frozen protocol v1; §13 amendments: decorator, D1, corrections);
- `progressive-streaming-m0-rebase-verification.md` (this session: rebase, status mapping, M1 scope, recommendation).

## 1. Current implementation state

**Phase 0: in production** since 10:48 UTC (P0 merge `2e10f83d`, billing merge `ef0a3175`; migrations
`20261230120000_fulfillment_revision` and `20261231120000_assistant_reply_billing` applied 10:49 UTC). Real Assistant
turns have run since: 34 turns in one business by 13:49 UTC (33 replies, 1 `read_failed` after 71.3 s).

**M0: rebased, verified, approved, local only.** `feat/assistant-streaming-m0` = M0 commit `5787b0c5` on `0dcbc71c`,
plus docs commits and the D1 commit (T-SSE-6 reworded, `streaming-durability.baseline.test.ts`). Backup of the old head: `backup/assistant-streaming-m0-67a42aab`. No conflicts; all 7 M0 files pass unchanged
(38 passed, 42 todo); full suite green; no snapshot regenerated. Not pushed.

**M1: implemented locally** on `feat/assistant-streaming-m1` (from `main` `54758296`, not pushed, streaming off by default); record: `progressive-streaming-m1-implementation.md`. Runtime verification (2026-12-16): A1 reproducible (`yarn e2e:streaming-runtime`), lifecycle guards added, `disconnected` tracked as neutral. A full-app local run is blocked: Docker 29 publishes no ports for the e2e stack's internal network. Option 1 (an ordinary bridge) was stopped because the Supabase CLI publishes without a bind address and Docker Desktop 29 then binds to every interface; the next choice is an e2e-scoped docker shim or gate B1b (report §2). Verdict: **CONDITIONAL GO** for local integration, streaming off; the end-to-end gap closes before any switch-on (report §2, §6). **M2: no code.** Not approved: Stop, text streaming, progressive Generative UI, 5B–5D. Options C and D NO-GO.

## 2. Prerequisites

| # | Prerequisite | Status |
|---|---|---|
| B1a | Proxy: no buffering of chunked responses, idle > 180 s (Live Assistant stream, `phase0.md` §4.1) | **config read 2026-12-16** (Coolify UI): Traefik v3.7, Docker provider; no buffering middleware; no custom entrypoint timeouts, so Traefik defaults apply; the app's routers use `gzip-sse` (`compress` with `text/event-stream` excluded). A real long-stream test is still open (B1b) |
| B1b | Same for the real `POST text/event-stream`, after M1 is deployed with `ASSISTANT_STREAM=admins` | open, after M1 |
| B2 | Replicas, Swarm vs single Docker, rolling window (`phase0.md` §4.2) | **read 2026-12-16**: one server (`localhost`), plain Docker (no Swarm), one container. Status "Running (no healthcheck)": a deploy briefly overlaps old and new containers. Mostly Stop-relevant |
| B4 | ~1 week of `[assistant.timing]` lines; container stdout only (Coolify Logs / `docker logs`), lost on redeploy: collect before each (report §13) | **restart**: the pre-contract lines are gone (3 manual redeploys of `cc572e0e`, then the `7db52d16` webhook deploy, 2026-12-16 ~15:40 UTC). The new segment starts at that deploy; use `capability_events` for the earlier period |
| B9 | M0 rebased onto `main` | **done** |
| §3A | Status-point design | **approved**: decorator of `session.timing` (verification report §4–5, §12) |
| D1 | `begun` = the request is durably recorded (end of a successful `begin`), not a new execution | **approved**; contract §13.2 |
| A1 | Next request-scoped stores usable after the `Response` is returned | open → M1 local standalone test (report §11) |
| R | Response Contract Reliability workstream verified and integrated | **done locally**: independent review (CONDITIONAL GO) → corrections `c49cd3e8` verified → fast-forwarded into local `main` (backup `backup/main-cc572e0e-before-response-contract`); integration record `business-assistant-response-contract-integration.md` on `main`. Not pushed or deployed |
| V | Does a Vercel project still build `main`? Production is Coolify (report §13) | **read 2026-12-16**: the signed-in Vercel account (team `rental-klei`) has no agjenti project; other accounts were not checked. The `vercel.json` crons run as Coolify scheduled tasks; `courier-tracking` runs hourly from pg_cron (`agjenti-courier-tracking`, by design: `pgCronJobs`), so it needs none. A duplicate `learning-reflection` task was deleted 2026-12-16 |

## 3. Next step

The reliability gate R is met. Step 1 is done: M0 was rebased onto `7db52d16` (no conflicts; backup `backup/assistant-streaming-m0-7f9396fd`), all streaming files and the full suite pass, and it was merged into `main` (M0 adds only unused modules and tests: no runtime change). Remaining steps:

1. **Final M0 rebase.** In `.claude/worktrees/stream-m0`: back up the head (`git branch backup/assistant-streaming-m0-bddef79b bddef79b`),
   then `git rebase c49cd3e8`. Expected: no textual conflict. The response contract touches `model.ts`, `service.ts`,
   `blocks.ts`, `format-reply.ts`, `assistant-error.ts`; M0 touches none of them. Check semantically:
   - the decorator still sees every phase: the contract adds no `timed()` phase and no new `TURN_PHASES` entry;
   - `AssistantError` gained an optional `contract` field. It must never reach an SSE `error` event: the route's
     `errorResponse` already omits it, and the M1 error path must reuse that body (add to T-SSE-3: no `contract` key in any event).
2. **Re-run** the 8 streaming files (7 M0 + `streaming-durability.baseline`), the full suite, `tsc`, `eslint`. Regenerate no
   snapshot.
3. **M1 server stream** (verification report §8): the decorator `observedTiming(timing, onPhase)` built in the route for
   streamed requests only, `close()` at the terminal event; D1 unchanged (`begun` at the end of a successful `begin`);
   statuses from the approved mapping only; `ASSISTANT_STREAM=off` by default. Add the exactly-once settle and A1 local
   standalone tests (report §11). No Stop, text streaming, progressive GenUI or M2 client.
4. **Measurement boundary.** The response-contract deploy changes planner repair and `assistant.planning` `gave_up`
   semantics: its deploy time starts a new B4 segment and a new `assistant.planning` segment. If M1 ships in a later
   deploy, that starts another. Never compare across segments.

Protocol framing is SSE (`text/event-stream`) over a fetch POST, as frozen in M0 (not NDJSON).
Gates (pre-deployment, admin canary, owner rollout): verification report §13. Checklist: §14.

Housekeeping before M0 is merged: the main checkout still holds older untracked copies of this checkpoint,
`progressive-streaming-feasibility.md` and `progressive-streaming-platform-impact.md`. They are the owner's files and were
left in place; remove them (with the owner's approval) before merging this branch, or the merge will refuse to overwrite them.

## 4. Mechanisms to reuse

- `turn-timing.ts` (`TurnTiming.measure`, `TURN_PHASES`) and `access.session.timing`: the only status source.
- `request.ts`: request id, recovered resend, `counted()` → `consume_assistant_reply` (idempotent per request).
- `persistence.ts` `persistedTurn`: begin/duplicate/409/finish/fail; effect state (`markPossibleEffect`).
- `route.ts`: single entry; auth and access construction unchanged; `maxDuration = 300`.
- M0: `stream-protocol.ts`, `stream-policy.ts`, `stream.fixture.ts`, baseline and boundary tests.
- Hard limits: no AsyncLocalStorage carrier; no change to `src/lib/ai/*`; customer `after()` work never sees streaming
  state (only the Assistant `access` carries the decorator; `confirm` never streams).

## 5. Parallel reliability workstream

It owns `model.ts`, `service.ts`, planner validation/repair, failure telemetry, timing instrumentation, presentation and
persistence boundaries. Streaming edits none of them. Timing gaps G1 (`handleProposal`), G2 (`loadBriefing`) and G3
(`executeReviewed`) are closed only there, as new `timed()` phases; the decorator then picks them up. Any deploy that
changes planner input, repair or validation starts a new B4 segment: mark its time, never mix segments. The streaming
branch rebases after each reliability merge, not the other way round. The first such merge is the response contract
(`c49cd3e8`): it closed no timing gap; G1–G3 remain open.
