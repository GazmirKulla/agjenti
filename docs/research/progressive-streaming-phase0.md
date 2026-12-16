# Progressive Streaming · Phase 0: correctness review and what was built

Date: 2026-12-16 · Branch `fix/assistant-phase0-billing-latency` from `origin/main` def24a36 · Builds on `progressive-streaming-architecture-verification.md` ("the verification report").
No production access, no deployment, no migration, no switch, no paid model call (the full test suite and the AIB smoke ran with `OPENAI_API_KEY` unset; the worktree has no `.env.local`).

## 1. Summary

| Item | Result |
|---|---|
| Billing defect | **Reproduced** by a deterministic test: one request plus three resends of the same `requestId` → **4 charges** (`request-billing.test.ts`, kept as `it.fails`). |
| Skip-on-recovered fix | **Rejected.** It turns duplicate charges into **missing** charges when the reply was stored but billing never ran. A guard test proves it: with the naive fix applied, the test fails. |
| Correct fix | Needs a per-request charge record → **a migration. Not implemented; awaits approval** (§2.5). |
| Latency instrumentation | **Implemented**, code-only: one `[assistant.timing]` log line per request with 21 phases, model-call count, planner repairs and planner tokens incl. reasoning (§3). |
| Phase 0 complete? | **No.** Instrumentation done; billing fix blocked on approval; infrastructure facts need the owner (§4). |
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

### 2.3 Scenarios

| Scenario | Today | Skip on recovered | Request-keyed charge (recommended) |
|---|---|---|---|
| Reply stored, consumption RPC fails (error returned) | **not charged**; owner sees success (error swallowed) | not charged | not charged on that call; **charged on a later resend** (key absent) |
| Consumption committed, response to the client lost | resend → **charged again** | correct (1) | correct (1): key present |
| RPC commits but its response is lost | swallowed as success; resend → **charged again** | correct | correct |
| Concurrent sends, same `requestId` | second gets 409 while pending (tested); not charged | same | same; key PK also serialises |
| Crash between `finish` and billing | not charged; a resend charges once (**correct by accident**, tested) | **never charged** (tested: naive fix fails) | charged on resend; never without one (no resend → remains missing, as today) |
| Recovered request resent N times | **N+1 charges** (tested: 4 for 3 resends) | 1 if first succeeded, else 0 | exactly 1 |
| Same `requestId` in another conversation / business | independent: `begin` keys messages by conversation, RPC checks business + user (`write_assistant_conversation`) | same | key must be `(conversation_id, request_id)` and the function must check the conversation's business |
| Allowance exhausted after the original | resend is refused by `assertAllowance` **before** recovery (pre-existing UX gap: the stored answer appears only via history) | same | same; if the first charge was missed, `available ≤ 0` → not counted (existing contract: no charge when nothing is available) |
| Recovered after a deployment | state is in the DB: same as any resend | same | same |
| Legacy request without conversation | no idempotency at all: re-runs and re-charges | unchanged | unchanged (no key); no current UI uses it |

**Verified business contract** (code comments + SQL): "Every assistant reply is one message of the payer's plan" (`request.ts:107`), counted "after the work succeeds", and not counted when nothing is available (`consume_assistant_message` returns false). Under it, the correct target is **exactly one charge per stored reply**.

### 2.4 Options compared

| Option | Prevents duplicate | Prevents missing | Migration | Blast radius | Verdict |
|---|---|---|---|---|---|
| 1. Skip on recovered (code only) | yes | **no**: creates a new permanent miss (crash case) | no | Assistant | **Rejected** (fails the guard test) |
| 2. Request-keyed idempotent consumption | yes | yes on resend; a miss without any resend stays (as today) | **yes**: a small key table + a new function overload | Assistant + one billing function | **Recommended** |
| 3. Charge inside `write_assistant_conversation` `finish` (one transaction) | yes | yes, even without a resend | **yes**: changes the shared conversation RPC (also used by confirm and onboarding, which must not be charged) | Assistant conversation store + billing | Stronger, but couples storage and billing; more to review |
| 4. Reuse `message_allowance_reservations` | yes | yes | **yes**: new key column + rewritten check constraint | **Breaks reporting**: `loadUsageKinds` counts every `sent` reservation without `campaign_recipient_id` as a customer reply and derives Assistant usage as the remainder (`billing/service.ts:97–110`) | Rejected unless reporting is rewritten |

No existing ledger or idempotency mechanism fits without a schema change: reservations are keyed by queue job, campaign recipient or preference event (`20261116120000_marketing_campaigns.sql:77–82`), and no Assistant table records a charge.

### 2.5 Proposed fix (needs approval: migration)
- Table `assistant_message_charges(conversation_id uuid, request_id uuid, business_id uuid, period_start timestamptz, bucket text, charged_at timestamptz default now(), primary key(conversation_id, request_id))`, service role only.
- Function `consume_assistant_message(p_business uuid, p_conversation uuid, p_request uuid)`: lock the payer (as `account_allowance` does); check that the conversation belongs to `p_business`; if the key exists return `true` (already charged); else read the allowance, return `false` if none is available, otherwise insert the key and `count_allowance_use` **in the same transaction**. The old one-argument function stays for the legacy path.
- Code: `counted` passes `conversationId` + `requestId` for durable requests, and **also calls it for `recovered` results** (which then charges only a missed reply).
- The `it.fails` test becomes a plain `it`; the crash-case test keeps passing.
- Out of scope, noted: `consumeAssistantMessage` still hides RPC errors (a reply is not blocked by a billing outage). With the key, a later resend repairs it; nothing else does.

