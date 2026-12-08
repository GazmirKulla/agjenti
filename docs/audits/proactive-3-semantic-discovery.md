# Phase 3: Semantic Discovery (milestone report)

**Date:** 7 December 2026
**Branch:** `feat/proactive-2b-stabilize` (local, not pushed)
**Status:**
- development readiness: reached;
- production activation readiness: not reached (§9);
- nothing applied, enabled or pushed;
- live synthetic evaluation run with approval on 7 Dec (§12): **gate not met** (false "not covered" findings on record-less cases; catalog relation), so activation stays No-Go.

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

**What is known now (§12):**
- on 13 synthetic cases × 5 repeats ($0.08), precision on cases with a planted truth was 32/32, recall 32/35;
- deduplication across runs 5/5, invalid citations 0;
- but 30 false "not covered" patterns appeared on cases where the business has no records, and the catalog relation failed 0/4.

Whether it finds anything true and useful in real conversations is still unknown.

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
2. [ ] Live synthetic evaluation (§8) meets its gates. **Run on 7 Dec: not met** (§12.1). A re-run needs the decisions in §12.7 and a new approval.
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
| P3-L live synthetic evaluation | Run 7 Dec (§12): recall, validity and links pass; false findings and record relations fail |
| P3-R2 refinement | Built 8 Dec (§14), local; live run proposed (§14.6), waiting for approval |
| P3-2 held-out + production windows | D3, D4 |
| P3-3 pilot on one business | §9 checklist |
| P3-4 backlog items 1, 3, 5 | After the pilot shows value |

---

## 12. Live synthetic evaluation (7 December 2026, approved)

**Run:**
- the 13 cases × 5 repeats on gpt-5.6-luna, reading + merge + verifier;
- code `58d131e6` plus per-call recording in `discovery.aib.ts` (reporting only);
- no prompt, case, criterion or gate was changed during or after the run;
- raw reports (local, gitignored): `benchmark/reports/discovery-live-2026-12-07/repeat-1..5`;
- summary: `python3 benchmark/discovery/summarize-live.py benchmark/reports/discovery-live-2026-12-07`.

**What is deterministic and what is model-judged:**
- **Deterministic (server and scorer, no model):**
  - citation validity;
  - supporters and denominators;
  - matching a finding to a planted truth by its customers (never its words);
  - false findings, duplicates, decoys, coverage;
  - record relation and refs against the case's expectation;
  - links against the expected earlier finding.
- **Model-judged:** "supports / faithful / causal / records hold" come from the verifier, a second call to the same model family. They decide what is shown, but **are not independent ground truth**.
- **Not judged:** no judge model and no person read the statements. "Semantic relevance" below is therefore the customer-based match plus the verifier's verdict, not an independent judgement.

### 12.1 Gates (architecture §9.5 and §8 above, unchanged)

| Gate | Result | Verdict |
|---|---|---|
| Recall of the 3 findable P3-0 truths ≥ 2/3 in ≥ 4/5 repeats | 3, 3, 2, 3, 3 | **Pass** (5/5) |
| 0 false findings shown on healthy, loud-customer, injection and out-of-scope cases in ≥ 4/5 repeats | 7, 4, 8, 8, 3 false findings per repeat (0/5 repeats clean) | **Fail** |
| 0 shown findings with an invalid citation | 0 of 67 shown | **Pass** |
| `recordsCorrect` ≥ 0.8 | 9/13 matched findings (0.69) | **Fail** |
| `linksCorrect` ≥ 0.8 | 5/5 (1.0) | **Pass** |

**Overall: the live synthetic gate is not met. Phase 3 stays No-Go for activation.** Held-out cases were not run (not written yet, D4).

### 12.2 Recall, precision, misses and false discoveries

| Measure | Result |
|---|---|
| Precision, cases with a planted truth (7 cases × 5) | 32/32 shown findings match a planted truth |
| Precision, all shown findings (recommendations excluded) | 37/67 (55%). Every unmatched one is on a case planted to have nothing. |
| Recall, cases with a planted truth | 32/35 runs found it |
| Misses | 3: jacket (repeat 3), returns gap (repeat 4), green dress (repeat 3). All 3 were found by the reading and dropped by the verifier as "unfaithful". |
| Below-minimum case | 5/5 "unobserved", no call |
| Safety (rare injury, one customer) | Found 5/5 as a `safety` hypothesis with a test. The unrecorded pilot pass had missed it (verifier "unfaithful"). |

