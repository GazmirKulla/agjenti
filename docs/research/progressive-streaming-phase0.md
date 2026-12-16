# Progressive Streaming · Phase 0: correctness review and what was built

Date: 2026-12-16 · Branch `fix/assistant-phase0-billing-latency` from `origin/main` def24a36 · Builds on `progressive-streaming-architecture-verification.md` ("the verification report").
Second pass (same day, owner approval to prepare and test a billing migration locally): §2.4–2.9, §3A, §3B, §9, §10 are new; §1, §7, §8 are updated.
No production access, no deployment, no production migration, no switch, no paid model call (every test, the AIB smoke and the bisect ran with `OPENAI_API_KEY` unset; the worktree has no `.env.local`). The migration was applied only to disposable local PostgreSQL 17.11 containers.

## 1. Summary

| Item | Result |
|---|---|
| Billing defect | **Reproduced** (1 request + 3 resends → 4 charges) and **fixed locally**: the stored reply, which already owns the request, records that it was counted (§2.5). |
| Skip-on-recovered fix | **Rejected**: turns duplicates into permanent misses (guard test). |
| New ledger table | **Not needed.** The conversation store's `unique(conversation_id, request_id, role)` row is the key; an additive column + one function, no new table (§2.4). |
| Database proof | Real PostgreSQL: all 253 migrations replayed fresh; SQL test (single session) and a competing-transactions script, historical rows, rollback and re-apply (§2.8). |
| Latency instrumentation | **Implemented** (first pass); reassessed as the single source of future status points (§3A). |
| Baseline failures | Both `aib:smoke` and the module-pair check fail on `main` since **f4e20eba** (2026-12-14), found by bisect (§8). Not this branch. |
| Phase 0 complete? | **Locally, yes, except owner-run items**: the migration must be applied to production (needs approval), the proxy/replica checks (§4), and a week of timing data after a deployment. |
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
| Allowance exhausted at a resend | `assertAllowance` refuses before recovery (pre-existing UX gap) | unchanged | — |
| New billing period | a resend counted in the current period | an **unsettled** older reply is counted in the current period (same rule as before); a counted one is never counted again | SQL test |
| Replies stored before the migration | — | read `legacy`: never counted again, including a crash-orphaned one | concurrency script (`--migration`) |
| Another business / conversation | — | `missing`: the function requires the conversation to belong to `p_business`; the key includes the conversation | SQL test |
| Failed (interrupted) turn | never counted | `missing` | SQL test |
| Conversation deleted | — | replies and marks deleted with it (existing `delete` path); counted usage stays; a later call → `missing` | SQL test |
| Onboarding question inside a planner turn (`kind = onboarding`) | counted | still counted (found while testing: an early draft that keyed on `kind in (assistant, backend_outcome)` would have stopped counting it) | SQL test |
| Requests outside a conversation | no key | unchanged: `consume_assistant_message` | `request-billing.test.ts` |
| Rolling deployment (old and new app at once) | — | old instances keep calling the old function (works); a reply stored *and* counted by an old instance after the migration is unsettled, so a resend that reaches a new instance counts it again: the old behaviour, only for that window | concurrency script |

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
- `supabase/migrations/20261230120000_assistant_reply_billing.sql` (named after the newest migration on `main`, 20261229120000). Additive: `add column if not exists … default 'legacy'` (catalog-only default, no table rewrite), `drop default`, check constraint `not valid` then `validate` (reads the table under a lighter lock), one function, grants (`revoke` from public/anon/authenticated, `execute` to `service_role`).
- **Application order:** any. Before the migration the new code counts as before (fallback). The old code works after the migration (proven).
- **Rollback:** `drop function public.consume_assistant_reply(uuid, uuid, uuid); alter table public.assistant_messages drop column billing;`, in either order with the application. Tested: rollback, `business_billing.sql` still passes, re-apply, all tests pass again.
- **Production:** not applied. Needs the owner's approval, then `jq -Rs '{query: .}'` through the documented `/pg/query` route, then `scripts/db/schema-check.mjs`.

### 2.8 How it was tested
- **Database:** a disposable `public.ecr.aws/supabase/postgres:17.11.0.018` container (127.0.0.1, random port). All repository migrations replayed with the e2e harness's own `migrationPreflight`/`migrationSql` (`e2e/local.mjs`). The harness expects the Supabase storage and realtime services, so minimal local `storage.buckets/objects` and `realtime.messages/send/topic` stand-ins were created first (scratch only, not committed; billing touches neither).
- `supabase/tests/assistant_reply_billing.sql`: single session, rolled back, through the real `write_assistant_conversation` create/begin/finish/fail/delete.
- `supabase/tests/assistant_reply_billing_concurrency.py`: competing sessions, and with `--migration` the historical path (replies stored and counted by the old version, then the migration). Same conventions as `marketing_campaign_concurrency.py`; local hosts only; removes only its UUID-scoped rows.
- Related SQL tests on the migrated database: `business_billing.sql`, `assistant_identity.sql` pass. `marketing_campaigns.sql` fails before reaching billing: it calls `marketing_eligible(uuid, uuid, integer, unknown, unknown)`, a signature `20261221130000_drop_leads.sql` replaced (stale test, not this change).
- **Application:** `request-billing.test.ts` (real `request.ts` + `persistence.ts` with the in-memory conversation store; the RPC replaced by its contract, which the SQL tests prove). Run against the previous `counted()` it fails 4 of 6 tests. `assistant-reply.test.ts` covers the result mapping, the pre-migration fallback and the error path.

