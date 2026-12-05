# Proactive intelligence: implementation review (4 Dec 2026)

**5 December update.** The owner reports both Coolify tasks were configured and manually ran successfully, with production records verified by Claude. Knowledge Review took 39 seconds and reported findings in two businesses. The Filiz Store owner enabled the daily monitor and the stale platform-admin preference was disabled. The seven-day Phase 0 production acceptance window is still open. Phase 1 has been implemented and tested locally with the detectors disabled by default. See the [validation and rollout plan](proactive-intelligence-phase-1-plan.md) for current status. The assessment below describes the 4 December snapshot.

**Type:** assessment only. Nothing was changed in code, data or deployment for this review.

**Scope:** the work since the owner approved phase 0 ("Proceed with Phase 0 and, after validating its acceptance criteria, Phase 1").

**Evidence:**
- Commit `5a48fc97`, the only commit of this work. `0d204fa9` (Intelligence Lab changes) landed in between and is not part of it.
- Migration `20261204230000_attention_feedback.sql`, applied on 4 Dec.
- Read-only production `SELECT`s and HTTP probes at 22:28 UTC on 4 Dec, about an hour after the push.

**Status labels:**
- **implemented:** in the code;
- **tested:** a test exercises it and passes;
- **deployed:** in production;
- **verified:** observed working in production with real data.

## 0. Short answer

Phase 0 was implemented, tested and deployed. It is **not yet verified with real use**: no owner has given feedback yet, and the two missing scheduled jobs still do not run, because the fix is a scheduler configuration only the owner can make.

Phase 0 made Agjenti **better at telling whether its own monitoring works and whether its notices are worth anything**. It did not make Agjenti more intelligent. No model, detector, recommendation or semantic capability was added. Phase 1 has not started.

## 1. Implementation summary

### What was implemented

1. **Missed scheduled jobs (R1).**
   - `missedScheduledJobs` (`src/lib/tracking/scheduled-jobs.ts`) lists the jobs with no `completed` record within their period plus a 3-hour margin.
   - Each job's period is declared in `scheduledJobEveryHours`; a test keeps it equal to the `vercel.json` schedule.
   - `loadAttention` in `src/lib/tracking/health.ts` shows these jobs under "Kërkon vëmendje tani" in Shëndeti i Agjentit, platform view only.
2. **Owner feedback on attention items (R2).**
   - Table `business_attention_feedback`, with states `acknowledged | useful | dismissed(incorrect | not_important) | snoozed | resolved` and origin `owner | evidence`.
   - Check constraints:
     - a dismissal needs a reason;
     - a snooze needs a time;
     - only the evidence can record `resolved`.
   - `recordAttentionFeedback` (`src/lib/business-assistant/attention.ts`):
     - checks the item against the business's current evidence;
     - takes the kind and fingerprint from the evidence, never from the request;
     - stores the choice.
   - `applyOwnerFeedback` (`attention-model.ts`) hides dismissed items while they are unchanged and snoozed items until their time. It marks an item useful or opened only while it is unchanged.
   - `POST /api/business-assistant/attention` receives the choice. On Home (`components/business-assistant/attention.tsx`) each item has four buttons; opening the link records "acknowledged".
3. **Changes to the daily check.** `record_attention_check` (SQL, replaced in the migration) now:
   - sends no notice for dismissed or snoozed items;
   - records `resolved` for each item that leaves the evidence.
4. **Admin metrics.** `summarizeAttentionFeedback` / `loadAttentionFeedback` (`src/lib/tracking/health.ts`) feed a per-kind table on `/admin/health`: opened, useful, incorrect, not important, snoozed, resolved, and precision = useful ÷ (useful + incorrect).
5. **Documents.**
   - `docs/audits/proactive-intelligence-readiness.md`: the readiness audit, the two-mechanism vision, and the roadmap with acceptance criteria and AIB sets.
   - This review.

### Files changed

