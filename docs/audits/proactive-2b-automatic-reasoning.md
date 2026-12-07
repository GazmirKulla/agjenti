# Phase 2B: automatic proactive reasoning

7 Dec 2026, branch `feat/proactive-2b` (from main 5aa11c62).

Status:
- Local only. Not pushed, not deployed.
- Migration and pg_cron schedule not applied.
- No paid run.

## Scope

The plan is in `proactive-intelligence-phase-2-3-architecture.md` §3.4 and §11. 2B turns the 2A reading ("Kupto rastin") into one the server makes by itself.

The owner still decides. What changes is when the reading happens and for which items. Nothing about what a reading is changes.

| Roadmap item | What 2B does |
|---|---|
| Automatic reasoning without a click | A job runs every hour (`/api/cron/attention-reasoning`) and reads flagged items before the owner opens them. |
| Reuse the 2A engine | `readCase` is the same 2A path, extracted from `understandAttentionItem`: context, contract `attention-understanding-2`, validation, offered steps, storage. The owner route and the job both call it. |
| Selection of what deserves a reading | Code over the detectors' structured output, never over message words. See "Selection" below. |
| Event-driven or scheduled | Scheduled, like the other jobs. Event-driven was not chosen: an inbound message does not make an item, because detectors need time to pass. See "Scheduling and concurrency". |
| Context-aware prioritization | The detector's own severity first: a customer whose 24 h channel window has under 6 h left. Then the longest waiting (`evidence.since`). |
| Automatic recommendations | The reading is stored with `origin = 'automatic'` and no user. It is shown in the item's "Analiza e Agjentit" as "Analizuar automatikisht", with the same outcomes and offered step. "Analizo përsëri" stays. |
| Confidence and uncertainty | The existing `insufficient_evidence` outcome, with what is missing, and `unsupported_action`. A numeric confidence was not added: an uncalibrated number would be a false signal. A reading is shown only while it is current; otherwise the owner reads again. |
| No duplicate or unnecessary reasoning | A situation is (business, item, fingerprint, newest message, contract, prompt hash). It is read at most once: a claim row in `business_attention_reading_claims` via `claim_attention_reading`, with at most 2 attempts and a 10-minute lease. Items already read by the owner or the server for the same newest message are skipped. Items an owner dismissed or snoozed are skipped. |
| Cost | At most 5 automatic readings per business per day, enforced in the database (`claim_attention_reading`), and 3 per run. §10 estimates $0.002–0.005 per reading, so at most $0.03 a day per business. Each runs inside the business's own daily budget scope `attention.auto` (default 0.05 USD), reserved before each model request and failing closed. A spent budget stops the business's run. A failure a retry cannot change closes the claim for good. |
| Per-business control | `businesses.attention_auto_reading` holds the detector kinds read automatically; empty, so off, by default. It takes effect only where 2A is on. Only a platform admin changes it (`set_attention_auto_reading`, admin page Specifikat e biznesit → "Leximi automatik i rasteve"). The change is recorded as `system.attention_auto_reading` / `configured`. |
| Observability | Each reading is recorded as `assistant.attention_auto_reading` with its outcome or failure. Each business run is recorded as `system.attention_auto_reading` (`completed` with read/selected, or `failed` with its cause). The job is recorded as `system.cron.attention_reasoning`, and Shëndeti i Agjentit flags it as missed after 1 h + margin. |
| AIB | New adapter mode `plan` runs `planReadings` as it is, on the benchmark world. `attention.auto.*` holds 9 deterministic cases in the smoke, core, regression and subsystem tiers. What a reading says is the same as 2A and stays measured by `attention.understand.*`. |

Where this differs from §3.4:
- **Measured value gate.** §3.4 enables 2B per kind only after 2A data shows a shorter time to action for that kind. The code makes this possible (one kind at a time, off by default), but the measurement does not exist yet. No kind meets the gate, so switching 2B on is still the explicit decision §3.4 asks for, per kind.
- **Evidence.** §3.4 says "a customer message newer than the last reading". The code keys a reading by the newest message of any source, as 2A's reuse does. An item stays flagged only while no qualifying reply exists, so a newer non-customer message there is one that did not resolve it (for example a failed send). That changes the situation, and it is read again.
- **Urgency.** Urgency orders the readings; it is not a filter. Non-urgent items are read too, within the limits.

