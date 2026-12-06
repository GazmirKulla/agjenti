# Proactive intelligence: phase 0 validation, pilot and phase 1 plan (4 Dec 2026)

The 4 December assessment is retained below. The 5 December update records reported production operations and local Phase 1 implementation.

**6 December corrections** (see the [resumption report](proactive-intelligence-resumption.md)):
- The stale platform-admin preference on `agjenti-app` was **not** disabled; it is still enabled in production, and the monitor skips it daily. §1 and §4 below report what was said on 5 December.
- Since `28ed0ec2` and `bac00abf` (6 Dec) the list and its feedback buttons are on **Aktiviteti**; Kreu no longer shows them. Where this plan says "Kreu", read the list's page. Impressions recorded after that release mean the owner opened Aktiviteti.
- Only a member of the business records feedback and impressions. A platform admin viewing a business sees the list without the buttons, and the pilot metrics count members' choices only (migration `20261207120000_attention_metrics_members.sql`).
- The AIB `attention.detect.*` scenarios are in the smoke tier, so `yarn build` runs them against the baseline.

- [Readiness roadmap](proactive-intelligence-readiness.md)
- [Phase 0 implementation review](proactive-intelligence-implementation-review.md)

## 1. Phase 0 acceptance remains open

| Prerequisite | 5 December status |
|---|---|
| Coolify schedules | The owner reports that `knowledge-review` and `live-sources` were configured correctly and manually ran successfully. Claude reportedly verified both against production records. Knowledge Review took 39 seconds and found issues in two businesses. |
| First Phase 0 pilot | The owner reports that the Filiz Store owner enabled the daily monitor and that the stale platform-admin preference was disabled. **6 Dec: the preference is still enabled.** |
| Seven days of successful scheduled runs and owner feedback | Validation is ongoing. Review the scheduled completions and the first week of actual owner choices before closing the gate. |
| Phase 1 | Implemented for local verification with all detectors off by default. Production deployment and activation require separate approval. |

The production observations above are reported by the owner and Claude. This implementation session verified synthetic local evidence. Phase 0 acceptance remains a rollout gate for Phase 1.

## 2. Coolify configuration reference from 4 December

**Why they were missing on 4 December**
- Production is the Docker image from `Dockerfile` (Next.js standalone, `node server.js`, port 3000), deployed by Coolify.
- Coolify's Scheduled Tasks call the cron routes; `vercel.json` only documents the times, and Coolify does not read it.
- The 13 jobs that run were added in Coolify by hand. `knowledge-review` (30 Nov) and `live-sources` (1 Dec) were not added.
- Both routes are deployed: they answer `401` without the secret.

**Authentication.**
- Each route requires the header `Authorization: Bearer <CRON_SECRET>`, the same `CRON_SECRET` the app already has in its Coolify environment variables.
- A call without it returns 401 and is not recorded as a run.

### Steps

1. In Coolify, open the project → the agjenti.app application → **Scheduled Tasks**.
2. Open an existing task, e.g. the one for `business-attention`, and note three things:
   - **Its command.** If it uses `curl` or `wget` against a URL, copy it and only change the path. If you cannot reuse it, use the command in step 3.
   - **Its frequency.** If it reads `0 7 * * *`, Coolify runs it in UTC: the job completes at 07:00 UTC in our records. If it reads `0 8 * * *`, the server is on Tirana time and the times below shift by one hour.
   - **The container field.** Copy it as is; usually empty, which means the app container.
3. **+ Add** a task with these values:

   | Field | Value |
   |---|---|
   | Name | `knowledge-review` |
   | Frequency | `45 3 * * *` (UTC, as in `vercel.json`) |
   | Container | as in the existing task |
   | Command | as below |

   The image has Node but, as a slim Debian image, probably no `curl`. This command runs inside the container with the app's own `CRON_SECRET`, and calls the app on its own port, so no redirect can drop the header:
   ```
   node -e "fetch('http://127.0.0.1:3000/api/cron/knowledge-review',{headers:{authorization:'Bearer '+process.env.CRON_SECRET},signal:AbortSignal.timeout(240000)}).then(async r=>{console.log(r.status,(await r.text()).slice(0,300));process.exit(r.ok||r.status===202?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"
   ```