All in `5a48fc97`, 16 files, +613/−22:
- migration `20261204230000_attention_feedback.sql`;
- `scheduled-jobs.ts`, `tracking/health.ts`, `admin/health/page.tsx`;
- `business-assistant/attention.ts`, `attention-model.ts`, the attention route, the Home component and its CSS;
- `manual-surfaces.ts`: the feedback route is declared as a non-Assistant surface, with a reason;
- `route-access.test.ts`: per-method access for the route;
- tests.

### Existing mechanisms reused

- **Attention evidence and dedupe:** `readAttentionEvidence` is the single source of items and of the server's check; `record_attention_check` was extended, not duplicated.
- **Authentication and isolation:** the same steps as `loadAttention`: `authenticatedReadClient`, `requireBusinessAccess`, and the `current_user_module_allowed` check for inbox.
- **Run tracking:** `capability_events` and `lastRecordedAt` for job health.
- **Admin:** the existing Shëndeti i Agjentit attention section.
- **Policy tests:** `route-access.test.ts` and the operations coverage test.

### New dependencies or abstractions

- No new dependency, module or framework.
- One new table and one new route method.
- Two small pure functions (`applyOwnerFeedback`, `missedScheduledJobs`), each with one caller.
- No generic "insight" or "origin" abstraction yet: the roadmap adds the origin field only when the first semantic source exists.

### Phase status

| Phase | Status |
|---|---|
| 0: prerequisites (R1, R2) | Implemented, tested, deployed. Acceptance not met: the two jobs are not yet scheduled; feedback not yet used |
| 1: deterministic detectors, controlled rollout | Not started (waits for phase 0 validation, as agreed) |
| 2: model-ranked recommendations | Not started |
| 3: semantic discovery as hypotheses | Not started; design only (readiness doc §9) |
| 4+: prepare, outcomes, learning | Not started |
| R3: push or digest delivery | Not started |
| R4: metric baselines | Not started |

## 2. Before vs. after

| Area | Before (`41cd237b`) | After (`5a48fc97`) |
|---|---|---|
| Proactive intelligence | Deterministic attention list; daily monitor | Same sources and logic; no new intelligence |
| Observation and detection | 8 deterministic sources | Same 8 sources. Plus detection of the platform's own missed jobs |
| Business understanding | None beyond the sources | Unchanged |
| Evidence-based recommendations | Title, detail, link | Unchanged |
| Owner feedback | None; `acknowledged_at` never written | Five distinct states; resolution only from evidence; per-kind precision for the admin. 0 rows so far |
| Notifications | Panel only; the monitor re-notifies on every change | Panel only; no notice for dismissed or snoozed items. Push and digest not started |
| Background job reliability | A job never called left no trace | Listed as "Nuk u krye" with the last run time. The cause is fixed only when the owner configures the scheduler |
| Security and tenant isolation | — | Feedback is checked against the business's current evidence; the table is service-only with RLS; anon and authenticated have no grants (checked in production) |
| Maintainability | — | Small, local changes; one new table; tests for each rule |

## 3. Intelligence capabilities

| Category | What changed | Example |
|---|---|---|
| Deterministic monitoring | **New:** missed scheduled jobs. **New:** the daily check records when an item leaves the evidence | The knowledge review has not run since 30 Nov. The platform admin now sees "Rishikimi i njohurive të Agjentit nuk është kryer · Kryerja e fundit: 30 nën." Before, nothing showed it |
| Owner signal (not AI) | **New** | An owner sees "2 rezervime me gabim sinkronizimi" but knows the calendar is being replaced and taps "Nuk ka rëndësi". The item disappears until its text changes, e.g. to 3 errors. The daily check sends no notice for it, and the admin sees one "not important" for that kind |
| AI-driven reasoning | None added | — |
| Semantic discovery | None; design only | — |
| Proactive recommendations | None added | — |
| Autonomous execution | None. No path from an attention item executes anything | — |
| Learning and adaptation | None. Feedback is recorded but nothing adapts to it | — |