Excluded:
- notifications;
- any execution;
- changes to the detectors;
- a numeric confidence score;
- a "ready" marker in the Aktiviteti list (the reading appears when the item is opened).

## Selection (`attention-auto-reading.ts`)

1. **Businesses.** All those with `attention_understanding = true` and a non-empty `attention_auto_reading`, read page by page, with no upper limit. The visiting order is by id, rotated one place each hour (`rotation`). The first business of a run always gets the run's full time, so with n businesses each one is first at least once every n hourly runs. Neither the run's 45 s limit nor a business's place in the list can leave one out for good.
2. **Items.** `readDetectors` through the service client, as the daily monitor runs it, with the modules the business may open. Only the kinds switched on are kept.
3. **Conversation and newest message.** A conversation item uses its own conversation. A stalled order uses its order's `conversation_id`; without one there is nothing to read. The newest message is the reading's own key (`transcript().basedOn`).
4. **Exclusions:**
   - an owner's choice from `latest_attention_feedback`, across all members;
   - a non-failed reading by anyone for the same newest message;
   - a claim that is done, held or out of attempts.
5. **Order and limit.** Urgent first, then the oldest. Limited by `min(5 − automatic readings today, 3)`.
6. **Reading.** `readCase` with `origin: "automatic"`, `userId: null`, steps from `business_module_allowed`, budget scope `attention.auto`, and the claim.

Shown to an owner (`readyReading`, via `GET /api/business-assistant/attention/detail`) only when all of these hold:
- 2A is still on;
- the reading has the same item fingerprint, contract and prompt hash;
- it was made for the conversation's current newest message;
- it is younger than 24 h;
- its recommended step is in a module this viewer may open (`current_user_module_allowed`).

An owner asking themselves reuses an automatic reading when the context hash is the same. The hash includes the steps offered, so they are never shown a step beyond theirs.

## Scheduling and concurrency

- **Production trigger.** Coolify's Scheduled Tasks do not read vercel.json; it only documents the times (`proactive-intelligence-phase-1-plan.md`). Production's hourly jobs run from pg_cron (`cron.job`: workflow-inbound, courier-tracking). The hourly trigger is `supabase/operations/attention-reasoning-schedule.sql` (pg_cron at :40). Do not also add the job to Coolify.
- **vercel.json.** It keeps a daily entry (05:10 UTC, off the pg_cron minute), because the health test requires every job to be listed there. It does not run in production.
- **If two runs overlap** (both triggers, or a slow run), they are safe together:
  - each situation is claimed once (primary key plus lease), so it is never read twice at the same time;
  - `claim_attention_reading` counts the business's attempts for the UTC day under a per-business advisory lock and refuses past 5, so two runs never read more than 5 together;
  - the budget reservation is itself atomic.
  - The harness proves this with 12 concurrent claims over 6 situations: 5 taken, none twice.
- **One run** is at most 45 s against the route's 60 s and pg_cron's 60 s timeout. Runs an hour apart do not overlap.

## Compatibility with an unapplied migration

The 2A owner path reads and writes only columns that existed before 2B. It finds an automatic reading as the business's row with `user_id is null`, and omits `origin` from an owner's row.

The job treats the missing setting column as "not installed" (`installed: false`), not as a failure. The admin control and the ready reading appear only when their columns exist.

The first push, 4320aa4c, did not do this. It deployed to production, and every "Kupto rastin" click there failed until the fix in ed8b0f95. Between the two deploys no click was recorded.

## Validation (local)

- The full `yarn build` (tests, AIB smoke, dependency check, `next build`) passes on ed8b0f95, in a fresh checkout with a real `node_modules`, as the main checkout and the Docker build have. 518 files and 3,944 tests pass (72 skipped, as before).
- New tests:
  - `attention-auto-reading.test.ts` (16): selection order, kinds, owner feedback, read-once, limits, the run (budget stop, failure recorded with its cause, not installed), rotation and paging past 1,000 businesses, and display gating (switch, module, freshness);
  - `attention-understanding-service.test.ts` +6: automatic storage and capability, claim refused means no model call, final vs retryable claim, no message, owner reusing the automatic reading, and an owner's reading never touching `origin`;
  - `attention-analysis.test.ts` +1: the ready reading is shown as automatic.
