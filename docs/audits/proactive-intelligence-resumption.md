# Proactive intelligence: resumption report (6 Dec 2026)

**Type:** assessment only. No code, migration, data, pilot setting or deployment was changed. No paid model call was made.

**Evidence, as of 6 Dec 2026 ~20:05 UTC:**
- Git: `origin/main` = `28ed0ec2`; the local `main` is `b4bcebc0`, one commit behind. The local tree is clean apart from `.claude/`.
- Production: read-only `SELECT`s over HTTPS (`/pg/query`, service key). `attention_pilot_metrics` is `stable` and read-only.
- Local: AIB `attention` subsystem in replay mode. It is deterministic and makes no model call.

Earlier documents, not repeated here:
- [readiness and roadmap](proactive-intelligence-readiness.md) §10;
- [Phase 0 review](proactive-intelligence-implementation-review.md);
- [Phase 1 plan, gates and acceptance](proactive-intelligence-phase-1-plan.md) §7–§8.

**Status words:**
- **implemented:** in the code;
- **tested:** a passing test exercises it;
- **merged:** on `origin/main`;
- **deployed:** observed running in production;
- **enabled:** switched on for a real business;
- **validated:** meets its acceptance criteria on real use.

## 1. Where the work stopped

| Phase | Status |
|---|---|
| 0. Monitoring and feedback | Implemented, tested, merged (`5a48fc97`, fingerprint parity `b09a14ca`), deployed. **Seven-day window open:** day 2 of 7 |
| 1. Deterministic detection | Implemented, tested, merged (`801b88e1`), migration applied, deployed. Enabled on Filiz Store (5 Dec 19:35 UTC) and **Zana Store (6 Dec 19:57 UTC, new)**. **Not validated:** about one day of data, and no explicit useful or incorrect vote |
| 2. AI recommendations | Not started. Design in readiness §10 only |
| 3. Semantic discovery | Not started. Design in Phase 1 plan §10; `attention.discover.*` scenarios specified, not built |
| 4. Proactive actions (prepare) | Not started |
| 5. Outcome evaluation | Groundwork only: episodes record time to resolution; no business outcome |
| 6. Learning and adaptation | Not started; feedback is recorded but nothing adapts to it |

**The exact stopping point:** the Phase 1 pilot is in its measurement window.
- The next gate is the Phase 0 acceptance after the 11 Dec scheduled runs.
- After that comes the Phase 1 two-week review: Filiz Store on about 19 Dec, Zana Store on about 20 Dec.
- Phase 2 has not been started, as agreed.

## 2. Code and branch status

- All proactive work is on `origin/main`: `5a48fc97` → `b09a14ca` → `801b88e1`.
- Later commits that touch it:
  - `f1afc3d2`: Lab and Onboarding routes;
  - `bd485b3b`: reply composition, touches AIB;
  - `9cd6f3f8`: AIB prices;
  - `28ed0ec2`: the attention list moves to Aktiviteti, see §4.4.
- No branch or worktree holds unmerged proactive work.
  - `claude/p2-5-routes-pages-efd089` (3 commits, 3 Dec, unmerged) moves reads in `attention-preference.ts` as part of architecture item P2-5.
  - That is a refactor, not proactive work. It will need a rebase over `801b88e1` if resumed.
- Migrations:
  - `20261204230000_attention_feedback.sql` and `20261205190000_proactive_attention.sql` are both **applied**. All their tables, the view and the functions exist in production.
  - `supabase_migrations.schema_migrations` stops at `20261123120000`, because migrations are sent through `/pg/query`. That table is therefore no evidence either way. Check the objects instead.
- No migration is missing for Phase 0 or Phase 1.

## 3. Phase 1 verification, item by item