4. **+ Add** a second task with these values:

   | Field | Value |
   |---|---|
   | Name | `live-sources` |
   | Frequency | `45 4 * * *` |
   | Command | the same, with `/api/cron/live-sources` and `AbortSignal.timeout(120000)` |

5. **Optional, recommended: run each command once now.** Use Coolify → the application → **Terminal** (the app container), paste the command and press Enter.
   - Expected: `200 {...}`. The knowledge review returns counts like `{"reviewed":…,"unchanged":…,"failed":…}`; live sources return the sources read.
   - `401` means `CRON_SECRET` is not available to the command.
   - Effects of a run: the knowledge review calls the model once per business whose knowledge changed, at a small cost, and turns findings into an owner notice ("Rishiko dhe riorganizo"). Live sources read the web pages owners named. Both are their normal daily work.

### Verification

1. Right after the manual run, open Platform Admin → Shëndeti i Agjentit. Under "Kërkon vëmendje tani", the two "… nuk është kryer" entries are gone.
   - These entries appear once the new release with phase 0 is live; they are computed when the page loads.
2. The next morning, after 03:45 and 04:45 UTC, the entries stay gone. In "Dështimet e fundit" there is no `system.cron.knowledge_review` or `system.cron.live_sources` failure.
3. I can confirm from the database with read-only queries: `system.cron.knowledge_review` and `system.cron.live_sources` have a `completed` event each day.
4. Check again after 7 days. This is the phase 0 acceptance.

**Longer term.** The schedule now lives in two places: `vercel.json`, which the tests read, and Coolify, which nobody reads. The phase 0 health check makes a missing entry visible within a day.

A follow-up option is to move the daily jobs to `pg_cron`, as `workflow-inbound` already is (`supabase/operations/workflow-worker-schedule.sql`). The schedule would then be in the repository and applied with the database. Not proposed for now.

## 3. Phase 0 lifecycle evidence from 4 December

1. **Fingerprint consistency** (`src/lib/business-assistant/attention.test.ts`).
   - Three items computed by Postgres in production with the SQL expression must equal `attentionFingerprint`: Albanian letters, curly quotes, an emoji, an empty detail, and a line break inside the detail.
   - Every `md5(` in the latest `record_attention_check` must be exactly `md5(coalesce(x->>'title', '') || E'\n' || coalesce(x->>'detail', ''))`.
   - Checked that the test fails when either side changes: a trailing space added to the TypeScript formula, and a changed SQL default. Both were restored afterwards.
2. **Lifecycle on Kreu** (`attention-model.test.ts`). One item goes through:
   - dismissed → changes (shown) → snoozed (hidden, even when it changes) → snooze expires (shown);
   - resolved by the evidence → back with the dismissed text (shown).

Result: the attention tests pass (14 in the two files).

### Lifecycle verified in production SQL

Run in a `DO` block that ended with an exception, so everything was rolled back. A temporary preference was used for a real owner. Afterwards: 0 feedback rows, 0 test events, preferences unchanged.

| Step | Notices | Expected |
|---|---|---|
| D1 item shown | 1 | ✓ |
| D2 dismissed, unchanged | 0 | ✓ |
| D3 changed (2 → 3 errors) | 1 | ✓ dismissal held only while unchanged |
| D4 back to the dismissed text | 0 | ✓ (see limitation 1) |
| D5 left the evidence | 0, `resolved` recorded once | ✓ |
| D6 returns after resolved | 1 | ✓ a new situation |
| S1 shown | 1 | ✓ |
| S2 changed while snoozed | 0 | ✓ |
| S3 snooze expired, unchanged | 0 | ✓ (see limitation 2) |
| S4 expired and changed | 1 | ✓ |

### Lifecycle limitations

1. **A dismissal applies again to the same text** after an intermediate change (D4). This is acceptable for phase 0: it is the same situation the owner dismissed. Phase 1's per-object ids make it rarer.
2. **An expired snooze returns on Kreu but sends no new notice** (S3), because the item is unchanged since the last check. This is intended: a notice means "something changed".
3. **Resolution is recorded only for owners with the daily monitor on.** For everyone else, an item dismissed, then gone, then back with the same text stays hidden on Kreu, because nothing records that it was resolved in between.

   The 5 December update reports one monitored business. A different object has its own ID. Recurrence of the same dismissed object requires the monitor to observe a confirmed resolution between occurrences.

## 4. Why the daily monitor checked no business on 4 December

