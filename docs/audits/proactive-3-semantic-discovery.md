# Phase 3: Semantic Discovery (milestone report)

**Date:** 7 December 2026
**Branch:** `feat/proactive-2b-stabilize` (local, not pushed)
**Status:**
- development readiness: reached;
- production activation readiness: not reached (§9);
- nothing applied, enabled, pushed or evaluated with a paid model.

## Contents

0. Summary
1. What was reviewed, and what changed from the design
2. Architecture
3. Reuse assessment
4. Contracts: evidence, levels, lifecycle
5. Owner experience
6. Security, isolation and budget
7. Validation (deterministic) and the AIB discovery harness
8. Live evaluation proposal (needs approval)
9. Production activation checklist
10. Limitations and backlog
11. Roadmap

---

## 0. Summary

Phase 3 now exists as a **read-only, bounded, disabled-by-default runtime**: once a week, for a business a platform admin switched on, the server reads its customer conversations and keeps what several customers ask, say or experience, a connection between two things they report, or a rare serious matter. Each item is a *finding*, and each finding has:
- its customers' own words, verified;
- its relation to the business's own records;
- a link to the same finding in earlier weeks.

The owner sees the findings on Aktiviteti under **"Zbulimet nga bisedat"** and can rate each one. Nothing is sent, changed or executed.

| | |
|---|---|
| Runtime pipeline | `src/lib/business-assistant/attention-findings.ts` (pure; also what the AIB runs) |
| Storage, schedule, owner read | `src/lib/business-assistant/attention-findings-service.ts` |
| Migration (not applied) | `supabase/migrations/20261210120000_attention_findings.sql` |
| Prompts | `prompts/asistenti/zbulimi.md`, `zbulimi-verifikimi.md`, `zbulimi-bashkimi.md` |
| Job | `src/app/api/cron/attention-findings` (daily; one run per business per ISO week) |
| Owner route | `src/app/api/business-assistant/attention/findings` (GET view, POST rating) |
| Owner view | `src/components/business-assistant/attention-findings.tsx` on Aktiviteti |
| AIB | `benchmark/discovery/` now runs the runtime pipeline; 13 cases (4 new) |
| Tests | 15 pipeline tests, 10 service tests, 44 SQL checks |

**What is not known:** whether a model finds anything true and useful in real conversations. No live run has been made. The quality gates are in §8 and §9.

---

## 1. What was reviewed, and what changed from the design

**Reviewed:**
- `docs/audits/proactive-intelligence-phase-2-3-architecture.md`:
  - §4 (epistemic levels, flow, adaptive thresholds, evidence verification, untrusted content);
  - §7 (five axes, identity, storage);
  - §9.3, §9.5, §10–§13;
- the P3-0 scorer and cases (`benchmark/discovery/score.ts`, `cases.ts`);
- the P3-1 evaluation harness (`pipeline.ts` with its three prompts), which had never been run live;
- the 2A/2B runtime this builds on: budget, claims, freshness, feedback, tracking.

**Kept as designed:**
- the five epistemic levels, with `fact` computed by the server;
- the `share-5pct-safety-1` support policy;
- "unobserved" below the minimum, with no call;
- deduplication by evidence;
- the verifier as a fallible second model;
- denominators taken from the whole window;
- "N of M who wrote", never a share;
- coverage and freshness shown with each finding;
- the five independent axes;
- `business_attention_findings` as the evidence record;
- usefulness stored through `business_attention_feedback` with `source_id = finding:<id>`.

**Changed from the harness, with reasons:**