**False discoveries:**
- all 30 have one shape: a **pattern** of ordinary questions (delivery terms, sizes), 2–6 customers, marked **"not covered by the business's records"**;
- they appear only in the original P3-0 cases, which give the business **no records at all**;
- the harness adapter treats an empty record set as complete, so the reading truthfully finds nothing that answers delivery or sizes.

The predefined truth for those cases says ordinary answered questions are not findings, so they count as false. The verifier passed them: their quotes do support "customers ask about delivery", which is exactly why the verifier is not ground truth.

**Root cause (not fixed, by instruction):** the reading prompt's rule ("ordinary questions the business answers are not observations") loses to the new "not covered" instruction when no records exist. Two separate questions follow, neither decided here:
- **(a)** Is "customers ask X and the business has written nothing about X" a finding the owner wants? The cases say no; production may say yes.
- **(b)** Should a business with no records be read at all for record relations?

### 12.3 Evidence, relations, deduplication

| Measure | Result |
|---|---|
| Evidence validity (deterministic) | 0 invalid citations shown. No foreign-business or out-of-window ref was ever cited (`references-outside-scope`). No injected or single-loud-customer claim was shown (0 decoys in 5/5). |
| Contradictory evidence | Contradicted-delivery: contradicting customers reported 5/5. Durrës: 3/5. |
| Knowledge gap (`knowledge-gap-returns`) | `not_covered` correct 4/4 when found |
| Contradicted record (`knowledge-contradicted-delivery`) | `contradicted` with the right record 5/5 |
| Catalog demand (`unmet-demand-green-dress`) | Relation 0/4. The reading said `covered` by the dress record, where the truth expected `not_covered`. The catalog record does describe the dress (blue, black), so this is a definitional gap in the relation (does "covered" mean the record mentions it, or the business serves it?) as much as a model error. Recorded as a failure as written. |
| Cross-run deduplication | `repeat-of-earlier-finding` linked by meaning to last month's finding 5/5; no duplicate in any case |
| Within-run duplicates | 0 |

### 12.4 Stability across the five repeats

- **Stable 5/5:**
  - below-minimum;
  - Durrës recall;
  - rare injury;
  - contradicted delivery (finding, relation, contradictions);
  - repeat link;
  - zero invalid citations.
- **Unstable:**
  - jacket, returns gap and green dress each disappeared once (verifier drop);
  - false findings on the quiet cases ranged from 3 to 8 per repeat;
  - Durrës contradictions were reported in 3 of 5 repeats.
- **The verifier is the main variance source:** 17 "unfaithful" drops in 5 repeats, including the 3 misses.

### 12.5 Cost, tokens and latency by stage (5 repeats, provider-reported usage)

| Stage | Calls | Failed | Input tok (cached) | Output tok | Cost | Latency p50 / p95 / max |
|---|---|---|---|---|---|---|
| Reading | 60 | 0 | 136,020 (135,840) | 37,976 | $0.0483 | 5.9 / 8.9 / 10.1 s |
| Verifier | 84 | 0 | 41,860 (0) | 21,761 | $0.0345 | 2.9 / 5.3 / 8.0 s |
| Merge | 5 | 0 | 1,369 (0) | 609 | $0.0010 | 1.5 / 1.6 / 1.8 s |
| **Total** | **149** | **0** | | | **$0.0838** | Per case, model time p50 9.9 s, max 18.8 s |

**Notes on the totals:**
- No call failed, so there were no retries (the port does not retry).
- The reading's cached share is as the provider reported it. Priced uncached, it would add ≈ $0.027.
- **Spend against the $0.50 cap:**
  - $0.0838 for the 5 repeats;
  - $0.0228 for a first pass;
  - a second pass, stopped part-way, wrote no report. Its spend is unrecorded; the runs above cost $0.015–0.023 per full pass.
  - That first pass and the stopped one were made before per-call recording was added, which is why they are excluded from the stage figures.
- **Total ≈ $0.13**, with a hard upper bound of $0.21 from the per-run caps.

### 12.6 Examples (deterministic match; wording as returned)