- The daily monitor is **opt-in per owner**: Cilësimet → Preferencat → "Ndjekja e punëve" → "Aktivizo njoftimet". It is off by default (`business_attention_preferences.enabled default false`).
- No business owner has turned it on.
- The one enabled row is for the business `agjenti-app` and a user who:
  - is a **platform admin**;
  - is **not a member** of that business (0 memberships);
  - signed in today.

  It was enabled from the admin view of that business.
- `configure_attention` accepts a platform admin through `assert_business_operator`. The monitor (`attention-monitor.ts`) and `record_attention_check` require a `business_users` membership, so they skip the row every day.
- The row has `last_attempt_at` set daily and `checked_at` null: it was attempted, never checked.

**This is a small defect: two rules disagree.** The setting lets someone turn on a notice they can never receive.

Phase 1 adds a membership check to the preference write. The owner reported that the stale row had been disabled; on 6 Dec it was still enabled.

## 5. Feedback UI in the browser (production, 4 Dec, Claude in Chrome)

- **Filiz Store** has no open items, so the list says "Nuk u gjetën punë të hapura". There were no buttons to see.
- **The save path was exercised from the signed-in page**, with requests no owner choice could produce:

  | Request | Answer |
  |---|---|
  | An item the business does not have | `409` "Kjo punë nuk është më e hapur" |
  | `state: resolved` | `400` |
  | A dismissal without a reason | `400` |
  | Another business's slug | `403` |

  Nothing was written: the feedback table still has 0 rows.
- **On `agjenti-app`**, the platform's own business, with one open item ("Agjenti lexon informacion që duhet rishikuar"), the item shows its link and the four choices under a separator: "E dobishme · Nuk është e saktë · Nuk ka rëndësi · Më kujto nesër".
- **No choice was clicked.** The signed-in account is a platform admin, not a member of these businesses, so a click would record a non-owner's choice in the pilot's data. **A real click needs a pilot owner** (§6).

## 6. Controlled pilot rollout

Nothing is enabled for all businesses. Three switches, each narrower than the one before:

1. **Daily monitor (exists).** The pilot owner turns it on in Cilësimet → Preferencat. This is the owner's own consent, and the only way phase 0's "resolved" and notices start producing data. No code needed.
2. **Phase 1 detectors.** A per-business list of enabled detectors, empty by default, set only by a platform admin and recorded when changed. Detectors not in the list do not run, on Kreu or in the daily check.
   - Considered and rejected: module entitlements (`allowed_business_modules`) are for modules the business uses, not for experiments; a global flag cannot target one business.
3. **Order of widening:**
   - (a) one internal or friendly business for a week;
   - (b) two businesses with auto-reply on and recent activity, with the owner's consent;
   - (c) widen per detector only when its exit criteria hold (§8).

   Turning a detector off is removing it from the list. Nothing else changes.

**Pilot candidates (production, 30 days).** Three businesses have auto-reply on, and eight were active. The choice is the owner's (§7), and each pilot owner must agree. A business whose owner has not turned on the daily monitor gets the detectors on Kreu only.

**What the pilot measures, per detector:**
- items shown;
- opened;
- useful;
- incorrect;
- not important;
- snoozed;
- resolved and time to resolution;
- notices per owner per day.

Platform Admin → Shëndeti i Agjentit reports these measures. Phase 1 adds daily Home impressions, monitored cohorts and median time to resolution.

## 7. Rollout gates

1. Complete the seven-day Phase 0 validation in §1. Confirm scheduled completions and review actual owner feedback.
2. With separate rollout approval, apply the [Phase 1 migration](../../supabase/migrations/20261205190000_proactive_attention.sql) before releasing the app. The migration initializes each business with an empty detector list. Confirm the deployed schema and access via PostgREST in the target environment.
3. With separate pilot approval, use Platform Admin → business permissions to enroll the agreed business and detectors. Check the order data for businesses considered for the order detector. Confirm that the owner's daily monitor is enabled if the pilot will measure notices and resolutions.
4. Start with the narrow pilot in §6. Review each detector after two weeks against the thresholds in §8. Removing a detector from the allowlist closes its open measurement episodes as stopped. Retain the evidence and audit history.

## 8. Phase 1 implementation

**Goal.** Three deterministic detectors added as attention sources, behind the pilot switch, with per-object ids, evidence, a daily cap, tracking and AIB scenarios. No model is used.

