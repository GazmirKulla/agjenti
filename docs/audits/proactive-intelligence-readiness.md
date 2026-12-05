# Proactive intelligence readiness (4 Dec 2026)

**5 December update.** The owner reports both Coolify tasks were configured and manually ran successfully, with production records verified by Claude. Knowledge Review took 39 seconds and reported findings in two businesses. The Filiz Store owner enabled the daily monitor and the stale platform-admin preference was disabled. The seven-day Phase 0 production acceptance window is still open. Phase 1 has been implemented and tested locally with the detectors disabled by default. See the [validation and rollout plan](proactive-intelligence-phase-1-plan.md) for current status. The assessment below describes the 4 December snapshot.

**Type:** assessment only. No code, prompt, dependency or production data was changed; no model was called.

**Evidence:** the code at `41cd237b` (crons, tracking, attention, briefing, campaigns, operations, model port, isolation rules) and read-only production `SELECT`s on `capability_events`, `business_attention_events`, `business_attention_preferences`, `cron.job`, `mobile_*`, `marketing_campaigns`, `conversation_profiles` and the activity tables. Labels: **[code]** read in code, **[prod]** measured in production, **[inferred]** reasoning not yet verified.

## 1. Verdict

Agjenti already has a working, deterministic proactive layer: the **attention monitor**. A daily job reads eight evidence sources per business, dedupes against the last check in SQL, writes owner notices, and the Home screen shows the live list. Campaigns, booking reminders, the knowledge review and owner escalations run on the same scheduled, tracked, tenant-scoped pattern.

So the right move is **not** a new proactive engine. Extend the attention monitor into levels 1–3 (Observe → Detect → Recommend), with a model only where a signal needs judgement. Levels 4–7 reuse the Assistant's existing plan/ticket/confirmation path, which is already the only way an effect happens.

Three prerequisites block trustworthy proactivity today. They are small, and they come first:

1. **Scheduled jobs that die leave no trace.** `knowledge-review` completed once in 7 days and `live-sources` never, while 13 other daily jobs completed every day **[prod]**. A run killed at `maxDuration` never reaches `trackScheduledJob`'s record **[code]**, so the health page cannot see the gap **[inferred]**.
2. **No owner feedback signal.** `business_attention_events.acknowledged_at` is never written by any code path; 24 notices in 30 days, 0 acknowledged **[prod][code]**. Without it, precision and notification fatigue cannot be measured.
3. **No delivery channel outside the panel.** 0 mobile devices registered, 0 push deliveries **[prod]**. A notice reaches an owner only when they open Home.

**Recommendation:** start now, but only with phase 0 (the three prerequisites) and phase 1 (deterministic detectors + feedback). Model-judged recommendations (phase 2) wait for P1-3 to move the remaining Agent model calls through the port and for one month of feedback data. Execution levels (4–5) stay where they are: owner-confirmed tickets.

## 2. Readiness by area

| Area | State | Evidence | Ready for |
|---|---|---|---|
| Events | Good | `capability_events` records every capability, job and integration with cause codes; 15 crons wrapped in `trackScheduledJob`; realtime triggers feed the panel | L1 |
| Background jobs | Partial | Daily Vercel crons + one pg_cron per-minute queue (`workflow_inbound`, 326 ok / 14 failed in its history). Success is recorded at most once an hour; a killed run is not recorded; `knowledge_review` and `live_sources` silently not completing | L1 after fix |
| Conversation memory | Partial | `conversation_profiles` holds validated contact facts only (4 rows); history lives in `messages`; no per-customer summary or open-intent record outside workflow state | L1–L2 for customer signals |
| Knowledge gaps & learning | Good | `knowledge_requests` with waiting conversations, resume on owner answer, knowledge review findings → attention; learning merge still has known defects (AIB learning 67%) | L1–L3 |
| Analytics & signals | Partial | `loadBriefing` computes inbox/orders/customers/bookings/leads metrics under RLS on demand; nothing stores a baseline, so "unusual" cannot be detected without one | L1; L2 needs baselines |
| Agent Core & capabilities | Good | One registry (`business-capabilities.ts`), customer-agent domains behind `TurnDomain`, capabilities tracked; a proactive item can name a capability | L3–L4 |
| Model Port | Partial | `lib/ai/model.ts` with schema, timeout, validation, metering; 9 calls moved, 26 files still direct (P1-3) | L2 only for new code through the port |
| Owner notifications & approvals | Good core, weak edges | `business_attention_events` (per owner, `source_id` dedupe), `noticeOwners`, attention preferences, Assistant plans with encrypted 10-minute tickets and owner confirmation; no acknowledgement, no push, no digest | L1–L4 |
| Tenant isolation | Partial | RLS + `service-client-in-lib`, route-access test over 90 routes; 54 page/route files still use the service client (P1-4); jobs run as service role and must filter by business themselves | L1–L3 if detectors live in `src/lib` with business-scoped queries |
| Existing proactive behaviour | Present | Attention monitor (8 sources), knowledge review, booking reminders, campaigns (consent, quiet hours, quotas, STOP footer; 0 campaigns ever run), escalation and unanswered-customer notices, lead follow-up hours | Base to extend |