Nothing in this work is AI intelligence. It is the measurement layer that later AI-driven parts need in order to be judged.

## 4. Maturity

| Level | Before | Now | Evidence | Verified | Limits |
|---|---|---|---|---|---|
| 1 Observe | Signals recorded; job gaps invisible | Job gaps visible | `missedScheduledJobs`, health page | Tested. In production the two jobs should show on the page; I did not open the page signed in | Only `completed` events count; no baselines (R4) |
| 2 Detect | 8 deterministic sources | Same | — | — | **The daily monitor checks no business**: the only enabled preference belongs to a non-member (found 4 Dec) |
| 3 Recommend | Title + link | Same | — | — | No suggested step, no ranking |
| 4 Prepare | Owner-started Assistant plans only | Same | — | — | No link from a notice to a plan |
| 5 Execute | Owner-confirmed tickets | Same (unchanged on purpose) | — | — | — |
| 6 Evaluate | None | **Groundwork:** resolution from evidence, owner choices per kind | Table, SQL, admin table | SQL verified in production in a rolled-back block (below); no real data yet | Resolution is recorded only by the daily monitor, which checks no business today |
| 7 Learn | None | None | — | — | Feedback is not used for anything yet |

## 5. Verification

### Tests

- **12 new tests:**
  - `attention-model.test.ts`: 4 (snooze, latest choice, resolution ends a dismissal, parsing);
  - `attention.test.ts`: 3 (dismissal hides while unchanged; kind and fingerprint come from the evidence; refused for a missing item or another business);
  - `tracking/health.test.ts`: 5 (punctual, missed, margin and own period, equal to `vercel.json`, per-kind summary).
- **Updated tests:** route access (per-method entry), operations coverage (declared surface), mobile insights (mock of the feedback read).
- **Full `yarn build` before the push:** 3,717 tests passed, 58 skipped, 0 failed; the AIB smoke passed; no dependency violations; `next build` compiled. The first run failed on the operations coverage test, which was fixed by declaring the surface.

### Benchmark

- **No AIB scenarios were added.** The roadmap defines `attention.detect.*` and `attention.discover.*` for phases 1 and 3; none exist yet.
- No before/after benchmark is comparable, because this work changes no agent behaviour that AIB measures.

### Production