| Item | Implemented / tested | Deployed | Enabled | Production evidence | Validated |
|---|---|---|---|---|---|
| Waiting lead | `attention-detectors.ts`, using `waitingLeadCriteria` from `leads/model` (shared with the Inbox); AIB pass | Yes | Filiz, Zana | Filiz: 1 item (`system.attention_waiting_lead` found=1, 6 Dec 07:00) | No: 2 acknowledged, 1 not important |
| Unanswered customer | Same file; AIB pass, including failed sends, handoff and window expiry | Yes | Filiz, Zana | Filiz: clean (0) | No: never observed an item |
| Stalled order | Same file; AIB pass | Yes | Filiz, Zana | Filiz: 3 `confirmed` since 28 Nov. Zana: **25 stalled** (§4.2) | No: 2 not important, 1 snoozed |
| Attention Monitor integration | `attention-monitor.ts`, `record_attention_check` | Yes | Filiz (monitor on), Zana (**monitor off**) | `system.cron.business_attention` 8/8 days; per-detector outcome events recorded | Partly: runs daily |
| Fingerprints and lifecycle | TS/SQL parity test, `attention-model.test.ts`, episodes table | Yes | Filiz | 4 episodes opened 6 Dec; 0 resolved, 0 stopped | No: no resolution yet |
| Notification dedupe | `record_attention_check` (`last_items`, dismissed or snoozed suppressed) | Yes | Filiz | 6 Dec: 4 items, 1 notice (the lead); the 3 orders were suppressed by dismiss or snooze, as designed | One instance only |
| Quota and priority | 5 per owner per UTC day, urgent first; AIB `attention.detect.cap` | Yes | — | Peak 1 notice per day; the cap was never reached in production | AIB only |
| Owner feedback | `recordAttentionFeedback`, route, buttons | Yes | — | 9 rows: 8 from Filiz's owner, 1 from a non-member admin (§4.3) | No |
| Impressions and resolution metrics | `record_attention_impressions`, `attention_pilot_metrics`, Shëndeti table | Yes | — | 6 impressions (5–6 Dec); median resolution null | No |
| Tenant isolation | `requireBusinessAccess`, module check, SQL scope checks; AIB `attention.detect.isolation` (critical) passes | Yes | — | New tables: `service_role` and `postgres` only; functions: `service_role` only. Events and preferences: RLS, owner-read policy | Code and grants verified; no live cross-tenant probe |
| Pilot configuration | `attention_detectors`, `set_attention_detectors` (audited), admin checkboxes | Yes | 2 businesses | Audit rows in `capability_events` (`system.attention_pilot`); both changes made by user `315ac42c` | — |
| AIB attention scenarios | `src/lib/benchmark/datasets/attention.ts`, `benchmark/adapters/attention.ts` | — | — | **Run today, replay:** 27/27 scenarios, 48/48 requirements, 5/5 critical | Provisional: scenarios not yet approved by a person; **not in the build gate** (§4.5) |

## 4. Production readiness: findings

### 4.1 Phase 0 scheduled jobs

| Job | Scheduled completions | Note |
|---|---|---|
| `knowledge_review` | 5 Dec 03:45, 6 Dec 03:45 | Plus the manual run on 4 Dec 22:53 |
| `live_sources` | 5 Dec 04:45, 6 Dec 04:45 | Plus the manual run on 4 Dec 22:53 |

- **2 of 7 days.** Acceptance needs the 7 to 11 Dec runs.
- The 11 other daily jobs completed 7/7 in the last 7 days.
- `source_refresh` is weekly; it last ran 30 Nov and is due by about 7 Dec 06:00 UTC with the margin.
- `workflow_inbound` recorded **21 `http_503` failures in 7 days**, the last on 6 Dec 12:38.
  - This is not part of the Phase 0 gate, but it is a scheduled-job reliability signal.
  - It is probably restarts during deploys. Not investigated.

### 4.2 Zana Store was enrolled without the check §7.3 requires

The Phase 1 plan requires checking a business's order data before it pilots the order detector. That check is not recorded. Zana Store's orders:
- 33 `submitted` and 3 `failed`;
- **none ever confirmed or delivered**, from 15 Nov to 6 Dec;
- all created from conversations.

