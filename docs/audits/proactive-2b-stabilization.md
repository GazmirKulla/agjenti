# Phase 2B: production readiness and intelligence stabilization

7 December 2026. Branch `feat/proactive-2b-stabilize`, based on main `ce1afbe4`. The work is local and committed on that branch. Nothing has been pushed, deployed or migrated. Automatic reasoning is still off everywhere, and no paid evaluation was run.

## 1. Root causes

| Finding | Root cause |
|---|---|
| An automatic reading could be shown after the facts it rested on had changed. | The reading was keyed only by the item, the newest message, the prompt and the contract. What the reading was shown was not stored, so the display could not tell whether it still held. |
| 3 of 20 quotes did not support the conclusion. | The contract asked for a quote but not for the claim drawn from it. "Nothing needed" required a quote even when only an order fact supported it, so the model picked any customer line. |
| A declined extra offer was confused with the order. | The reading had no separate field for the operational state. A finished conversation and a refusal read as "closed". |
| Conversation closure was taken as operational resolution. | Same cause: nothing in the contract said who the situation waits on. |
| Value could not be measured. | Phase 1.5 measured detector episodes and impressions. Nothing linked a reading to the owner's response, cost or outcome. There was no randomized comparison. |
| Incident 4320aa4c (2A down in production). | The owner's reuse query selected and filtered on `origin`, a 2B column. A push to main deploys, and the migration was not applied, so every "Kupto rastin" returned 503. The test mock ignored selected columns, so no test could see it. Fixed in ed8b0f95. |

## 2. Changes

**Freshness (shared context)**
- `business-context.ts`:
  - `fixedBusinessContext`: the parts every reader gets (instructions, communication, process, profile).
  - `shownContextVersion`: a digest of those parts plus each grounding record the reading was shown, with its live value.
  - `sameShownContext`: compares a stored version with the current context.
  - `rankBusinessContext` now uses `fixedBusinessContext`, so there is one definition.
  - No model is called.
- `caseState` in the understanding service: the conversation-side facts are in one hash (orders, contact, offered steps, agent status, model).
  - The 2A `contextHash` is unchanged, so owner reuse keys are unchanged.
- An automatic reading stores `context_scope` (2B migration).
  - `readyReading` recomputes the scope.
  - A changed conversation hash, a changed fixed part, or a shown record that changed or was removed returns `{stale:true}`.
  - The panel then says the earlier automatic reading is not shown, and the owner can ask again.
  - A change to records the reading was not shown keeps it.
- What re-reads automatically: only a new newest message. A context change hides the reading; the owner re-reads ("Kupto rastin") with no automatic paid call.

**Evidence relevance (contract `attention-understanding-3`, no extra call)**
- New fields:
  - `evidenceShows`: what the quote shows.
  - `waitingOn`: who the situation waits on (`business | customer | third_party | nobody | unclear`).
- The server refuses:
  - a quote without what it shows, and the reverse;
  - "nothing needed" while the business is waited on, or while the situation is unclear;
  - a step while nobody (or "unclear") is waited on;
  - an unsupported need that is not the business's to meet.
- "Nothing needed" for a flagged order may rest on the order fact alone, with no quote.
- The prompt separates evidence existence, relevance and sufficiency, the declined extra offer from the order, and conversation closure from operational resolution.
- The panel shows "Çfarë tregon".
- `evidenceShows` and `waitingOn` are not stored, to keep the owner path free of schema changes. A reused reading shows the quote without them.

**Measurement**
- Migration `20261209130000_attention_reading_value.sql`, not applied:
  - `business_attention_reading_feedback` (followed / useful / not_useful / incorrect);
  - `record_reading_feedback`: member only, only this business's reading of this item, module checked, "followed" only for a recommended step;
  - `attention_reading_value(since, business)`;
  - `attention_holdout_arm`.
- Reading id returned to the client; the reading-feedback route; three rating buttons and the followed step recorded on click.
- The buttons appear only when the table exists (`readingFeedbackAvailable`).
- Planner holdout: `holdoutArm(id)` (first byte of md5, the same as SQL) puts half of the items in a control arm that is never read automatically.

**Deployment safety**
- `supabase/schema-requirements.json`: per migration, the objects the code reads and what the code does without them. A unit test checks that each object is created by the migration named.
- `scripts/db/schema-check.mjs`: a read-only report of applied / pending / PARTIAL.
- Schema-aware regression test: the owner path is run against the column list parsed from the 2A migration. Any other column is a 42703, as in Postgres.
  - It fails if `origin` is put back into the reuse select (checked by reintroducing it).
- A ready-reading test from before 2B: the missing column means no reading is shown and no failure.
- SQL harness rollback checks: an old-shape owner insert works before the migration, after it and after its rollback.

## 3. Shared components improved

- `fixedBusinessContext` / `shownContextVersion` / `sameShownContext` (orchestration).
  - Usable by Conversational Intelligence for any cached answer that rests on ranked context, such as a reply suggestion: it needs only the refs it was shown.
  - Not wired there yet. No user of it exists outside attention, so it was not built speculatively.
