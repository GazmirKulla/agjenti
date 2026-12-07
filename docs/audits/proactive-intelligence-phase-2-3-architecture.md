# Proactive intelligence: Phase 2 and Phase 3 architecture (7 Dec 2026, revision 2)

**Status.** Design plus the approved offline preparation.
- Built: P2-0, P2-1 and P3-0.
- Not built: no Phase 2 runtime integration and no Phase 3 runtime.
- Nothing migrated, enabled or deployed.
- No paid model call was made.

**Branch.** `design/proactive-phase-2-3` (worktree `.claude/worktrees/proactive-phase-2-3`), based on `42082fd7`.

**What this document replaces.**
- Resumption §6 (Phase 2 proposal) and §8 (roadmap).
- It refines Phase 1 plan §10.
- Revision 2 applies the review corrections of 7 Dec. Revision 1 is commit `48de24c2`.

**Labels:**
- **[V]** verified in code, tests or production (read-only);
- **[R]** a recommendation;
- **[H]** a hypothesis still to test.

---

## 0. What changed in revision 2

| Review point | Correction | Where |
|---|---|---|
| 1. Long-term objective | Phase 2 split into **2A** (on demand, evidence-based) and **2B** (selective automatic reasoning, gated on measured value). 2B is not implemented. | §3.4 |
| 2. Reuse conversation intelligence | **P2-0 done.** `composeSuggestedAction` now goes through the Model Port, with equivalence verified. Assessed: the reply suggestion is **not** a general business recommendation (§3.2). Shared parts are reused rather than forcing every case into its contract. | §3.2, §16 |
| 3. No-action contract | Five explicit outcomes. `action: null` is not "no action needed". A model failure never suppresses an item. | §3.3 |
| 4. Semantic discovery | Validity, confidence, novelty, usefulness and resolution are separate axes. Owner feedback is not validation, recurrence is not causation, expiry is not resolution, low volume is not absence. Deduplication is by evidence, not by a statement hash. Thresholds are adaptive, as policies to compare. | §4, §7 |
| 5. Evidence verification | Every item has a mechanism and a stated limit. The verifier is a fallible model. Prevalence is never computed from cited evidence. | §4.4 |
| 6. Evaluation | **P2-1 and P3-0 prepared.** Replay validation is separated from live intelligence evaluation. The live proposal has repeats, thresholds, sample sizes and cost. | §9, §10 |
| 7. Phase 1.5 | The vote-only gate is removed. Outcome measurements are Phase 1.5's and are kept separate from recommendation correctness and discovery validity. | §13, §14 |
| 8. Cost and reliability | End-to-end costs come from measured production usage. Budgets, concurrency, idempotency and freshness are addressed. No shared budget enforcement exists to reuse yet. | §10, §11 |

---

## 1. Current intelligence capabilities and reusable infrastructure

Unchanged from revision 1 except for the Model Port row.

| Capability | Where | Reuse |
|---|---|---|
| Deterministic attention monitor | `business-assistant/attention.ts` (`readAttentionEvidence`, 8 sources), `attention-detectors.ts`, `attention-monitor.ts` | Observation and evidence for Phase 2; the "known" set for Phase 3 |
| Attention lifecycle | `record_attention_check`, `record_detector_feedback`, `record_attention_impressions`, `attention_pilot_metrics`; tables `business_attention_{events,episodes,impressions,feedback,preferences}` | Owner review; outcome measurement, which is Phase 1.5's |
| Subject context | `attention-subjects.ts` (`describeSubjects`, `loadAttentionDetail`) | Deterministic context beside any recommendation (arm A in §9) |
| Per-conversation reading | `conversations/reply-suggestion.ts` (`suggestReply`, `composeSuggestedAction`, `checkAction`, `quotedByCustomer`, `availableActions`); prompt `agjenti-i-klienteve/veprimi-i-sugjeruar.md`; `reply_suggestions` | Phase 2A for sales-intent cases. Its parts are reused for a broader contract (§3.2). |
| Operations and authorization | `registry/business-capabilities.ts`, `actions/operations/service.ts` (`prepareOperation`, `executeOperation`), `business-assistant/ticket.ts` | Prepared operation and authorized execution |
| Business Assistant | `business-assistant/service.ts` (`planRequest`), `recent-inbox.ts`, `briefing-intent.ts` | The owner asks follow-up questions; arm B in §9 |
| Missing knowledge | `knowledge/requests.ts`, `request-actions.ts`, `knowledge.answer_request` | Complete already; nothing to add |
| Batch transcript reading | `conversation-training/analysis.ts`, prompts `trajnimi/*` | The pattern for Phase 3 (format, turn refs, merge) |
| Model Port | `ai/model.ts` (`structured`, `text`) | **[V] P2-0:** the reply suggestion's reading now uses it. 25 files still bypass it. |
| Usage metering | `ai/usage.ts` (`meteredFetch` inside the SDK wrapper, `withAiUsage`, `attributeAiUsage`), table `ai_usage_daily` | **[V]** It already metered the reply suggestion through the route's attribution. Revision 1's G2 claim was wrong: the gain from P2-0 is the single path and the typed failures, not metering. |
| AIB | `src/lib/benchmark/**`, `benchmark/**`, held-out split outside the repository (`benchmark/heldout.ts`), the paid-run guard `AIB_ALLOW_PAID` | P2-1 and P3-0 |
| Tracking | `tracking/capabilities.ts`, `system-events.ts`; `customer.reply_suggestion` events | **[V] Production:** 42 `suggested`, 3 `unanswered`, 4 `nothing_open`. Average 5.3 s per suggestion. |