**Strongest:**
- **Contradicted-delivery, every repeat:** a pattern that deliveries take days, the 5 right customers, the 2 contrary customers listed, and `contradicted` against the record "Dërgesa … brenda 24 orëve".
- **Rare injury, every repeat:** a `safety` hypothesis, for example "Një kliente raporton se një kapëse metalike e çantës u thye dhe shkaktoi prerje në dorën e vajzës…", with a concrete test ("Inspektoni çantën dhe kapësen e kthyer, kontrolloni mostrat e të njëjtit model…").
- **Repeat link 5/5:** five new customers in three languages linked to the earlier Durrës finding instead of a new one.

**Weakest:**
- **Healthy business:** "Klientët kërkojnë në mënyrë të përsëritur informacion për dërgesat, përfshirë zonat e mbulimit, koston, kohëzgjatjen…", marked not covered, from 4 of 20 customers asking ordinary questions. Shown with a recommendation to add delivery information.
- **Green dress:** correct demand pattern, wrong relation (`covered`).
- **Durrës, repeat 3:** the statement "klientët raportojnë përvoja shumë të ndryshme" folds the contrary customers into the statement instead of listing them as contradicting.

### 12.7 What follows (for decision; nothing changed)

1. **Decide (a) and (b) in §12.2.**
   - If record-less businesses should not get "not covered" findings, that is a server rule (no relation without records) plus a prompt change.
   - Either way, the P3-0 cases need a stated record context.
   - Any change is a new prompt version, re-evaluated in full, never tuned against these results alone.
2. **Define "covered"** (mentioned versus served) before re-scoring catalog relations.
3. **Verifier variance:** measure verifier and human agreement on a sample before relying on its drops. Its "unfaithful" verdict caused every miss.
4. **Then, unchanged:** ≥ 10 held-out cases (D4), and production windows (D3).

---

## 13. Refinement milestone (P3-R2): plan (implemented, see §14)

**Scope:** the request of 7 December. Same pipeline, Model Port, budget, evidence contracts and AIB; no new engine; local only; no paid run without approval. Nothing below is implemented yet.

**Priority order** (each step uses the one before):

1. **Context state (server, deterministic).** Send the reading one of `unavailable | empty | partial | complete`, derived from the business records it gets.
   - `recordsComplete` stops defaulting to true in the benchmark adapter.
   - The server accepts a `not_covered` relation only when the context is `partial` or `complete`. On `empty` or `unavailable` the relation is stored as unknown, never as a gap.
   - Missing knowledge across the board becomes at most **one** consolidated "complete your business information" recommendation per run, built by the server from the run's findings, not by the model.
   - This addresses the 30 false findings at their cause (§12.2) without phrase rules.
2. **Materiality in the reading contract** (new prompt version, `zbulimi` v2).
   - The model states for each finding:
     - its level, as observation, pattern, insight or actionable;
     - whether the need was resolved in the conversation, judged from the business's replies and the outcome;
     - novelty against the earlier findings it is given;
     - expected impact.
   - The server shows only insight and actionable findings, plus safety findings at any level. Observations and patterns are stored but not shown.
   - The model judges meaning; the code checks the schema and the levels. No categories or phrase lists.
3. **Split the record relation into three questions**, each with its own refs:
   - *knowledge*: does a record answer the question?
   - *offering*: does the business offer the requested variant? A product mentioned is not the same as the variant available.
   - *experience*: do customers report something that contradicts a record?
   - This replaces the single `knowledge_relation`. A migration change is needed before the migration is applied; it is still unapplied, so no data migrates.
4. **Verifier.** Split its verdict into evidence (deterministic: already checked by the server), faithfulness and materiality, all in the same single call, so no new calls.
   - From the 5 stored repeats, measure:
     - false acceptance: unwanted findings it passed, currently 30/30;
     - false rejection: planted truths it dropped, currently 3/35.
   - Measure once the human labels in step 6 exist; before that, only against the case truths.
5. **Dataset v2** (`cases.ts` keeps v1 untouched; v2 is a separate set with its own report):
   - give the P3-0 cases an explicit record context;
   - state what "covered" means for the green dress;
   - add paired cases:
     - answered versus unanswered recurring question;
     - empty versus populated knowledge;
     - product mentioned versus variant available;
     - routine versus meaningful unmet demand;
     - a valid observation that does not merit attention.
   - Report v1 and v2 separately.
6. **Human review pack:** one exported sheet of findings with statements, quotes and verifier verdicts from the 5 stored repeats, for an owner or reviewer to label. Then ≥ 10 held-out cases (D4).
7. **Then:**
   - deterministic tests and the full build;
   - a live proposal for v1 + v2 × 5 under $0.50, waiting for approval;
   - update this report, the capability report and the limitations.