### What the attention monitor already does **[code]**

- `monitorBusinessAttention` (cron `business-attention`, 07:00 UTC) runs for businesses with `business_attention_preferences.enabled` (1 in production).
- `readAttentionEvidence` reads: open operation plans, Assistant plans, the workflow draft, agent drafts, knowledge review findings, staff handoffs, booking sync errors, and knowledge requests open for over 24 hours.
- The SQL `record_attention_check` compares the items with `last_items` and inserts only new ones into `business_attention_events`.
- Home (`components/business-assistant/attention.tsx`) recomputes the live list on focus and on realtime changes; the events table is the history.

Production, last 30 days: 24 notices (knowledge gap 12, booking 9, escalation 3), 0 acknowledged.

**Found on 4 Dec while verifying phase 0:** the one enabled preference belongs to a user who is no longer a member of that business. So the daily monitor checks no business in production. The 24 notices came from the other writers: escalations, knowledge requests and the calendar. Owners see the live list on Home, which does not depend on the preference. Phase 1's pilot therefore starts by turning the monitor on for the chosen owners.

## 3. Reusable capabilities

- **Detection and dedupe:** `readAttentionEvidence` (pattern for a source), `record_attention_check` (per-business last-items dedupe), `noticeOwners` (per-owner `source_id` dedupe).
- **Scheduling and tracking:** `trackScheduledJob`, `scheduledJobs`, `recordSystem`/`stepFailure`, the capability-coverage test; the per-minute pg_cron queue with `claim_*` for anything near real time.
- **Signals:** `loadBriefing` metrics, leads with `followUpHours`, knowledge requests and review findings, booking sync errors, order/booking tables, `capability_events` outcomes.
- **Recommendation to action:** `automation-proposal.ts`, the operations registry (`prepareOperation` → encrypted ticket → owner confirmation), `business_operation_plans`.
- **Outbound safety for customer-facing actions:** the campaign policy (consent, unsubscribe, 24-hour window, quiet hours 09–21, frequency, quota, failure-rate stop, isolated-execution refusal).
- **Model calls:** `structured()` in the model port, Zod contracts, metered cost per business.
- **Measurement:** AIB (scenarios, replay/live modes, judge, Intelligence Lab upload).

## 4. Missing prerequisites

| # | Prerequisite | Why it blocks | Size |
|---|---|---|---|
| R1 | Record a scheduled run that starts but never finishes (a `started` mark, or a health check that compares the expected schedule with the last `completed`) and find why `knowledge-review`/`live-sources` do not complete | A proactive detector that silently stops is worse than none: the owner trusts the silence | S |
| R2 | Owner feedback on a notice: acknowledged (opened), useful, dismissed (incorrect / not important), snoozed; resolved recorded from the evidence, never from a click | Precision, false positives, fatigue and outcomes need labels; acknowledgement alone does not show usefulness | S |
| R3 | A delivery decision per notice: panel only, daily digest, or push now, by severity and owner preference; push delivery reuses `mobile_notification_*` | Today a notice waits until the owner opens Home | M |
| R4 | Per-business baselines for the briefing metrics (e.g. weekly counts stored daily) | "Unusual" needs a reference; without it every detector is a fixed threshold | S–M |
| R5 | Model calls for proactive judgement only through `lib/ai/model.ts` with a per-business daily budget | Cost control and metering; P1-3 already blocks new direct calls | S (rule exists) |
| R6 | Detectors live in `src/lib`, take a business id, and query only that business; a test asserts it | Jobs run as service role; isolation is by code discipline (P1-4) | S per detector |