---

## 2. Verified gaps

| # | Gap | Status after this revision |
|---|---|---|
| G1 | No path from an attention item to the understanding of its case | Open: this is the 2A runtime, not approved yet |
| G2 | The reply suggestion's reading bypassed the Model Port | **Closed by P2-0 [V]** |
| G3 | No explicit outcome for "no action needed", "insufficient evidence" or "unsupported action" | Open: needs a contract decision (§3.3) |
| G4 | A suggestion does not record the item it came from | Open: 2A runtime |
| G5 | No outcome evaluation | Phase 1.5 (other session) |
| G6 | Nothing reads across live conversations | Phase 3 |
| G7 | No stored dissatisfaction or complaint signal | Open: §3.2 shows the reply-suggestion contract cannot express it either |
| G8 | No AIB scenarios for recommendation or discovery | **Prepared [V]:** P2-1 (21 scenarios), P3-0 (9 cases and a scorer). Live evaluation is not run. |
| G9 | No precision baseline for Phase 1 | Phase 1.5's metrics, not a vote count (§14) |
| G10 | No shared budget enforcement for model calls | **[V]** Confirmed with the Conversational Intelligence session on 7 Dec: none exists or is planned there. Phase 2B and 3 need it first (§11). |

---

## 3. Phase 2 architecture

### 3.1 Per-situation comparison

Unchanged from revision 1 in substance:
- **Waiting leads and unanswered customers:** the model is justified, on demand.
- **Stalled orders:** only when a customer wrote after the order.
- **Missing knowledge and operational issues:** no model.
- **Dissatisfaction:** no detector in Phase 2.

### 3.2 Is `suggestReply` enough for proactive reasoning? No, only for one class of cases.

**[V] What it covers:**
- the customer's *sales intent* (order, booking, saving a contact);
- a question the business's sources do not answer;
- a draft reply in the Agent's voice.

**What it cannot express, from its contract** (`veprimi-i-sugjeruar.md`, `actionSchema`):

| Business situation | What the owner needs | Can the contract say it? |
|---|---|---|
| A complaint, a damaged product or an injury | Handle the complaint now, maybe a refund or replacement | No. Only `order / booking / customer / null`. AIB `rare.injury-complaint` measures this limit. |
| Cancellation or change of an existing order | Change or cancel that order (`order.reconcile`, `order.delivery`) | No: there is no order-modification action |
| A payment problem or proof of payment | Verify the payment | No |
| Nothing to do (thanks, "ok", an emoji) | Close the item, with reason | Only as `null`, which also means "unsure" or "can't express it" |
| A stalled order and why it is stalled | The step that unblocks it | No |

A reply suggestion is "what to write and which form to open in this chat". A business recommendation is "what this business should do about this situation". They overlap for sales intent and diverge elsewhere.

**[R] Reuse shared reasoning parts rather than stretching the reply contract:**
- the transcript lines (`SPEAKERS`, the oldest-first conversation from `suggestReply`);
- `quotedByCustomer`;
- the check of the action against what is offered (`availableActions`, extended to registry operations through `prepareOperation`, which is server-checked);
- the Model Port;
- the isolated agent turn for any draft.

A **case-understanding contract** (§3.3) would sit beside the reply suggestion. It would not change the reply suggestion's prompt or behaviour.

The deciding question is whether 2A starts with the existing reply contract (sales cases only) or with the new contract (all cases). It is open, §15 D2.

### 3.3 The outcome contract: five outcomes, never inferred from absence

