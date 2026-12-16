# Progressive streaming: Phase 1 continuation checkpoint

Updated 2026-12-16 (afternoon) · Base: `main` **0dcbc71c** (= `origin/main`). A pointer for the next session, not a new
audit. Sources of truth:
- `progressive-streaming-phase0.md` (§0 authoritative; §4 infrastructure steps; §20 timing);
- `progressive-streaming-architecture-verification.md`;
- `progressive-streaming-m0-contract.md` (frozen protocol v1);
- `progressive-streaming-m0-rebase-verification.md` (this session: rebase, status mapping, M1 scope, recommendation).

## 1. Current implementation state

**Phase 0: in production** since 10:48 UTC (P0 merge `2e10f83d`, billing merge `ef0a3175`; migrations
`20261230120000_fulfillment_revision` and `20261231120000_assistant_reply_billing` applied 10:49 UTC). Real Assistant
turns have run since: 34 turns in one business by 13:49 UTC (33 replies, 1 `read_failed` after 71.3 s).

**M0: rebased, verified, local only.** `feat/assistant-streaming-m0` = M0 commit `5787b0c5` on `0dcbc71c`, plus the docs
commit. Backup of the old head: `backup/assistant-streaming-m0-67a42aab`. No conflicts; all 7 M0 files pass unchanged
(38 passed, 42 todo); full suite green; no snapshot regenerated. Not pushed.

**M1 / M2: no code.** Not approved: Stop, text streaming, progressive Generative UI, 5B–5D. Options C and D NO-GO.

## 2. Prerequisites

| # | Prerequisite | Status |
|---|---|---|
| B1a | Proxy: no buffering of chunked responses, idle > 180 s (Live Assistant stream, `phase0.md` §4.1) | **open**, owner-run |
| B1b | Same for the real `POST text/event-stream`, after M1 is deployed with `ASSISTANT_STREAM=admins` | open, after M1 |
| B2 | Replicas, Swarm vs single Docker, rolling window (`phase0.md` §4.2) | **open**, owner-run; mostly Stop-relevant |
| B4 | ~1 week of `[assistant.timing]` lines from 10:48 UTC; only in the Coolify log (command in the verification report §6) | **collecting**; not readable from this session |
| B9 | M0 rebased onto `main` | **done** |
| §3A | Status-point design | **proposed** (verification report §4–5): a decorator of `session.timing`; no `Access.session.turn` in Phase 1 |
| D1 | `begun` from the end of `measure("begin")` (also emitted on a duplicate request) vs. T-SSE-6 "inside its run" | **owner decision**; recommended: accept and reword T-SSE-6 |

## 3. Next step

**M1 (server status stream)** once D1 is decided and the reliability workstream's changes to `model.ts`/`service.ts`/
telemetry have landed: rebase M0 again, re-run the 7 M0 files and the full suite, then implement exactly the scope in the
verification report §8. Protocol framing is SSE (`text/event-stream`) over a fetch POST, as frozen in M0 (not NDJSON).
Activation (`admins`) only after B1a and a readable B4; `on` only after B1b.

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
branch rebases after each reliability merge, not the other way round.
