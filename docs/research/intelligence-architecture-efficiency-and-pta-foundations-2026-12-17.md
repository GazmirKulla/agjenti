# Intelligence architecture, efficiency and PTA foundations (research, 17 December 2026, evening)

**Research and deterministic benchmarks only.** No production code changed, no paid model call, no production write,
restart, migration, switch change, merge or push. Production was read only: SELECT queries over the service key, and
the Coolify container log read in the browser (telemetry lines only: codes, numbers, hashes). Worktree
`.claude/worktrees/intelligence-efficiency-pta`, branch `research/intelligence-efficiency-pta-2026-12-17` from `main`
`42c716df`.

**Builds on, does not repeat:** `business-assistant-intelligence-correctness-and-context-2026-12-17.md` (cited as
**IC**; §3 context composition, §12 shared core, §13 fixes, §20 contracts, §22 batched reads),
`assistant-evening-checkpoint-2026-12-17.md` (**CP**), `business-assistant-intelligence-reuse-and-context-architecture.md`,
`progressive-correctness-handoff.md`, `learning-cycle-proposal.md`, `docs/fazat-e-agjentit.md`.

**Evidence labels** (as IC): **(D)** production data read today; **(M)** measured locally from code; **(R)** reproduced
deterministically through the real planner path with a scripted model; **(C)** read from code; **(E)** estimate from
stated assumptions; **(H)** hypothesis; **(U)** unknown / not verified.

**Coordination.** Claude CLI branch `fix/evening-correctness-cli` (`85792dbb` on `42c716df`, local, not pushed;
report `intelligence-correctness-progressive-composition-and-pta-foundations-2026-12-17.md`) implemented: S1 (datasets
built from fitted facts only; reason code, `cutReads` and `readDataCollected` unchanged), the P0-4 residual (currency
parts and Sources merged into one block when the fold declines), the S3 renderer badge, S7 (notes over 160 chars), and
a new finding **A5**: follow-up links with a `#fragment` failed `dashboardHref`, so `parseBlocks` dropped the whole
Sources block (four production replies on 17 Dec with follow-up data and no Sources), fixed via `storableHref`.
Proposals only there: S2, P0-3 scalar values, the §20 contracts. This workstream edited no source file; its only write
is this document. Still unowned: S2, the S3 text form.

---

## 0. Summary

| # | Finding | Evidence |
|---|---|---|
| 1 | **The response schema change after a read removes all caching from the next planner call.** All 3 production second-attempt calls had 0 cached tokens, each within ~3–9 s of a first call with identical instructions; one followed a call that *hit* 9,799 tokens. The local replay reproduces production's attempt-0 schema fingerprint exactly (`14c5f1…`), and its prefix arithmetic fits the data only if the schema is part of the cached prefix *before* the instructions. | D (n=3), R |
| 2 | The production sample is **too small for a baseline**: 5 Assistant turns / 8 planner calls carry per-call telemetry (all admin turns, 2 businesses). | D |
| 3 | **Platform AI spend is small**: 30 days, all businesses, all roles: 11,105 calls, 65.5M input (23.8% cached), 2.47M output ≈ **$13.25 at list price**. It **cannot be split** by agent, role, background job or synthetic test: `ai_usage_daily` stores business/day/model only. | D, C |
| 4 | **Observation Mode would become the dominant cost driver.** 3,417 inbound turns in 30 days were skipped because auto-reply was off; today they produce no intelligence at all (skip happens before interpretation). Interpreting them would cost an estimated $5–51/month for one business, against $13/month for the whole platform today. | D, C, E |
| 5 | **The assisted-reply foundation already exists**: "Sugjerim nga Agjenti" runs the Agent's real turn on an isolated copy (effects SIMULATED/BLOCKED by a server-owned execution context), returns draft + action + unanswered question + `basedOn` staleness, stores it. But the stored suggestions are **never read back**: 38 stored, 2 sent unchanged, 24 followed by a different owner message, 12 with no owner message in 2 h; 16 of the owner messages were sent from the Instagram app, outside the platform. | C, D |
| 6 | **The action → outcome loop has never closed in production**: 3 proposed actions ever (expired / rejected), 0 rows in `business_action_outcomes`. The evaluator exists and runs daily. | D, C |
| 7 | **Contextual exceptions cannot be represented**: all 35 training memories are manual and global (kind `example`/`style`, no context scope); the owner's in-conversation answers are not kept as knowledge (open item in `fazat-e-agjentit.md`). | D, C |
| 8 | **Latency outside the planner**: conversation-title generation runs serially before the reply is stored (1.2–3.1 s, 4 of 5 turns); businesses without composed answers pay two more serial utility calls before planning (1.7 + 1.5 s). | D, C |

---

## 1. Verified repository and deployment state

| Item | State | Evidence |
|---|---|---|
| `main` = `origin/main` | `42c716df`, clean | git |
| Production | Coolify lists successful `agjenti` deployments 4–5 h before reading; consistent with `42c716df` (last push 10:39 UTC). The running commit id was not read from the container | D (U for exact id) |
| Since CP (`31af6377`) | `92f1a145` (docs, Stage 2a on for admins), `be3ebd9d` + `42c716df` (mobile bootstrap / push). No intelligence code changed | git |
| Stage 2a | `ASSISTANT_STREAM_DATA_READERS` set for admins (CP §3). Production events, 3 days: `assistant.read_data streamed` 13 turns, 0 drops, 0 invalid; `sectioned` 5; `not_sectioned` 11 | D |
| P0-3 partial recovery | **0** `partial_from_readings` in production so far | D |
| P0-2 | `assistant.stream failed status_400` 8 in 3 days; no `refused`/`restricted` planning exits yet | D |
| Parallel work | CLI branch `fix/evening-correctness-cli` (local); Codex worktree `codex/semantic-first-replacement` (not inspected) | git, message |