## 5. Maturity model and where Agjenti stands

| Level | Meaning | Today | Next |
|---|---|---|---|
| 1 Observe | Signals are recorded and readable per business | Mostly: events, briefing, tables; gaps in jobs (R1) | R1, R4 |
| 2 Detect | A rule or model marks a situation that needs the owner | Yes, deterministic, 8 sources | More detectors; feedback (R2) |
| 3 Recommend | The notice says what to do and why, with evidence | Partly: a title, detail and link; no proposed action | Evidence + one suggested next step |
| 4 Prepare actions | The suggestion opens a prepared Assistant plan | Exists for owner-initiated plans only | Link a notice to `prepareOperation` |
| 5 Execute authorized | Owner confirms; the server executes | Exists (tickets) | No change: keep confirmation |
| 6 Evaluate outcomes | Did the action help? | No | Outcome after N days, per notice kind |
| 7 Learn | Thresholds and ranking adapt per business | No | Only after months of R2 + L6 data |

## 6. Evaluation criteria

- **Cost.** Phase 1 detectors are SQL only: no model cost. A model is used only to rank or explain, once per business per day, through the port, with a budget; with 8 active businesses that is a few cents a day **[inferred]**.
- **Scheduling.** Daily detectors join the existing 07:00 attention run; time-sensitive ones (an unanswered customer, a booking in 2 hours) use the per-minute queue, never a new scheduler.
- **Deduplication.** Keep `source_id` per owner plus `record_attention_check`'s last-items; each detector defines a stable source id (kind + object id + period).
- **Notification fatigue.** A cap per business and day, a daily digest for low severity, snooze per kind, and the acknowledgement rate per kind as the stop signal (a kind below a set rate is turned off for that business).
- **Evidence quality.** Every notice carries the object ids and numbers it is based on (stored, not only shown) and a link to the record. A model may explain, never invent the evidence.
- **Privacy.** Notices go only to the business's own owners; no customer contact details in titles or push payloads (the name at most, as today); push text stays generic.
- **Security.** No proactive path executes: level 4 prepares an Assistant plan, level 5 needs the owner's confirmation ticket. Model output is never authorization (AGENTS.md).
- **Reliability.** R1, plus each detector recorded in `capability_events` with outcomes `found` / `clean` / `failed`, as the knowledge review already does.

## 7. Integration architecture (no parallel core)

```
signals (tables, capability_events, briefing metrics, baselines R4)
   └─ detectors  src/lib/business-assistant/attention-*  (pure: business id → items with evidence)
        └─ readAttentionEvidence  (one more source per detector)
             └─ record_attention_check  (dedupe)  →  business_attention_events  (+ evidence, severity, kind)
                  ├─ Home attention list (exists)
                  ├─ delivery decision R3 → digest / push (mobile_notification_*)
                  ├─ owner feedback R2 → acknowledged_at + reason
                  └─ "Prepare" → Assistant prepareOperation → ticket → owner confirms (exists)
```

- A detector is a new **source** of the existing monitor, not a new job or table.
- The model, when needed, is one `structured()` call per business per run that ranks and explains the deterministic items; it may not add items.
- The capability registry names the action a notice can prepare; the Assistant stays the only executor.
- Tracking: the attention capability gains outcomes per detector in `tracking/capabilities.ts`; the agent report is updated when a detector ships.

## 8. Use cases (ordered by evidence they need)