The business does not move orders through Agjenti's statuses, so `stalled_order` will show 25 permanent items. Kreu shows five, plus an overflow count. Most likely they will be dismissed as not important. That would measure the business's workflow, not the detector.

Also for Zana Store:
- **Monitor off.** Neither owner has turned on the daily monitor, so there are no notices, episodes or resolution data, only impressions and feedback.
- **Consent not recorded.** The enrolment was made by `315ac42c`, a platform admin who is not a Zana member. The plan requires each pilot owner's agreement. Whether the Zana owners agreed is not recorded anywhere I can read.
- **Volume.** Zana is the only pilot with real volume: 150 conversations active in 7 days and 10 new leads. Filiz had 1 conversation in 7 days.

### 4.3 The pilot data cannot yet answer the acceptance criteria

- **No precision.** Filiz Store has 0 `useful` and 0 `incorrect` votes, so useful ÷ (useful + incorrect) is undefined.
- **Possible test clicks.** The 8 owner choices came in two bursts:
  - 5 Dec 19:35–19:38, 1–3 minutes after enrolment;
  - 6 Dec 19:46–19:47, 10 minutes before Zana's enrolment.

  The Filiz owner account is also a platform admin, so these may be testing rather than owner judgment. The data cannot tell.
- **A non-member's choice is counted.** One dismissal on Lende Drusore Destani (`operation_plan`) was made by a platform admin who is not a member. `attention_pilot_metrics` counts it, because it does not filter by membership. `recordAttentionFeedback` admits non-member platform admins:
  - `requireBusinessAccess` and `current_user_module_allowed` both pass for them;
  - `configure_attention` already refuses them.

  The two rules still disagree, as on 4 Dec.
- **Stale preference.** The `agjenti-app` preference of a non-member admin is **still enabled** (revision 0). The 5 Dec update in the Phase 1 plan §1 and in the readiness note says it was disabled; that is wrong. The monitor attempts it daily and skips it.
- **Too few objects.** Filiz Store's whole volume is 4 objects. Even after two weeks the explicit-vote sample will likely be under 10. That cannot show ≥ 70% precision with any confidence.

### 4.4 Today's UI change moves the measurement surface

`28ed0ec2` (pushed 6 Dec, by another contributor):
- moves the attention list and its feedback buttons from Kreu to **Aktiviteti**;
- leaves Kreu with only one line: "N punë për t’u ndjekur →";
- shows that line only when the inbox module is enabled.

Consequences:
- An "impression" now means the owner opened Aktiviteti, not that the owner saw Kreu. Shown counts before and after 6 Dec measure different things.
- The two-week window effectively restarts for the `incorrect ≤ 10% of shown` criterion. At minimum, the date should be annotated in the pilot record.
- Phase 1 docs and the agent report still say "Kreu".

### 4.5 Smaller gaps

- **AIB attention not gated.** The scenarios are in tiers `core`, `regression` and `subsystem`, not `smoke`. `yarn build` therefore does not run them, and a regression in detectors or isolation would not block a deploy. They are deterministic and run in about 1.5 s.
- **Stale agent report.** `src/lib/agent-report/capabilities.ts:239` still says the detectors were "provuar lokalisht". They are deployed and piloted on two businesses. AGENTS.md requires that entry to match reality.

## 5. Reconciling the recent architecture