---

## 2. Production telemetry baseline

### 2.1 What exists and where

| Source | Content | Limits |
|---|---|---|
| Container log `[assistant.planning]` (P0-1) | per planner call: attempt, ms, status, model, schema fp, instructions fp, input, cached, output, reasoning | lost on every redeploy; only Assistant planner |
| `[assistant.timing]` | per-request phases incl. utility calls (`title`, `relation`, `briefing_intent`, `chart_intent`) | log only |
| `ai_usage_daily` | business × day × model: calls, input, cached, output | **no role, no path, no live/isolated split, no reasoning** |
| `capability_events` | per capability: point, outcome, reason code, mode, duration | durations only on some points; `customer.reply` duration = whole job |

Preserved locally: `/private/tmp/claude-501/s/652592272084/scratchpad/prod-logs/planning-20261217-post-1045Z.log`
(5 planning + 5 timing lines, codes only). The container log had no other telemetry tags besides `[inbound]`.

### 2.2 Planner calls with per-call telemetry (D, 5 turns, 8 calls, all `gpt-5.6-luna`, `cache {key:false}`)

| Turn | Calls | Read | Attempt 0: input / cached | Attempt 1: schema fp, input / cached | Planner ms | Utility calls (ms) | Total ms |
|---|---|---|---|---|---|---|---|
| A | 2 | follow_up (434 ms) | 23,048 / 0 | `6736de…` 25,100 / **0** | 12,166 | title 3,127 | 16,096 |
| B | 1 | — | 23,056 / 9,799 | — | 4,250 | title 1,429 | 6,019 |
| C (other business) | 1 | — | 19,101 / 0 | — | 2,288 | briefing_intent 1,688, chart_intent 1,539, title 1,194 | 7,112 |
| D | 2 | analytics (166 ms) | 23,047 / 0 | `381ffc…` 24,239 / **0** | 6,928 | title 2,408 | 9,892 |
| E | 2 | analytics (114 ms) | 23,191 / 9,799 | `0224e7…` 24,511 / **0** | 4,875 | relation 1,224 | 6,511 |

- Model calls per completed answer: planner 1.6; all model calls 2.8 (incl. 6 utility calls).
- Cached share: 10.6% overall; attempt 0: 17.6% (2 of 5 hit); attempt 1: 0% (0 of 3).
- Repairs: 0. Repeated/invalid reads: 0. Attempt budget used: ≤2 of 5. Stage 2a/partial: not exercised.
- Schema fingerprints: attempt 0 is always `14c5f147413d`; every attempt 1 differs (presentation offers differ by datasets).
- Instructions fingerprint stable within a business (`d87f28ef4a84` on 7 calls); the second business has its own
  (`61434f1367fb`), so instructions are not platform-constant across businesses (U: which part differs).
- Reasoning tokens: 44–374 per call.

### 2.3 30-day aggregates (D)

| Measure | Value |
|---|---|
| `assistant.planning` | 338 answered, 9 gave up; duration p50 6.6 s, p75 10.6 s, p90 15.9 s, p95 22.3 s |
| Assistant failures (`assistant.turn`/planning) | read_failed `assistant_refusal` 16, interrupted `check_failed` 8, `unexpected` 7, `invalid_input` 6, gave_up `model_call_failed` 7 (provider), 401 ×2 |
| Readers | 264 reads, p50 134 ms, p90 271 ms (analytics p50 14 ms). Invalid 19 (`contract:group_by` 10, `country` 3, `limit` 2, …), repeated 19, empty 5 |
| `customer.reply` | sent 351 (job p50 13.2 s, p90 23.0 s), **ignored `auto_reply_off` 3,417**, ignored other 150, attempt_failed 50 (`reading:provider` 24, `empty_process_reply` 18), failed 13, suspended (awaiting knowledge) 17 |
| `customer.reply_suggestion` | suggested 76, nothing_open 12, failed 9 |
| Background | attention auto-readings 768, attention reasoning cron 148, discovery cron 26, knowledge review cron 15, conversation-training cron 26 |
| Mode | 25 `test` events vs 20,837 `live` — but Chat Lab / agent-test model usage is metered into the same `ai_usage_daily` rows (`isolated-client.ts` allows `record_ai_usage`) |

### 2.4 Is the sample sufficient?

No. Eight planner calls from two admin businesses on one afternoon cannot establish a distribution of calls per turn,
cache share or latency. Two earlier samples disagree on calls per turn (today 1.6; the G2 turns in IC §3 B2 ≈ 3.8).
What the sample *does* establish is a mechanism (finding 1), because it is a within-turn comparison (same business,
same instructions, seconds apart), not a comparison between groups. Before P0-5 or the schema change, collect ≥3–7 days
(IC §14.1) and save the log before each deploy (CP §9).

---

## 3. Intelligence economics

### 3.1 What is measured (D, list prices from `src/lib/ai/prices.json`: input 0.20, cached 0.02, output 1.20 $/M)

