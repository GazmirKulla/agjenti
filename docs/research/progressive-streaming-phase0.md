# Progressive Streaming · Phase 0: correctness review and what was built

Date: 2026-12-16 · Branch `fix/assistant-phase0-billing-latency` from `origin/main` def24a36 · Builds on `progressive-streaming-architecture-verification.md` ("the verification report").

> **Superseded in part (2026-12-16).** `progressive-streaming-m0-contract.md` §13 and `progressive-streaming-m0-rebase-verification.md` are authoritative for Phase 1: statuses come from a decorator of `access.session.timing` built in the route (no `Access.session.turn` in Phase 1; it returns only with Stop, for the signal); `begun` = the request is durably recorded (D1, approved); framing is SSE (`text/event-stream`) over a fetch POST; production runs the Coolify standalone Docker image. §3A is decided; B9 is done; §6 branch head is historical.

Second pass (same day, owner approval to prepare and test a billing migration locally): §2.4–2.9, §3A, §3B, §9, §10 are new; §1, §7, §8 are updated.
No production access, no deployment, no production migration, no switch, no paid model call (every test, the AIB smoke and the bisect ran with `OPENAI_API_KEY` unset; the worktree has no `.env.local`). The migration was applied only to disposable local PostgreSQL 17.11 containers.

> **Authoritative state (closed 2026-12-16, corrected the same day).** §0 is the decision record and integration handoff.
> §12–§21 are the review that produced it (§21: the approved P1-1/P1-2 corrections from the combined review). §1–§11 are the history of the first two passes and are kept for evidence only: where they differ
> from §0 or §12–§20, they are superseded (for example: the first-pass ledger table, the "bounded by the rollout window"
> claim, "rollback in either order", the old timing fields `modelCalls`/`plannerTokens`, the migration name
> `20261230120000`).

## 0. Final decisions and integration handoff

**Branch:** `fix/assistant-phase0-billing-latency` (local only, not pushed), from `main` def24a36. Commits f728e912 (timing), 1f45a3e8 (billing fix), 16c36302 (review fixes), and the commit carrying this handoff (docs only).

**Decisions (owner, 2026-12-16):** reuse the stored reply as the billing key (no ledger table); reuse `consume_assistant_message` for counting; the timing boundaries are the single future source of progress statuses (§14 contract, design only); **no** change to `write_assistant_conversation`, **no** further migration, reconciliation cron or billing redesign in Phase 0. Null-mark ambiguity is an accepted limitation, moved to a future billing-reconciliation task (§20).

**Changed files** (against `main`):
- Billing: `supabase/migrations/20261231120000_assistant_reply_billing.sql`, `supabase/operations/assistant_reply_billing_seal.sql`, `supabase/schema-requirements.json` (one entry), `src/lib/billing/service.ts` (`consumeAssistantReply`, with fallback), `src/lib/business-assistant/request.ts` (`counted` key; allowance lets a completed reply be recovered), `src/lib/business-assistant/persistence.ts` (`storedReply`, `recoversStoredReply`; timing wrappers).
- Timing: `src/lib/business-assistant/turn-timing.ts`, `ticket.ts` (`session.timing`), `src/app/api/business-assistant/route.ts` (`[assistant.timing]` line), `service.ts` (wrappers; `planning.usage.reasoning`), `request.ts`, `persistence.ts`.
- Tests: `supabase/tests/assistant_reply_billing.sql`, `assistant_reply_billing_concurrency.py`, `assistant_reply_billing_lifecycle.py`, `src/lib/billing/assistant-reply.test.ts`, `src/lib/business-assistant/request-billing.test.ts`, `turn-timing.test.ts`, `src/app/api/business-assistant/route.test.ts`, `route.steps.test.ts` (billing mocks + timing expectations).
- Docs: this report, `progressive-streaming-architecture-verification.md`.

**Migration:** `20261231120000_assistant_reply_billing` (one column `assistant_messages.billing`, one check, one function `consume_assistant_reply`, grants, PostgREST reload), in **two transactions it owns**: step 1 (column, NOT VALID check, function, grants, reload; `lock_timeout` 5 s) and step 2 (VALIDATE, which does not block reads or writes). Every statement can be re-run (§21). Depends on `write_assistant_conversation`, `consume_assistant_message`, `business_allowance`/`account_allowance`, `count_allowance_use` as on `main`. Must sort after the P0 branch's `20261230120000_fulfillment_revision` (independent objects).

**Verified guarantees** (local PostgreSQL 17.11, fresh replay of all migrations; PostgREST 16.5 for activation):
- A stored reply is counted at most once per request across resends, concurrent calls, billing periods and recoveries; the count and its mark commit together.
- A reply stored before counting ran is counted once by its resend; a failed or interrupted turn is never counted; another business's ids reach nothing.
- Replies stored before the migration are never counted again.
- An owner with no messages left can still recover an answer already given; new work is still refused.
- Before the migration (or while PostgREST has not reloaded) the application counts exactly as before.
- Timing records codes and numbers only, never changes the work, and `otherMs` cannot double-count overlapping phases.

**Accepted limitations:** (1) a null mark does not prove a missing charge (§12.4); (2) a reply stored but never counted and never resent stays uncounted, as before; (3) replies whose count fell into the PostgREST reload gap (measured ~60–75 ms locally), replies written by a transaction that began before the migration and committed after it (their `created_at` can precede `T0`), and replies of an application-rollback window stay unmarked until sealed; the seal has the limits in §19.2; (4) a request in flight while the migration commits may stay uncounted, and the activation seal keeps it so; (5) recovery still makes the pre-`begin` `briefing_intent` call (§20); (6) confirmation execution is in `otherMs` (§20).

**Required combined regression checks** (on the merged tree, before any release): full `vitest run` with no API key; `tsc --noEmit`; `next build`; the SQL tests and Python scripts of **both** branches on a fresh replay of all migrations (`assistant_reply_billing*.sql/py`, `business_billing.sql`, `assistant_identity.sql`, `fulfillment_revision_concurrency.py`); `schema-requirements.test.ts`; the planner characterization snapshot as the P0 branch defines it; `deps:check` and `aib:smoke` with the known `main` failures (§16) unchanged and no new ones.

**Production rollout (owner-approved steps only; none executed):**
1. Merge P0 correctness first, then this branch (resolve `schema-requirements.json`: keep both entries, `20261230…` before `20261231…`). Run the combined checks.
2. Deploy the application to **every** instance and wait until no previous-version instance serves.
3. Apply the P0 branch's migration per its own instructions, then send `20261231120000_assistant_reply_billing.sql` **whole and unwrapped** as one `/pg/query` request at a quiet time (exact command and failure handling: §21.3). Note the time `T0`. Confirm the check is validated (§21.3); if only step 2 failed, re-run step 2.
4. Verify read-only as in §19.1, and note the time `T1` when PostgREST serves the RPC.
5. After `T1` + 5 minutes, count unmarked assistant replies created **before `T1`, with no lower bound** (§19.1). If any, seal them (§19.2, activation use) only with owner approval.

**Rollback:** roll back the **application** only; never drop the column unless the migration itself is faulty. Rolling forward again follows §19.3.

**Integration with the P0 correctness branch** (state read at 1ae55ed0, not modified): `service.ts` merges automatically. Keep `timed(access, "context", () => assistantDisplay(…))`, `timed(access, "planner_model", …)` around `responses.create`, and the `planning.usage` sums including `reasoning`. `schema-requirements.json` conflicts textually (both append; keep both). Its reader-registry changes (`reader-contracts.ts`, switches, `off` reasons) are what the §14 statuses must read. Its characterization snapshot wins: this branch does not change planner input. No other overlap.

**Phase 1 prerequisites:** both branches merged and released as above; the proxy and instance checks (§4, owner-run); about a week of `[assistant.timing]` lines; M0 (`feat/assistant-streaming-m0`) rebased onto the merged `main`; Phase 1 implements statuses only from `measure` per §14 (no second hook set, no model-written progress).

## 1. Summary