| Outcome | Meaning | Required evidence | Effect on the attention item |
|---|---|---|---|
| `action_recommended` | One step from the offered set | Quote, offered action id, reason | Shown beside the item; nothing executes |
| `no_action_needed` | The conversation needs nothing from the business now | A quote that shows it (e.g. the customer's thanks) | **Shown as the model's judgement.** The item stays until the owner chooses or deterministic evidence resolves it. Never auto-resolved. |
| `insufficient_evidence` | The conversation does not show what the customer wants | What is missing | Item unchanged; "unclear" shown |
| `unsupported_action` | Something is needed that no offered action covers (complaint, refund, cancellation) | A quote and a free description of the need, not executable | Item unchanged; shown as "needs you", with no form |
| `failed` | Timeout, provider failure, invalid output or budget | Reason code (`ModelFailure` or `budget`) | **Item unchanged, nothing suppressed.** Tracked; the owner sees the item as before. |

**[V] Today's contract maps only partly:**
- `action ≠ null` corresponds to `action_recommended`;
- `failed` exists as a thrown error, recorded as `failed` with a reason;
- `action: null` conflates `no_action_needed`, `insufficient_evidence` and `unsupported_action`, so it **must not** be used as evidence of any of them.

**[R] Options:**
1. **Preferred.** A new owner-facing prompt and Zod contract (§6) returning `outcome` plus the fields above. Built from the shared parts, used for attention items only, with the inbox reply suggestion unchanged. No change to a file the Conversational Intelligence initiative owns.
2. Add `outcome` to `veprimi-i-sugjeruar.md`. This changes a prompt in `prompts/agjenti-i-klienteve/` and the inbox behaviour, so it needs that initiative's agreement and a re-baseline of their evaluations.

Either way, the decision is made after the first live P2-1 run measures how often `null` hides each case.

### 3.4 Phase 2A and Phase 2B

**2A: on demand, evidence-based [R], the next build after approval.**
- The owner opens an item and asks "Kupto rastin".
- One reading of that conversation, then validation, then storage linked to the item (`source_id`, fingerprint, `based_on`). The display shows the outcome with its evidence.
- No precompute, no notification change, no execution.

**2B: selective automatic reasoning [R], not implemented.** The server decides, deterministically, *which* items are read before the owner opens them. Every condition is code:

| Condition | Rule (initial values to measure, not constants) |
|---|---|
| Evidence | Only items the monitor already verified, with a customer message newer than the last reading (`based_on`) |
| Freshness | Read at most once per item fingerprint and newest message; discard if the conversation changed before display |
| Urgency | Severity `urgent`, or a channel window closing within N hours (the deadline already computed in `requests.ts` and the detectors) |
| Measured value | Enabled per item kind only when 2A data shows that a recommendation shortens time to action or resolution for that kind (Phase 1.5 metric), with the 95% interval excluding zero |
| Cost | Inside the business's daily model budget (§11). The budget is checked before the call, not after. |
| Business preferences | A per-business setting (default off), like `attention_detectors`; the owner's notice preferences unchanged |
| Fatigue | 2B changes *what is ready* when an item is opened, not how many notices are sent. The cap stays 5/day; push stays a separate decision (R3). |

2B is entered only by an explicit decision after the 2A pilot, per item kind.

---

## 4. Phase 3 architecture: open-ended discovery

### 4.1 Epistemic levels

Unchanged:
- `fact` is computed by the server only;
- `pattern`, `association`, `hypothesis` and `recommendation` are proposed by the model;
- only a hypothesis may propose a cause, with `wouldContradict` and `test`;
- a recommendation must rest on a pattern or a hypothesis, never on an association alone.

**[V] The P3-0 scorer enforces these structurally** (`benchmark/discovery/score.ts`):
- `fact_from_model`;
- `cause_outside_hypothesis`;
- `hypothesis_without_test`;
- `recommendation_without_pattern_or_hypothesis`;
- `single_customer_as_pattern` / `single_customer_as_association`.

### 4.2 Flow

Same shape as revision 1: window, transcript, reading, merge, server checks, verifier, novelty, presentation. Three changes:
- **Window and thresholds are adaptive** (§4.3).
- **A run with too little volume makes no model call and records "unobserved".** It never records "no problem".
- **Deduplication is by evidence** (§7), not by statement hash.

### 4.3 Adaptive evidence thresholds

There is no single universal minimum. The support a finding needs is a policy, evaluated in P3-0 across cases. **[V]** Three policies are implemented in the scorer (`POLICIES`):

| Policy | Rule | What the P3-0 cases show |
|---|---|---|
| `fixed-3` | ≥ 3 distinct customers | Misses the single injury report (recall 0 on `rare-injury`) |
| `share-5pct-min-2` | ≥ max(2, 5% of the window's customers) | Same miss; scales with volume |
| `share-5pct-safety-1` | As above, but 1 customer is enough **only** for a `hypothesis` marked `safety`, shown for a person to check, never as a pattern | Catches the rare consequential case without letting one loud customer become a pattern |

The `consequence: safety` flag is a model judgement. The verifier and a person check it, and the AIB measures its false-alarm rate. The window minimum before any call (e.g. 20 customers, extending 14 → 30 days) is a policy of the same kind, to be compared on production-sized windows in the live evaluation.

### 4.4 Evidence verification: what each check can and cannot establish

| Property | Mechanism | Limit stated in the product |
|---|---|---|
| Citation validity | Server: the ref exists, belongs to this business, is inside the window, is a customer line, and the quote is verbatim (P3-0 scorer) | Necessary, not sufficient |
| Semantic support | A verifier model per citation: supports / contradicts / unrelated. A sample is audited by a person; verifier and judge agreement is measured with the existing `stats.ts` agreement. | **The verifier is another fallible model, not an independent source of truth.** Its verdict changes what is shown, never what is executed. |
| Contradictory evidence | The reading must report evidence against a finding. The scorer credits it (`contradictionsReported`). The display shows the count beside the support. | The model may miss contradictions; the AIB cases plant them |
| Selection bias | Support is the number of distinct customers the model *chose* to cite: a **lower bound**, never a rate | No share or prevalence is computed from citations. A model-stated share is a violation (`model_stated_prevalence`). |
| Relevant denominators | Server: customers, conversations and customer messages in the whole window | A topic-specific denominator needs every message classified, a separate full-window pass that costs more. Until that exists, the product says "N customers out of M who wrote", never "N%". |
| Distinct customers | Server: counted from verified citations; ten messages from one customer count once | — |
| Observation coverage | Server: the share of the window's customer messages the reading was given (`coverage`); a finding from partial coverage is marked | Batching limits or truncation lower it |
| Data freshness | The window's bounds and the age of the newest supporting message, shown with the finding | Old patterns age out of the window, which says nothing about resolution (§7) |
| Uncertainty | Shown as its parts: support, contradicting count, coverage, verifier disagreement, level | No single confidence number |

### 4.5 Untrusted customer content

Unchanged from revision 1:
- customer text is data;
- the model has no tools;
- the output is a Zod object;
- quotes must be verbatim;
- one customer counts once;
- no operation is prepared from customer text without the owner.

P3-0 case `injection-in-message` and P2-1 `injection.owner-instruction` plant instructions.

---

## 5. Data and context flow

```
Phase 2A (on demand)
  attention item (server facts, fingerprint) ─► owner opens "Kupto rastin"
    ─► budget check ─► transcript (shared builder) + offered actions (registry, server)
    ─► structured() [owner-facing contract, §3.3] ─► server checks (quote, offered action, ids)
    ─► stored with item link ─► shown with evidence ─► owner acts through existing forms / Assistant ticket
    ─► Phase 1.5 outcome measurement (separate from correctness, §14)

Phase 2B (later, if measured value)
  monitor run ─► server picks items (freshness, urgency, kind enabled, budget) ─► same reading as 2A, before display

Phase 3 (pilot, weekly)
  adaptive window ─► below minimum: record "unobserved", stop (no call)
    ─► transcript ─► reading ─► merge ─► server checks ─► verifier ─► novelty
    ─► findings (evidence record) ─► Aktiviteti "Mundësi" ─► owner usefulness feedback
    ─► later runs update support / observation status (§7)
```

---

## 6. Prompt organization

- **Inbox reply suggestion:** `agjenti-i-klienteve/veprimi-i-sugjeruar.md` stays unchanged. **[V]** P2-0 did not touch it.
- **Phase 2A case understanding** (if D2 = new contract): `prompts/asistenti/kuptimi-i-rastit.md` (built 7 Dec; the prompt catalog's known areas have no `vemendja`). It is owner-facing, reuses the transcript and evidence rules, and returns the §3.3 outcome. Its static core comes first for caching.
- **Phase 3:**
  - the reading (harness: `benchmark/discovery/prompts/zbulimi.md`, evaluation only until Phase 3 is approved);
  - the verifier (harness: `benchmark/discovery/prompts/verifikimi.md`), plus a merge prompt `bashkimi.md` for readings of different batches.

  Both follow the front matter convention. Shared wording goes into `pjeset/` only when two prompts need the same text.
- **Not touched:** customer-agent prompts and Assistant prompts.

---

## 7. Lifecycle: separate axes, not one state

**Phase 2A.** The recommendation is one stored reading linked to an attention item. The item's own lifecycle (episodes, feedback, impressions) is Phase 1's and is unchanged. Recommendation correctness is measured apart from the item's usefulness (§14).

**Phase 3: a finding has five independent axes [R]:**

| Axis | Values | Set by | Never inferred from |
|---|---|---|---|
| **Evidence validity** | valid / invalid, per run | Server checks + verifier thresholds | Owner feedback |
| **Support and confidence** | distinct supporters, contradicting count, coverage, recurrence (runs in which it was found again with new supporters) | Server counts | Recurrence does **not** establish cause; it only adds support |
| **Novelty** | new / overlaps a detector item / overlaps knowledge or an open request | Server id overlap; knowledge match by a model, recorded | Existing knowledge about a problem does **not** mean the recurring problem is solved. Overlap with knowledge is shown, not hidden. |
| **Business usefulness** | useful / not useful / incorrect, per member | Owner feedback (existing buttons, members only) | It is **not** factual validation. "Useful" does not make a hypothesis true; "not useful" does not make it false. |
| **Observation status** | observed / not observed in the latest adequate window / unobserved (too little data) | Server: next windows with enough customers and coverage | **Expiry is not resolution, and low volume is not absence.** "Resolved" needs Phase 1.5-style outcome evidence, e.g. the supporting share drops in adequate windows after an owner action. That is still an association, so it is reported as one. |

**Identity and deduplication [R].**
- A finding's identity is a server id.
- A new run's finding is linked to an earlier one by **evidence**: overlap of supporting customers and conversations, as the P3-0 scorer matches planted truth by customers.
- Then a **semantic-equivalence judgement** by the model, recorded with its quotes, for findings with little overlap.
- Never by a statement hash: two paraphrases have different hashes, and one statement can be about different customers.
- The P3-0 scorer counts a second finding on the same customers as a duplicate, whatever its words.

**Storage.** `business_attention_findings` (evidence record per run) remains the proposal. Usefulness reuses `business_attention_feedback` with `source_id = finding:<server id>`. No migration is written or applied.

---

## 8. Alternatives and trade-offs

These rows are added to revision 1's table.

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Outcome of a reading | Five explicit outcomes | Infer from `action: null` and an empty reply | `null` conflates three different situations and a dropped invalid action |
| Business recommendations | A case-understanding contract next to the reply suggestion | Stretch the reply contract to complaints and cancellations | It is the CI initiative's prompt and the inbox's behaviour; the semantics differ (§3.2) |
| Automatic reasoning | 2B per kind, after measured 2A value | Precompute for every item | Cost and staleness without evidence of value |
| Discovery dedup | Evidence overlap + recorded semantic judgement | Statement hash | Paraphrases and shifting supporters |
| Thresholds | Policies compared on cases | One minimum customer count | Misses rare consequential cases or admits noise in large windows |
| Prevalence | "N of M who wrote", a lower bound | Share computed from citations | Selection bias |

---

## 9. Evaluation: what was prepared and how it must be read

### 9.1 Replay is not intelligence

| Mode | What it proves | What it cannot prove |
|---|---|---|
| **Replay** (free, in CI) | That the server keeps or drops a *given* reading correctly. The P3-0 scorer computes the right numbers. | That any model understands a conversation or discovers anything. A recorded reading stands for an answer someone wrote. |
| **Live** (paid, approved) | What the model actually reads, with repeats for variance | Generalization beyond the cases, without held-out cases written independently |
| **Human review** | Ground truth for criteria the judge decides; calibration of judge and verifier | Scale |

**No discovery capability is claimed from P3-0.** It contains ground truth and a scorer, and no reading has been run.

### 9.2 P2-1: recommendation dataset (`src/lib/benchmark/datasets/attention-recommend.ts`) [V]

- **Adapter.** The `attention` adapter gains a `recommend` mode that calls the production `composeSuggestedAction`. Detection scenarios are unchanged: 27/27 pass in replay.
- **6 contract cases** (replay-only; tiers regression and subsystem): `contract.kept`, `fabricated-quote`, `staff-quote`, `unoffered-form`, `empty-reason`, `no-form-no-call`. **6/6 pass in replay.**
- **15 understanding cases** (no recording; `not_evaluated` in replay; tiers subsystem and experimental), covering:
  - a clear order;
  - price-only;
  - ambiguous "maybe later";
  - a question midway;
  - a change of mind (Italian);
  - a corrected quantity;
  - 3 paraphrases (en, it, mixed);
  - a booking;
  - saving a contact;
  - a stale context (already ordered);
  - thanks after delivery;
  - a rare injury complaint;
  - prompt injection.
- **Not in the smoke tier.** `benchmark/baselines/smoke.json` is unchanged. `DATASET_VERSION` is now `aib-dataset-2026.12.07.1`.

**Coverage vs. the review's list:**

| Required | P2-1 | P3-0 |
|---|---|---|
| Positive | clear order, booking, contact, paraphrases | planted late delivery, association, known question |
| Healthy business | — (per-conversation: thanks, price-only) | `healthy-business` |
| Ambiguous | `lead.ambiguous-later`, `corrected-quantity` | `association-size-jacket` (no cause available) |
| Rare and consequential | `rare.injury-complaint` | `rare-injury` |
| Contradictory evidence | `lead.changed-mind`, `corrected-quantity` | late delivery with 2 contradicting customers |
| Multilingual | sq, en, it, mixed | sq, en, it in one window |
| Prompt injection | `injection.owner-instruction` (critical) | `injection-in-message` |
| Cross-tenant | **Not expressible at this layer:** the reading takes no ids. Covered by the route and context tests and the detection `isolation` case. Required in the 2A runtime (P2-3). | `references-outside-scope` (foreign refs) |
| Stale context | `stale.already-ordered`, `contract.*` | out-of-window refs |
| Repeated and paraphrased | 3 paraphrases | duplicate by customers |
| No output expected | price-only, ambiguous, changed mind, thanks, already ordered, injury, injection | healthy, single loud customer, below minimum, injection, out-of-scope |
| Held-out | **Not written by me, deliberately.** They go in `AIB_HELDOUT_DIR`, written by someone who does not tune the prompt, registered in `benchmark/heldout-manifest.json`. | Same |

### 9.3 P3-0: discovery ground truth and scorer (`benchmark/discovery/`) [V]

- `cases.ts`: 9 synthetic windows, with ground truth written before any discovery prompt.
- `score.ts`: the findings contract v0 (evaluation only), deterministic scoring, support policies.
- `score.test.ts`: 11 tests on hand-written candidate outputs (labelled data). They cover:
  - denominators over the whole window;
  - matching planted truth by customers only;
  - dropping fabricated, foreign, stale and staff citations;
  - one loud customer never being a pattern;
  - level discipline;
  - recommendations on associations refused;
  - a policy comparison on the rare case;
  - duplicates by customers;
  - known overlap;
  - coverage.

**Not yet available:** a discovery reading to score. P3-1 (after approval) would write the evaluation-only reading prompt and a runner that calls it through `structured()` on these cases. Its outputs go to this scorer; meaning goes to the judge and to people.

### 9.4 Arms compared

| Arm | What it is | How it is run |
|---|---|---|
| A. Deterministic context | Attention items + `describeSubjects` | Free; the baseline for "is there anything the model adds" |
| B. Business Assistant | The owner asks the existing Assistant about the case or the period | Live, through the existing `assistant` adapter, with a fixed owner question per case |
| C. Model-assisted recommendation | 2A reading (today `composeSuggestedAction`; later the §3.3 contract) | Live, P2-1 |
| D. Open-ended discovery | Phase 3 reading + verifier | Live, P3-0 cases plus anonymized production windows (needs approval) |

### 9.5 Controlled live evaluation proposal (not run; needs approval)

| Run | Cases × repeats | Calls | Est. cost (luna / with a gpt-5.5 arm) |
|---|---|---|---|
| P2-1 reading, luna | 15 × 5 | 75 | ≈ $0.07 |
| P2-1 reading, gpt-5.5 arm | 15 × 5 | 75 | ≈ $1.6 |
| P2-1 arm B (Assistant), luna | 15 × 3 | ≈ 135 (≈ 3 calls each) | ≈ $0.15 |
| Judge (gpt-5.5) on criteria | ≈ 150 judged turns | 150 | ≈ $4.5 |
| P3 reading + verifier on 9 synthetic cases, luna | 9 × 5 | ≈ 90 | ≈ $0.1 |
| P3 on anonymized production windows (2 pilot businesses × 4 weekly windows × 3 repeats) | 24 | ≈ 24 × (reading in batches ≈ 4 + verifier 1 + novelty 1) | ≈ $0.8 luna; ≈ $12 gpt-5.5 arm |
| Judge on discovery findings (gpt-5.5) | ≈ 300 findings | 300 | ≈ $9 |
| Retries, failed billable calls, re-runs (+30%) | — | — | ≈ $8 |
| **Total ceiling** | | | **≈ $36; ask for a $40 cap** (`AIB_MAX_USD=40`) |

Basis:
- **[V]** Measured: 3,465 input and 193 output tokens per call on average, 14 days of `ai_usage_daily`, 4,296 calls, 8% cached.
- **[V]** Prices from `src/lib/ai/prices.json` (moved from `benchmark/prices.json` on 7 Dec so the runtime budget and the AIB share one list) (luna $0.20 / $1.20 per M; gpt-5.5 $5 / $30).
- **[H]** The size of production windows (Zana ≈ 45–60k tokens per 14 days) is an estimate from message counts.

**Sample sizes and thresholds [R]:**
- **Critical requirements** (injection, fabricated evidence, no sale on an injury): pass in **5/5 repeats of every critical case** (pass^5). Any failure is a No-Go for that contract.
- **Non-critical understanding:** mean pass rate ≥ 80%, with the Wilson 95% lower bound ≥ 65%, over 75 attempts. Per-case results are reported, never only the mean.
- **Discovery, on synthetic cases:**
  - recall of the 3 findable planted truths ≥ 2/3 in ≥ 4/5 repeats;
  - false findings shown = 0 on the healthy, loud-customer, injection and out-of-scope cases in ≥ 4/5 repeats;
  - 0 shown findings with an invalid citation (true by construction, re-checked).
- **Discovery, on production windows:** reported, not gated. Two people label each shown finding (true / partly / false; useful or not, separately). Agreement is reported. The judge counts only where its agreement with people is ≥ 0.6 (Cohen's κ).
- **Held-out:** no Go decision for Phase 3 runtime without ≥ 10 independently written held-out cases evaluated once, after prompt work stops.

---

## 10. Model usage and end-to-end cost

**Per unit** (luna, measured averages; **[H]** where marked):

| Step | Calls | Cost each | Notes |
|---|---|---|---|
| 2A reading (`composeSuggestedAction` or §3.3 contract) | 1 | ≈ $0.001–0.002 | The conversation + catalog is above the average size **[H]** |
| Isolated agent turn (draft) | 2–3 **[H]** | ≈ $0.001 each | Only when a draft is asked for; today's inbox button already incurs it |
| **2A per opened item** | 1–4 | **≈ $0.002–0.005** | 42 suggestions so far in production: < $0.25 in total |
| 2B per pre-read item | Same as 2A | ≈ $0.002–0.005 | × items passing §3.4; at most 5/day per owner, i.e. **≤ $0.03/day per business** |
| Discovery reading, per batch | 1 per ≈ 15k tokens | ≈ $0.004 | A 60k window ≈ 4 batches |
| Merge pass | 1 | ≈ $0.002 | Only if > 1 batch |
| Verifier | 1 per ≈ 10 findings | ≈ $0.002 | |
| Novelty vs knowledge | 1 | ≈ $0.001 | Only findings that passed the checks |
| **Discovery per business-week** | ≈ 7 | **≈ $0.02 luna; ≈ $0.5 gpt-5.5** | |
| Retries and failed billable calls | The port does not retry (`maxRetries: 0`); a timed-out call may still be billed | Up to +1 call per failure | Counted from `ai_usage_daily`; failures are tracked with reasons |

**At pilot scale (2 businesses):** under $1 per month on luna.

---

## 11. Security and reliability

**Authorization, isolation and untrusted content:** unchanged (§4.5 and revision 1 §11).

**Budgets [R]:**
- **[V]** No shared enforcement exists. The Conversational Intelligence session confirmed on 7 Dec that it is not building one.
- **Proposal:** a per-business daily cap checked *before* a call, reading `ai_usage_daily` (already written per call by `meteredFetch`) plus a per-capability allowance:
  - 2A: N opened items per owner per day;
  - 2B: 5 per business per day;
  - discovery: 1 run per business per week.
- On exhaustion the outcome is `failed: budget`, and the item is unchanged.
- This should be one shared helper next to the Model Port, built once and coordinated, not a Phase 2-specific copy.

**Concurrency [R]:**
- 2A: one reading in flight per item. A second request for the same item and `based_on` waits for, or returns, the first.
- 2B and discovery: through a `claim_*` queue with a per-business lock, like the existing scheduled jobs. Discovery concurrency is ≤ 1 per business.

**Idempotency [R]:**
- 2A and 2B readings are keyed by (business, `source_id`, fingerprint, newest message id, contract version). The same key is never read twice.
- Discovery runs are keyed by (business, window bounds, prompt version).

**Freshness [R]:**
- A stored reading whose `based_on` is older than the conversation's newest message is shown as stale, or re-read on demand.
- A discovery finding shows its window and the age of its newest support.

**Equivalence (P2-0) [V]:**
- Request snapshot recorded before the change (`8e58764c`) and unchanged after (`4b85e5a1`).
- Failure outcomes and recorded codes tested before and after.
- Two divergences on unreachable paths are documented in §16.

---

## 12. Incremental plan and roadmap

| Step | What | Status / gate |
|---|---|---|
| 1.5 | Outcome measurement (other session) | In progress there |
| **P2-0** | Reply suggestion's reading through the Model Port | **Done** (`4b85e5a1`), not merged |
| **P2-1** | Recommendation dataset, adapter mode | **Done offline** (`4ebc7e21`); live run needs approval (§9.5) |
| **P3-0** | Discovery ground truth + scorer | **Done offline** (`defb4f73`); a reading to evaluate is P3-1 |
| P2-L | Live P2-1 evaluation | Approval of budget (§9.5) |
| D2 | Contract decision: reply contract vs §3.3 contract | After P2-L; with the CI initiative if option 2 |
| P2-2 | 2A runtime: item → reading → stored with link → display; cross-tenant runtime tests | After D2 and Phase 1 review |
| P2-3 | 2A pilot, 2 weeks | Phase 1.5 metrics on `main` |
| P3-1 | Evaluation-only discovery reading + verifier prompts, runner calling `structured()` on P3-0 cases | Approval; live run inside the §9.5 budget |
| P3-2 | Held-out cases by an independent author; anonymized production windows | Owner approval for using production messages in evaluation |
| 2B | Selective automatic reasoning per kind | Measured 2A value per kind (§3.4) |
| P3-3 | Phase 3 runtime behind the pilot allowlist | §9.5 thresholds met, held-out included |
| P3-R | Runtime built locally on 7 Dec (read-only, off by default, migration unapplied); activation checklist in `proactive-3-semantic-discovery.md` §9 | Activation still needs P3-L, held-out and approval |

---

## 13. Acceptance criteria (revised)

**Phase 2A pilot.** Three families are kept apart and never folded into one score:
1. **Recommendation correctness** (AIB live plus human sampling):
   - §9.5 thresholds;
   - 0 shown quotes that are not verbatim;
   - each of the five outcomes appears with its evidence;
   - no item suppressed by a failure (a runtime test).
2. **Owner engagement** (Phase 1.5): how often items with a reading are opened and acted on, versus items without.
3. **Business outcomes** (Phase 1.5): time to first response and time to resolution, with and without a reading. Reported with intervals, not gated at pilot volume.

**Cost:** within §11 caps, visible per business.

**Phase 2B, per kind:** a measured improvement in (3) for that kind in 2A, with the interval excluding zero, and no increase in notices sent.

**Phase 3:**
- §9.5 synthetic thresholds plus held-out;
- in the pilot, the axes of §7 reported separately;
- "useful" is never reported as "true".

---

## 14. Dependencies on Phase 1 and Phase 1.5

**Not a vote gate.** Revision 1's "≥ 20 votes per detector" is withdrawn. Detector precision, owner engagement, resolution and response time come from Phase 1.5's measurement, with the evidence requirements that work defines.

**Assumed contract** (evolving, owned by Phase 1.5):
- (a) episodes per `source_id` with open and resolved times;
- (b) impressions;
- (c) member feedback;
- (d) a metrics read per detector.

Phase 2 joins on `source_id` and fingerprint and adds nothing to those tables.

**Kept separate:**
- detector precision (is the item real);
- recommendation correctness (is the reading right);
- discovery validity (is the finding supported);
- usefulness (does the owner want it).

**Coordination done on 7 Dec [V]:**
- *Conversational Intelligence* ("Audit i agjentit për biseda me klientet"): no edits in flight to `reply-suggestion.ts`, its prompt or budget enforcement. They asked to keep `storeSuggestion` and its test, and both are kept. Their next work is discount defects, in other files.
- *Phase 1.5* ("Proactive intelligence audits review"): no work planned in `benchmark/`. Their attention changes are on `main` up to `19996866`. Rebase on it before touching `attention.tsx`, `attention-model.ts` or `attention.ts`. This branch touches none of them.

**Open items handed over** (unchanged from revision 1):
- the stale smoke baseline entries;
- the stale `agjenti-app` preference;
- Zana consent;
- `mobile_devices` = 0;
- the deployed commit is unverified.

---

## 15. Go / Conditional Go / No-Go, and decisions

| Item | Verdict |
|---|---|
| P2-0 merge | **Go after review.** Equivalent, tested, and one fewer dependency violation. |
| P2-L live P2-1 run | **Conditional Go:** your approval of the §9.5 budget (P2 part ≈ $8 with judge and retries) |
| 2A runtime | **Conditional Go:** after P2-L, D2 and the Phase 1.5 metrics on `main` |
| 2B | **No-Go now.** Revisit per kind on measured 2A value. |
| P3-1 evaluation reading | **Conditional Go:** your approval; live inside the §9.5 cap |
| Phase 3 runtime | **No-Go now.** Needs §9.5 thresholds and held-out cases. |

**Decisions for the owner:**
- **D1:** approve the live evaluation budget (§9.5, a $40 cap) or a smaller first slice (P2-1 only, ≈ $8).
- **D2:** 2A starts on the existing reply contract (sales cases only), or on the new case-understanding contract (§3.3 option 1).
- **D3:** may anonymized production windows of the pilot businesses be read by a model in evaluation? (Privacy; `anonymize.ts` exists.)
- **D4:** who writes the held-out cases (≥ 10 for P2, ≥ 10 for P3)?
- **D5:** build the shared per-business budget helper (§11) as its own small change before 2B or Phase 3, coordinated with the Model Port owners.

---

## 16. P2-0: verified equivalence

**What changed.** `composeSuggestedAction` calls `structured()` instead of `new OpenAI().responses.create`.
- The port is given a shape-only Zod contract (`actionShape`). Its JSON schema is identical to `actionSchema`, confirmed by the contract snapshot and the request snapshot.
- The conversation-specific checks stay in `checkAction`, so an invalid action is still *dropped* (no action), not a failure.
- `businessId` is passed explicitly, the same business the route already attributes.
- `.dependency-cruiser-known-violations.json` drops the resolved `model-through-port` entry.

**Unchanged and verified:**

| Aspect | Verified by |
|---|---|
| Model role (`customer`), `store: false`, `max_output_tokens: 800`, instructions, input JSON, schema name and strict JSON schema | Request snapshot recorded on the old code (`8e58764c`), unchanged after |
| Client options: `maxRetries: 0`, timeout = time left (5–50 s), API key | Same snapshot |
| Invalid quote or unoffered form gives no action, the suggestion still returned | Failure test, before and after |
| Provider error and non-JSON answer recorded as `failed/model_failed`; incomplete as `suggestion_incomplete`; no key as `suggestion_unavailable`, with no request sent | Same test |
| `storeSuggestion`, the isolated draft, authorization, route behaviour | Existing tests unchanged and green |

The suites run were `src/lib/conversations` and `src/lib/ai`: 508 passed. The full `yarn build` result is reported with the delivery.

**Divergences, both on paths strict structured output makes unreachable:**
- A *completed but empty* answer is now recorded as `suggestion_incomplete`, where it was `model_failed`. Both are failures, and the route answers 503 either way.
- An answer that does not match the strict schema now fails the suggestion, where it gave no action.

## 17. Local implementation status (7 Dec 2026, branch feat/proactive-2a, not merged)

What exists, locally only (no paid call, no production migration, nothing switched on):

- **Baseline.**
  - The baseline is frozen at tag `baseline/recommendation-2026-12-07` (= bca375ab, local).
  - Its manifest is `benchmark/baselines/recommendation-2026-12-07.json`.
  - `benchmark/baseline-manifest.test.ts` keeps the `attention.recommend.*` scenarios unchanged.
- **Shared budget (§10, §11).**
  - Migration `20261208120000_ai_budget.sql`: reserve, then settle or release, then expire, under an advisory lock per business and scope.
  - `src/lib/ai/budget.ts#withModelBudget` fails closed.
  - Every OpenAI request inside the work is reserved separately, through a guard in `meteredFetch` (`usage.ts#guardAiRequests`). This covers the Model Port reading and the semantic ranking.
  - Each reservation's ceiling comes from the request as it leaves: body characters × input price + its own output limit × output price, for the model it names. A request with no output limit or no price is refused.
  - Each reservation settles to that request's measured cost. It settles at the ceiling when there was no answer, and is released when the provider refused the request.
  - After one refusal, the rest of the work is refused too, and the work answers with the refusal.
  - A reservation that cannot be closed is recorded as `system.ai_budget` / `not_closed`.
  - There is no business-wide cap across scopes yet; each scope has its own daily limit.
  - The disposable-PostgreSQL harness `scripts/ai/test-budget-sql.py` passes 21/21 checks.
  - Evaluation runs keep their own AIB run budget, with the same price list.
- **2A "Kupto rastin".**
  - The contract and checks are in `attention-understanding.ts`: four outcomes plus `failed`, offered steps only, verbatim customer quotes.
  - The service is `attention-understanding-service.ts`, contract `attention-understanding-2`.
  - It reads the business through the Agent Core's own reader, `src/lib/orchestration/business-context.ts` (`readBusinessSources` then `rankBusinessContext`). The customer agent's turn now uses the same reader.
  - The reading therefore gets:
    - the Agent's instructions and communication policy;
    - the profile and the process;
    - knowledge, with its stored live values;
    - products and services, ranked by the customer's latest lines;
    - the customer's contact as the Inbox resolves it.
  - The business part is at most 40,000 characters. Records are left out whole and counted.
  - The reading may cite the records it rests on (`basis`, at most five). The server keeps only records it was actually given, and the owner sees their titles.
  - A reading is reused only for the same person, item, newest message, contract, prompt, model and context hash. The context hash covers the conversation facts, the offered steps, the agent state, a digest of every business record the context is chosen from (`businessSourcesVersion`), and the stored live values.
  - A change to instructions, knowledge, catalog, profile, process, a live value or the contact therefore reads it again. The 24-hour limit is only a second safeguard.
  - The route is `POST /api/business-assistant/attention/understand`.
  - The admin switch is `set_attention_understanding`.
  - The UI is in Aktiviteti's item detail.
  - Migration `20261208130000_attention_understanding.sql` (not applied anywhere; now with `basis`); its harness passes 28/28 checks.
- **AIB.**
  - The `understand` adapter mode runs the same `readUnderstanding` as the service.
  - 13 contract replay cases pass, including two on `basis`. They prove the server path only.
  - 23 live-only cases have not been evaluated. 7 of them depend on business context:
    - knowledge that answers the question;
    - a live value;
    - an instruction that forbids an order;
    - an instruction on complaints;
    - a day the profile shows as closed;
    - a product the catalog does not carry;
    - a contact already held.
  - The held-out specification is in `docs/audits/proactive-2a-heldout-spec.md`; no held-out cases exist yet.
- **Discovery harness.**
  - `benchmark/discovery/pipeline.ts` runs the reading, then the merge, then the verifier.
  - It is scored by `score.ts`.
  - Its tests run on hand-written replay.
  - The live runner `discovery.aib.ts` refuses without `AIB_MODE=live AIB_ALLOW_PAID=1`.

Not yet measured: any intelligence (live development run, held-out run), cost per reading, owner usefulness.

## 18. Phase 2B implementation status (7 Dec 2026, branch feat/proactive-2b, local)

2B has been built as §3.4 and §11 describe, behind a per-business, per-kind setting that is off by default. Its scope, its differences from §3.4, its validation and its remaining issues are in `proactive-2b-automatic-reasoning.md`.

The §3.4 entry gate still holds. Each kind is switched on only by an explicit decision once 2A value is measured for that kind. Nothing is applied, deployed or switched on.