| Use case | Signal | Level | Production basis |
|---|---|---|---|
| Lead waiting past its follow-up hours | leads `new`, `followUpHours` | 2–3 | 14 new leads open |
| Customer asked, no reply from anyone in N hours (staff handoff or wait mode) | conversations, handoffs, knowledge requests | 2–3 | MF-65 notice exists for failures only |
| Same missing fact asked by several customers | knowledge requests grouped | 3 → 4 (prepare a knowledge entry) | 12 knowledge-gap notices in 30 days |
| Booking tomorrow not confirmed / calendar sync failing | bookings, sync errors | 2 | 9 booking notices in 30 days |
| Order not moving (no status change in N days) | orders, shipment events | 2–3 | 32 orders in 30 days |
| Channel health: token expiring, Meta errors | integration events | 2 | tokens refreshed daily |
| Weekly change in conversations/orders vs. baseline | R4 baselines | 2–3 (model explains) | needs R4 |
| Suggest a campaign to past buyers (prepared, never sent) | orders + consent | 4 | 0 campaigns ever; last |

## 9. Long-term vision: two discovery mechanisms

The goal is not a richer notification system. It is an agent that understands what is happening in a business and judges what deserves attention. That needs two mechanisms, writing into the same notice path:

1. **Deterministic detection.** Predefined rules, thresholds, operational signals and known situations. Every phase-1 detector is one of these. Its output is a fact: the evidence query returned these rows.
2. **Semantic discovery (later, not built now).** A model reads recent conversations, knowledge requests, review findings and outcomes. It proposes patterns nobody predefined: recurring customer problems, opportunities, knowledge inconsistencies, emerging situations.

What keeps the second one from needing a redesign of the Attention Monitor:

- **One item shape.** Every item has a stable source id, a kind, the evidence (object ids and figures) and an origin. Semantic items are just another origin. Today items are plain `AttentionItem`s from deterministic sources; the origin field is added only when the first semantic source exists, not before.
- **Evidence is mandatory and checkable.** A semantic item must cite records that the server can read back for that business: message ids, request ids, order ids. The server drops any item whose citations do not resolve within the business. The model's text is never evidence.
- **A semantic item is a hypothesis.** It is shown as "possible pattern", never as a fact. It does not reach notifications or push, and it cannot prepare an action, until it is validated. Validation means the owner marked it useful, or the same pattern recurred with new evidence across runs.
- **Same feedback, same metrics.** Owner feedback (acknowledged, useful, dismissed with a reason, snoozed) and evidence-based resolution apply to both origins. Precision is measured per origin and per kind, so a weak semantic source can be turned off without touching the detectors.
- **Same execution path.** Neither mechanism executes. Any action goes through the capability registry and the Assistant's prepared plan and confirmation ticket. Customer-facing effects keep the existing authorization, consent and confirmation policies.
- **Same model port.** Semantic discovery calls `structured()` in `lib/ai/model.ts`, with a per-business budget, and is recorded in `capability_events`.

## 10. Roadmap and acceptance criteria

**Phase 0 – prerequisites (R1, R2), now**

*Cause found (R1).* Production is a Next.js container on the VPS (Coolify), not Vercel. `vercel.json` is only the documented schedule. The other 13 daily jobs complete exactly at their `vercel.json` times. `knowledge-review` (added 30 Nov) and `live-sources` (added 1 Dec) have no run, failure or per-item event since their one manual run. Both routes are deployed and answer `401` without the secret. So the VPS scheduler was never given these two jobs. The scheduler's list lives outside the repository, so the fix there is a configuration step for the owner. The code side makes the next such gap visible.

- A scheduled job with no completed run within its period plus a margin is listed under "Kërkon vëmendje tani" in Shëndeti i Agjentit. The period per job is declared next to the job list, and a test keeps it equal to the schedule.
- The VPS scheduler gets the two missing jobs. Acceptance: both show a daily `completed` for 7 days.
- Each notice on Home has the owner's choices:
  - acknowledged: opened the link;
  - useful;
  - dismissed: incorrect, or not important;
  - snoozed: for a day.

  The server checks the item against the current evidence for the business, then stores it. A dismissed item stays hidden while it is unchanged; a snoozed one until its time.
- **Resolved** comes from evidence, not a click: a monitored item that disappears from the evidence is recorded as resolved. Acknowledgement alone is never read as usefulness.
- The platform admin sees per kind: acknowledged, useful, incorrect, not important, snoozed, resolved.
- Tests:
  - feedback is refused for an item the business does not currently have;
  - a dismissed or snoozed item is hidden and not re-notified;
  - resolution is recorded only when an item leaves the evidence;
  - a job past its period is reported, a punctual one is not.