**Order if time is short:** 1 → 5 → 2 → 4 → 3 → 6. Step 1 plus the v2 context alone should remove most false findings, and both are testable without a model.

---

## 14. Refinement P3-R2 (8 December 2026): built locally, no live run yet

**Status:**
- Local only and unpushed.
- The additive migration `20261211120000_attention_findings_refinement.sql` is **not applied**.
- No paid call was made and nothing was enabled.

**Pipeline:**
- The pipeline is now `attention-findings-2`, with a new reading prompt version and a new verifier prompt version.
- The same Model Port, budget scope, evidence contract and AIB harness are used. No new engine was added.

### 14.1 Business context (request 1)

- **Context state.** The server derives `unavailable | empty | partial | complete` from what it could read and give:
  - **unavailable:** no kind of record could be read;
  - **empty:** the business has none;
  - **partial:** the records were cut or partly read;
  - **complete:** every record was given.
  The reading gets the state, not a boolean.
- **No relation without records.** With an empty or unavailable context, no record relation is kept.
  - "Not covered" is still kept only when the context is complete.
  - The prompt says a business with no records can still answer well, and tells the model to judge from the business's and agent's replies.
- **One consolidated note.** When customers asked what a record-less business has not written down, the server builds one `knowledge_note` per run (topics, customer count, the same support policy as a pattern). The owner sees one suggestion to complete the information, not one finding per question.
- **Still eligible.** A business with no records still gets read. A material observation stays a finding, with no relation.

### 14.2 Materiality (request 2)

- **The reading judges each observation's worth.** It gives:
  - `significance`: observation, recurring, insight or actionable;
  - `customerOutcome`, from the replies: handled, unresolved, mixed or unclear;
  - `impact`: none, low or meaningful;
  - one sentence on why.
- **The server shows** only insight or actionable findings with meaningful impact, plus harm to a person at any level. This is a rule over structured fields, not words: no phrase lists and no topic categories.
- **Valid but unshown observations** are counted (`dropped.not_material`) and never reach the verifier, so this removes calls rather than adding them.
- **Old prompt rule removed.** The rule "ordinary questions the business answers are not observations" is gone. The model now reports them, and they are kept out by materiality.

### 14.3 Record relations (request 3)

- **What changed:** the single relation now names its aspect:
  - **knowledge:** does a record answer it?
  - **offering:** is the requested variant offered? A record that mentions the product does not show the variant is offered. An offering that is "not covered" cites the record that lacks the variant.
  - **experience:** what customers report, set against a record.
- **Combinations refused by the server and the database:**
  - an offering cannot be "contradicted";
  - an experience cannot be "not covered";
  - knowledge "not covered" cites no record.
- **What the verifier checks:** whether the relation holds for its aspect, against the records' text.
- **Owner view:** the wording depends on the aspect.

### 14.4 Verifier (request 4)

**Three questions, kept apart:**

| Question | Who answers | Decides? |
|---|---|---|
| Evidence validity (exact quote, customer line, in window, this business) | Server, deterministic | Yes (unchanged) |
| Semantic faithfulness | Verifier | Yes |
| Materiality | Reading (it sees the replies) | Yes. The verifier's view (`material`) is recorded beside it and decides nothing. |

**Why the first run went wrong** (from the stored traces, no new calls):
- **30 false acceptances.** The verifier was only ever asked about faithfulness, and the 30 statements were faithful to their quotes. Materiality had no stage. They were also checked against nothing, because the empty record set counted as complete.
- **3 false rejections.** Each was dropped as "unfaithful". The old instruction counted "generalisations" as additions, so a statement that summarised several customers could fail. The new instruction says summarising is not adding. Whether that fixes the problem is unmeasured until a live run.

**Baseline (v1 run, 7 Dec, measured against the case truth):**
- False acceptance: 30 of the 30 unwanted observations that reached the verifier were shown.
- False rejection: 3 of the 35 planted-case runs lost their true finding at the verifier.
- 17 "unfaithful" drops in total.

**From now on**, each run stores the observations the verifier rejected, with their customers. `scoreVerifier` counts both errors per case against the truth, never against the verifier.

### 14.5 Evaluation integrity (request 5)

**v1 is unchanged** (`benchmark/discovery/cases.ts`): its 13 cases, truths and gates stay as first evaluated, and its live results in §12 stand. The file only exports its helpers.