- AIB:
  - `yarn aib:smoke` passes;
  - attention subsystem replay: 127/127 requirements, 57/57 evaluated scenarios, 26 critical requirements pass, including the 9 `attention.auto.*` cases;
  - the understand cases stay NOT_EVALUATED in replay, as before.
- Other checks:
  - `tsc` clean;
  - lint has 0 errors (17 existing warnings);
  - `module-pairs` has no new pairs;
  - `next build` passes;
  - the dependency check reports "no dependency violations found" in the fresh checkout. The `transcription.ts → openai` error appears only in a worktree whose `node_modules` is a symlink outside it.
- Migration: `scripts/ai/test-attention-auto-reading-sql.py` passes 36/36 checks on a disposable PostgreSQL 17, on top of the 2A migration (which still passes 28/28). It covers: the setting and its guard, the admin function and its event, the origin rule, the claim (one worker, one retry, final, lease bounds), the daily limit (retries counted, previous day not counted, 12 concurrent claims) and roles and cascade. It has not been run against production's schema.
- Registries updated:
  - route access (2 routes);
  - the manual-surfaces exception for the admin route;
  - the capability snapshot;
  - scheduled jobs (`attention-reasoning`, hourly via pg_cron).

Not validated:
- No live model run. The quality of an automatic reading is the 2A quality measured on 7 Dec (20/20 outcomes correct with the judge; 3/20 quotes that do not support "nothing needed"; declined offer vs order 2/2), on the same prompt and contract.
- No production evidence of how many items qualify per day, nor of the real cost per reading at production context size.

## To switch it on (each needs approval)

1. Apply `supabase/migrations/20261209120000_attention_auto_reading.sql` to production.
2. Apply `supabase/operations/attention-reasoning-schedule.sql`. It needs the Vault secrets already used by courier tracking.
3. Deploy.
4. For a pilot business with 2A on (Filiz, Zana), choose the kinds on the admin page.
5. After a day, check:
   - Shëndeti i Agjentit (`assistant.attention_auto_reading`, `system.attention_auto_reading`, `system.cron.attention_reasoning`);
   - `ai_budget` spend for scope `attention.auto`.

## Remaining issues

**Critical:** none known in the new code.

**Open, and to be weighed before enabling any kind:**
- **Business-context freshness.** An automatic reading is keyed by the newest message, prompt and contract. It is not keyed by the business context: instructions, process, knowledge with live values, catalog, profile and the contact. The owner's own reading is (context hash). So for up to 24 h a reading can rest on a price, stock level, rule or instruction that has since changed. The display does not re-check it. The fix is to store the context version cheaply (`businessSourcesVersion`) and compare it on display, at the cost of one more read per opened item.
- **Evidence relevance.** Automatic readings use the 2A prompt and checks unchanged, so the 2A findings apply as they are. On 7 Dec, 3/20 quotes did not support "nothing needed" (the contract asks for a quote even when the customer said nothing about progress), and a declined offer was not told apart from an order (2/2). The judge is not calibrated against people. An automatic reading reaches the owner without them asking, so a weak quote weighs more there than in 2A.
- **Measured-value gate (§3.4).** No kind has measured 2A value yet: time to action or resolution with vs without a reading, with an interval excluding zero. The setting exists per kind, but enabling one now would go against the roadmap's own gate.

**Non-critical:**
- The daily limit counts readings made, so a failed reading counts too. This is conservative.
- A business whose run fails is retried at the next hour; there is no backoff.
- A retry of a claim made the previous UTC day counts toward that day, not today.
- No list marker for items with a ready reading.
- The P0 backlog (`proactive-2a-p0-open-issues.md`) is unchanged. None of it blocks 2B. The 2A quote issue for "nothing needed" also applies to automatic readings.

## Roadmap progress

| Phase | State |
|---|---|
| 1: detectors, daily monitor, owner feedback | In production (pilots). |
| 2A: on-request reading | In production for Filiz and Zana; P0 backlog open. |
| **2B: automatic reading** | **Implemented locally with tests and AIB cases; not applied, deployed or live-measured.** |
| 2C and after (§12) | Not started. |

**Readiness for the next phase:** 2B needs a pilot day with real items to give evidence. That covers selection volume, cost and owner use. A later phase should build on that evidence rather than start before it.