| Scope | Calls | Input | Cached | Output | Cost |
|---|---|---|---|---|---|
| Platform, 30 days, all roles | 11,105 | 65.5M | 15.6M (23.8%) | 2.47M | **$13.25** |
| barriera (15 days) | 3,187 | 27.6M | 9.2M | 0.89M | $4.93 |
| Zana Store | 5,702 | 24.8M | 5.5M | 0.95M | $5.11 |
| Filiz Store | 1,467 | 9.7M | 0.4M | 0.40M | $2.41 |
| 5 planner turns today | 8 | 185k | 19.6k | 2.0k | $0.036 ($0.0072/turn) |

Not counted: cache-write charges (`prices.json` note: "costOf does not count yet") (U).

### 3.2 What cannot be separated today

Business Assistant vs Customer Agent vs utility vs background vs synthetic tests are all merged in `ai_usage_daily`.
`meteredFetch` already knows the role (`roleOf(requestModel)`, `usage.ts:93`), the request path, and the execution kind
(`isIsolatedExecution`) at the moment it records (C). Only the row shape drops them.

### 3.3 Initial cost model (E; assumptions explicit)

| Assumption | Value | Basis |
|---|---|---|
| A1 planner call | 19–25k input tokens, 0–40% cached, ~150–700 output | D (8 calls) |
| A2 planner calls per Assistant turn | 1.6–3.8 | D (two samples) |
| A3 utility calls per Assistant turn | 0–3 (title on first turn, relation on continuing, 2 intents without composed answers) | D, C |
| A4 Customer reply, all-in | ≤ $0.015 per sent reply (rough upper bound: a mostly customer-only business, Lende: $0.56 of 30-day usage / 38 sent replies counted over its whole history; includes its onboarding and Assistant use) | D, E |
| A5 interpretation-only share of a reply | ~40–60% of A4 (one interpretation call of two-plus model calls) | C (IC §12 path), H |

| Scenario | Estimate |
|---|---|
| Assistant turn | $0.004–0.02 (A1×A2 + A3) |
| Pilot business, 20 Assistant turns + 300 customer replies / month | ≈ $0.1–0.4 + ≤ $4.5 ⇒ **≤ $5/month** |
| **Observation Mode** at Zana's volume (3,417 skipped turns / 30 days), interpretation only | **$2–26/month** (A4×A5) for one business |
| Observation + a prepared suggestion for every turn | **$5–51/month** for one business |

### 3.4 Major cost drivers and reuse (PTA perspective)

1. **Volume of inbound turns, not owner questions.** Inbound customer turns outnumber Assistant turns ~11:1
   (≈3,900 vs 347 in 30 days), but only 351 got a reply (D). Continuous observation multiplies the larger term.
2. **Static prompt repeated per call.** ~98% of a planner attempt-0 input is static (IC §3 B1); the Customer Agent
   reply prompt is already static-first by design (`respond.ts`, IC §12 row 2). Cache share is 23.8% platform-wide.
3. **Recomputation across attempts and turns.** A planner turn re-sends the same static data on every attempt;
   an observed conversation would re-read the same history on every new message unless the interpretation is persisted
   and reused.

Reuse that already exists and would keep observation economical (design only, none implemented):
- One interpretation per **coalesced** inbound batch (`enqueueWorkflowMessage`, 5–15 s coalescing) — not per message.
- Suggestion composition **on demand** (the current reply-suggestion model) rather than for every turn.
- The interpretation (`process_observation`) is already a structured, server-validated object: persisting it once
  would let the reply, the suggestion, attention readings and learning reuse it instead of re-reading.
- Interpretation could run on the utility role's model where quality allows (model per role already exists,
  `model-roles.ts`) (H; needs evaluation).

---

## 4. Ranked efficiency opportunities

| Rank | Candidate | Main benefit | Evidence strength |
|---|---|---|---|
| 1 | E1 Usage attribution (role, path, execution kind) | Makes every cost claim separable | C (mechanism present) |
| 2 | E2 Attempt-stable planner schema (B-2′ slot ids) | Cache on every subsequent planner call | D + R mechanism, n=3 |
| 3 | E3 Title off the critical path | −1.2 to −3.1 s on first turns | D, C |
| 4 | E4 Composed answers for pilots (existing switch) | −2 serial utility calls (−3.2 s) per turn | D (1 turn), C |
| 5 | E5 Static-first input (P0-5) | Longer shared prefix on same-schema calls | M; gain unmeasured |
| 6 | E6 Batched independent reads | −1 to −2 planner calls on multi-part analytics | R; depends on S1/S2/Stage 2 |
| 7 | E7 Repair efficiency (`group_by` refusals) | Fewer wasted attempts | D (10 refusals/30 d) |

Each candidate in the required format:

### E1 Usage attribution

1. **Current:** `record_ai_usage` adds to `ai_usage_daily(business, day, model)`; isolated runs are metered into the same rows.
2. **Bottleneck:** no agent/role/background/synthetic split (§3.2). Cost per capability is unknowable.
3. **Minimal change:** add `role` (customer/assistant/utility/unknown) and `execution` (live/isolated) to the RPC and
   the primary key; `meteredFetch` passes values it already has. Optionally `path` as a short code.