| Check | Result |
|---|---|
| Migration | Applied. `business_attention_feedback` has RLS; grants only to `service_role` and `postgres`; `record_attention_check` executable only by `service_role` |
| SQL behaviour | Verified in a `DO` block ending in an exception, with a temporary preference for a real owner, all rolled back. Results: no notice for dismissed or snoozed items; 1 notice for a new item; 2 items recorded resolved when they left the evidence; no repeat; a resolved item that comes back is notified again. Afterwards 0 feedback rows and 0 test events remained |
| Deployment | `POST /api/business-assistant/attention` answers 400 to an invalid body and 401 without a session (22:28 UTC), so the new release is live |
| Home buttons | **Not seen in a browser.** No owner session was used |
| Owner feedback | 0 rows |
| Notifications | 0 new attention events since the push; 24 in total |
| Scheduled jobs | `knowledge-review`: last completed 30 Nov 19:11 (a manual run). `live-sources`: never. Both unchanged, because the scheduler entries were not yet added. The other jobs completed today |
| Daily monitor | 1 enabled preference; its user is not a member, so the monitor checks no business |
| Cross-tenant isolation | Tested in code (refused for another business; item must be in this business's evidence). In production: grants checked, no live cross-tenant attempt |
| Performance and AI cost | No model calls added: **AI cost unchanged** (by construction, not measured). Each feedback click re-reads the business's attention evidence (8 small queries); the health page adds 15 small reads. Not measured |

## 6. Architectural assessment

- **Single Agent Core.** Yes. Nothing touched the customer agent or the Assistant core.
- **Extends the Attention Monitor.** Yes. It uses the same evidence reader, extends the same SQL check, and the same Home list.
- **Duplication.**
  - The authentication sequence in `recordAttentionFeedback` repeats the one in `loadAttention`, about 8 lines. This was chosen so the route-access test can see the checks in each function; it can be folded later if the test learns to follow a helper.
  - The fingerprint rule exists twice, in TypeScript (`attentionFingerprint`) and SQL (`md5(title || E'\n' || detail)`). The verified SQL run used the same formula, but no automated test checks that the two still match.
- **Model Port and capability registry.** Not used, because nothing calls a model or executes. They remain the path for phases 2–4.
- **Authorization and execution.** Unchanged. The feedback route changes nothing in the business and is declared as a non-Assistant surface.
- **Future semantic discovery.** The pieces it needs exist now: an item id, its kind, an evidence-based fingerprint, owner states, and resolution from evidence. Adding an origin field and a citation check will be additive. It does not require redesigning the monitor.
- **New debt and risks:**
  1. The fingerprint uses the item's text, so a wording change in a label re-shows items owners dismissed.
  2. The aggregate items still carry counts in their ids' text: "3 biseda" → "4 biseda" is a changed item. This is the phase 1 item "stable source id per object".
  3. The missed-job check depends on success records being kept at most hourly; the per-minute queue is expected hourly for that reason.
  4. "Resolved" is recorded only by the daily monitor, which today checks no business.

## 7. Remaining work

**From the owner's prompt, still open:**
- Phase 0 validation:
  - both jobs completing daily for 7 days;
  - first owner choices.
- Phase 1, including the AIB `attention.detect.*` scenarios and the controlled rollout.
- Outcome evaluation beyond resolution: business outcomes are not measured.
- Semantic discovery: design only, by agreement.

**Known defects:**
- The scheduler is missing `knowledge-review` and `live-sources` (owner action in Coolify).
- The daily monitor checks no business (stale preference).
- No automated check that the TypeScript and SQL fingerprints match.
- The Home buttons have not been seen in a browser.

**Next steps, by priority:**
1. **Owner:** add the two jobs to the Coolify scheduler. Then confirm on Shëndeti i Agjentit that "Nuk u krye" clears after one run.
2. Look at the Home buttons as an owner, in Chrome on Filiz Store.
3. Turn the monitor on for one or two pilot owners. This is a data change: the preference row, with the owner's consent. Then "resolved" and notices start producing data.
4. A test that the TypeScript fingerprint equals the SQL one.
5. After 7 days, check the phase 0 criteria; then phase 1, with stable per-object ids first.

## 8. Final verdict

- **Is Agjenti now genuinely more proactive?** No. It notices the same situations as before. What changed is that it can now be told, and record, which notices were worth it, and it reports when its own scheduled work stops.
- **More intelligent, or better at monitoring?** Better at monitoring, and specifically at monitoring itself. Nothing added reasons with a model.
- **What can it independently understand about a business today?** The same eight deterministic situations as before. With feedback it will also know, per business and kind, which of them the owner finds useful or wrong, but there is no data yet.
- **Most significant improvement:** the measurement loop. Precision, false positives (dismissed as incorrect), fatigue (snoozed or not important) and resolution are now recorded separately, so later detectors and AI-generated insights can be judged on evidence rather than assumed.
- **Biggest remaining limitation:**
  - Operationally, the daily monitor checks no business, and two jobs are not scheduled. The loop has nothing flowing through it yet.
  - Intelligence-wise, there is no recommendation or discovery at all.
- **Ready for semantic discovery?** Architecturally yes, with additive changes. Empirically no: without feedback data there is no baseline to show that semantic insights beat or complement the deterministic ones.
- **Continue or stabilize?** Stabilize and validate first:
  - fix the scheduler;
  - enable the pilot owners;
  - look at the UI;
  - collect a week of feedback.

  Phase 1 should start only then, as agreed.