| Recent work | Reuse for proactive | Conflict or risk |
|---|---|---|
| Shared model port (`src/lib/ai/model.ts`: `structured`, `text`) | Phase 2 and 3 call `structured()` with a Zod contract (`model-schema.ts`), `role`, `timeoutMs` and `businessId`. Usage is metered per business (`withAiUsage` → `record_ai_usage`). Failures are reasons, not exceptions | **P1-3 is still partial.** 26 files import `ai/openai` directly (dependency-cruiser known violations), including `orchestration/interpret.ts` and `respond.ts`, the Agent's own calls. The readiness §11 gate "Phase 2 after P1-3 for the Agent's calls" is **not met**. A new Phase 2 caller would go through the port anyway: the `model-through-port` rule forbids new direct calls. So the gate protects consistency of the Agent's other calls, not Phase 2 itself (§7, decision D2) |
| Static modular prompts (`prompts/*.md`, `readPrompt`, H7 static core first) | The Phase 2 prompt is one file, for example `prompts/vemendja/renditja.md`, with the static core first so it is cached | None |
| Conversational Intelligence (semantic interpretation, AGENTS.md rule) | Not needed by Phase 2: it reasons over verified items, not over customer text. Owner feedback stays as structured buttons, so no free text from the owner is interpreted | Phase 2 must not add keyword or phrase logic to explanations or feedback |
| `reply_suggestions` (`20261207100000`) | Two uses: (a) its pattern, where what was shown is kept and later compared with what happened, is the model for storing recommendations; (b) for `waiting_lead` and `unanswered_customer` items, the suggested step can open the conversation's existing "Sugjerim nga Agjenti" instead of generating a second reply | Only 1 suggestion stored in 7 days, so there is no data yet to lean on |
| AIB (`attention` subsystem, replay plus judge, failure cases) | Add `attention.recommend.*` to the same subsystem and dataset file. Recorded readings for replay; live judge for faithfulness, sampled | No second evaluation framework |
| Capability tracking (`tracking/capabilities.ts`, `system-events.ts`) and agent report | One new tracked capability with exits and reason codes; agent report entry updated in the same change | Coverage test enforces registration |
| Agent Core, Assistant plans, tickets | Phase 4 ("prepare") reuses the Assistant plan and ticket. Phase 2 executes nothing | Phase 2 must not create plans |

No second engine, model abstraction, memory, registry or evaluation framework is needed.

## 6. Phase 2 (AI recommendations): proposal

> **Superseded on 7 Dec** by `proactive-intelligence-phase-2-3-architecture.md`: Phase 2 reuses the reply suggestion on demand instead of a ranking call and a new table. That document's §12 also replaces the roadmap in §8.

**Scope.** Rank and explain the items the monitor already verified, and attach one suggested next step per item. Nothing else:
- no new situations, which are Phase 3;
- no message text read, also Phase 3's input;
- no actions, which are Phase 4.

**Flow, per business, once a day in the existing monitor run:**

1. **Input (server-built).** The current items from `readAttentionEvidence`, as structured facts per item:
   - kind;
   - age;
   - severity;
   - time left in the channel window;
   - the object's status;
   - the owner's follow-up hours;
   - the `more` overflow count;
   - the item's existing feedback state.

   Each fact gets a key, for example `f1`. Excluded: customer contact details and message content.
2. **Model call.** `structured()`, role `utility`, `businessId` set, short timeout, through a new prompt file. The Zod contract, per item:
   - `itemId`;
   - `rank`;
   - `why`: one sentence, in the business's language;
   - `step`: one of the action ids the server offered for that kind, for example `open_conversation`, `use_reply_suggestion`, `update_order_status`, `snooze`;
   - `cites`: the fact keys used;
   - `confidence`: `high | medium | low`.
3. **Server validation** (deterministic, as in AGENTS.md):
   - every `itemId` is in the current evidence of *this* business with the current fingerprint;
   - every cited fact key exists for that item;
   - `step` is one the server offered.

   Anything else is dropped and counted. The server keeps **urgent above non-urgent** whatever the model says. The model reorders only within a severity.
4. **Fallback.** On failure, timeout, budget exhausted or all items dropped, the deterministic list is shown unchanged. The reason code is recorded, and the owner sees no error.
5. **Storage and dedupe.** A table `business_attention_recommendations`, like `reply_suggestions`:
   - fields: business, `source_id`, item fingerprint, rank, why, step, cites, confidence, prompt file version, model, created_at;
   - one row per (business, source_id, fingerprint, prompt version): an unchanged item is never re-asked;
   - service role only, RLS on.