4. **Reused:** `meteredFetch`, `roleOf`, `currentExecution()`, Agent Health usage report.
5. **Benchmark:** deterministic unit test: each caller role/execution lands in its own row; totals equal today's.
6. **Benefit:** real per-agent baseline; Observation Mode economics measurable later.
7. **Risks:** migration on a hot path; billing reads (`account_usage`) must not change; old rows have `unknown`.
8. **Dependencies:** migration approval.
9. **Rollout/rollback:** additive columns with defaults; RPC accepts old signature; rollback drops columns.
10. **PTA:** **Foundation** (continuous intelligence must be economically measurable).

### E2 Attempt-stable planner schema

1. **Current:** `askModel` builds a schema per attempt: attempt 0 without presentation (1,621 chars); after a read that
   adds datasets, a presentation offer with 14 enum/const values naming those datasets (3,346–3,390); last attempt
   removes `search` (3,321) (IC §13.5, R).
2. **Bottleneck (D + R):** production second calls cache 0 of ~24k tokens. Replays (`turns.eval.ts`,
   `TURNS_BENCH_OUT`) give, for consecutive calls with a changed schema: shared prefix **1,029–2,992 chars** if the
   schema comes first, **49,221 chars** if instructions come first. A 49k-char shared prefix (~9.8k tokens) would have
   produced a ~9.8k hit, as attempt 0 did; production shows 0 three times. Attempt-0 hits (9,799) match
   schema(1,621) + instructions(49,045) + the first 37 input chars ≈ 50.7k chars. So: schema-first, or the schema is
   part of the routing key. Provider placement remains undocumented (IC §3 B2) (H, strongly supported).
