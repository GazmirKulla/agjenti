# Progressive streaming: Phase 1 continuation checkpoint

Date 2026-12-16 · Base: `main` **a57f4f21**, pushed and deployed. This file is a pointer for the next session, not a new
audit. The sources of truth are:
- `progressive-streaming-phase0.md` (§0 is authoritative; §4, §7, §20 and §21 are cited below);
- `progressive-streaming-architecture-verification.md`;
- `progressive-streaming-m0-contract.md` (on the M0 branch).

## 1. Current implementation state

**Phase 0: in production.**
- Reply billing counts once per stored reply.
- The code records how long each phase of a turn takes (`[assistant.timing]`).
- The planner records reasoning tokens.
- Release record:
  - merged into `main` (P0 merge `2e10f83d`, billing merge `ef0a3175`);
  - live at 10:48 UTC (the deploy);
  - migrations `20261230120000_fulfillment_revision` and `20261231120000_assistant_reply_billing` applied at 10:49 UTC.
- `schema-check` shows both migrations applied.
- 0 replies were left unmarked, so the seal was not needed.
- Not yet observed: a real Assistant turn after the deploy.

**Phase 1 (Option A: Assistant-only progressive status): not started.**
- M0 (frozen protocol, rollout policy, tests) is **only** on the local, unpushed branch `feat/assistant-streaming-m0` at
  `67a42aab`. That branch is 92 commits behind `main`.
- M1 (server) and M2 (client) have no code yet.

**Not approved:** 5B, 5C and 5D. Server-side Stop. Options C and D are NO-GO.

## 2. Remaining prerequisites before Phase 1 code

| # | Prerequisite | How | Status |
|---|---|---|---|
| B1 | The proxy does not buffer chunked responses, and idle connections survive longer than 180 s | Owner-run check through the Live Assistant partner stream (`phase0.md` §4.1) | **open** |
| B2 | Replica facts | Coolify replica count; Swarm or single Docker; whether a request and a later Stop can reach different instances, including during the rolling-deploy window (`phase0.md` §4.2) | **open** |
| B4 | Production timing baseline | About a week of `[assistant.timing]` lines from 2026-12-16. Read phase shares and totals, and the `otherMs` share | **collecting** |
| B9 | M0 rebased onto `main` | Rebase `67a42aab`; re-run its 5 test files | **open** |
| §3A | Status-point design | Which `timed()` phases become client statuses. `executeReviewed` is not timed yet: its time falls into `otherMs` (§20.3) | **decision open** |

Billing (B0) is closed in production.

## 3. Exact next implementation step

**M0 rebase (B9). It needs no production access, and nothing else depends on its result.**
1. Rebase `feat/assistant-streaming-m0` onto `main`.
2. Put `Access.session.turn` (progress and signal) beside the existing `Access.session.timing`. Do not add a second set
   of hooks.
3. Re-run its tests: `stream-protocol`, `stream-policy`, `streaming-baseline`, `streaming-boundaries`,
   `streaming-metering.baseline`, `route.stream`, `stream-client`.
4. Keep its two known `reachable-from-app` dependency violations until M1 wires the modules, then remove them.

**Then M1, once B1, B2 and B4 are in:**
- Behind `ASSISTANT_STREAM=off|admins|on`, the route keeps its JSON response unchanged when the switch is off.
- When the switch is on, it returns fetch-POST `ReadableStream` NDJSON status events, emitted from the existing
  `timed()` call sites.
- The final reply stays in history plus realtime, which remains the source of truth.
- A disconnect is never treated as Stop.

## 4. Files and mechanisms to reuse

- `src/lib/business-assistant/turn-timing.ts` and the `timed()` wrappers in `service.ts`: the status points (M1 emits
  from them).
- `src/lib/business-assistant/request.ts`: the requestId and the recovered-reply path. A recovered resend must not
  stream again or count twice. Billing goes through `consume_assistant_reply`, falling back to
  `consume_assistant_message`.
- `src/app/api/business-assistant/route.ts`: the single entry point; the auth and access construction stay as they are.
- From M0: `stream-protocol.ts`, `stream-policy.ts`, `stream.fixture.ts`, and the baseline and boundary tests.
- Precedent for streaming on `main`: `src/app/api/live-assistant/shared/[token]/route.ts`, an NDJSON stream that passes
  the production proxy (pushed in `72e809d5`).
- Pending-lock and recovery: the two-minute `migo_busy` lock. Stop-as-detach followed by an immediate new message
  gives more 409s, which need honest text (F2, Phase 2).
- Hard limits:
  - no AsyncLocalStorage carriers;
  - no change to `src/lib/ai/*`;
  - customer-agent work resumed by a confirmation runs inside the owner's request (`after()`), so it must never see
    streaming state.

## 5. Overlap with the parallel Assistant reliability workstream

The P0 correctness work, which is now merged, and the Agent Core intelligence audit (P0-1..P0-4, not implemented)
touch the same files as M1:
- **`service.ts`:** both workstreams edit the planning and execution path, so M1's emit points must follow the current
  `timed()` sites. Land one change at a time and rebase.
- **The readers and the reader catalog** (`readers.ts`, `reader-contracts.ts`):
  - a reader marked unavailable must produce a status, not a silent wait;
  - reader-availability changes may add or remove phases.
- **Context work (Options F and B, research only):** it changes the planner's first-call size and cache prefix, which
  changes the B4 baseline. Do not compare timing across such a change without marking the deploy.
- **The fulfillment-change confirmation** (revision refusal), and other confirmations through `executeReviewed`. Any
  status shown during a confirmation needs `executeReviewed` timed first (§20.3).
- **Billing:** reliability work must not add a second counting path. Streaming must not count on disconnect.

Rule: one writer per file set. The streaming branch rebases after each reliability merge, not the other way round.