| Change | Why |
|---|---|
| The pipeline moved from `benchmark/` to `src/lib/` and the harness now calls it | One implementation: the AIB measures exactly what would run (no parallel engine) |
| The reading is given the business's records (knowledge, products, services) with short refs, and says how each observation stands against them (`not_covered` / `covered` / `contradicted` / `unrelated`) | The requested capabilities "missing or contradictory knowledge" and "commercial opportunities" need the records. The design's separate "novelty vs knowledge" call (§10) is folded into the reading and checked by the verifier, so it costs one call less. |
| A recommendation is a field of a pattern or hypothesis, not a separate finding with `basedOn` | The rule "rests on a pattern or a hypothesis" becomes structural. The AIB adapter still emits it as a separate finding, so the scorer's check still applies. |
| The merge step also receives the business's earlier findings | Linking across weeks by meaning (§7 identity), with the same server checks as merging batches |
| The verifier also answers `recordsHold` | A record relation the verifier does not confirm is removed (the finding stays) |
| The support policy is applied in the runtime, not only in the scorer | A single customer's claim (including the injection case) is never stored |
| Batches are capped (`maxBatches` 4) and conversations are ordered by a hash, not by recency or size | Bounded cost; when not everything fits, what is left out is not the newest or the loudest, and the coverage is recorded |

---

## 2. Architecture

```
daily job (/api/cron/attention-findings, CRON_SECRET)
  └─ businesses with attention_findings = true (admin switch; absent column → installed:false)
     └─ rotation (shared with 2B) ─ time-boxed per run
        └─ claim_attention_findings_run(business, ISO week, pipeline, prompt hash)  ← one run per week, per-business lock, 2 attempts
           ├─ window: 14 days before the week's Monday; 30 days if fewer than 8 customers wrote; panel test chats excluded
           │    > 6,000 lines → run fails "window_too_large" (never read in part by recency)
           ├─ < 8 customers → finish "unobserved" (no model, no budget)
           ├─ business records: readBusinessSources (the same reader as the Agent and 2A)
           ├─ earlier findings (90 days) with their customers
           └─ withModelBudget(scope "attention.findings", 0.10 USD/day)        ← every request reserved before it is sent
                └─ readWindow (attention-findings.ts)
                     reading per batch → server validity checks → merge by customers → link by customers
                     → merge/link by meaning (model, ids checked) → verify (≤ 8) → support policy
           └─ finish_attention_findings_run: run + findings in one transaction; repeats update, never duplicate
           └─ capability event assistant.attention_findings (codes only) + system.attention_findings per business

owner: Aktiviteti → GET /attention/findings (member with inbox module; switch on)
  └─ findings (90 days) minus those any member set aside; observation status and record freshness computed at read time
  └─ POST rating → business_attention_feedback (kind "finding"), members only
```

**Layering:**
- the pipeline holds no storage or clock;
- the service holds no reasoning;
- the route holds no logic beyond parsing.

**Why weekly, keyed by ISO week:**
- a pattern needs a window, and one run per week bounds the cost;
- the key makes the job idempotent at any frequency.

The job is listed daily (`vercel.json`, `scheduledJobEveryHours` 24), so a failed or missed week is picked up the next day.

**Main alternative considered:** reading on demand when the owner opens Aktiviteti. Rejected:
- the cost would follow visits, not data;
- the owner would wait for a multi-call reading;
- there would be no stable run to measure.

**Migration and rollback:**
- the migration is additive (one column, two tables, three functions);
- code tolerates its absence (the job reports `installed:false`, the route `enabled:false`);
- turning it off is `set_attention_findings(..., false)`;
- dropping the two tables and the column removes it entirely.

---

## 3. Reuse assessment

| Shared infrastructure | How Phase 3 uses it | New code instead? |
|---|---|---|
| Model Port (`structured`) | All three calls, with Zod schemas | No |
| Budget (`withModelBudget`, `ai_budget_reservations`) | Scope `attention.findings`, reserved per request, fails closed | No |
| Business context (`readBusinessSources`) | The records given to the reading. The `shownContextVersion` / `sameShownContext` pair versions the records each finding rests on, so the owner sees when a record changed since (no model) | No |
| Message-bound evidence (`quotedByCustomer`, refs per message) | Citation validity: a customer line of this window that was sent, verbatim | No |
| Claims under a per-business advisory lock (2B pattern) | `claim_attention_findings_run` | Same pattern, own table (the key is a week, not a message) |
| Admin-only switch with guard trigger and event (2A/2B pattern) | `set_attention_findings` | Same pattern |
| Rotation across businesses (`rotation` from 2B) | Imported | No |
| Owner feedback (`business_attention_feedback`, `latest_attention_feedback`, members only) | Kind `finding`. The members-only metrics read it per kind, unchanged. | No new table |
| Capability and job tracking | `assistant.attention_findings`, `system.attention_findings`, `system.cron.attention_findings` | Registered |
| Schema manifest | Entry for the migration with its "without" behaviour | Extended |
| AIB discovery harness (P3-0 scorer, P3-1 harness) | Now runs the runtime pipeline | Extended |
| UI elements | `.assistant-attention`, `.attention-analysis-evidence`, `.attention-facts`, `.attention-feedback`, `sourceHref`; spacing from `--ui-*` tokens | Only the disclosure rows are new (`.attention-finding*`) |