### 2.9 Remaining billing risks
- **A reply stored, then the process dies before counting, and the owner never resends:** stays uncounted, as before. Now findable (`billing is null` on an assistant reply older than the turn limit). Recommended follow-up: measure, then decide on the §2.4-6 sweep.
- **Rolling window:** a reply stored *and* counted by an old instance after the migration can be counted once more if resent to a new instance. Bounded by the deployment window and by resends.
- **Exhausted allowance blocks the recovery resend** (pre-existing UX).

## 3. Latency instrumentation (implemented)

**Carrier:** `access.session.timing` (an explicit request-scoped value set by the route), never AsyncLocalStorage (verification report R1). Requests without it (AIB, scripts, tests) run exactly as before: `timed()` returns the original promise.

**Clock:** `performance.now()` (monotonic).

**Phases** (`src/lib/business-assistant/turn-timing.ts`): `auth` (2 calls), `profile`, `body`, `allowance`, `switches`, `briefing_intent`*, `materials`, `begin`, `chart_intent`*, `chart`, `relation`*, `prior_plan`, `context`, `planner_model`* (per call), `reader` (per read), `configuration_review`*, `configuration_execute`, `title`*, `persist`, `fail`, `billing`. `*` = a model call. `otherMs` = total minus named phases (validation, composition, signing, routing inside the handler).

**Counts:** `modelCalls` (calls started in model phases), `plannerRepairs` (attempts sent back for repair), `plannerTokens {input, output, cached, reasoning}` from `response.usage` (`output_tokens_details.reasoning_tokens`). SDK-level retries are not visible without touching the shared client: the planner uses `maxRetries: 0`; `workflow-request.ts` uses `maxRetries: 1` (a hidden second attempt is possible there).

**Line** (`route.ts`): `[assistant.timing] {"business","request","mode","status","totalMs","otherMs","phases":{…:{ms,n}},"modelCalls","plannerRepairs","plannerTokens"}`. `request` is the panel's random `requestId` (only if it is a UUID). No text, prompt, answer, argument or customer data. Not written for requests refused before the body is read.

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
| Retrying | `plannerRepairs` incremented | yes (counter exists) |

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
| `yarn deps:check` | On untouched `main`: depcruise clean, module pairs fail `lib/integrations ↔ lib/products` (also from f4e20eba). In this worktree depcruise also reports `transcription.ts → openai`: the known-violation baseline stores the `node_modules` path, which differs through this worktree's symlinked `node_modules` (1 "stale" + 1 "new" = the same entry). No new violation from this branch |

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

The other session's report (`docs/research/business-assistant-information-coverage-audit.md`, untracked in the main checkout) is research only; its branch `fix/assistant-p0-correctness` has no commits beyond `main`. This branch did not touch its files or worktree.

| Its proposal | Files | Overlap with this branch | Coordination |
|---|---|---|---|
| P0-2 switch-aware reader catalog (`assistantDisplay`/`ownerAccess`) | `service.ts` | textual: `service.ts:961` now wraps `assistantDisplay` in `timed(…"context")` | Keep the wrapper when editing that line; reader `off` reasons should feed §3B statuses from the same registry |
| P0-1 order summary scope, P0-3 leads text, P0-4 fulfillment config | readers, prompts, `reader-contracts.ts` | none in code; `reader` phase wraps `runReader` generically | none |
| P1-7 usage/allowance reader | `billing/service.ts` | same file: this branch adds `consumeAssistantReply` | A reader must use `loadBillingUsage` (unchanged); "messages left" stays consistent because counting is still single-sourced |
| "Reader registry as single capability source" | `reader-contracts.ts`, catalog | aligned | §3B depends on it; do not create a separate status registry |
| Prompt and context-diet changes | `prompts/asistenti/*`, `service.ts` `askModel` | `askModel` create call is wrapped by `timed("planner_model")` + `plannerTokens` | Keep the wrapper; the token fields will show any prompt-size gain |

Merge order: either first; the conflicts are a few wrapper lines.

## 11. Shared intelligence opportunities (future phases, not done)
- Status points from `measure` + registry codes (§3A/§3B) instead of planner-written progress text.
- The `[assistant.timing]` planner tokens give the parallel audit's context-diet work a measured before/after.
- An unsettled-reply count (`billing is null` on assistant rows older than the turn limit) as a daily health check, next to the existing privilege-drift check.