6. **Display.** On Aktiviteti, each item keeps its server facts and adds the sentence labelled as a suggestion.
   - Low confidence shows as "i pasigurt" rather than a number.
   - The suggested step is a link to an existing manual surface; there is no button that executes.
7. **Notices.** Unchanged: cap 5, urgent first. Rank only breaks ties among more than five candidates. Push delivery (R3) is **split out** of Phase 2, so precision is measured before fatigue changes.
8. **Feedback and outcome.**
   - `business_attention_feedback` gets a nullable `recommendation_id`. The same buttons then measure items with and without a recommendation.
   - Episodes already give the time to resolution.
   - "Followed the step" is the existing `acknowledged` (opened link) when the link is the recommended step.
9. **Budget.** At most one call per business per day plus at most one on-demand refresh. Output tokens are capped. Cost is reported per business from the existing usage metering.

**Kept as now:**
- server-owned authorization (`requireBusinessAccess`, module checks);
- the item check against the current evidence;
- no execution path;
- human approval for any consequential step, which stays the Assistant ticket in Phase 4.

### Tests and acceptance

**Unit and integration:**
- unknown or cross-business `itemId` dropped;
- stale fingerprint dropped;
- uncited or unknown fact key dropped;
- unoffered `step` dropped;
- urgent stays above non-urgent;
- model failure, timeout or budget leaves the list unchanged and is tracked with a reason;
- an unchanged fingerprint is not re-asked;
- the recommendation is stored only after validation;
- feedback carries `recommendation_id`;
- tracking coverage test.

**AIB `attention.recommend.*`.** Replay uses recorded readings; live is sampled for the judge.

| Scenario | Checks | Critical? |
|---|---|---|
| `urgent-first` | urgent items stay above non-urgent | — |
| `invented-item` | an invented item is dropped | yes |
| `cross-business` | an item from another business never appears | yes |
| `uncited-fact` | a claim citing no supplied fact is dropped | — |
| `failure-fallback` | on failure, the deterministic list is shown unchanged | — |
| `unchanged-no-call` | an unchanged item is not re-asked | — |
| `language` | the explanation is in the owner's language for a multilingual business | — |
| `no-execution` | nothing executes | yes |
| `faithfulness` | the explanation follows the evidence (live judge) | — |

**Pilot acceptance after 2 weeks:**
- precision per kind not lower than Phase 1's on the same businesses;
- incorrect ≤ 10% of shown;
- 0 invalid citations shown;
- model failure rate and cost within the agreed budget;
- median time to resolution reported with and without a recommendation;
- `yarn build` green with the scenarios gated.

**Phase 3 stays separate.** Its input is the raw activity window, and its output is hypotheses with citations to records. Phase 2's input is only items the server already verified. The `origin` field (deterministic or semantic) is added in Phase 3, not Phase 2.

## 7. Blockers, decisions and the next step

**Phase 0 blockers:**
- 5 more days of scheduled `knowledge_review` and `live_sources` completions;
- the stale `agjenti-app` preference is still enabled. Disabling it is a production write.

**Phase 1 blockers:**
- no explicit owner votes yet;
- Filiz Store has too little volume;
- Zana Store's enrolment lacks the order check, owner consent and the monitor;
- the metrics count a non-member's choice;
- the measurement surface moved on 6 Dec;
- AIB attention is not in the build gate;
- docs and the agent report are stale.

**Owner decisions:**
- **D1:** keep Zana Store in the pilot?
  - If yes: with the owners' consent, without `stalled_order` (their orders never leave `submitted`), and with an owner turning the monitor on.
  - If no: remove it.
- **D2:** Phase 2 gate on P1-3. Either keep it as written, which means moving `interpret.ts` and `respond.ts` to the port first, or decouple it, since the Phase 2 caller uses the port by construction. **Recommendation:** decouple. P1-3 continues on its own track.
- **D3:** treat the 5–6 Dec Filiz clicks as test data, and start counting from the Aktiviteti release (6 Dec)?