| Item | Result |
|---|---|
| Billing defect | **Reproduced** (1 request + 3 resends → 4 charges) and **fixed locally**: the stored reply, which already owns the request, records that it was counted (§2.5). |
| Skip-on-recovered fix | **Rejected**: turns duplicates into permanent misses (guard test). |
| New ledger table | **Not needed.** The conversation store's `unique(conversation_id, request_id, role)` row is the key; an additive column + one function, no new table (§2.4). |
| Database proof | Real PostgreSQL: all 253 migrations replayed fresh; SQL test (single session) and a competing-transactions script, historical rows, rollback and re-apply (§2.8). |
| Latency instrumentation | **Implemented** (first pass); reassessed as the single source of future status points (§3A). |
| Baseline failures | `aib:smoke` fails on `main` since **f4e20eba** (stale replays after an intended extra model call); the module-pair check fails on a folder-level pair older than that (§16). Neither is from this branch. |
| Phase 0 complete? | Code and local proof: yes. Release: **CONDITIONAL GO** (§17), owner actions pending. |
| Phase 1 ready? | **No** (§7). |

## 2. Billing idempotency

### 2.1 Three different things
- **Message allowance** (what this defect is about): the payer's plan messages. `consume_assistant_message` → `count_allowance_use` increments `account_usage.used` (or spends `extra_messages`) and `business_usage.used` (`20261109120000_account_message_allowance.sql:146–170, 216–225`; alerts added in `20261109210000_message_usage_alerts.sql:62`). It decides when the owner is blocked (`assertAllowance`) and what the plan shows.
- **AI provider token usage**: `record_ai_usage` from `meteredFetch` (`src/lib/ai/usage.ts`). A recovered resend makes **no** model call, so it adds no token usage. Unaffected.
- **Financial accounting**: plans and purchased extra messages (POK, `account_billing`). Money moves only through plan purchases; the allowance decides when a paid plan or extra messages are needed. The defect consumes paid-for messages, so it has an indirect financial effect.

### 2.2 Verified lifecycle today
`answerMessage` → `assertAllowance` (`request.ts:116`) → `counted(access, planInConversation(...))` (`request.ts:194`) → `persistedTurn` (`begin` → run → `finish`) → `consumeAssistantMessage` (`request.ts:113–117`) → `consume_assistant_message(p_business)`.
- `consumeAssistantMessage` **swallows RPC errors and returns `true`** (`billing/service.ts:76–83`).
- The RPC has **no request key**; it locks the payer (`account_allowance` … `for update`) and counts.
- A duplicate `begin` returns `recovered` (not an error) when the stored assistant message is not `interrupted` (`persistence.ts:146–157`), so `counted` charges again.
- Charged paths: durable plan, briefing, booking selection, chart reply, legacy `planWithoutConversation`. Not charged: confirm, onboarding answers, `workflow_test`.

### 2.3 Scenarios (verified on PostgreSQL, §2.8)

| Scenario | Before | Now (`consume_assistant_reply`) | Proof |
|---|---|---|---|
| Completed answer, server crash before counting | uncounted; a resend counted it (by accident) | uncounted until a resend; the resend counts it **once**. Without any resend it stays uncounted, as before (§2.9) | SQL test; `request-billing.test.ts` crash case |
| Counted, response to the client lost | resend → counted again | resend → `settled`, nothing added | SQL test (3 resends, usage +1) |
| Counting RPC commits but the call reports an error | error swallowed; a resend counted again | the mark committed with the count, so a resend → `settled` | same transaction (§2.6) |
| Counting RPC fails without committing | swallowed; uncounted unless resent | same, and a resend counts it once | `assistant-reply.test.ts` |
| Same `requestId` at once | second gets 409 while pending; if both reached counting: twice | the reply row lock serialises them: `charged` + `settled` | concurrency script (held lock 1.5 s) |
| Different requests, one message left (two businesses, one payer) | serialised by the payer lock; one counted | unchanged: one `charged`, one `unavailable`, `available` = 0 | concurrency script |
| Allowance exhausted when counting | not counted (contract) | not counted, left unsettled; counted once if the payer gets messages and the request is resent (same rule as a first count) | SQL test (extra message used once) |
| Allowance exhausted at a resend | `assertAllowance` refused before recovery | **fixed**: a resend of a request with a completed reply is let through to recovery (no new work); new work is still refused (§12.3) | `request-billing.test.ts` |
| New billing period | a resend counted in the current period | an **unsettled** older reply is counted in the current period (same rule as before); a counted one is never counted again | SQL test |
| Replies stored before the migration | — | read `legacy`: never counted again, including a crash-orphaned one | concurrency script (`--migration`) |
| Another business / conversation | — | `missing`: the function requires the conversation to belong to `p_business`; the key includes the conversation | SQL test |
| Failed (interrupted) turn | never counted | `missing` | SQL test |
| Conversation deleted | — | replies and marks deleted with it (existing `delete` path); counted usage stays; a later call → `missing` | SQL test |
| Onboarding question inside a planner turn (`kind = onboarding`) | counted | still counted (found while testing: an early draft that keyed on `kind in (assistant, backend_outcome)` would have stopped counting it) | SQL test |
| Requests outside a conversation | no key | unchanged: `consume_assistant_message` | `request-billing.test.ts` |
| Mixed versions | — | **not bounded by the rollout window** when the migration runs while a previous-version instance serves: its replies stay unmarked and are counted again by any later resend. Prevented by the release order, repaired by the seal procedure (§12.1) | `assistant_reply_billing_lifecycle.py` |

### 2.4 Options compared (second pass, against existing mechanisms)

| Option | Duplicate | Missing | Change | Evidence | Verdict |
|---|---|---|---|---|---|
| 1. Skip counting recovered requests | prevented | **creates** a permanent miss | code only | guard test fails with it | Rejected |
| 2a. New ledger table keyed by request (first pass proposal) | prevented | repaired by resend | table + function | — | Superseded by 2b: a second record of "this request was answered" next to the one that already exists |
| **2b. Mark on the stored reply (chosen)** | prevented | repaired by resend | **column + function**, no table | the reply row is already unique per `(conversation, request, role)`, fenced by business/user in `write_assistant_conversation`, deleted with the conversation | **EXTEND** the existing request-ownership record |
| 3. Count inside `write_assistant_conversation` `finish` | prevented | prevented even without a resend | rewrite the 98-line shared RPC (it is re-created whole by each migration that changes it); `finish` would need a "count me" flag because confirm/onboarding use it too; the conversation lock would also hold the payer lock | `wac.sql` lines 35–52 | Rejected for Phase 0: larger blast radius and couples storage to billing; reconsider only if §2.9's residual gap is measured as material |
| 4. `message_allowance_reservations` | prevented | prevented | new key column + check rewrite | `loadUsageKinds` counts every sent reservation without a campaign as a customer reply (`billing/service.ts:97–110`) | Rejected: would misreport Assistant usage as customer replies |
| 5. `ai_budget_reservations` (reserve/settle/release) | — | — | — | it limits model spend per call; it does not count plan messages | Not applicable |
| 6. A reconciliation sweep (cron) over unsettled replies | — | closes §2.9 | new background job + tracking | the mark makes such replies findable by SQL | **DEFER** (measure first: count unsettled replies older than 5 minutes) |

### 2.5 Chosen architecture
- `assistant_messages.billing`: `null` (unsettled) · `charged` · `legacy` (stored before the migration). Check: `charged` only on assistant rows.
- `consume_assistant_reply(p_business, p_conversation, p_request) → 'charged' | 'settled' | 'unavailable' | 'missing'`: locks the reply row (`for update`, joined to its conversation for the business check, interrupted rows excluded); returns `settled` if marked; otherwise calls the **unchanged** `consume_assistant_message(p_business)` and marks `charged` only if it counted. Service role only.
- `counted()` (`request.ts`): in a conversation, every request, recovered ones included, calls `consumeAssistantReply(business, conversationId, requestId)`; outside a conversation it keeps `consumeAssistantMessage`. `persistedTurn` has validated both ids as UUIDs before the work can succeed.
- Error handling unchanged in spirit: a counting error is logged and never blocks the reply already given. New: the reply stays unsettled, so its resend repairs it.
- `consumeAssistantReply` falls back to `consumeAssistantMessage` when the function is absent (`PGRST202`/`42883`), registered in `supabase/schema-requirements.json` (the existing expand → deploy → apply → check registry). Deploy order no longer matters.
- **Business contract unchanged**: one reply = one plan message, counted after it is stored, not counted when nothing is available; buckets (`monthly` then `extra`), alerts and per-business usage still come from `count_allowance_use`, untouched.