3. **Minimal change (B-2′, replaces IC's B-2 which lost validation):** keep a **constant** schema across attempts of
   a turn: (a) the presentation part is always present with a fixed set of slot ids (`d1…dN`, N = an existing upper
   bound on datasets per turn) instead of dataset-specific enum values; the input maps slots to the turn's datasets;
   the server maps back and refuses an unmapped slot (constrained decoding is preserved: the enum stays an enum);
   (b) keep `search` in the action enum on the last attempt and refuse it server-side — now safe because P0-3 is in
   `main` (IC §13.5's precondition "until P0-3 is in" is met).
4. **Reused:** `answerContract` parse in `finish`, `search_limit` repair, P0-3 recovery, `model-schema.ts`.
5. **Benchmark:** replay R1–R7: assert one schema fingerprint per turn (per entitlement/switch set) and report the
   schema-first shared prefix per call (today 1,029–2,992 chars on changed-schema calls; target ≥ 52k, as R1 calls
   2–3 already show when the schema does not change). Deterministic, no model call.
6. **Expected (E):** subsequent calls cache ~9.8k+ tokens instead of 0 → ~35–40% cheaper input on those calls; latency
   effect unknown (provider does not guarantee it).
7. **Risks:** slot indirection may confuse the model (more `finish` refusals → repairs); a refusal on the last attempt
   now ends in a partial reply instead of a schema-prevented search. Live evaluation required (paid, owner approval).
8. **Dependencies:** S2 (content-derived dataset keys) should land first so slots map to stable identities; P0-1 data
   over 3–7 days to confirm the mechanism with n ≫ 3.
9. **Rollout:** behind an Assistant switch, admins first; compare per-call `cached` and repairs before/after on the
   same traffic; rollback = switch off.
10. **PTA:** **Enabler** (cost of every planner-based assisted proposal).

### E3 Conversation title off the critical path

1. **Current:** `persistence.ts:192` awaits `semanticConversationTitle` before `writeConversation`; the reply is
   stored, and the final response returned, after it (C).
2. **Bottleneck (D):** 1.2–3.1 s on 4 of 5 turns (every first turn of a conversation); 60 title failures and 30
   deferrals in 30 days (`assistant.conversation_title`).
3. **Change:** store the reply without the title, then generate and store the title after (the existing `deferred`
   point already handles a title that arrives later).
4. **Reused:** `assistant.conversation_title` stored/deferred/failed points; conversation write path.
5. **Benchmark:** route test with a delayed title mock: reply stored and response sent before the title resolves.
6. **Benefit:** −1.2 to −3.1 s on first turns; no token change.
7. **Risks:** sidebar shows a placeholder title briefly; a failed background write must stay tracked.
8. **Dependencies:** none (`persistence.ts`; overlaps nothing CLI announced).
9. **Rollout:** direct; rollback = revert.
10. **PTA:** **Neutral**.

### E4 Composed answers for pilot businesses

1. **Current:** with `composedAnswersOn` false, `briefing_intent` (`request.ts:144`) and then `chart_intent`
   (`request.ts:217/256`) run serially before planning.
2. **Bottleneck (D, 1 turn):** 1,688 + 1,539 ms before a 2,288 ms planner call.
3. **Change:** none in code; switch composed answers on for pilot businesses (existing per-business setting).
4. **Reused:** the existing switch and the planner's analytics/surface readers.
5. **Benchmark:** existing route tests cover both paths; compare `[assistant.timing]` phases per business.
6. **Benefit:** −2 utility calls, ≈ −3 s per turn for those businesses.
7. **Risks:** the composed path's own known gaps (multi-part analytics, IC §0) then apply to those businesses.
8. **Dependencies:** owner decision per business.
9. **Rollout/rollback:** switch.
10. **PTA:** **Neutral**.

### E5 Static-first input (P0-5)

As IC §13.3; unchanged. New evidence narrows its value: on calls whose schema changes it gains nothing (finding 1);
it helps attempt 0 and same-schema calls (R1 calls 2–3). **Order: after E2**, not before. PTA: **Enabler**.

### E6 Batched independent reads

As IC §13.4 / §22; unchanged. Dependencies now concrete: S1 (implemented on the CLI branch, not merged), S2 (unowned, proposal only), Stage 2a per-item
emission (on for admins). Production shows multi-read turns are a minority today (0 of 5 turns read twice; 30-day
reads/answers ≈ 0.8), so the benefit is concentrated on multi-part analytics. PTA: **Neutral**.

### E7 Repair and attempt efficiency

1. **Current:** a refused read costs a whole attempt; `contract:group_by` is the top refusal (10 of 19 invalid in 30 d).
2. **Bottleneck:** IC R1 (two refusals consume the budget). No production turn today hit it (U frequency).
3. **Change:** none new beyond IC A2-b/B-4 and the coverage contract (IC §20.1); P0-3 already returns readings.
4–9. As IC. PTA: **Neutral**.

---

## 5. Deterministic optimization benchmarks (run today)

| Benchmark | Result |
|---|---|
| `turns.eval.ts` replays (R1–R7), `OPENAI_API_KEY` unset | 13/13 pass on `42c716df` |
| Attempt-0 schema fingerprint, replay vs production | identical prefix `14c5f1…` (10-hex vs 12-hex sha256) |
| R1 per call: schema chars / schema-first shared / instructions-first shared | 1,621/–/– · 3,346/1,534/49,221 · 3,346/52,568/49,222 · 3,346/52,567/49,221 · 3,321/1,029/49,222 |
| R2 | 1,621 · 3,346/1,534/49,222 · 3,390/2,992/49,222 · 3,390/52,612/49,222 |
| `"now"` position in input | char 37 (IC recorded ~176 earlier; the order changed since, values unchanged) |
| `planner-calls-report.mjs` on the saved log | 5 turns reconciled, 0 unreconciled; groups as §2.2 |

---

## 6. End-to-end intelligence architecture map

```
Customer channel ──webhook──► handleInboundMessage ─► storeInbound (always) ─► agentDeclines? ──yes──► skip (no intelligence)
                                                                                  │no
                                                                                  ▼
  queue (coalescing 5–15 s) ─► processConversation: parallel context reads (business, products, grounding knowledge,
  training memories, documents, state) ─► interpretCustomer (model #1, structured observation, server-validated)
  ─► runProcessTurn: transition + execute effects (order, booking, quote, handoff, knowledge request) ─► reread?
  ─► composeProcessReply (model #2, slots rendered by server) ─► send ─► state, leads, product interest, events

Owner ─► Business Assistant route ─► (briefing/chart intent | relation) ─► planRequest: ≤5 planner calls, one read each
  ─► readers (analytics, orders, follow_up, findings, readings, lessons, experience, knowledge records…) ─► finish
  ─► proposals/tickets (prepare/confirm/execute) ─► receipts ─► persistence, stream, title

Background ─► attention auto-readings / reasoning ─► findings ─► proposed actions ─► owner decision ─► receipts
  ─► outcome evaluator (daily) ─► business_action_outcomes ─► learning notes (reflection) ─► Assistant readers
Onboarding ─► discovery (website, Instagram) ─► knowledge_entries (inactive, source + evidence + capturedAt) ─► owner activates
Training ─► conversation-training sessions ─► suggestions (approve/apply) ─► training memories / knowledge
```

---

## 7. Intelligence producer–consumer matrix

| Intelligence | Producer | Stored in | Consumers | Prod volume (D) |
|---|---|---|---|---|
| Business knowledge | owner, discovery, training apply, knowledge requests | `knowledge_entries` (`source`, `owner_edited_at`, `live_source`) | CA grounding (semantic), BA `readRecords` (raw), knowledge review cron | 136 entries; 83 with `source` null |
| Training memories | owner (manual), training apply | `agent_training_memories` | CA reply prompt | 35, all manual, all global |
| Conversation state & asks | CA transitions | `conversation_states` | CA next turn, reply suggestion (isolated copy) | — |
| Customer interpretation | `interpretCustomer` | not persisted as such (only its effects on state, trace) | CA transition, reply | — |
| Leads, product interest | CA | `customer.lead` events, `product_interest_events` | BA analytics (interest rankings) | 862 leads, 19 interest |
| Attention findings | attention reasoning cron | `business_attention_findings` (level, evidence, `context_scope`, `times_observed`) | BA readers, proposed actions | 3 patterns |
| Proposed actions | attention / readings / learning | `business_proposed_actions` | owner UI, outcome evaluator | 3 (2 expired, 1 rejected) |
| Receipts | BA operations | `business_operation_receipts` | outcome evaluator, history | ~190 |
| Action outcomes | evaluator (daily, on read, on approval) | `business_action_outcomes` | learning notes, BA readers | **0** |
| Learning notes | reflection | `business_learning_notes` (kind fact/observation/hypothesis/lesson/proposed_change) | BA `lesson` reader | 6 open |
| Reply suggestions | CA turn in isolation | `reply_suggestions` | **none** | 38 |
| Training suggestions | conversation-training analysis | `conversation_training_suggestions` | owner approval → apply | 120 (21 applied, 47 pending) |
| Discovery | discovery jobs | `business_discovery` | onboarding, source refresh | 11 |
| Health events | every capability | `capability_events` | Agent Health | ~21k / 30 d |

---

## 8. Intelligence utilization and loss matrix

| Category | Instance | Evidence |
|---|---|---|
| Available but never retrieved | `reply_suggestions` (no reader; outcome comparison never computed) | C, D |
| Available but never retrieved | Messages skipped with auto-reply off: stored, never interpreted (3,417 turns / 30 d) | C, D |
| Retrieved but not passed with its class | Owner knowledge reaches the planner as raw rows, no evidence class (IC §20.2) | C |
| Passed but not represented in the answer | Readings fitted out by the evidence budget (S1, fixed on the CLI branch, not merged) | C |
| Lost between stages | A5: follow-up links with `#fragment` made `parseBlocks` drop the whole Sources block (4 production replies, 17 Dec; fixed on the CLI branch, not merged) | D (CLI), C |
| Persisted but not reused | Customer interpretation (structured observation) is not persisted for reuse by suggestion, attention or learning | C |
| Persisted but not reused | `context_scope` on findings exists but is null on all rows | D |
| Recomputed | Planner static context per attempt (IC §3); reply suggestion re-reads the whole conversation each request | M, C |
| Duplicated across agents | Knowledge retrieval: semantic grounding (CA) vs raw records (BA) (IC §12 row 7); quote helpers `quotes()` vs `includes` (IC §12 row 6) | C |
| Lost between stages | Owner's own reply in the conversation closes pending knowledge questions as dismissed; the answer is not kept, so the Agent asks again (`fazat-e-agjentit.md`, Destani 13 Dec) | D (owner-reported), C |
| Lost between stages | `agent_turns.elapsed_ms` is 0 on every turn (same doc) | D |
| Safely reusable by the other agent | CA's grounding read for BA knowledge questions; BA's evidence classes for CA facts (vocabulary only) | C |
| Stale without adequate handling | Imported knowledge: `notFoundAt` marks a source that disappeared, but entries stay as they were (inactive ones are harmless; active ones would need a review) | D, C |

Not observable from the code: whether information passed to a model was understood or used. Citation and
fabrication counters (`cited`, `fabricated` in planning lines) measure only references, not use.

---

## 9. Closed-loop learning assessment

| Transition | Exists? | Persisted | Lost | Provenance survives | Consumed later | Measurable | Status |
|---|---|---|---|---|---|---|---|
| Customer interaction → interpretation | yes | effects on state, trace | the observation object | quotes checked | next CA turn via state | partly | operational |
| Interpretation → decision → action | yes (server transitions) | state, orders/bookings | — | identities server-checked | yes | yes | operational |
| Action → outcome (customer side) | partial (order status) | orders | link to the reply that led to it | — | analytics only | partly | operational, not linked |
| Attention finding → proposed action → owner decision | yes | proposed actions with `decided_by/at`, state | — | source_kind/source_id | evaluator | yes | built, **3 uses ever** |
| Executed action → outcome | yes (evaluator) | `business_action_outcomes` | — | action_id | learning notes | yes | built, **0 rows** |
| Outcome → lesson | yes (reflection, `NOTE_KINDS`; lessons need measured evidence, `reflection.ts:86`) | learning notes | — | evidence refs | BA `lesson` reader | — | built, 6 notes, 0 lessons |
| Owner correction → knowledge / training | yes (training suggestions, knowledge edits) | applied_ref, owner_edited_at | context of the correction | session id | CA prompt | applied count only | operational |
| Owner in-conversation answer → knowledge | **no** | message only | the answer as knowledge | — | no | — | **missing** |
| Suggestion → owner's actual reply | data exists | both rows | the comparison | — | no | yes (§0 finding 5) | **not computed** |
| Knowledge / policy update → future interaction | yes | knowledge, memories, settings | whether it changed behaviour | — | CA/BA | no | operational, unmeasured |

**Approval vs correctness.** Proposed actions keep `decided_by`/`decided_at` and the outcome evaluator separately
records `execution`, `effect`, `verdict`, `sufficient` (C): the schema distinguishes "the owner approved" from "it
worked". No production row exercises it.

**Exceptions becoming rules.** Training memories have no scope other than an optional visual flow/node; a correction
made for one customer becomes a global example (D: 35/35 global). Findings have `context_scope`, unused. This is the
main structural risk for Continuous Learning: principle 6 (owner feedback is contextual) has no storage form today.

---

## 10. Shared intelligence opportunities

IC §12 stands (no unified planner; four platform changes each needing approval). Additions from today's evidence:

| # | Opportunity | Existing mechanism | Benefit |
|---|---|---|---|
| S-a | Per-role usage rows (E1) | `meteredFetch` | Both agents' costs separable |
| S-b | One persisted customer interpretation reused by reply, suggestion, attention, learning | `process_observation` contract | Removes recomputation; prerequisite for economical observation |
| S-c | Owner-declared evidence class from storage source (IC §20.2) applied to both agents' knowledge reads | `knowledge_entries.source.kind` (`owner`, `instructions`, `website`, `instagram`) already stored | Provenance in both agents without text heuristics |
| S-d | Suggestion outcome as an Agent Health measure | `reply_suggestions` + `messages` | First competence signal per category (reply / action / unanswered) |

---

## 11. PTA foundation readiness matrix

Classes: **EV** existing and verified · **EI** existing but incomplete · **EN** existing, not safely reusable yet ·
**M** missing · **X** unknown / externally constrained.

| PTA capability | Class | Foundation | Gap | References |
|---|---|---|---|---|
| Website ingestion | EI | discovery, `source{kind,ref,evidence,capturedAt,notFoundAt}`, inactive until owner activates | 83/136 entries without source (legacy); no contradiction check on import | `src/lib/discovery/*`, D |
| Instagram content analysis | EI / X | discovery `kind: instagram`, media reads, references | API scope, App Review and retention: not verified here | `src/lib/instagram/*` |
| Historical conversations | EI / X | conversation-training sessions, conversation-learning | Full DM/WhatsApp history availability not assumed | — |
| Contradiction detection | EI | knowledge review cron (`knowledge_review_checks`, `assistant.knowledge_check conflict`) | 4 checks total | D |
| Knowledge freshness | EI | `capturedAt`, `notFoundAt`, `live_source`, reader `standing` | no action on `notFoundAt` for active entries | D, C |
| Owner verification | EV | imported knowledge inactive until activated; `owner_edited_at` | — | D |
| Interpret without effects | **EV** | server-owned `ExecutionContext` (`kind: isolated`), effect list SIMULATED/BLOCKED, guarded DB client | isolated state is a copy: nothing carries over between observed turns | `runtime/execution-context.ts`, `isolated-client.ts`, `orchestration/isolated-run.ts` |
| Observation while autonomy is off | **M** | inbound stored before the skip | interpretation never runs when auto-reply is off | `handle-inbound.ts:138–141, 222–231` |
| Proposed customer reply | **EI** | reply-suggestion (real turn, isolated), draft + action + unanswered | on demand only; no notification; outcome not measured | `conversations/reply-suggestion.ts` |
| Owner approve / edit / reject | EI | owner edits and sends via Inbox; proposed actions have states | suggestion has no reject/accept record | C |
| Expiry and freshness before execution | EV | tickets (`openTicket`), `reassessPlan` revision checks, `basedOn` | — | C |
| Duplicate-reply prevention | EV | `rejoinNewerMessages`, `commitTurn` revision, transport receipts | for assisted replies: no link between a suggestion and the sent message | C |
| Owner replies outside the platform | EI | staff messages from the Instagram app are recorded (`sent_via: instagram_app`, 16 after suggestions) | pending questions are closed as dismissed; the answer is not learned | D |
| Revocation | EV | per-business and per-conversation `auto_reply`, module entitlements, switches | per-category revocation does not exist (no categories) | C |
| Learning from feedback | EI | training suggestions (approve/apply), reflection notes, outcome evaluator | no context scope; outcome loop unexercised | §9 |
| Competence by category | EN | `capability_events` per capability with outcomes | not joined to owner decisions or outcomes; mixes live and isolated model usage | D |
| Explicit authorization store | EI | modules, `auto_reply`, `business_action_settings`, `action_policy_events` | no category-level delegation (correctly absent today) | C |

**D1 — Customer Agent lifecycle.** Interpretation begins at `interpretCustomer` inside `runProcessTurn`
(`conversation.ts:257`); context loads in parallel before it; decisions are server transitions; **effects happen in
`runProcessTurn` before reply composition** (order/booking creation, website quote, knowledge request, handoff pause);
the message is sent after `composeProcessReply`; state, leads and interest are committed after. Suppressing only the
outbound send would therefore **not** be side-effect-free; the isolated execution context is the mechanism that is
(it blocks or simulates every effect kind in `ExternalActionKind`, including `customer.message`). Reuse for assisted
and autonomous operation: the same `processConversation` already serves live, Chat Lab, agent tests and suggestions.
Constraint: an isolated run does not persist state, so observation across several messages either re-reads the
unanswered messages each time (what suggestions do now) or needs a persisted, non-authoritative interpretation (S-b).

---

## 12. First-customer readiness checklist (3–5 businesses)

**Pilot blockers**
- Customer Agent phase 1 (Informacione) is still open (`fazat-e-agjentit.md`); phases 2–3 not started. A pilot that
  relies on order/booking actions waits for phase 2, or starts with auto-reply off + suggestions.
- Mobile push: `system.mobile_push step_failed` 319 in 30 days (`send:unexpected` 292 until 27 Nov,
  `expo_invalid_credentials` 27 until 12 Dec). Today's `42c716df` changes push; delivery is unverified. Owners must
  hear about handoffs and knowledge questions.
- Meta permissions / App Review state for external Instagram accounts (X: not verified in this research).

**Important improvements**
- E1 usage attribution (per-pilot cost and billing transparency per agent).
- Owner in-conversation answers kept as (proposed) knowledge.
- `agent_turns.elapsed_ms` = 0: no Customer Agent latency in Health.
- E3/E4 latency; title failures (60 / 30 d).
- Suggestion outcome measure (S-d) to judge readiness for more autonomy per business.

**Long-term PTA**
- Persisted interpretation (S-b), observation mode, notifications of proposed replies, context-scoped corrections,
  competence by category.

**Can stay disabled for pilots**: Stage 2a data streaming, GenUI interactions, proactive actions, Phase 6 switches,
analytics surfaces (unless E4 is chosen), external workflows.

**Onboarding friction / setup**: knowledge from website/Instagram lands inactive and must be reviewed by the owner
(good for trust, costs owner time); products and variants must be complete (the Destani width example shows
configuration gaps surface as unanswered customer questions); communication policy and handoff wording per business.

**Privacy / authorization**: imported knowledge stores raw source excerpts (`source.evidence`) — retention not defined
(U); reply suggestions store draft text (8,000 chars) with no retention; tenant isolation for readers takes
`businessId` from the ticket (C, IC §13.4).

---

## 13. Top five improvements using existing mechanisms

| # | Improvement | Reuses | Approval needed | PTA |
|---|---|---|---|---|
| 1 | **E1 usage attribution** (role, execution kind) | `meteredFetch`, `roleOf`, execution context | migration | Foundation |
| 2 | **Suggestion outcome measure** (sent as suggested / edited / other / none; inside vs outside the platform) as a deterministic read in Agent Health | `reply_suggestions`, `messages.source/sent_via` | none for a read-only report | Foundation |
| 3 | **E2 attempt-stable schema** after 3–7 days of P0-1 data | `answerContract`, P0-3, repairs | code + live eval | Enabler |
| 4 | **Owner in-conversation answers → proposed knowledge**, never auto-saved; scoped to the question it answered | `knowledge_requests` continuation, `knowledge.save` proposal + approval | code (CA group 1 item already open) | Foundation |
| 5 | **E3 title off the critical path** (+ E4 per pilot, a switch) | conversation title `deferred` point | code / setting | Neutral |

PTA Foundation Assessment for the five:

| | Immediate problem | Future PTA capability | Intelligence/execution separation | Traceability | Cost / reliability | Needed today? | Uncertainty |
|---|---|---|---|---|---|---|---|
| 1 | Costs not separable | economical observation | none | usage by role/execution | measurement only | yes, before pilots bill | migration on hot path |
| 2 | Suggestions unmeasured | assisted reply, competence by category | none (read-only) | suggestion ↔ sent message | none | yes (cheap) | "different" ≠ "edited" without a similarity rule (must be deterministic, not semantic) |
| 3 | 0% cache on subsequent calls | cheaper planner proposals | none | schema fp per call | −35–40% input on those calls (E) | after data | n=3; model behaviour with slots |
| 4 | Agent re-asks answered questions | continuous learning | proposal, owner approval | answer → knowledge with source `owner` | fewer handoffs | yes (phase 1 open item) | must interpret which question the owner answered: semantic reading + server identity check, no phrase lists |
| 5 | 1–3 s on first turns | — | none | none | latency | yes | — |

---

## 14. Proposed implementation sequence and dependencies

1. Keep collecting P0-1 logs (save before each deploy) — no approval.
2. **#2 suggestion outcome report** (read-only) and **E3** — independent, no migration.
3. **E1** migration (approval) — before onboarding pilots who will be billed.
4. **#4 owner answers → proposed knowledge** — within Customer Agent phase 1 (owner's group order).
5. CLI branch merged (S1, P0-4 residual, A5, S7) → S2 (owner to assign) → **E2** schema (approval, live eval) → **E5** P0-5 → **E6** batched reads.
6. PTA research continues only after 1–5: persisted interpretation (S-b) design, then an observation pilot with
   auto-reply off on one business, interpretation-only, metered by E1.

Dependencies: E2 ← S2 ← S1 (CLI branch `85792dbb`); E6 ← S1, S2, Stage 2a ordering; observation ← E1, S-b; #4 ← CA group 1 open.

---

## 15. What we should NOT build yet

- A unified planner, a shared agent framework, or a new model gateway (IC §12 conclusion holds).
- An observation pipeline, continuous interpretation of skipped messages, or notifications of proposed replies.
- A trust score, an autonomy engine, or delegation by category.
- Website/Instagram ingestion pipelines or scraping beyond the existing discovery.
- A parallel memory or evidence framework (extend `EVIDENCE_CLASSES` and `knowledge_entries.source` instead).
- A stable schema with free strings (IC B-2): it trades constrained decoding for an unmeasured gain.
- Larger `MAX_SEARCHES` or more attempts.
- A mobile approval system.

---

## 16. Blockers, uncertainties and unverified assumptions

- **Sample size:** 8 planner calls. The schema/cache mechanism is supported, not proven; provider placement is
  undocumented.
- **Running commit** in production not read from the container (inferred from Coolify deployment times).
- **Cache-write charges** not included in any cost figure.
- **Role split:** every per-agent cost figure in §3.3 is an estimate; A4 is an upper bound that includes onboarding.
- **Customer Agent per-call usage** is not logged (no cached/reasoning per call), so CA cache behaviour is unknown.
- **Suggestion outcomes:** "different message within 2 h" does not distinguish an edit from an unrelated reply.
- **Instructions fingerprint differs per business** (2 values seen); which part varies was not traced.
- **Meta permissions, App Review, WhatsApp availability, data retention policy** — not verified.
- **Stage 2a / P0-3 / P0-2 in production:** P0-3 and P0-2 not yet exercised; Stage 2a 13 streamed turns.
- **Heuristic check (AGENTS.md):** this research added no runtime logic. The proposals avoid phrase lists; #4 and #2
  explicitly require semantic reading with server identity checks (#4) or exact deterministic comparison (#2).
  Existing language heuristics in the touched flows were not re-audited today (IC §9 lists the earlier ones,
  e.g. `request-relation` using `includes`).