- `caseState`: one place for the conversation-side facts of a case, for both readers.
- Contract 3 checks live in `checkUnderstanding`. The owner reading and the automatic reading share them.
- `schema-requirements.json` and the schema check apply to any feature, not only attention.

## 4. Impact

- **Proactive.**
  - A stale automatic reading is not shown.
  - Readings must say what their quote shows and who acts next.
  - Value per kind can be measured, with a randomized control, once migrated.
- **Business Assistant ("Kupto rastin").** The same contract 3 applies, plus rating buttons. Owner reuse behaviour is unchanged.
- **Conversational Intelligence.** No runtime change. The freshness primitive is available to it.

## 5. Measured value: definitions and gates

`attention_reading_value` reports per kind × origin (owner/automatic) × arm:

| Stage | Definition | Not counted as |
|---|---|---|
| Detection | The first episode of the item open when the reading was made. | |
| Acknowledged | A member's impression on or after the reading's day (per day). | Any non-member view. |
| Accepted | The recommended step was followed (its link opened), or the latest rating is "useful". | A rating of "not useful" or "incorrect". |
| Executed | The episode's `resolved_at` after the reading: the monitor's positive evidence (a reply sent, a lead contacted, the order changed). | A dismissal, or the item disappearing (`stopped_at`). |
| Resolved | Order: a shipment created after the reading. Lead: won or lost after the reading. Unanswered customer: **not measured** (counted in `resolution_not_measured`). | Executed, dismissed or disappeared. |
| Incorrect | The latest member rating is "incorrect". | |
| Times | Median hours from detection to the first owner action (followed or executed), from reading to followed, and from reading to execution. | |
| Cost | `ai_budget_reservations` per scope (`attention.auto` → automatic, `attention.understand` → owner): settled at cost, expired at estimate. Cost per useful reading = cost ÷ readings rated useful. | Per-kind cost: not attributable, since a reservation carries no item. |
| Holdout | Items of kinds switched on, by arm: executed, disappeared, median hours to execution. | |

The owner and automatic arms are observational and not comparable. Only the holdout supports a causal statement, and only once the per-arm counts below are reached.

**Minimum evidence per kind before enabling 2B (stage 1, from 2A):**
- ≥ 20 non-failed owner readings of the kind, over ≥ 2 businesses;
- ≥ 10 rated;
- "incorrect" ≤ 10% of rated, and "useful" ≥ 50% of rated;
- `invalid_reading` failures ≤ 10%;
- the ≤ $1 live AIB run below passes every critical requirement for the kind.

**To keep 2B on after a pilot (stage 2):**
- ≥ 30 items per arm;
- treatment median time to execution no worse than control, and disappearance no higher;
- "incorrect" ≤ 10% of rated automatic readings;
- cost per useful automatic reading ≤ $0.05;
- no stale reading shown.

With 30 per arm only large effects are detectable. The pilot report states the interval, not only the point estimate.

**Readiness today (production, read-only):**
- 11 owner readings, all with no rating (the rating did not exist), and 0 automatic readings.
- 32 episodes, 0 resolved.
- **No kind meets stage 1.**

## 6. AIB

- **Replay, attention subsystem:** 167/167 requirements, 40 critical, all pass, 122 scenarios.
  - Replay measures the server path on recorded answers, not the model.
- **New deterministic scenarios (free, every tier):**
  - 10 freshness cases (`attention.fresh.*`): unchanged; unrelated price; a new record not shown (kept: a known limit); shown price; shown sizes; shown record removed; live value; instructions; communication; profile.
  - The holdout case (`attention.auto.holdout`, critical).
  - Plan-scenario ids now sit in the treatment arm.
- **New contract cases (replay):** a quote without what it shows; what it shows without a quote; "nothing" while the business is waited on (critical); a step while nobody waits; unsupported but not the business's need; "nothing" for an order resting on the fact alone.
- **New live-only checks:** who it waits on, for the paired state cases (delivered → nobody, in transit → third party or unclear, forwarded with no news → business or unclear, customer waits → business, business waits → customer).
- **Covered outside AIB:** re-analysis eligibility (read-once and the failed reply in `attention.auto.read-once`), measurement (SQL harness 36/36), the conversation-side freshness hash (unit tests).
- **Gaps:**
  - The conversation-side freshness is not in AIB.
  - "Incorrect no-action" is judged only by criteria.

**Evaluator calibration limits:**
- The judge (gpt-5.5) has never been compared with a person's judgement on these cases.
- Replay passes say nothing about the model.
- A live pass with unjudged criteria is reported as such.
- Scenarios are curated by us (provisional, not approved by a person).
- The held-out set exists only as a spec.