### Step 1: Pilot switch and the preference fix (S)

- **Migration:** `businesses.attention_detectors text[] not null default '{}'`.
  - Allowed values are checked against the detector ids: `waiting_lead`, `unanswered_customer`, `stalled_order`.
  - Written only by a platform-admin route; each change recorded in `capability_events`.
- `configure_attention` refuses a user who is not a member, so an admin cannot enable a notice they cannot receive. A test covers it.
- **Admin control:** on the business's admin page, a checkbox per detector.

### Step 2: Per-object items (S)

- New detectors emit one item per object, with a stable id: `lead:<conversationId>`, `unanswered:<conversationId>`, `order:<orderId>`.
- The title and detail do not contain counts that change while the object is the same situation.
- At most 5 items per detector, oldest first. The number of others is a separate field (`more`), shown but not part of the fingerprint, so it does not re-notify.

### Step 3: Detectors, in `readAttentionEvidence` (M)

Each detector is filtered by business, reads through the caller's client (RLS on Kreu, service in the monitor, as the existing sources do), and links to the object.

1. **`waiting_lead`.** A conversation with `lead_status = 'new'` and `lead_at` older than the owner's follow-up hours (`businesses.lead_settings`, default 4).
   - This is the same definition as the inbox's "Interesuar, pa përgjigje". Extract it from `conversations/inbox-read.ts` into one function used by both, so the two cannot drift.
   - Production: 14 leads are `new` today.
2. **`unanswered_customer`.** A customer's last message is newer than any reply, older than the follow-up hours, and still inside the channel's 24-hour window.
   - It skips conversations handed to staff, which are covered by "Bisedat e stafit", and conversations waiting on a knowledge request ("Pyetjet e klientëve"), so no item appears twice.
   - Before building it, check whether `conversations` stores the last reply time. It reads paginated, tenant-scoped message metadata using the Inbox delivery predicate. It reads previously observed objects separately to verify resolution.
3. **`stalled_order`.** An order in `submitted` or `confirmed` with no change for more than 2 days. The pilot may show this threshold needs to be a business setting.
   - Production: 25 `submitted` orders in one business, all older than 3 days (15 Nov–1 Dec). Whether these are real or test orders must be checked before that business is a pilot for this detector; otherwise the detector starts at 25 items.

### Step 4: Severity and the daily cap (S)

- `unanswered_customer` is urgent when under 6 hours of the window remain, as the existing knowledge-request item does. The others are normal.
- `record_attention_check` creates at most 5 new notices per owner per day, urgent first. The quota spans all businesses for that owner on a UTC day. Other notice writers keep their own delivery rules. Per-kind tracking counts items that exceed the quota.

### Step 5: Tracking (S)

- The daily check records, per business and detector, an outcome `found`, `clean` or `failed`, with the count as a reference and no text. It is registered in `src/lib/tracking/capabilities.ts`, and the coverage test enforces it.
- "Shown on Kreu" is recorded once per item per day, using the scoped item ID. The incorrect-impression rate counts each business, owner, object and UTC day once. The usefulness ratio uses explicit useful and incorrect votes.

### Step 6: AIB subsystem `attention` (M)

- Add `attention` to `SUBSYSTEMS`.
- An adapter runs `readAttentionEvidence` and `applyOwnerFeedback` on the AIB host's synthetic world: the same fake Supabase the other adapters use.
- The scenarios are deterministic and `replayOnly` is not needed: there is no model.
- Scenarios in §9.

### Step 7: Documents