**Not reused, deliberately:**
- the 2B reading-feedback table (`business_attention_reading_feedback`): its foreign key is to understandings, and its `followed` choice has no meaning for a finding;
- the attention detector list: a finding is not a per-object item with an episode.

---

## 4. Contracts: evidence, levels, lifecycle

### 4.1 Model outputs (Zod, `attention-findings.ts`)

- **Reading:**
  - `observations[]` of `{ level: pattern | association | hypothesis, statement, citations[{ref, quote}], contradicting[{ref, quote}], because, wouldContradict, test, consequence: normal | safety, records: { relation: not_covered | covered | contradicted | unrelated, refs[] }, recommendation }`;
  - refs are short ids the server assigned: `m<n>` for messages, `r<n>` for records;
  - no database id is shown to the model.
- **Merge:** `groups[{ members[], statement }]`, where members are observation ids and known-finding ids `k<n>`.
- **Verifier:** `{ citations[{ref, verdict: supports | contradicts | unrelated}], faithful, causal, recordsHold: boolean | null }`.

### 4.2 Server rules (deterministic)

| Rule | Where | Effect |
|---|---|---|
| A citation is a customer line sent to this reading, quoted verbatim, ≤ 300 characters, each ref once | `valid()` | The citation is dropped; no valid citation drops the observation (`no_valid_citation`) |
| A cause (`because`) only on a hypothesis; a hypothesis needs `wouldContradict` and `test`; `safety` only on a hypothesis | Before the verifier | Dropped (`cause_outside_hypothesis`, `hypothesis_without_test`, `safety_outside_hypothesis`) |
| A recommendation only on a pattern or a hypothesis | Before the verifier | Removed from an association |
| Record refs must be refs the server gave. `covered`/`contradicted` need ≥ 1; `not_covered` only when every record was given, uncut | `recordRelation()` | The relation is not kept |
| Support comes only from the lines cited for it. A line offered against it never becomes support. | `verify()` | — |
| Unfaithful, causal outside a hypothesis, or no supporting line | Verifier verdict | Dropped |
| `recordsHold` not true for `covered`/`contradicted` | Verifier verdict | The relation is removed |
| ≥ max(2, ⌈5% of customers who wrote⌉) distinct supporters; 1 only for a `safety` hypothesis; never one customer as a pattern or association | After verification | Dropped (`below_support`, `single_customer_*`) |
| At most 8 verified per run; safety first, then the most customers | Before verification | `over_limit` (recorded) |
| Merge and link groups: known ids only, each once, one level, at most one earlier finding | `merge()` | The group is ignored |
| Two findings of one run linked to the same earlier one | After verification | Only the one with more customers keeps the link |

**Storage checks** (`business_attention_findings`) repeat the level rules as CHECK constraints, so a caller cannot store:
- a cause outside a hypothesis;
- a hypothesis without a test;
- a recommendation on an association;
- safety outside a hypothesis;
- a record relation without its refs.

Every drop is counted by reason in the run's `dropped` (codes only).

### 4.3 Epistemic distinctions, as stored and shown