### 2.6 Database guarantees
- The count (`count_allowance_use`) and the mark are in one function call, so one transaction: either both commit or neither.
- Lock order is reply row → payer row (`account_billing` / `business_billing`, locked inside `business_allowance`). No other path locks a reply row and then a payer row in the reverse order; the existing payer-only paths are unchanged.
- Idempotency key = the reply row (`unique(conversation_id, request_id, role)`); the conversation's `business_id` is checked in the same statement.
- Concurrency is serialised by the row lock (same request) and by the payer lock (shared allowance), both proven with competing sessions.

### 2.7 Migration and rollback
- `supabase/migrations/20261231120000_assistant_reply_billing.sql` (named after the newest migration on `main`, 20261229120000). Additive: `add column if not exists … default 'legacy'` (catalog-only default, no table rewrite), `drop default`, check constraint `not valid` then `validate` (reads the table under a lighter lock), one function, grants (`revoke` from public/anon/authenticated, `execute` to `service_role`).
- **Application order:** current code first, migration second (§12.1). The reverse order, or an application rollback while the migration stays, needs the seal procedure.
- **Rollback:** application-only rollback + seal (§12.2). Dropping the column is a last resort: it is duplicate-safe on re-apply but loses every `charged`/`unavailable` mark and leaves crash-orphaned replies uncounted.
- **Production:** not applied. Needs the owner's approval, then `jq -Rs '{query: .}'` through the documented `/pg/query` route, then `scripts/db/schema-check.mjs`.

### 2.8 How it was tested
- **Database:** a disposable `public.ecr.aws/supabase/postgres:17.11.0.018` container (127.0.0.1, random port). All repository migrations replayed with the e2e harness's own `migrationPreflight`/`migrationSql` (`e2e/local.mjs`). The harness expects the Supabase storage and realtime services, so minimal local `storage.buckets/objects` and `realtime.messages/send/topic` stand-ins were created first (scratch only, not committed; billing touches neither).
- `supabase/tests/assistant_reply_billing.sql`: single session, rolled back, through the real `write_assistant_conversation` create/begin/finish/fail/delete.
- `supabase/tests/assistant_reply_billing_concurrency.py`: competing sessions, and with `--migration` the historical path (replies stored and counted by the old version, then the migration). Same conventions as `marketing_campaign_concurrency.py`; local hosts only; removes only its UUID-scoped rows.
- Related SQL tests on the migrated database: `business_billing.sql`, `assistant_identity.sql` pass. `marketing_campaigns.sql` fails before reaching billing: it calls `marketing_eligible(uuid, uuid, integer, unknown, unknown)`, a signature `20261221130000_drop_leads.sql` replaced (stale test, not this change).
- **Application:** `request-billing.test.ts` (real `request.ts` + `persistence.ts` with the in-memory conversation store; the RPC replaced by its contract, which the SQL tests prove). Run against the previous `counted()` it fails 4 of 6 tests. `assistant-reply.test.ts` covers the result mapping, the pre-migration fallback and the error path.

### 2.9 Remaining billing risks
- **A reply stored, then the process dies before counting, and the owner never resends:** stays uncounted, as before. A null mark alone does not identify it (§12.4).
- **Mixed versions:** see §12.1; not bounded by the window without the release order or the seal.
- **Exhausted allowance blocked the recovery resend:** fixed (§12.3).

## 3. Latency instrumentation (implemented)

**Carrier:** `access.session.timing` (an explicit request-scoped value set by the route), never AsyncLocalStorage (verification report R1). Requests without it (AIB, scripts, tests) run exactly as before: `timed()` returns the original promise.

**Clock:** `performance.now()` (monotonic).

**Phases** (`src/lib/business-assistant/turn-timing.ts`): `auth` (2 calls), `profile`, `body`, `allowance`, `switches`, `briefing_intent`*, `materials`, `begin`, `chart_intent`*, `chart`, `relation`*, `prior_plan`, `context`, `planner_model`* (per call), `reader` (per read), `configuration_review`*, `configuration_execute`, `title`*, `persist`, `fail`, `billing`. `*` = a model call. `otherMs` = total minus named phases (validation, composition, signing, routing inside the handler).

**Counts (revised in §13):** `modelPhases {started, failed}`, `planner {started, completed, usageUnknown, repairs, tokens}`; tokens come from the planner's own `planning.usage` sum (also in `[assistant.planning]`).

**Line** (`route.ts`): `[assistant.timing] {"business","request","mode","status","totalMs","otherMs","phases":{…:{ms,n,failed?}},"modelPhases","planner"}`. No text, prompt, answer, argument or customer data. Not written for requests refused before the body is read.

**Server vs client-perceived:** `totalMs` runs from the handler's start to the `Response`. The owner additionally waits for TLS, proxy, Next routing, upload of the body, download and React render. To measure the gap at no cost: in the browser's Network panel, note a request's duration and its `requestId` (request payload), and compare with the `[assistant.timing]` line carrying the same `request`. Time before the handler (Next routing, body upload) is not measurable from inside the route.

**Behaviour unchanged:** the same functions run in the same order; `measure` starts the work synchronously and returns/throws the same value/error (tested); error stage tags (`atStage`) wrap the same error objects; the planner characterization snapshot is unchanged; the whole suite passes. Two existing route tests pinned the exact `access` object given to the planner; they now also accept `session.timing` (tenant fields still exact).

**Not added:** tracking events (`capabilities.ts`): this is a log, not a capability. Reading it needs the server log (Coolify). Owner decides later whether it should become a `capability_events` record for Shëndeti.

## 3A. Timing as the source of progress statuses (assessed, not implemented)

**Finding:** the `timed()` call sites are the execution boundaries a status would describe. They are the right single hook; a second set of lifecycle hooks is not needed.

| Requirement | Verified against the code | Consequence for M1 |
|---|---|---|
| Same boundaries | 21 phases wrap the real calls (`service.ts:488, 659–686, 791–792, 956–961`; `request.ts:121–254`; `persistence.ts:145–219`) | Extend `TurnTiming.measure` with an optional observer; do not add calls elsewhere |
| Actual execution, not simulated | a phase starts when its work starts (tested: synchronous start) and ends when it settles | Emit "started" from `measure` and nothing on a timer; no progress percentages |
| Works with streaming off | timing is created by the route for every request; no stream involved | The observer is optional: no stream → no observer, timing unchanged |
| Delivery failure cannot interrupt work | `measure` never throws its own error (tested) | The observer must be called inside `try/catch` and must not be awaited |
| No model calls | the hook only records | Status text from a fixed table, never generated |
| No sensitive data | the summary holds codes and numbers only (tested: no message text) | Status events carry a phase code + an optional registry code (below), never arguments, queries or results |
| AsyncLocalStorage rule | carried on `access.session.timing` (explicit) | The observer lives on the same field; the frozen ALS count (7) stays |

**What a phase cannot say yet:** which reader or which configuration step. A `measure(phase, work, detail?)` with a **registry code** as `detail` (a reader kind from `READER_CONTRACTS`, an operation key from the operation catalog) is enough. The code is already validated at those call sites (`checked.args` / `plan.steps`).

## 3B. Intelligence-aware statuses (assessed)