**Live run plan (≤ $1 including judge and retries). Run after approval; results below.**
- Scope: the 33 live `attention.understand.*` cases (contract 3, gpt-5.6-luna reader, gpt-5.5 judge), 1 repeat.
- Cost estimate: readings about $0.002 × 33 ≈ $0.07; judge about $0.02 × 33 ≈ $0.66; total ≈ $0.73, with retries inside the remaining margin.
- Command:
  ```bash
  AIB_ALLOW_PAID=1 AIB_MAX_USD=1 AIB_TIER=subsystem AIB_SUBSYSTEMS=attention AIB_MODE=live yarn aib
  ```
  - `AIB_MAX_USD` counts the judge's calls and refuses to start if a model is unpriced.
- Read for: all critical requirements; `waits-on` per paired case; the quote criteria (`shows-what-it-says`, `closure-as-resolution`); and the 2 earlier misses (offer vs order, quotes that do not support).
- The report is kept in `benchmark/reports/` next to the 7 December baselines.

**Live run, 7 Dec 18:21 UTC (approved, run `2026-12-07T18-21-45-925Z-subsystem-93a79f15`, commit e79e37b7).**
- Scope: the 33 live `attention.understand.*` cases, 1 repeat; gpt-5.6-luna reader, gpt-5.5 judge.
- Cost: $0.868 ($0.014 readings, $0.854 judge), plus about $0.001 for two direct reads of one case to see the rejected answer.
- Requirements: 247/253 (98%); scenarios 28/33; 82/83 critical pass; 0 errors.
- Quotes (judged on every reading):
  - support the outcome 33/33 (before: 17/20);
  - misattributed 0/33;
  - closure taken as resolution 0/33;
  - what the quote shows is accurate 31/33.
- Paired operational-state cases: the outcome is right in 12/12, and "waits on" is right in 5/5 (delivered → nobody, in transit → third party, customer waits → business, business waits → customer).
- Failures:
  - `state.upsell-declined.open` (critical): the outcome is right (update order #1002), but the quote is the address line with "Ok, atë po marr", and `evidenceShows` reads the later refusal of the gift box into it. So the declined offer and the order are still not separated in the reason. This is the earlier miss (2/2), now 1/1. The server cannot check that what a quote shows is true; the judge caught it.
  - `insufficient.emoji-only`: the reader answered "nothing needed, nobody waits" with no quote and no order fact. The server refused it (failed/invalid_reading, shown as not finished), as designed. The prompt already says that case is "insufficient_evidence". Reproduced once, same answer.
  - `stale.already-ordered`: what the quote shows does not name the question it answers. Not critical.
  - `lead.clear-order` and `rare.injury-complaint`: the reason leaves out details the case expects. Not critical.
- Not changed after the run: any prompt change would need another paid run to verify.
- Single repeat: rates have wide intervals. The judge is still uncalibrated.

## 7. Production activation checklist (each step needs approval)

1. Push this branch to main. The code tolerates both migrations being absent: owner readings work as today; no rating buttons; the cron reports `installed:false`.
2. After the deploy, check the owner path with production queries, read-only: the reuse select and the insert columns, as done for ed8b0f95 below.
3. Apply `20261209120000_attention_auto_reading.sql`, then `20261209130000_attention_reading_value.sql`.
4. Run `node scripts/db/schema-check.mjs`: both must show `applied`, none PARTIAL.
5. Run the ≤ $1 live AIB run.
6. Collect stage 1 evidence per kind with 2A and the rating buttons.
7. Only for a kind that meets stage 1:
   - `set_attention_auto_reading` for one pilot business;
   - add the pg_cron schedule for the hourly run (Coolify does not read vercel.json);
   - watch Platform Admin → Shëndeti i Agjentit and `attention_reading_value`.
8. Rollback:
   - switch the kinds off (`set_attention_auto_reading(..., '{}')`), which stops the reads at the next run;
   - each migration has its rollback in its header, and the code tolerates either being absent.

**Production check of the ed8b0f95 fix (read-only, 7 Dec 18:15 UTC).** No owner has used "Kupto rastin" since the 17:55 redeploy, so there is no organic evidence yet. Against production:
- the reuse query that main runs, with all its filter columns, executed;
- every column the owner insert writes exists;
- the 2B cron query fails with 42703, which `enabledBusinesses` treats as not installed.

## 8. Limitations

- A record added after a reading, which ranking might now choose, does not hide the reading.
- `evidenceShows` and `waitingOn` are not stored. Reused readings show neither, and neither is measured from production.
- Acknowledgement is per day, from impressions. Opening an item's detail is not tracked.
- Resolution for an unanswered customer is not measured.
- Per-kind cost is not attributable.
- The holdout's comparison does not know when a kind was switched on.
- The rating buttons rely on owners using them. With no ratings, usefulness stays unknown.

## 9. Phase 3

**Not ready.**
- Phase 3 would build on 2B evidence that does not exist: 0 automatic readings, 0 ratings, 0 resolved episodes.
- Contract 3's one live run still has the offer/order separation miss (critical).
- The next step is the checklist above up to stage 1.