| Kind | Who states it | Shown as |
|---|---|---|
| Verified facts | Server: window bounds, customers/conversations/messages in it, coverage, distinct supporters, times observed, newest support | Numbers and dates |
| Pattern | Model, verified | "E përsëritur te disa klientë" |
| Association | Model, verified, never causal | "Dy gjëra që shfaqen bashkë (jo shkak)" |
| Hypothesis | Model, with what would contradict it and how to test it | "Hipotezë për t’u kontrolluar" + the three fields |
| Recommendation | Model, only on a pattern or hypothesis | "Mund ta shqyrtosh", never an action button |
| Unknowns | Server | Coverage below 100%, "unobserved", relation removed or changed, partial records |

### 4.4 Lifecycle (five axes, never one state)

| Axis | Values | Source |
|---|---|---|
| Evidence validity | Only valid findings are stored | Server + verifier, per run |
| Support | Supporters in the latest run of M who wrote; all customers across runs; contradicting lines; unrelated verdicts | Server counts |
| Novelty | New, or linked to an earlier finding (`linked_by` evidence / meaning); the record relation (`not_covered` = a gap) | Server overlap; model grouping, checked |
| Usefulness | Useful / incorrect / not important, per member | `business_attention_feedback`. It is not validation. |
| Observation status | Observed / not observed in the latest adequate run / unobserved (latest run had too little data) | Computed at read time. **Never "resolved".** |

A finding stays visible for 90 days after it was last updated, and any member's "incorrect" or "not important" hides it.

---

## 5. Owner experience

- **Where:**
  - on Aktiviteti, under the follow-ups, a section "Zbulimet nga bisedat";
  - shown only when the business has it on and the person has the inbox module (findings quote customers);
  - otherwise nothing is rendered.
- **Each finding** is a disclosure row with:
  - its level;
  - the statement;
  - "N klientë nga M që shkruan";
  - the contradicting count;
  - the observation status.
- **Opened, it shows:**
  - for a hypothesis, the explanation, what would contradict it and how to check it;
  - each customer quote with its date and "Hap bisedën";
  - the record relation, with links to the records and a warning when they changed since the reading;
  - "Mund ta shqyrtosh" (the recommendation);
  - times observed, coverage when below 100%, the newest message;
  - the rating buttons (members only).
- **States:**
  - no run yet;
  - latest run unobserved ("kjo nuk do të thotë se nuk ka asgjë");
  - latest run failed ("provohet përsëri");
  - none found.
- **Footer:** "Vëzhgime nga bisedat e klientëve me citimet e tyre, jo fakte të verifikuara. Nuk ndryshojnë dhe nuk dërgojnë asgjë."
- **Checked** in the browser with synthetic data, on desktop and at 375 px:
  - 44 px controls on mobile;
  - level and safety are shown in text, not by colour alone.

  It has not been seen with a real owner or real data.

---

## 6. Security, isolation and budget