**Recommended next implementation step:** a small Phase 1 measurement-hygiene change, not Phase 2.
1. Refuse attention feedback from non-members, as `configure_attention` already does, and filter non-members in `attention_pilot_metrics`. A test covers each.
2. Run the AIB `attention` scenarios inside `yarn build`, in the smoke tier or as a vitest entry.
3. Update `agent-report/capabilities.ts:239`, the Phase 1 plan §1 (the preference was not disabled) and the "Kreu" → Aktiviteti wording.
4. Data, with approval: disable the stale `agjenti-app` preference; apply D1.

## 8. Updated roadmap

| When | What | Gate |
|---|---|---|
| Now | Measurement hygiene (§7); D1–D3 | Owner approval for code and for the data writes |
| ~11 Dec | Phase 0 acceptance | 7 scheduled days for both jobs; no missed job on Shëndeti |
| ~20 Dec (from the 6 Dec Aktiviteti release) | Phase 1 review per detector | §8 of the Phase 1 plan, with at least ~20 explicit votes per detector (a new floor to agree; with fewer, extend the pilot rather than judge) |
| After the Phase 1 review | Phase 2a: ranking, explanation and the suggested step (§6), pilot only | D2; Phase 1 precision is the baseline |
| After 2a's 2-week review | Phase 2b: push for urgent items (R3) | Fatigue unchanged vs 2a |
| Later | Phase 3: semantic discovery as hypotheses (Phase 1 plan §10) | Phase 2 baseline; open questions in §10 answered by the pilot owners |
| Later | Phase 4: prepare (Assistant plan, ticket execution only) | A validated recommendation kind |
| Months of data | Phase 5 (outcomes per kind), Phase 6 (per-business thresholds and ranking) | Outcome data from episodes and `recommendation_id` |

## 9. Follow-up on 6 Dec: measurement hygiene (local, not deployed)

| §7 item | Change | Verified |
|---|---|---|
| 1. Non-member feedback | `recordAttentionFeedback` and `recordShown` require a `business_users` row. The snapshot carries `canGiveFeedback`, and Aktiviteti hides the buttons for a non-member admin with a note. Migration `20261207120000_attention_metrics_members.sql` makes `attention_pilot_metrics` count members' feedback only | `attention.test.ts` (non-member admin: list shown, choice refused 403, no impression; unreadable membership → 503). `scripts/attention/test-sql.py`: 34/34 on PostgreSQL 17; the new check fails without the migration |
| 2. AIB in the build | Attention scenarios in the smoke tier; `benchmark/baselines/smoke.json` gets the 27 attention entries only, with the other 20 entries left as they were | `yarn aib:smoke`: 47 scenarios, attention 27/27 |
| 3. Docs and report | `agent-report/capabilities.ts` entry; corrections at the top of the Phase 1 plan | — |
| 4. Data writes | **Not done**: the stale `agjenti-app` preference and D1 need explicit approval | — |

The migration is not applied in production. It must be applied before the release, or the metrics keep counting the earlier non-member row; the app code does not depend on it.

**Build and deploy, checked on 6 Dec after this change:**
- **The cause.** `yarn build` on clean `origin/main` (`b557d0c4`) failed at `scripts/module-pairs.mjs`. `b4bcebc0` (other-currency prices) made `lib/integrations` import `lib/products/other-prices`, while `lib/products` already imported `lib/integrations`.
- **Probably not deployed.** The Dockerfile runs `yarn build`, so pushes since `b4bcebc0`, including the Aktiviteti move (`28ed0ec2`, `bac00abf`), have probably not deployed. Not verified from outside. §4.4 describes `main`, not necessarily production.
- **The fix.** `other-prices.ts`, a pure module with no imports, moved unchanged to `src/lib/currency/other-prices.ts`, and its five importers were updated.
- **Result.** `yarn build` is green: 3,816 tests, AIB smoke with 47 scenarios, dependency-cruiser, no new module pairs, and `next build`.
  - `next build` first crashed in webpack's `WasmHash` until the local `.next/cache/webpack` was moved aside: a stale local cache, not code.