**Phase 1 – deterministic detection (L1–L2), after phase 0 is validated**
- Three detectors as attention sources: stale leads, customers waiting with no reply, orders not moving.
- Each detector:
  - has a stable source id per object, so a changed count is not a new notice;
  - stores its evidence;
  - is tested for isolation, dedupe and the near-miss.
- Severity, a daily cap per business, and a digest for low severity.
- **Controlled rollout.** New detectors start off for everyone. They are turned on for one or two consenting businesses first, then widened only when the exit criteria hold.
- AIB replay scenarios per detector:
  - it fires on the evidence;
  - it stays silent on the near-miss;
  - it never crosses businesses;
  - it does not repeat;
  - it respects dismissed and snoozed.
- Exit: 2 weeks on the pilot businesses with
  - useful ÷ (useful + incorrect) ≥ 70% per kind;
  - incorrect ≤ 10% of shown items;
  - no more than the cap per day;
  - no notice for a wrong business;
  - resolution rate reported per kind.

**Phase 2 – recommend (L3), after P1-3 for the Agent's calls**
- One `structured()` call per business per run ranks deterministic items and writes one sentence of why plus a suggested step. It may cite only item ids that exist; the server rejects any other id.
- Daily model budget per business. A failed call leaves the deterministic list unchanged.
- Delivery R3: push for high severity when a device is registered.
- Exit: precision not lower than phase 1; cost within budget.

**Phase 3 – semantic discovery as hypotheses (L2–L3, second mechanism)**
- One semantic source:
  - it reads a bounded window of the business's own records;
  - it proposes patterns with citations, and the server resolves every citation within the business;
  - items are shown as hypotheses on Home only and are never pushed.
- Promotion to a validated insight needs owner "useful", or recurrence with new evidence.
- Pilot only. Exit: precision per origin measured separately; incorrect ≤ 20% before any wider rollout.

**Phase 4 – prepare (L4).** "Prepare" on a validated notice opens the Assistant with a prepared plan; execution only by the existing ticket.

**Phases 5–6 (L6–L7).** Only after months of feedback: outcome checks per kind (did resolution follow, did the business metric move), then per-business thresholds and ranking.

## 10a. Measurement

| What | Metric | Where |
|---|---|---|
| Each detector | recall on seeded situations, false positives on near-misses, no repeat, isolation, respects dismissed/snoozed | AIB replay |
| Semantic discovery (future) | every citation resolves within the business; recall on planted patterns; no pattern from another business; hypothesis never pushed | AIB replay + live judge |
| Ranking/explanation | faithfulness to evidence (judge); no invented items (server check) | AIB live, sampled |
| Fatigue | notices per business per day vs. cap; snooze and not-important rates per kind | production + AIB replay |
| Precision | useful ÷ (useful + incorrect), per kind and origin | production (R2) |
| Outcomes | share of items resolved by evidence, and time to resolution, per kind | production (R2) |
| Prepare | plan matches the notice; no effect before confirmation | AIB live + guard |

AIB scenario sets, to be added with each phase:
- `attention.detect.*`: deterministic, replay-only, per detector;
- `attention.discover.*`: semantic, with planted patterns, cross-business decoys and uncitable claims that must be dropped.

## 11. Start now or after the architectural work?

Start now with phases 0 and 1. They need no model, add only sources to the existing monitor, and fix two real defects (silent jobs, no feedback) that matter regardless of proactivity.

Phase 2 waits for:
- P1-3 for the Agent's own model calls;
- two weeks of phase 1 feedback.

P1-4 (54 files) does not block, as long as the detectors stay in `src/lib` with business-scoped queries and tests.

## 12. What this assessment did not verify

- The VPS scheduler's own list (Coolify), which is outside the repository. The cause in §10 rests on the production events and the routes' responses.
- Production lead ages: `leads` is not a table, and the store was not traced.
- Owners' real reaction to more notices, which no data covers yet.