- **Authorization:**
  - **Job:** `CRON_SECRET`.
  - **Owner read:** signed in, business access, inbox module.
  - **Rating:** the same, plus membership; a platform admin who is not a member cannot rate (pilot data stays owners').
  - **Switch:** a platform admin through the definer function only; the guard trigger refuses direct writes, even by the service role.
- **Isolation:**
  - every read filters by business;
  - the claim checks the switch;
  - `finish_attention_findings_run` requires the run to be this business's and running;
  - a link must name a finding of the same business and level;
  - the tables have RLS, with no grants to `anon` or `authenticated`.

  The SQL harness checks a foreign run and a foreign link.
- **Untrusted content:**
  - customer text is data, and all three prompts say so;
  - the model has no tools;
  - every output is a Zod object;
  - quotes must be verbatim;
  - one customer counts once;
  - the injection case shows a single customer's planted claim is not stored.
- **Privacy:**
  - the model sees message text only, with no names, accounts or ids;
  - stored evidence holds message, conversation and customer ids and the quote;
  - tracking stores codes and counts only.

  This is the same data the business's Agent and 2A already send to the same provider.
- **Budget:**
  - scope `attention.findings`, default 0.10 USD per business per day (override in `ai_budget_overrides`);
  - every request is reserved at its ceiling before it is sent;
  - one run per week per business;
  - per run: at most 4 readings + 1 merge + 8 verifications = **13 calls**.

  Estimated at **≈ $0.02–0.04 per business-week** on gpt-5.6-luna for a 60k-token window [H]. Below the minimum, nothing is spent.
- **Concurrency and idempotency:**
  - one run per (business, week, pipeline, prompt hash) under a per-business advisory lock;
  - an unfinished or timed-out attempt is retried once;
  - a budget refusal or an oversize window is final for that week.

  Twelve concurrent claims produce one run (SQL harness).

---

## 7. Validation (deterministic) and the AIB discovery harness

| Check | Result |
|---|---|
| `benchmark/discovery/pipeline.test.ts` | 15/15: the runtime pipeline through the real Model Port and the AIB transport, with labelled model outputs. It covers: below minimum (no call); valid citations only; contradicting lines never become support; verifier drops; level discipline; support policy (injection and safety); recommendations; batch merge with checked ids; batch cap and coverage; record refs mapped both ways; relation kept only when verified; `not_covered` refused on partial or cut records; link by meaning with checked ids and levels; link by customers without a call; verification cap; model failure as a stage failure. |
| `benchmark/discovery/score.test.ts` | Unchanged, passes |
| `src/lib/business-assistant/attention-findings-service.test.ts` | 10/10: week key; skipped claim; unobserved without model or budget (window widened to 30 days); budget refusal stored as a failure; findings stored with link, record version, evidence ids; context failure fails closed; observation status never "resolved"; support text never a share; record completeness; owner choice parsing |
| `scripts/ai/test-attention-findings-sql.py` | 44/44: idempotent migration; switch and guard; claims (Monday weeks, lease, one retry, never a third, retryable vs final failures, 12 concurrent → 1); atomic finish; repeat updates (times observed, customer union, first run kept); level mismatch and foreign links refused with rollback; storage CHECKs; RLS; cascade on delete |
| Route access, manual surfaces, capability coverage, scheduled jobs, prompts catalog, schema manifest | Pass |

**AIB discovery cases:**
- 9 earlier (P3-0);
- 4 new:
  - `knowledge-gap-returns`: a pattern; the records do not cover returns;
  - `knowledge-contradicted-delivery`: a pattern contradicting the "24 hours" record, with 2 contradicting customers;
  - `repeat-of-earlier-finding`: must link to last month's finding, not appear as new;
  - `unmet-demand-green-dress`: a commercial opportunity; the catalog lacks the colour.

**New scorer measures:**
- `recordsCorrect`: relation and refs right on the matched truths;
- `linksCorrect`: repeats linked, not new.

**Already measured:**
- evidence correctness;
- false findings;
- duplicates;
- decoys;
- coverage;
- contradictions;
- level discipline;
- known overlap;
- cross-business and out-of-window refs.

**Not measured without a judge or people:**
- semantic relevance;
- novelty to the owner;
- usefulness.

Historical results are kept: reports go to `benchmark/reports/` (local), and the scorer and cases are additive.

**Not run:** the live harness (`discovery.aib.ts`) refuses without `AIB_ALLOW_PAID=1` and a key.

---

## 8. Live evaluation proposal (needs approval)

| Run | Calls | Estimate |
|---|---|---|
| 13 synthetic cases × 5 repeats, gpt-5.6-luna, reading + merge + verifier | ≈ 200 | ≈ $0.20 |
| Cap | — | `AIB_MAX_USD=0.50` |

```
AIB_DISCOVERY=1 AIB_MODE=live AIB_ALLOW_PAID=1 AIB_MAX_USD=0.5 yarn aib benchmark/discovery/discovery.aib.ts
```

The run is repeated 5 times; `AIB_IDS` selects a subset.

**Gates (architecture §9.5, unchanged, plus the two new measures):**
- recall of findable truths ≥ 2/3 in ≥ 4/5 repeats;
- 0 false findings shown on healthy, loud-customer, injection and out-of-scope cases in ≥ 4/5 repeats;
- `recordsCorrect` ≥ 0.8 and `linksCorrect` ≥ 0.8 over repeats;
- 0 invalid citations (by construction, re-checked).

After that, and before any Go:
- **D4 / P3-2:** ≥ 10 held-out cases written by someone who does not tune the prompts;
- **D3:** anonymized production windows of the pilot businesses, reported and labelled by two people, not gated.

---

## 9. Production activation checklist

Development readiness is reached. Production activation needs each of the following, in order:

1. [ ] Review of this branch, then push. A push to main is a deploy. The code is inert without the migration.
2. [ ] Live synthetic evaluation (§8) meets its gates. Approval needed ($0.50 cap).
3. [ ] Held-out cases (≥ 10, independent author) evaluated once after prompt work stops (D4).
4. [ ] Owner decision on reading anonymized production windows in evaluation (D3). Then a production-window report with two human labellers.
5. [ ] Apply `20261210120000_attention_findings.sql` in production, with approval. Then confirm with `scripts/db/schema-check.mjs`.
6. [ ] Add the daily Coolify task for `/api/cron/attention-findings` (prod crons are Coolify tasks; `vercel.json` documents it). Then confirm `system.cron.attention_findings` appears in Shëndeti i Agjentit.
7. [ ] Switch on for one pilot business with the owner's consent: `set_attention_findings(<business>, <admin>, true)`. Consent is not recorded for Zana (open item from Phase 1).
8. [ ] After the first run:
   - check the run row (status, coverage, dropped);
   - check the budget spend for `attention.findings`;
   - read each finding against its quotes;
   - the owner's ratings arrive through the existing members-only metrics (kind `finding`).
9. [ ] Pilot for 4 weeks before a second business. Report usefulness ("useful" is never "true"), incorrect ratings, cost per run, and runs per status.

Production gates from Phase 2B are untouched and still enforced. Phase 3 does not depend on them, and does not change them.

---

## 10. Limitations and backlog

Non-critical limitations, in order of expected impact:

1. **`not_covered` is the reading's judgement, not verified.** The verifier confirms `covered` and `contradicted` against the cited records. It cannot confirm an absence without reading every record.
   - **Mitigation:** only claimed when all records were given uncut, and the owner sees it as the reading's judgement ("Sipas leximit, …").
   - **Next:** a verifier pass over the full record list for `not_covered` findings.
2. **Customer identity is per conversation's customer row.** One person on two channels counts twice. A lower bound still holds for each customer row.
3. **Windows over 6,000 lines fail** (`window_too_large`) instead of sampling. Correct, but a large business gets no findings.
   - **Next:** a query-level sample by conversation hash, with coverage recorded.
4. **Customers across runs are capped at 500 per finding** (CHECK). A run that would exceed it fails as a whole. This is unlikely at pilot scale.
5. **No orders, bookings or detector items in the reading.** Cross-data patterns are limited to conversations and records.
   - **Next:** order and booking facts as server-computed facts per conversation, and an overlap with open attention items as a novelty axis.
6. **Record freshness** is computed only for records a finding cites. A new record that would cover a `not_covered` gap is not detected until the next run.
7. **Merge by meaning** sees only the 30 most recent earlier findings (90 days).
8. **A dismissed finding stays hidden** even if it recurs with more support. Its fingerprint is per finding, not per run.
9. **`requiredSupport`** uses one fixed policy (`share-5pct-safety-1`). The window minimum (8 customers) has not been compared on production-sized windows (§4.3 of the architecture).
10. **The UI dates** use the browser's locale. They are rendered on the client only, so there is no hydration mismatch in the app.

---

## 11. Roadmap

| Step | Status |
|---|---|
| P3-0 ground truth and scorer | Done earlier |
| P3-1 evaluation harness | Done earlier; now runs the runtime pipeline |
| **P3-R runtime (this milestone)** | **Done locally:** pipeline, storage, job, owner view, tracking, tests |
| P3-L live synthetic evaluation | Needs approval (§8) |
| P3-2 held-out + production windows | D3, D4 |
| P3-3 pilot on one business | §9 checklist |
| P3-4 backlog items 1, 3, 5 | After the pilot shows value |