| Status (owner) | Deterministic source | Exists? |
|---|---|---|
| Understanding the request | `planner_model` started (attempt 1) | yes |
| Checking business information | `context` (`readPlanning`) or `reader` with the catalog search | yes |
| Reading orders / customers / products | `reader` + the reader kind → `READER_CONTRACTS[kind].module` (`reader-contracts.ts:62`) | yes, needs the `detail` code |
| Comparing reporting periods | `reader` kind `analytics` with a structured comparison argument (validated schema, not the owner's words) | yes, needs the `detail` code |
| Preparing a configuration change | `configuration_review` then `configuration_execute` (+ operation key → catalog `title`) | yes |
| Preparing the final response | `persist` started | yes |
| Retrying | `planner.repairs` incremented | yes (counter exists) |

- **Do not reuse** `src/lib/tracking/labels.ts` for owner text: it is labelled "Display names for Platform Admin". Owner status text is UI text (allowed by AGENTS.md) and belongs next to the panel, keyed by phase code and module code.
- **Never** show planner `search` queries, reader arguments, reader results or model output in a status (private context; chain-of-thought rule).
- Reader availability (`off` reasons) is the parallel audit's P0-2. If statuses read reader metadata from the same registry, they stay consistent with it automatically (§10).

## 4. Infrastructure verification (owner-run; nothing executed)

Prerequisites: the Live Assistant partner stream is on `origin/main` (72e809d5). Verify the deployed version includes it first. The partner link's token is a secret: never paste it into a chat, a ticket or a shell history.

**4.1 Proxy buffering and progressive delivery (existing NDJSON stream).**
1. On a device, open `https://www.agjenti.app/live-assistant`, start a session, press **Kopjo linkun për partnerin**.
2. In a terminal, read the link without echoing it, and convert the page path to the stream path:
```bash
read -rs PARTNER && STREAM="${PARTNER/\/live-assistant\/partner\//\/api\/live-assistant\/shared\/}" && echo ok
```
3. Headers only (20 s), no content shown:
```bash
curl -s -N -D - -o /dev/null --max-time 20 "$STREAM" | grep -iE '^(HTTP|content-type|content-encoding|transfer-encoding|cache-control|server|via|x-accel)'
```
Expect `content-type: application/x-ndjson`, **no** `content-encoding`, `transfer-encoding: chunked` (HTTP/1.1) or HTTP/2.
4. Arrival times and sizes only (never the content), for 3 minutes:
```bash
curl -s -N --max-time 180 "$STREAM" | perl -MTime::HiRes=time -ne 'BEGIN{$|=1;$t=time} printf "%7.2fs %5d bytes\n", time-$t, length'
```
Expect the snapshot lines at ~0 s, then a 1-byte line every ~8 s (ping). While it runs, say something or add a photo on the main device: a line must appear within ~1 s.
- **Buffered:** nothing for a long time, then many lines at once (or only at the end).
- **Idle connections:** pings keep arriving and `curl` does not exit before 180 s. An exit at a round number (60/100/120 s) points to a proxy idle or read timeout.
5. Press **Ndalo** on the main device afterwards (closes the room).

**4.2 Instances and rolling deployments (Coolify).**
- UI: the application's configuration → deployment/replica settings; note the replica count and whether it is a Docker Swarm or a single-server Docker deployment.
- On the server (SSH), count running containers of the app:
```bash
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | grep -i agjenti
```
- During a redeploy, watch it every second; two containers of the app at once = a rolling window:
```bash
watch -n1 "docker ps --format '{{.Names}}\t{{.Status}}' | grep -i agjenti"
```
- **Whether a request and a later Stop can reach different instances:** only if two app containers receive traffic at the same time (replicas > 1, or the rolling window). The repository configures no sticky routing. Indirect check with the Live Assistant: during the rolling window, reload the partner page repeatedly; an "unknown link" answer on some loads means requests reach a process without the room.

**4.3 What this proves.** A progressive NDJSON GET proves that the proxy does not buffer **this** route's chunked responses. It is strong but not definitive evidence for the future **POST** `text/event-stream`: some proxies treat `text/event-stream` specially (flush immediately) and others buffer by content type or apply compression. Phase 1 must still check its own stream behind the admin-only switch. A buffered NDJSON result is not a final NO either, for the same reason.

## 5. Newly found risks, reassessed

| Finding | Pre-existing? | Streaming effect | Blocks | Separate task? |
|---|---|---|---|---|
| Two-minute pending lock (`migo_busy`) | yes (design: stale pending recovery) | Stop-as-detach + immediate new message → more 409s | Phase 2 needs honest text (F2), not a blocker for Phase 1 | no |
| Superseding a still-running turn (> 2 min) | yes; needs a turn > 2 min (planner worst case ~5×45 s + reviews) | none on execution; Stop shortens turns | none | **yes**: align the lock with the maximum turn (300 s) (migration) |
| Configuration mutations in plan turns | by design (applied when no authored content) | statuses must never imply "nothing changed"; Stop must detach (already by the `effect` flag) | Phase 2 test F13 must include configuration execution | no |
| `after(fn)` first registered after close never runs | yes (Next source); affects confirm of `knowledge.answer_request` / `conversations.learn` if the owner disconnects first; the cron recovers customer work | the plan path registers no `after(fn)`; a stream keeps the response open longer, which lowers the chance | none | **yes** (customer-adjacent): register the continuation before the work, or use `after(promise)` |
| No usage recorded for aborted model calls | yes (timeouts) | Phase 2 makes it more frequent | Phase 2 needs the owner's acceptance (or an estimate) | **yes**, shared metering |
| Zero-token usage row after body interruption | INFERRED, rare | slightly more frequent in Phase 2 | none | **yes**, shared metering (`record` should skip an unreadable body) |
| New: exhausted allowance blocks the recovery resend | yes | broken streams lead to more resends | none | small UX task |

## 6. M0 branch (`feat/assistant-streaming-m0`, 67a42aab), not modified

- **Conflicts:** `git merge-tree` against `origin/main`: **none** (M0 adds files only).
- **Its tests on latest main + this branch:** copied temporarily into this worktree, run, then deleted: **5 files passed, 38 tests passed, 42 todo**. That includes the frozen AsyncLocalStorage count (this branch adds none) and the metering baseline.
- **Reusable:** `stream-protocol.ts`, `stream-policy.ts`, `stream.fixture.ts`, the baseline and boundary tests, the M1/M2 todo lists.
- **Outdated assumptions:** "no streaming code in `src/`" (Live Assistant); the client contract's "manual resend reuses the requestId" is safe for execution and, once §2.5's migration is applied, no longer charges again; the feasibility latency numbers are lower bounds.
- **Snapshot drift:** M0 has no snapshot. The planner characterization snapshot changed on main after M0's planning base; M0's "no snapshot change" now means "unchanged from main def24a36". This branch keeps it unchanged.
- **Dependency baseline:** M0 adds two `reachable-from-app` known violations for its unused modules. They must be removed when M1 wires them, or they hide a future orphan.
- **Missing tests:** duplicate charge (now here, `it.fails`); Stop vs configuration execution (F13); the 2-minute busy reply after a detach (F2); a stream breaking after `finish` but before billing.
- **Architectural correction for M1:** `Access.session` now has `timing`; M1's `turn` (progress + signal) belongs next to it as another explicit field. The `timed()` call sites are the same points where statuses would be emitted. M1 should emit from them instead of adding a second set of hooks.

## 7. Phase status

- **Phase 0:** billing fix implemented and proven locally (B0 locally closed); instrumentation done; **pending:** applying the migration in production (owner approval), the proxy and replica checks (§4, owner-run), and a week of `[assistant.timing]` data (needs a deployment).
- **Phase 1: not ready.** Missing: the production migration + deployment (B0 in production), the proxy result (B1), the timing data (B4), the M0 rebase onto main (B9), and a decision on the status-point design (§3A).

## 8. Checks run (this branch, second pass)

| Check | Result |
|---|---|
| Full `vitest run` (no API key) | **598 files, 4719 passed, 0 failed, 0 expected fail**, 165 skipped |
| New/changed tests against the previous `counted()` | 4 of 6 `request-billing` tests fail (proves they detect the defect); restored |
| Route tests | 122 passed. Their billing mocks gained `consumeAssistantReply`; two booking/briefing assertions now expect the keyed call (still exactly once) instead of the old one |
| SQL: `assistant_reply_billing.sql`, `business_billing.sql`, `assistant_identity.sql` | pass (fresh replay of 253 migrations; again after rollback + re-apply) |
| SQL: competing transactions + historical rows + old-version compatibility | pass |
| `schema-requirements.test.ts` | pass (new entry) |
| Characterization snapshot | unchanged (no `.snap` in the diff) |
| `tsc --noEmit`, `eslint` (changed files), `next build` | clean / clean / compiled |
| `yarn aib:smoke` | 3 `cust.*` replay mismatches ("expected process_reply, got process_observation"). **Bisect (60369aaa good → def24a36 bad): first bad commit f4e20eba** (2026-12-14, article quantities): customer-agent replay data not re-recorded. Not this branch; customer-agent group work |
| `yarn deps:check` | On untouched `main`: depcruise clean, module pairs fail `lib/integrations ↔ lib/products` (§16: folder-level, predates f4e20eba). In this worktree depcruise also reports `transcription.ts → openai`: the known-violation baseline stores the `node_modules` path, which differs through this worktree's symlinked `node_modules`. No new violation from this branch |

## 9. Existing mechanisms: reuse matrix

| Mechanism (implementation) | Used for | Decision | Evidence / reason |
|---|---|---|---|
| Request ownership + idempotency: `write_assistant_conversation` begin/finish, `unique(conversation_id, request_id, role)`, `pending_request` fence | billing key | **EXTEND** (one column) | Already unique per request, business-fenced, deleted with the conversation; avoids a second "was answered" record |
| Allowance counting: `consume_assistant_message` → `business_allowance` (payer lock) → `count_allowance_use` | counting | **REUSE unchanged** | Called inside the new function: buckets, alerts and usage rows stay single-sourced |
| `message_allowance_reservations` | — | **KEEP ISOLATED** | Keyed to queue jobs/campaigns; would corrupt `loadUsageKinds` |
| `ai_budget_reservations` | — | **KEEP ISOLATED** | Model-spend limits, not plan messages |
| Transactional `finish_*` RPC pattern | — | **DEFER** (option 3) | Strongest guarantee, largest blast radius |
| Recovery: stale-pending supersede (2 min), customer crons (`claim_*`, `reconcile_order_submission`) | billing sweep | **DEFER** | No Assistant billing sweep exists; measure unsettled replies first |
| Expand/contract registry `supabase/schema-requirements.json` + `schema-check.mjs` | migration rollout | **REUSE** | Found this pass; gives the pre-migration fallback and the post-apply check |
| e2e harness `migrationPreflight`/`migrationSql`, SQL test + concurrency script conventions | database proof | **REUSE** | Same as `business_billing.sql`, `marketing_campaign_concurrency.py` |
| `turn-timing.ts` (this branch) | latency; future status points | **REUSE** for M1 (§3A) | Avoids a second hook set |
| Planner + `planAttempts` (`service.ts`) | statuses | **REUSE** (observe only) | Phases already wrap model calls and repairs |
| Reader registry `READER_CONTRACTS` (`reader-contracts.ts`) | status detail | **REUSE** (code → module) | Same registry the parallel audit makes the capability source |
| Operation catalog (`actions/operations/catalog.ts`, titles) | configuration status | **REUSE** | Titles already exist per operation |
| Configuration review/execution (`reviewConfigurationRequest`, `prepare/executeConfigurationPlan`) | status boundaries; Stop rules | **REUSE** (observe only) | F13 still needs a Stop test |
| Effect tracking (`turn.effect`, `markPossibleEffect`) | Stop (Phase 2) | **REUSE** | Unchanged |
| Confirmation/tickets (`ticket.ts`, `executeReviewed`) | — | unchanged | Confirm turns are not counted (verified) |
| Tracking: `capabilities.ts`, `system-events.ts`, `labels.ts` | — | **DEFER** promotion of timing to events; **do not reuse** admin labels for owner text | Timing is a log line; labels are admin-facing |
| Model Port / `meteredFetch` / usage metering (`src/lib/ai`) | — | unchanged | Aborted-call metering stays a separate task (§5) |
| Generative UI blocks (`assistant_messages.blocks`) | — | **KEEP ISOLATED** from statuses | Statuses are transient progress, blocks are stored answers |
| Live Assistant NDJSON stream | infra probe only | **REUSE** for §4 | In-process rooms; not a transport for the Assistant |
| M0 `stream-protocol`/`stream-policy` | Phase 1 protocol | **REUSE** after rebase | §6 |
| Agent Core / customer intent interpretation (`orchestration/interpret.ts`), context selection, conversation memory, knowledge retrieval, experience/lessons readers | — | **not touched**; no reuse needed for billing or timing | Statuses reference their reader kinds only (`experience`, `lesson`, …) |

No component was classified CREATE NEW except the column and function in §2.5, which extend an existing record. The first-pass ledger table was dropped in favour of it.

## 10. Parallel workstream (information-coverage audit)

Superseded by §15 (refreshed inventory: the parallel branch now has a commit).

| Its proposal | Files | Overlap with this branch | Coordination |
|---|---|---|---|
| P0-2 switch-aware reader catalog (`assistantDisplay`/`ownerAccess`) | `service.ts` | textual: `service.ts:961` now wraps `assistantDisplay` in `timed(…"context")` | Keep the wrapper when editing that line; reader `off` reasons should feed §3B statuses from the same registry |
| P0-1 order summary scope, P0-3 leads text, P0-4 fulfillment config | readers, prompts, `reader-contracts.ts` | none in code; `reader` phase wraps `runReader` generically | none |
| P1-7 usage/allowance reader | `billing/service.ts` | same file: this branch adds `consumeAssistantReply` | A reader must use `loadBillingUsage` (unchanged); "messages left" stays consistent because counting is still single-sourced |
| "Reader registry as single capability source" | `reader-contracts.ts`, catalog | aligned | §3B depends on it; do not create a separate status registry |
| Prompt and context-diet changes | `prompts/asistenti/*`, `service.ts` `askModel` | `askModel` create call is wrapped by `timed("planner_model")`; tokens come from `planning.usage` | Keep the wrapper; the token fields will show any prompt-size gain |

Merge order: either first; the conflicts are a few wrapper lines.

## 11. Shared intelligence opportunities (future phases, not done)
- Status points from `measure` + registry codes (§3A/§3B) instead of planner-written progress text.
- The `[assistant.timing]` planner tokens give the parallel audit's context-diet work a measured before/after.
- An unsettled-reply measure, only once billing intent is recorded (§12.4): a null mark alone is not a missing charge.

---

# Final adversarial review (2026-12-16, third pass)

Continues from 1f45a3e8. Changes made in this pass are listed in §18. Everything ran locally; zero paid model calls.

## 12. Billing lifecycle findings

### 12.1 Mixed application versions (`assistant_reply_billing_lifecycle.py`, real PostgreSQL)
| Sequence | Outcome | Bounded by the rollout window? |
|---|---|---|
| Migration applied while a previous-version instance serves; it stores and counts a reply (mark stays null); the same request is resent days later to a current instance | **counted again** (test step 1: `charged`, usage +1, 3 days later) | **No.** The unmarked reply stays exposed for as long as it can be resent |
| Current instance stored and counted (`charged`); a resend reaches a previous-version instance | counted again by `consume_assistant_message`; the mark is kept, so later resends to current instances add nothing (step 2) | Yes: only while a previous-version instance serves |
| Current code everywhere first (it falls back to the old function: no column yet), migration second | every earlier reply reads `legacy`, no duplicate (step 4) | — |
| …and a request in flight while the migration commits (stored before, counted after) | reads `legacy` → `settled`: **that one reply is never counted** (step 4) | one request per in-flight turn at the commit instant |
| PostgREST has not yet reloaded its schema after the migration | the current code falls back to the old function and leaves the mark null: same exposure as row 1 for those seconds | the migration now ends with `notify pgrst, 'reload schema'` (55 migrations already do) |

**Correction to the earlier report:** the risk is not bounded by the deployment window. It is avoided by the order *code first, migration second*, which the existing expand → deploy → apply → check registry (`schema-requirements.json`) already prescribes, and repaired by sealing (`supabase/operations/assistant_reply_billing_seal.sql`, step 1b: marks unmarked replies stored in a given time window as `legacy`; replies outside the window are untouched).

### 12.2 Rollback semantics
| Situation | Schema | Application | Billing state | Financial effect |
|---|---|---|---|---|
| Application rolled back, migration kept | compatible (old code ignores the column) | works | `charged`/`unavailable` marks kept; replies written meanwhile stay null | resends to old instances count again (as before the fix); after rolling forward, the null window must be **sealed**, else its replies are counted again on resend |
| Migration rolled back (column + function dropped) | compatible | current code falls back (tested) | **all marks lost** | as before the fix (resends count again) |
| Migration re-applied | — | — | every existing reply becomes `legacy`, including the dropped window and crash-orphaned replies (step 3) | no duplicates; those orphans are never counted |

**Recommended recovery procedure:** roll back the application only; keep the column. When the current version serves everywhere again, run the seal over `[previous version started, current version everywhere)`. Never drop the column in production unless the migration itself is faulty. Each step needs the owner's approval; none was executed.

### 12.3 Exhausted allowance and recovery
Traced: `answerMessage` → `assertAllowance` (refuses when `available ≤ 0`) runs **before** `persistedTurn`, so an owner whose messages ran out could not get back an answer already given and paid for. Fixed in this pass with the smallest change: when the allowance is exhausted, `recoversStoredReply` reads the request's stored reply **as the owner** (row-level security, the same read `persistedTurn` uses for recovery, now one helper). If it is completed, the request proceeds to `persistedTurn`, whose `begin` returns the stored reply (or 409 on a fingerprint mismatch). Nothing executes and nothing is counted. New work and requests without a completed reply are still refused (tests; the recovery test fails against the previous check).
Implications: one extra owner-scoped read, only when the allowance is exhausted. A resend still passes the pre-existing `briefing_intent` utility model call (composed answers off) before `begin`; that is the case for every resend today and is noted for Phase 2.

### 12.4 What a null mark means (observability)
| Case | Mark | Distinguishable from existing metadata? |
|---|---|---|
| Interrupted turn | null | yes (`kind = interrupted`) |
| Onboarding question the Assistant asks on its own (`ask`) | null | yes: no user row with the same `request_id` |
| Confirmation reply (`mode: confirm`) | null | **no**: same row shapes; the mode only exists inside the fingerprint hash, which includes a secret token |
| Onboarding answer (`answerOnboarding`, mode `plan`) | null | **no** |
| Exhausted allowance when counting | `unavailable` (**new in this pass**) | yes |
| Process died before counting, or the counting call failed | null | **no** (same as a confirmation reply) |
| Previous-version reply during an out-of-order rollout | null | only by time window |
| Stored before the migration | `legacy` | yes |
**Conclusion:** a null mark is not proof of a missing charge. Classifying the remainder needs the billing intent recorded when the turn begins (for example a `billable` flag in the begin payload, written by `write_assistant_conversation`). That changes the shared conversation RPC, so **it needs a separate approval**. No measurement or cron was built.

### 12.5 Billing periods
The previous "new period" test moved `created_at` and a counter. It is replaced by a test that drives `account_allowance`'s own period selection: a paid plan's period depends only on `now()` and `billing_anchor`, so moving the anchor back is the clock moving forward. `account_allowance` then selects the next period and opens its usage row itself. Verified: a period-1 reply counted once is never counted again in period 2; a period-1 reply whose count never ran is counted once, in period 2 (the period of its recovery, the same rule as before the fix); period-1 account and business usage are unchanged; monthly allowance exhausted → the extra message is used; then `unavailable`; no duplicate after exhaustion. The free plan's calendar month cannot be moved without clock control and was not tested.

## 13. Timing accuracy
| Question | Finding | Change |
|---|---|---|
| Nested phases | none today (checked every call site: `prior_plan` has no model call, readers call no model, configuration review/execution are siblings of `planner_model`) | — |
| Concurrent phases | none today | — |
| Could `otherMs` double-count? | **yes, if phases ever nest or overlap**: it subtracted the sum of phase times | `otherMs` is now total minus the **union** of phase intervals; per-phase `ms` stay inclusive (tests: nested, concurrent, open-at-summary) |
| Multiple reads, planner retries | counted per call (`n`); repairs counted | unchanged |
| Errors, early returns | `measure` records in `finally` | failures are counted per phase (`failed`) |
| SDK retries | invisible without touching the shared client; the planner uses `maxRetries: 0` | documented, unchanged |
| Recovered requests | only auth, profile, body, allowance, (briefing_intent), begin, billing | — |
| Requests without timing | `timed()` returns the original promise | unchanged |
| Token aggregation | **duplicated** the planner's existing `planning.usage` sum | removed; timing now receives `planning.usage` (plus `reasoning`, added there and to `[assistant.planning]`) |
| Confirmation execution | `executeReviewed` is not wrapped: its time is in `otherMs` | noted for M1 |

Counts are now explicit: `modelPhases.started` (an upper bound on model calls: `briefingQuestion` returns early without an API key, for example), `modelPhases.failed`, `planner.started` (timed calls), `planner.completed` (responses received, `planning.usage.calls`), `planner.usageUnknown` (started minus completed: thrown or aborted, possibly billed by the provider), `planner.tokens` (reported by completed responses). Utility-model tokens are not in the timing line; they are in `ai_usage` (metering unchanged).

## 14. Status-point contract (design approved; not implemented)
Rule 1: **no status before the durable turn has begun as new work** (`begin` returned a new turn). Recovered resends and refused requests show no progress, only their result. This makes every status accurate on recovery.
Rule 2: statuses are emitted when a phase **starts**, from `measure`, never on a timer. Delivery runs in `try/catch`, is not awaited, and never affects the turn.
Rule 3: a status carries a phase code and, where listed, one validated registry code; never text from the model, queries, arguments, results or business data. Owner text is UI copy keyed by these codes (no new registry, no model call).

| Phase code | Execution boundary | Registry code | Owner meaning | Side effects | Repeats | Interruptible (Phase 2) |
|---|---|---|---|---|---|---|
| `auth` `profile` `body` `allowance` `switches` `briefing_intent` `materials` `begin` | before the turn begins | — | **no status** (Rule 1) | `begin` stores the message | — | — |
| `chart_intent` | order-chart question check (model) | — | Understanding the request | none | once | yes (abort) |
| `chart` | order chart built | — | Building the order chart | none (read) | once | yes |
| `relation` | is the new message a new objective (model) | — | Checking the open plan | none | once | yes |
| `prior_plan` | stored plan rechecked | — | Checking the open plan | none (read) | once | yes |
| `context` | planner context and display settings | — | Reading your business setup | none (read) | ≤ 2 | yes |
| `planner_model` | one planner call | attempt number (1–4) | 1: Working out the answer · >1: Checking the answer again | none | ≤ 4 | yes, but usage unknown (§13) |
| `reader` | one read | reader kind → `READER_CONTRACTS[kind].module` (e.g. `orders`, `analytics`); catalog search: none | Reading orders / products / … · comparison readers: Comparing periods (from the validated arguments' shape, never wording) · search: Looking through your catalog | none (read) | ≤ 3 | yes |
| `configuration_review` | review of a requested change (model) | operation keys of the steps | Reviewing the change | none | ≤ 1 per plan | yes |
| `configuration_execute` | plan prepared **and executed** | operation keys (catalog titles) | **Applying the change** (never "preparing") | **yes: writes** | once | **no**: Stop must detach, never abort (`turn.effect`) |
| `title` | conversation title (model) | — | no status | none | once | — |
| `persist` | reply stored, conversation re-read | — | **Saving the answer** (the answer already exists; not "writing the answer") | yes: stored reply | once | no |
| `fail` `billing` | failure stored / message counted | — | no status | yes | once | no |

Not available from timing, so not promised: progress inside a phase, percentages, "almost done".

## 15. Cross-branch integration (refreshed)
- `origin/main` = `main` = def24a36. Active Assistant branches: this one, and **`fix/assistant-p0-correctness` (ff61d36e, committed 09:58)** plus **uncommitted** work in its worktree (`fulfillment-reader.ts`, `fulfillment/config.ts`, `settings/operations.ts`, `settings/store.ts`, new `settings/fulfillment-change.ts`, **`supabase/migrations/20261230120000_fulfillment_revision.sql`**, its rollback and a concurrency test). It was read, not modified.
- **Migration version collision found and fixed:** this branch's migration was also `20261230120000`. Renamed to **`20261231120000_assistant_reply_billing.sql`** (references, registry and tests updated).

| Area | This branch | p0-correctness (committed + pending) | Conflict | Order |
|---|---|---|---|---|
| `service.ts` | `timed()` wrappers; `planning.usage.reasoning`; timing gets `planning.usage` | reader switches into `readerCatalog`, `planning.switches` | `git merge-tree`: clean; the merged file keeps `timed(…"context", assistantDisplay…)` | either |
| `request.ts` | `counted` key; allowance recovery | none | none | either |
| `billing/service.ts` | `consumeAssistantReply` | none | none | — |
| `persistence.ts` | `storedReply` helper | none | none | — |
| `reader-contracts.ts`, reader catalog | — | switches, `off` reasons | none | statuses (§14) must read `module` from the merged registry |
| Operation registry (`actions/operations/search.ts`), capability registry (`registry/business-capabilities.ts` + snapshot) | — | changed | none | — |
| Planner input / characterization snapshot | input unchanged, snapshot unchanged | snapshot changed (prompt and catalog) | none; after both merge the snapshot is theirs | theirs defines the snapshot |
| Migrations / `schema-requirements.json` | 20261231120000 + registry entry | 20261230120000 (pending, no registry entry yet) | none after the rename; both append to the registry → a trivial textual merge | theirs first (lower version) |
| Instrumentation | — | future context/prompt changes | — | keep `timed("planner_model")` around `responses.create` and the `planning.usage` sums; the `planner.tokens` line is the before/after measure for their context work |

## 16. Baseline failures on `main` (not fixed here)
- **`aib:smoke`:** bisected to **f4e20eba** (2026-12-14). That commit deliberately re-reads an order item that has nothing to ask, to read how many articles the customer said (`productQuestionsOpened`: `ready && f.id === orderQuantityField`). The replays expect the reply call and get a second interpretation call. The fixtures are **stale against an intended behaviour change**, but the change also adds **one more model call** to such turns (latency and cost) that no gate has measured. Re-recording costs paid calls and belongs to the customer-agent groups (AGENTS.md).
- **Module pairs `lib/integrations ↔ lib/products`:** `products/linked-sync.ts` → `integrations/zana`, `integrations/linked-catalog`; `integrations/linked-catalog.ts` → `products/catalog` (`PRODUCT_DESCRIPTION_MAX`, added 400cab0a, 2026-12-13). It is a folder-level pair, **not a file-level cycle**: `products/catalog.ts` imports nothing from integrations, and the constant is used inside a function. So there is **no initialisation-order risk**; it is a layering violation. (Correction: earlier passes attributed it to f4e20eba.)
- **Before a combined release:** full vitest; `tsc`; `next build`; the SQL tests of every included migration on a fresh replay; `deps:check` (with the pair either fixed or accepted by the owner); `aib:smoke` re-recorded by its owners, or accepted as failing with the reason above.

## 17. Release verdict: **CONDITIONAL GO**
Code and database behaviour are proven locally. Production use is GO only with all of the following:
1. Owner approval to merge, deploy and apply the migration.
2. **Order:** deploy the application everywhere first; only then apply `20261231120000_assistant_reply_billing.sql` (through `/pg/query`, wrapped in `begin; … commit;` so it applies whole; its last statement reloads PostgREST), then the read-only verification in §19.1 (`schema-check.mjs` alone is not enough). Never apply it while a previous-version instance can serve.
3. Do not apply it during a deployment or an application rollback. If the application is ever rolled back afterwards, roll forward as in §19.3.
4. Merge `fix/assistant-p0-correctness` first if both are released together (lower migration version), then this branch; re-run the checks in §16.
5. Owner-run infrastructure checks (§4) before Phase 1, and a week of `[assistant.timing]` lines.
Known and accepted if approved: one in-flight reply can stay uncounted at the instant of migration; crash-orphaned replies stay uncounted unless resent; null marks cannot yet be classified (§12.4).

## 18. Changes in this pass, and evidence
- Billing: `unavailable` mark; `notify pgrst`; migration renamed to `20261231120000`; seal procedure `supabase/operations/assistant_reply_billing_seal.sql`; recovery with an exhausted allowance (`persistence.ts` `storedReply`/`recoversStoredReply`, `request.ts`).
- Timing: union-based `otherMs`, per-phase failures, `modelPhases`, `planner` (started/completed/usageUnknown/repairs/tokens) from `planning.usage`; `[assistant.planning]` gains `reasoning`.
- Tests: `assistant_reply_billing_lifecycle.py` (new: mixed versions, seal, rollback, re-apply, release order, in-flight request); a real period-rollover test in `assistant_reply_billing.sql`; exhausted-allowance recovery tests (the recovery test fails against the previous check); timing tests for nesting, concurrency, open phases and the new counts.

## 19. Release-readiness checks (closing pass)

### 19.1 PostgREST activation (measured locally)
- The Supabase Postgres image ships the `pgrst_ddl_watch` event trigger, so any DDL notifies PostgREST on commit; the migration's own `notify pgrst` is a second signal.
- Measured on a disposable stack (Postgres 17.11 image, PostgREST 16.5, all 252 earlier migrations replayed, 531 public functions): from the migration's commit to PostgREST serving `consume_assistant_reply`: **57 ms**; generic new functions: **69–76 ms** (with or without `notify`). During that gap PostgREST answered `PGRST202` (9 times in the polling loop), which the application treats as "not applied": it counts with `consume_assistant_message` and leaves the mark null. On an empty schema the gap was 30–41 ms, so it grows with schema size; production (network, load, more than one PostgREST process) is **not measured**.
- **Database objects ≠ RPC availability.** `scripts/db/schema-check.mjs` reads the catalog only, checks functions by name only, and exits 0 when a migration is simply *pending* (exit 1 only when *partly* present). It does not prove PostgREST sees the function.

**Read-only post-migration verification** (owner-run, after step 3 of the rollout):
1. `node scripts/db/schema-check.mjs | grep '20261231120000_assistant_reply_billing'` must print `applied`, not `pending` (do not rely on the exit code).
2. Catalog, through `/pg/query` (read-only): `select to_regprocedure('public.consume_assistant_reply(uuid,uuid,uuid)') is not null, has_function_privilege('service_role','public.consume_assistant_reply(uuid,uuid,uuid)','execute'), not has_function_privilege('anon','public.consume_assistant_reply(uuid,uuid,uuid)','execute'), not has_function_privilege('authenticated','public.consume_assistant_reply(uuid,uuid,uuid)','execute'), (select count(*) from information_schema.columns where table_name='assistant_messages' and column_name='billing') = 1;` → all true.
3. PostgREST, read-only: `GET $NEXT_PUBLIC_SUPABASE_URL/rest/v1/` with the service key and `Accept: application/openapi+json`; the `paths` must contain `/rpc/consume_assistant_reply` (verified locally: present after reload). Record this moment as `T1`.
4. Optional end-to-end probe that cannot count anything: `POST /rest/v1/rpc/consume_assistant_reply` with three **random** UUIDs must return `"missing"` (locally: `"missing"`, usage unchanged). The function returns before any count when no reply of that business matches; it locks no payer row.
5. After `T1` + 5 minutes (any reply counted by the fallback has been stored and counted long before), count the exposure read-only: `select count(*) from assistant_messages where role='assistant' and kind <> 'interrupted' and billing is null and created_at < :T1;` (**no lower bound**: the migration stamped every existing row `legacy`, so every null row before `T1` is an in-flight or reload-gap reply; a lower bound `T0` misses in-flight replies, whose `created_at` is their transaction's start, §21.1). Zero: done. Non-zero: these are fallback-counted replies, or non-billable/crashed ones; seal only with owner approval (§19.2).

**Draining Assistant requests during the migration:** no pause or maintenance switch exists for the Assistant, so draining means new infrastructure or stopping the application. Against an exposure of tens of milliseconds, applying at a quiet time plus steps 4–5 is simpler and sufficient. Draining is worth it only if production shows a long reload gap.

### 19.2 What the seal does and does not do
`assistant_reply_billing_seal.sql` sets `billing = 'legacy'` on assistant replies (not interrupted) with a null mark created in a given window. Two uses, two windows:
- **Initial activation (once):** `since = '-infinity'`, `until = T1` (§19.1 step 5).
- **After an application rollback:** `[moment the previous version first served, moment the current version serves everywhere)`, per §19.3. Never with a lower bound earlier than that rollback: it would seal replies the current version left null on purpose (non-billable turns).
- It **prevents future** duplicate counting of the selected replies.
- It **does not prove** they were counted before: a null mark is also a confirmation reply, an onboarding answer, a crash before counting or a failed counting call (§12.4).
- It **does not reverse** duplicates already incurred (counts on resends before the seal stay counted).
- It **can permanently classify genuinely uncounted replies as `legacy`**: after it, they are never counted.
- It changes production data and therefore needs the owner's approval each time.

### 19.3 Rolling forward after an application rollback (race and safe sequence)
**Race in the earlier sequence** ("roll forward, then seal"): while the rollout runs and before the seal, a current instance can receive a resend of a reply the previous version counted and left null, and count it again. The window is the rollout duration plus the time until the seal runs.
**Safe sequence (no race), at the cost of a short Assistant outage:**
1. Stop every previous-version instance, so nothing serves (a stop-then-start deployment instead of a rolling one).
2. Seal `[moment the previous version first served, now)`.
3. Start the current version.
Nothing can count between 2 and 3 because nothing serves.
**If an outage is not acceptable:** seal `[previous version first served, Ta)` at `Ta` while the previous version still serves everything; roll forward; seal `[Ta, all current)` immediately after. Residual risk: a reply stored in `[Ta, all current)` that is resent to a current instance before the second seal.

## 20. Recorded future tasks (not Phase 0, not Phase 1 prerequisites)
1. **Billing reconciliation (separate billing task):** record billing intent when a turn begins so a null mark can be classified (§12.4); only then measure unsettled replies or consider a sweep. Requires a change to `write_assistant_conversation` and a migration: explicitly out of scope now.
2. **Recovery with zero model calls (optimisation candidate):** a resend that recovers a completed reply still runs the pre-`begin` `briefing_intent` utility call when composed answers are off. Goal: recovering a completed reply makes no model call while keeping authorization, ownership, fingerprint validation, billing settlement and request idempotency.
3. **Status coverage:** confirmation execution (`executeReviewed`) is not a timed phase; its time is inside `otherMs`. Phase 1 must decide whether it becomes a phase before showing statuses for confirmations. No hook was added.

## 21. Approved corrections from the combined review (P1-1, P1-2)

Both were found by the independent combined review (`business-assistant-combined-integration-review.md` on
`review/combined-integration`) and approved by the owner on 2026-12-16. Verified on disposable local PostgreSQL 17.11
(Supabase image) with 2,000,000 seeded `assistant_messages` rows (520 MB), and through postgres-meta v0.100.0, the
service behind `/pg/query`. Nothing touched production.

### 21.1 P1-1: activation window has no lower bound
- **Cause.** `created_at` defaults to `now()`, the start of the writing transaction. A reply whose transaction began
  before the migration and wrote while step 1 held the table commits after `T0` with a null mark, and with a
  `created_at` before `T0`.
- **Reproduced (M).** The real migration, the real seal script and a real in-flight transaction (begun 2.05 s before
  `T0`):
  - the old window `[T0, T1)` selected **nothing**;
  - `created_at < T1` selected exactly the in-flight assistant reply;
  - the seal (`since=-infinity`) marked only that reply `legacy`;
  - the in-flight user row, an in-flight interrupted turn and a reply after `T1` stayed null;
  - the 2,000,000 earlier rows stayed `legacy`.
- **Changed:** §0 steps 3 and 5, §19.1 step 5, §19.2, and the seal script's header (the two uses and their limits).
  The predicates are unchanged: `role='assistant'`, `kind <> 'interrupted'`, `billing is null`.
- **Limits, unchanged (§19.2).** Sealing does not prove a reply was counted. It does not reverse a duplicate already
  incurred. A genuinely uncounted reply it marks is never counted.

### 21.2 P1-2: two transactions, bounded lock wait
**Before.** One transaction. Every runner made it one:
- the e2e harness wraps a file that does not start with `begin`;
- postgres-meta runs a multi-statement request as one implicit transaction.

So `VALIDATE` scanned the table while `ADD COLUMN`'s `ACCESS EXCLUSIVE` was held, and the lock wait had no limit.

**Now.**
- **Step 1:** `begin; set local lock_timeout='5s'; …; notify; commit;`. The `add constraint … not valid` sits in a
  `do` block, so re-running the whole file is harmless.
- **Step 2:** `begin; set local lock_timeout='5s'; alter table … validate constraint …; commit;`.

**Measured (M):**

| Check | Old file | New file |
|---|---|---|
| Transaction ids (function created / constraint validated), e2e harness | same xid: one transaction | different xids |
| The same, through postgres-meta `/query` | same xid | different xids |
| A transaction holds the table for 10 s when the migration starts | migration waits 9.8 s; an Assistant read queued behind it waits 9.3 s | migration fails after 5.0 s (`55P03`, nothing applied: no column); the queued read waits 4.6 s |
| Validation held 3 s while an Assistant write arrives | the write waits 2.48 s | the write waits 0.08 s |
| Step 1 committed, step 2 not run | n/a | check present, NOT VALID, and still refuses `charged` on a user row (insert and update) and an unknown mark |
| Step 2 fails on its lock timeout (a concurrent SHARE UPDATE EXCLUSIVE holder) | n/a | `400 55P03` after 5.1 s; column, function and NOT VALID check kept; new writes still guarded; step 2 alone then validates |
| Validation cancelled mid-scan | n/a | check stays NOT VALID; the whole file sent again succeeds, and a third time too; one check; every earlier row still `legacy` |

The whole migration (both steps, 2,000,000 rows) took 0.13–0.22 s here. The real production scan time is unmeasured; read the row count first.

**Runner boundary.** Verified for both runners the repository uses: the e2e harness (`migrationSql` passes a file that
starts with `begin;` unchanged, and psql runs it statement by statement) and postgres-meta. Production's
postgres-meta version was not read. The read-only checks below establish the outcome whatever the runner did. A runner
that wraps the whole file in one transaction (for example `psql --single-transaction`) must not be used for this file.

### 21.3 Exact commands (owner-run; each a production step needing approval)
The key is read from `.env.local` into the environment and never printed.
```bash
set -a; . ./.env.local; set +a
q() { jq -Rs '{query: .}' | curl -sS -X POST "$NEXT_PUBLIC_SUPABASE_URL/pg/query" -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H 'Content-Type: application/json' --data-binary @-; echo; }
# 0. Read-only, before: size of the validation scan
echo "select count(*) from public.assistant_messages;" | q
# 1. Apply: the whole file, unwrapped, one request. Note T0 when it returns.
q < supabase/migrations/20261231120000_assistant_reply_billing.sql
# 2. Read-only: which steps are in (function and column = step 1; convalidated = step 2)
echo "select to_regprocedure('public.consume_assistant_reply(uuid,uuid,uuid)') is not null as step1, (select convalidated from pg_constraint where conname='assistant_messages_billing_check' and conrelid='public.assistant_messages'::regclass) as step2;" | q
```
- **Outcomes of step 1:**
  - `55P03` (lock timeout) with `step1` false: nothing was applied. Retry later, at a quieter moment.
  - `step1` true and `step2` false: step 2 failed or was interrupted. New writes are guarded, and the application
    works. Run step 2 alone, or send the whole file again:
    ```bash
    echo "begin; set local lock_timeout='5s'; alter table public.assistant_messages validate constraint assistant_messages_billing_check; commit;" | q
    ```
- **Then:** §19.1 steps 1–4 (schema-check, catalog, PostgREST `T1`, random-id probe).
- **Activation exposure, read-only:**
  ```bash
  echo "select count(*) from public.assistant_messages where role='assistant' and kind<>'interrupted' and billing is null and created_at < '<T1>';" | q
  ```
- **Activation seal, if approved.** The same statement as the script with `since=-infinity`; `/pg/query` has no psql
  variables:
  ```bash
  echo "begin; update public.assistant_messages set billing='legacy' where role='assistant' and kind<>'interrupted' and billing is null and created_at < '<T1>'; commit;" | q
  ```

### 21.4 Checks after the corrections
- Fresh replay of all 253 migrations ends with the check validated.
- `assistant_reply_billing.sql`, `business_billing.sql` and `assistant_identity.sql` pass.
- `assistant_reply_billing_concurrency.py --migration` and `assistant_reply_billing_lifecycle.py` pass (all
  scenarios).
- `vitest run`: 4,723 passed, 0 failed. `tsc --noEmit` is clean.