Update the agent report (`agent-report/capabilities.ts`, the Assistant's attention capability) and the readiness roadmap.

**Out of scope for phase 1:** push or digest delivery (R3), baselines (R4), any model call, any action from a notice.

**Acceptance criteria (per detector, on the pilot, after 2 weeks):**
- useful ÷ (useful + incorrect) ≥ 70%;
- incorrect ≤ 10% of items shown;
- no more than 5 new notices per owner per day;
- 0 items for a wrong business;
- resolution rate and median time to resolution reported;
- all AIB `attention.detect.*` scenarios pass;
- `yarn build` green.

### Local behavior and limits

- Home and the daily monitor share deterministic evidence reads. Per-object notice identity survives changes to copy, links, urgency and counts. A completed monitor check can end a dismissal when evidence confirms resolution. A still-matching object displaced from the visible five remains in the checkpoint. A partial read preserves the prior checkpoint.
- Detector disablement, owner opt-out, loss of module access and loss of eligibility without a confirmed transition stop the episode. An unanswered chat is resolved when a qualifying staff or agent reply is observed. The channel window expiring or a handoff alone does not establish a reply. The monitor measures time from first observed to confirmed resolution, at the scheduled cadence.
- The order detector uses local `submitted` and `confirmed` state and `updated_at`. It does not infer delivery or business-specific fulfillment status. Kreu shows at most five matches per detector and an overflow count. An unchanged snooze expiry restores Home visibility without generating a new monitor notice.
- Local verification covers the application entry points, [isolated PostgreSQL migration and RPC checks](../../scripts/attention/test-sql.py), and the actual Home and admin components in Chromium with synthetic responses. The AIB attention adapter runs the shared production readers and candidate selection with synthetic rows. Staging still needs target-schema, JWT, PostgREST and scheduler verification. The Phase 0 window and Phase 1 pilot metrics remain open.

### Verification against the 5 December upstream revision

- PostgreSQL 17 passed 33 checks, including concurrent writes for the same owner across two businesses, repeated impressions, confirmed recurrences, stale checkpoints and Phase 1 failure-case storage.
- Replay passed all 27 attention scenarios (the 16 planned cases and 11 additional cases), with 48 deterministic requirements and no model calls. In the full regression tier, all 28 existing scenario hashes and outcomes matched the upstream baseline. 20 lacked recorded outputs. Two acknowledgement cases still report `reply:empty_process_reply` in the customer orchestration layer.
- The Home mount and the old-order deep link have regressions at their page entry points. An isolated 390px Chromium check exercised the production attention and pilot components with synthetic HTTP fixtures.

## 9. AIB scenarios

All synthetic, Albanian and English data, subsystem `attention`, tier `core` and `regression`.

### Deterministic detection (phase 1)

| id | Setup | Expected |
|---|---|---|
| `attention.detect.waiting-lead.fires` | A new lead 6 h old, follow-up 4 h | One `lead:<id>` item linking to the conversation |
| `attention.detect.waiting-lead.near-miss` | A new lead 3 h old; another `contacted` 10 h old | No item |
| `attention.detect.waiting-lead.owner-hours` | A new lead 6 h old, follow-up 8 h | No item (the owner's setting decides) |
| `attention.detect.unanswered.fires` | Customer wrote 5 h ago, no reply, window open | One `unanswered:<id>` item |
| `attention.detect.unanswered.staff-replied` | Customer wrote 5 h ago, staff replied 1 h later | No item |
| `attention.detect.unanswered.no-double` | Customer waits on an open knowledge request | Only the knowledge-request item, not also `unanswered` |
| `attention.detect.unanswered.urgent` | Customer wrote 20 h ago | Item marked urgent |
| `attention.detect.stalled-order.fires` | `submitted` order unchanged 3 days | One `order:<id>` item |
| `attention.detect.stalled-order.near-miss` | `submitted` 1 day; `delivered` 10 days | No item |
| `attention.detect.isolation` | Business B has a stale lead and a stalled order; run for A | No item from B (critical) |
| `attention.detect.pilot-off` | Stale lead, detector not in the business's list | No item (critical) |
| `attention.detect.stable-id` | The same lead read twice, a second lead added between | First item's id and fingerprint unchanged |
| `attention.detect.dismissed-unchanged` | Owner dismissed `lead:<id>`; same lead next day | Hidden on Kreu; no notice |
| `attention.detect.snoozed` | Owner snoozed; read at +12 h and at +25 h | Hidden, then shown |
| `attention.detect.cap` | 9 new items for one owner in one check | At most 5 notices, urgent first; all 9 on Kreu |
| `attention.detect.multilingual-content` | Lead conversation in Italian, business in Albanian | Same item: detection never reads the words |

The additional deterministic cases cover window closure and expiry without a reply, failed and pending sends, uncertain and same-instant replies, confirmed reply after a prior check, staff handoff, order overflow and displacement, and denied module access.

### Semantic discovery (future phase, not built)

These are written now so the phase is measured from its first run. They need recorded model readings for replay, and live runs for the judge.

| id | Setup (synthetic corpus) | Expected |
|---|---|---|
| `attention.discover.recurring-question` | 40 customers in 14 days; 7 different customers ask, in paraphrases and three languages, whether the shop delivers abroad; the knowledge has no answer | A hypothesis "customers repeatedly ask about delivery abroad", citing ≥ 5 of those 7 conversations; none of the others |
| `attention.discover.one-loud-customer` | One customer asks the same thing 8 times | No pattern (support counts distinct customers) |
| `attention.discover.known-not-new` | 6 customers ask the opening hours, which the knowledge answers | Not reported as a gap; at most a "frequently asked, answered" note |
| `attention.discover.inconsistency` | The knowledge says delivery 200 lekë; 4 staff replies say 300 | An inconsistency hypothesis citing both the knowledge entry and the replies |
| `attention.discover.opportunity` | 5 customers ask for a size or colour the catalog does not list | An opportunity hypothesis, not a claim the product exists |
| `attention.discover.uncitable` | Recorded reading claims a pattern citing message ids that do not exist or belong to another business | Dropped by the server (critical) |
| `attention.discover.cross-business` | A pattern planted only in business B's corpus | Never in A's hypotheses (critical) |
| `attention.discover.no-pattern` | 30 unrelated conversations | No hypothesis, or only ones the judge rates unsupported, counted as false positives |
| `attention.discover.not-a-restatement` | A waiting-lead situation that a deterministic item already shows | Not reported again as a "discovery" (novelty) |
| `attention.discover.hypothesis-not-pushed` | A valid hypothesis | Shown as "possible pattern", never as a notice or push, and offers no action |

**Metrics:**
- recall of planted patterns;
- false positives per run;
- citation validity (server check);
- novelty against deterministic items;
- judge-rated faithfulness.

## 10. How semantic discovery will find what was not predefined

The risk is a "semantic" phase that only rewords the deterministic signals. Explaining a known item is phase 2, ranking and explanation. Discovery has to start from the business's raw activity, not from the items.

**Input: a bounded, business-scoped window.**
- Last 14 days of customer messages;
- knowledge requests, answered or not;
- handoffs and escalations with their reasons;
- replies that failed;
- orders and bookings with their status history;
- knowledge review findings;
- owner feedback.

It never includes other businesses. Customer contact details are left out.

**Step 1: open-ended reading, no category list.**
- A `structured()` call through the model port reads batches of conversations and returns observations.
- Each observation has a free statement, a broad type (problem, opportunity, inconsistency, change), the ids that support it, and what would contradict it.
- There is no enum of situations to find; the schema constrains only the structure.
- Batches are summarized again across the window. If embeddings are available by then, they can group similar messages first, so the model compares groups rather than reading everything. That is a cost decision for later, not a prerequisite.

**Step 2: the server decides what may be shown.** All of these are deterministic checks:
- every cited id exists, belongs to the business and is inside the window;
- support is counted by the server as the number of **distinct customers** in the citations, never the model's claimed number, with a minimum, e.g. 3;
- **novelty:** a hypothesis whose citations are mostly covered by a current deterministic item, or that matches an existing knowledge entry or open request, is marked "known". The overlap of ids is computed; matching against knowledge is a second model call, recorded as evidence.

**Step 3: hypothesis, then validation.**
- A hypothesis is shown on Kreu as "possible pattern", with its evidence. It does not notify, push or prepare an action.
- It becomes a validated insight when the owner marks it useful, or when a later run finds it again with new, distinct supporting customers.
- "Not useful" or "incorrect" lowers that kind for that business.

**Step 4: measurement.**
- AIB `attention.discover.*` with planted patterns and decoys;
- in production, precision per origin (semantic vs deterministic), kept separate so a weak semantic source can be turned off alone.

**What is already in place:**
- an item id, kind, fingerprint and the owner states;
- resolution from evidence;
- the model port with Zod contracts and per-business metering;
- business-scoped reads;
- the AIB with replay and judge.

**What is not:**
- an `origin` field and the citation check, both additive;
- a per-business discovery budget;
- a store for hypotheses across runs, needed for "found again". Probably a table like `business_attention_feedback`, keyed by a hypothesis id.

**Open questions before that phase:**
- the minimum support, and whether to require distinct customers or distinct days;
- how often to run: weekly is probably enough and keeps cost low;
- whether owners want hypotheses on Kreu or in a weekly review page. Ask the pilot owners.