## 3. Latency instrumentation (implemented)

**Carrier:** `access.session.timing` (an explicit request-scoped value set by the route), never AsyncLocalStorage (verification report R1). Requests without it (AIB, scripts, tests) run exactly as before: `timed()` returns the original promise.

**Clock:** `performance.now()` (monotonic).

**Phases** (`src/lib/business-assistant/turn-timing.ts`): `auth` (2 calls), `profile`, `body`, `allowance`, `switches`, `briefing_intent`*, `materials`, `begin`, `chart_intent`*, `chart`, `relation`*, `prior_plan`, `context`, `planner_model`* (per call), `reader` (per read), `configuration_review`*, `configuration_execute`, `title`*, `persist`, `fail`, `billing`. `*` = a model call. `otherMs` = total minus named phases (validation, composition, signing, routing inside the handler).

**Counts:** `modelCalls` (calls started in model phases), `plannerRepairs` (attempts sent back for repair), `plannerTokens {input, output, cached, reasoning}` from `response.usage` (`output_tokens_details.reasoning_tokens`). SDK-level retries are not visible without touching the shared client: the planner uses `maxRetries: 0`; `workflow-request.ts` uses `maxRetries: 1` (a hidden second attempt is possible there).

**Line** (`route.ts`): `[assistant.timing] {"business","request","mode","status","totalMs","otherMs","phases":{…:{ms,n}},"modelCalls","plannerRepairs","plannerTokens"}`. `request` is the panel's random `requestId` (only if it is a UUID). No text, prompt, answer, argument or customer data. Not written for requests refused before the body is read.

**Server vs client-perceived:** `totalMs` runs from the handler's start to the `Response`. The owner additionally waits for TLS, proxy, Next routing, upload of the body, download and React render. To measure the gap at no cost: in the browser's Network panel, note a request's duration and its `requestId` (request payload), and compare with the `[assistant.timing]` line carrying the same `request`. Time before the handler (Next routing, body upload) is not measurable from inside the route.

**Behaviour unchanged:** the same functions run in the same order; `measure` starts the work synchronously and returns/throws the same value/error (tested); error stage tags (`atStage`) wrap the same error objects; the planner characterization snapshot is unchanged; the whole suite passes. Two existing route tests pinned the exact `access` object given to the planner; they now also accept `session.timing` (tenant fields still exact).

**Not added:** tracking events (`capabilities.ts`): this is a log, not a capability. Reading it needs the server log (Coolify). Owner decides later whether it should become a `capability_events` record for Shëndeti.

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
- **Outdated assumptions:** "no streaming code in `src/`" (Live Assistant); the client contract's "manual resend reuses the requestId" is safe for execution but **charges again** until §2.5 lands; the feasibility latency numbers are lower bounds.
- **Snapshot drift:** M0 has no snapshot. The planner characterization snapshot changed on main after M0's planning base; M0's "no snapshot change" now means "unchanged from main def24a36". This branch keeps it unchanged.
- **Dependency baseline:** M0 adds two `reachable-from-app` known violations for its unused modules. They must be removed when M1 wires them, or they hide a future orphan.
- **Missing tests:** duplicate charge (now here, `it.fails`); Stop vs configuration execution (F13); the 2-minute busy reply after a detach (F2); a stream breaking after `finish` but before billing.
- **Architectural correction for M1:** `Access.session` now has `timing`; M1's `turn` (progress + signal) belongs next to it as another explicit field. The `timed()` call sites are the same points where statuses would be emitted. M1 should emit from them instead of adding a second set of hooks.

## 7. Phase status

- **Phase 0:** instrumentation done; billing fix **blocked on migration approval**; infrastructure facts **pending the owner**; a week of `[assistant.timing]` data needs a deployment (not done).
- **Phase 1: not ready.** Missing: the billing fix (B0), the proxy result (B1), the timing data (B4), and the M0 rebase onto main (B9).

## 8. Checks run (this branch)

| Check | Result |
|---|---|
| New tests (`request-billing`, `turn-timing`, 2 route timing tests) | pass; 1 expected fail = the reproduced defect |
| Naive fix applied temporarily | 2 failures (crash-case guard + defect test flips), reverted |
| Assistant, AI, billing, tracking, panel suites | 108 files, 1062 passed, 1 expected fail |
| Full `vitest run` | 597 files, 4713 passed, 1 expected fail, 165 skipped |
| Characterization snapshot | unchanged |
| `tsc --noEmit` | clean |
| `eslint` (changed files) | clean |
| `next build` | passes |
| `yarn aib:smoke` | 1 failure: three `cust.*` replay mismatches. **Same on untouched `main`** (not this change) |
| `yarn deps:check` | depcruise: 1 error, `transcription.ts → openai`. It appears only here because the worktree's `node_modules` is a symlink (path differs from the baseline); not a file this branch touches. Module pairs: `lib/integrations ↔ lib/products`. **Same on untouched `main`** |