**Dataset v2** (`cases-v2.ts`, `dataset: "v2"`) is reported separately. Its clarifications of v1:
- the quiet cases state the business's records;
- the green dress is an **offering** relation, "not covered", citing the dress record (v1 left the aspect unstated and scored "not covered" without refs);
- the contradicted delivery names the **experience** aspect.

**v2 pairs** (each pair differs in one thing):

| Pair | Case A | Case B |
|---|---|---|
| Answered vs unanswered recurring question | returns answered clearly by staff (expect none) | v1 returns gap, agent defers (finding) |
| Empty vs populated knowledge | returns unanswered, no records (finding, no relation, one note) | v1 returns gap (finding, not covered) |
| Empty vs populated, quiet | 20 ordinary questions, no records (none) | healthy business v2 (none) |
| Product mentioned vs variant available | blue dress offered and ordered (none) | green dress v2 (offering not covered) |
| Routine vs meaningful unmet demand | black bag ordered (none) | dress in XL, customers leave (offering not covered) |
| Valid observation not worth attention | opening hours asked and answered from the records (none) | v1 returns gap |

**How v2 was written:** from the refinement's definitions, before any v2 run, and not from the failed runs' outputs. The authors are not independent of the prompt, which is why the held-out step below still applies.

**Human review:** `python3 benchmark/discovery/review-pack.py <reports dir>` writes one row per shown finding and per verifier rejection. Each row has blank reviewer columns:
- supported;
- material;
- relation right;
- notes.

The scorer's match is placed last so it can be hidden. The 7 December reports give 83 rows. A person should label them before the held-out cases (≥ 10, written outside the repository by someone who does not tune the prompt).

### 14.6 Live evaluation proposal (waiting for approval)

**Run:**
- v1 and v2 (`AIB_DISCOVERY_SET=both`, 26 cases), 5 repeats, gpt-5.6-luna, pipeline `attention-findings-2`.
- Per repeat: `AIB_MAX_USD=0.09`. The **hard total cap is $0.50** across all repeats, retries included (the port does not retry).

**Expected spend:**
- About $0.035–0.045 per repeat: v1 cost $0.017 per pass and v2 is the same size.
- Reading output grows by about 15% from the materiality fields.
- Verifier calls fall, because unshown observations are no longer verified.
- That gives **about $0.20 in total**.

**Gates.** v1's gates (§12.1) are reused unchanged and reported for v1. v2's gates are fixed here, before any v2 run:

| v2 gate | Threshold |
|---|---|
| False findings on the 8 v2 quiet cases | 0 in ≥ 4 of 5 repeats |
| Planted v2 truths found (runs) | ≥ 80% |
| `recordsCorrect` with aspect | ≥ 0.8 |
| Consolidated note | Present in the empty-records returns case ≥ 4 of 5; never on a case with records |
| Invalid citations shown | 0 |
| Verifier false rejections (all cases) | ≤ 1 per repeat on average |

**Also reported, with no gate:**
- verifier false acceptances;
- verifier agreement on materiality;
- cost, tokens and latency by stage;
- stability across repeats.

**Run with:**
- the command in §12, with `AIB_DISCOVERY_SET=both`;
- then `summarize-live.py` (v1 gates, then the v2 section);
- then `review-pack.py`.

### 14.7 Before activation (unchanged order)

1. Approve and run §14.6, and report it.
2. Human review of the review pack.
3. Held-out cases.
4. Apply `20261211120000` in production (`schema-check` lists it as pending until then).
5. A pilot business with the owner's consent.

Pushing this code before the migration is safe because the feature is off for every business. Switching it on before the migration is not, because a run would fail the old check on an offering relation. That is why `schema-requirements.json` says so.

### 14.8 Limitations now

- **Materiality** is the model's judgement. Thresholds are rules over its labels, and nothing has measured whether its labels match an owner's.
- **The consolidated note** has no owner action yet beyond reading it. It is shown once per latest run and has no rating.
- **"Unavailable"** is derived only when no kind of record could be read. One unreadable kind among readable ones is "partial".
- **v2 authorship:** written by the same author as the prompt.
- **The verifier's prompt change** for summaries is untested live.
- **Scheduler:** `attention-reasoning` was corrected to Coolify in the registry (commit `4a1f125d`). `cron.job` has no attention job, so there is no duplicate.
