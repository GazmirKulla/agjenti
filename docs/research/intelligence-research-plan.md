# Agjenti.app: Intelligence Research Plan (Stages 1–3)

**Date:** 8 December 2026. **Baseline commit:** `22b14979` (origin/main, deployed). **Author:** research pass, read-only.
**Paid model calls made for this document:** 0. **Production writes:** 0. **Code, prompt, schema or configuration changes:** 0.

Evidence labels used throughout:
- **[code]**: verified by reading the code at `22b14979`.
- **[prod]**: read-only SQL against production on 2026-12-08, between 14:00 and 15:30 UTC.
- **[run]**: stored live or replay run artifacts in the repository.
- **[doc]**: earlier audit documents. These were not re-verified unless also marked [code] or [prod].

Confidence levels: **High** (direct evidence, no inference), **Medium** (direct evidence, small n or one inference), **Low** (plausible, not yet evidenced).

This document follows the mandatory stopping point. It proposes experiments and a budget and executes neither.

---

## 0. Executive summary

1. **The architecture is far ahead of its evidence.** Phases 2A–6 are implemented and deployed, and most are enabled for Zana and Filiz.
   - Phases 3, 4 and 5 have less than one day of production exposure.
   - Phase 3 has never produced a finding. Its first eligible run is 9 Dec, 04:30 UTC.
   - Phase 4 has produced 1 proposal. Phase 5 has measured 0 outcomes. Phase 6 is off.
   - Nothing in the proactive lifecycle has been validated by a person: 0 reading ratings, 0 AIB human reviews. [prod]
2. **The customer agent has almost no real production exposure.**
   - Zana is the only business with real customer volume: 252 conversations, 1,240 inbound messages in 14 days. Its auto-reply is off, so 1,228 turns were `ignored/auto_reply_off`, and staff wrote 904 replies by hand.
   - Filiz's 78 agent replies come from 2 conversations. This is most likely owner test traffic.
   - So customer-agent quality is known only from synthetic AIB runs. [prod]
3. **Zana's staff replies are the most valuable unused evidence we have.** About 900 real owner answers to real questions sit next to the context the agent would have used. Most are price and purchase questions, by the lead reasons: price 241, purchase 133. An offline counterfactual comparison is the experiment with the highest information value for business value (§9, E2). [prod]
4. **Knowledge is shared, but derived intelligence is not.**
   - The customer agent, the Assistant's proactive cluster and the reply suggestions all read the same business context (knowledge, catalog, profile, training) through `readBusinessContext` / `readBusinessGrounding`. [code]
   - Readings, findings, proposed actions, outcomes and learning notes are read only inside the proactive cluster. The customer agent never reads them. The Business Assistant chat and the periodic summary don't read them either. [code]
5. **Learning loops exist, but almost all of them are owner-gated, and in practice they leak.**
   - Owner answers to knowledge requests default to "this customer only" (`answer-question.tsx:20`, `request-actions.ts:24`).
   - In production, 6 of the 8 Filiz answers were customer-only, and at least 2 questions recurred within 24 h: the elevator, and the staff count. [code+prod, Medium: n is small and the traffic is a test]
6. **Feedback is used to hide items, not to learn from them.** When the owner dismisses or rates a reading or finding, the item is suppressed. Future reasoning never sees the reason (`attention-auto-reading.ts:190-196`, `attention-findings-service.ts:272-277`). Outcomes do not influence new proposals: the proposal path reads them only for display (`proactive-actions-service.ts:275,332`). [code]
7. **There is duplicated reasoning over the same conversations.** Conversation training (`conversation-training/analysis.ts`) extracts "gap" findings from staff conversations: Zana has 4 pending gaps. Phase 3 extracts uncovered-question findings from the same conversations, with different prompts and stores, and neither reads the other. [code+prod]
8. **The AIB is a good harness with a weak dataset.**
   - There are 245 scenarios: 0 human-reviewed and 0 derived from real conversations. 87% are rated "medium" difficulty, and 54% are attention cases.
   - Phases 5 and 6 have no AIB scenario, and there are no longitudinal scenarios.
   - The judge (gpt-5.5) is uncalibrated: 0 of the 30 needed reviews.
   - The free replay tier passes 100%, but that measures the server path, not intelligence. [run]
9. **Evaluation is cheap; human review and judge output tokens are the constraints.**
   - A system attempt on `gpt-5.6-luna` costs $0.0004–0.003.
   - One gpt-5.5 judge call costs about $0.026, 78% of it output tokens.
   - The judge is 95–98% of every judged run's cost. All production AI usage in the last 30 days was about $5.7.
   - **A rigorous program needs about $20 (recommended), not $50–$100.** (§8)
10. **Phase 3 was enabled although its own gate failed and the refined version (P3-R2) was never run live.** This was the owner's decision, and this research changes nothing. But it makes the P3-R2 live evaluation (≤ $0.60) the most urgent experiment: its output starts reaching owners on 9 Dec. [doc+prod]

---

## 1. Verified current system baseline

### 1.1 Version
| Item | Value | Source |
|---|---|---|
| Repository and deployed commit | `22b14979` (origin/main; deploy confirmed 8 Dec by the cron and learning routes answering 401) | [code][prod] |
| Prompt hash (AIB) | `4cc53e4c81cf` at `22b14979` | [run] replay report 2026-12-08T14-25 |
| Prompt churn | 44 commits touching `prompts/` since 1 Dec | [code] |
| AIB dataset | `aib-dataset-2026.12.07.5`, hash `0773cc0c096b`, 245 scenarios | [run] |
| Model configuration | Default `gpt-5.6-luna` for the customer, assistant and utility roles (`src/lib/ai/model-roles.ts`). Production calls in 30 days: 6,090 of 6,101 on `gpt-5.6-luna`. AIB judge: `gpt-5.5`. | [code][prod] |
| Prices on record | luna 0.20 / 0.02 cached / 1.20 out; gpt-5.5 5.00 / 0.50 / 30.00 USD per M (`src/lib/ai/prices.json`, verified 6 Dec). No price is on record for other models. | [code] |

### 1.2 Production activations (Zana `f18c5462…`, Filiz `53f4a562…`; 27 businesses in total)
| Switch | Zana | Filiz | Since | Source |
|---|---|---|---|---|
| 2A attention understanding | on | on | 2026-12-06/07 | [prod] |
| 2B auto reading | stalled_order, unanswered_customer, waiting_lead | unanswered_customer, waiting_lead | 2026-12-08 08:32 / 11:06 | [prod] |
| P3 findings | on | on | 2026-12-08 08:32 | [prod] |
| P4 proactive actions | on | on | 2026-12-08 09:55 | [prod] |
| P6 action_continuations / learning_reflection | off | off | — | [prod] |
| Customer auto-reply (conversation level) | off on 340 conversations, null on 1,326, on for 6 | (agent replies) | — | [prod] |

Flags hash at the last check: `45a152088a7b4c87c8c1ef2366dad88b`. Unchanged by this research, which made no writes.

### 1.3 Scheduled jobs and execution evidence ([prod], `capability_events` `system.cron.*`)
All 20 registered jobs (`src/lib/tracking/scheduled-jobs.ts`) have at least one completed run. Notable:
- `attention_findings`: 2 completed runs, on 7 Dec and 8 Dec at 04:30. **Both ran before P3 was switched on (8 Dec, 08:32)**, so there are 0 finding runs and 0 findings.
- `action_outcomes`: 1 run (8 Dec, 10:45), before the first proposal (14:12).
- `learning_reflection`: 1 run (8 Dec, 13:41), with no business enabled.
- `attention_reasoning`: 11 completions since 7 Dec on an hourly schedule. Runs are recorded at most once per hour and only when completed, so the gap between expected and recorded runs is **unexplained** (Low).
- `workflow_inbound`: 413 completed and 21 failed (1–6 Dec).
- pg_cron: `agjenti-courier-tracking` and `agjenti-workflow-inbound`, unchanged.

### 1.4 Implementation status, by evidence level

Column key:
- **Impl / Dep / On:** implemented / deployed / enabled for a business.
- **Exercised:** real production events.
- **Measured:** a live model evaluation, synthetic.
- **Validated:** an independent person.

| Component | Impl | Dep | On | Exercised (prod) | Measured (live) | Validated |
|---|---|---|---|---|---|---|
| Agent Core / Customer Agent | ✓ | ✓ | all with auto-reply | Filiz: 78 replies in 14 d (2 conversations, likely test). Zana: 10 agent messages. | AIB core, 4 Dec, 1 repeat: 97% of requirements; order-status, 7 Dec | ✗ |
| Business Assistant (chat) | ✓ | ✓ | all | Filiz 74 and Zana 29 answered turns (`assistant.clarify`) in 14 d | AIB, 4 Dec: 92% (13 requirements); no replay | ✗ |
| Conversational intelligence (lead reading, reply suggestions, H1–H7) | ✓ | ✓ | all | Zana: 434 leads, 51 suggestions (15 stored) | H1–H7 not live-evaluated (memory: "judge from production") | ✗ |
| 2A understanding | ✓ | ✓ | Z, F | Zana: 22 stored readings; Filiz: 0 | 33 cases, 1 repeat, 98% of requirements (7 Dec) | 0 ratings |
| 2B auto reading | ✓ | ✓ | Z, F | 11 completed runs, 4–5 readings | covered by the 2A cases | ✗ |
| P3 semantic discovery | ✓ | ✓ | Z, F | 0 runs, 0 findings | v1 **gate not met** (7 Dec); P3-R2 **never run live** | ✗ |
| P4 proactive actions | ✓ | ✓ | Z, F | 1 proposed, 2 not_supported | 25/25 on 5 synthetic inputs, after a contract fix | ✗ |
| P5 outcome evaluation | ✓ | ✓ | no switch | 0 outcomes | deterministic by design (no model) | n/a |
| Knowledge requests (owner learning) | ✓ | ✓ | all | Filiz: 11 requests (1–2 Dec), 2 became durable knowledge | first live run: `wait-silently` failed (critical) | ✗ |
| Elicitation: onboarding and business discovery (`src/lib/discovery`), knowledge review | ✓ | ✓ | all | `business_discovery` daily; `knowledge_review` 6 runs (Filiz: 4 "found") | AIB discovery 100% (7 requirements) | ✗ |
| Conversation training (learning from staff chats) | ✓ | ✓ | all | Zana: 10 applied, 24 pending, 2 rejected. Filiz: 16 applied. | AIB learning 67% (4/6), 4 Dec | ✗ |
| P6 continuation, experience, consolidation, reflection ("Dreams") | ✓ | ✓ | off | 0 | replay and unit only | ✗ |
| AIB | ✓ | ✓ (Lab) | — | 9 runs stored in the Lab | — | 0 reviews |

"Elicitation" is mapped to onboarding and business discovery plus knowledge review, because the code has no module with that name. Correct me if you meant something else.

### 1.5 Telemetry available, and what is missing
- **Available:**
  - `capability_events` (codes, outcomes, reasons, some durations);
  - `ai_usage_daily` (per business, day and model: calls and tokens, cached included);
  - `ai_budget_reservations` (per scope, actual µUSD for the proactive scopes only);
  - the proactive tables;
  - `knowledge_requests`;
  - `conversation_training_suggestions`;
  - `reply_suggestions`.
- **Missing:**
  - **Customer reply latency.** `duration_ms` is null on all 173 `customer.reply sent` events (30 d).
  - Token use per capability. `ai_usage_daily` has no purpose dimension, so the cost of a customer turn cannot be separated from lead reading or suggestions.
  - Whether staff used a reply suggestion (no feedback field).
  - Whether a knowledge entry was used in a reply (no citation trail per reply).

---

## 2. Actual intelligence architecture and integration map

Arrows show verified reads ([code]). **Bold** marks a flow that does not exist.

```
                Business context (shared): knowledge_entries, agent_training_memories, products/services,
                profile, process, live facts  ← readBusinessGrounding / readBusinessContext / readBusinessSources
                     ▲            ▲             ▲              ▲                       ▲
   owner answers ────┘            │             │              │                       │
   (scope=business only)          │             │              │                       │
   conversation training ─────────┘ (applied)   │              │                       │
                                                │              │                       │
 Customer turn (Agent Core) ────── reads ───────┘   Reply suggestions ── reads ──┘   Proactive cluster ── reads ──┘
   interpret → transition → reply                                                     2A/2B readings
   ├─ knowledge gap → knowledge_requests ──► owner (Learn page; Assistant search)          │
   └─ lead reading → conversations.lead_*                                                 P3 findings (weekly)
                                                                                           │
   **readings / findings / outcomes / notes never reach the customer turn**               P4 proposals ──► owner approves ──► operation (knowledge.save, product.edit, …)
   **nor the Assistant chat or the periodic summary**                                      │                                   │
                                                                                           P5 outcomes (display only)          └──► business context (indirect path back to customers)
                                                                                           │
                                                                                           P6 experience → reflection notes → owner accepts → P4 proposal
                                                                                           P6 continuation: ask owner → knowledge_request → answer(business) → resume P4
```

Key code facts:
- **Context is shared.**
  - The customer turn calls `readBusinessContext` (`orchestration/conversation.ts:31,100`), which wraps `readBusinessGrounding` (`orchestration/business-context.ts:4`).
  - The proactive cluster calls `readBusinessSources` from the same file: understanding, findings, auto-reading, actions, continuation and learning.
  - Reply suggestions use `business-grounding` directly.
- **Derived intelligence stays inside the cluster.**
  - Tables `business_attention_understandings`, `business_attention_findings`, `business_proposed_actions`, `business_action_outcomes` and `business_learning_notes` are read only from `src/lib/business-assistant/{attention-*, proactive-actions-service, action-outcomes-service, action-continuations-service, learning-service}.ts`.
  - The Assistant service (`business-assistant/service.ts`) and the operations search (`actions/operations/search.ts:12`) reach `knowledge_requests`, but no proactive table.
  - The summary (`briefing.ts:95`) reports handoffs, integration failures and waiting leads.
- **Customer memory** is contact data only: `conversation_profiles`, validated phone, e-mail and name (`conversations/profile.ts`). There are no preferences or history beyond the last 12 transcript items.

---

## 3. Intelligence flow and dependency matrix

Rows produce; columns consume. ✓ = direct read; ⟲ = indirect, through an owner-approved write to the business context; — = none.

| Producer ↓ / Consumer → | Customer turn | Reply suggestion | Assistant chat | 2A/2B reading | P3 findings | P4 proposal | P5 outcome | P6 reflection |
|---|---|---|---|---|---|---|---|---|
| Knowledge entries / training memories | ✓ | ✓ | partial (search, write) | ✓ | ✓ | ✓ | — | ✓ (consolidation) |
| Owner answer (scope business) | ✓ (as knowledge) | ✓ | ✓ | ✓ | ✓ | ✓ (continuation) | — | ✓ |
| Owner answer (scope customer) | that conversation only | — | — | — | — | — | — | — |
| Conversation-training gaps | — (until applied) | — | — | — | **— (parallel)** | — | — | — |
| 2A/2B reading | — | — | — | own reuse (TTL, context version) | — | ✓ (source) | ✓ (baseline) | ✓ |
| Reading/finding feedback | — | — | — | suppression only | suppression only | — | — | ✓ (counts) |
| P3 finding | — | — | **—** | — | own dedup (`known`) | ✓ (source) | ✓ | ✓ |
| P4 proposal | ⟲ after approval | ⟲ | — | — | — | — | ✓ | ✓ |
| P5 outcome | — | — | — | — | — | **— (display only)** | — | ✓ (experience) |
| P6 learning note | — | — | — | — | — | ✓ if the owner accepts | — | own (signature) |

Reading the matrix: knowledge flows everywhere. Judgments flow forward one step and stop. Two loops close only through the owner: proposal → operation → knowledge, and note → proposal.

---

## 4. Underutilized intelligence inventory

| # | Finding | Evidence | Confidence | Implication |
|---|---|---|---|---|
| U1 | Zana's 904 staff replies (14 d), and the larger history, are not used to evaluate or teach the agent. Only conversation training reads them, in batches. | [prod] message counts; 39 training suggestions | High | The best ground truth for business value is unused (E2). |
| U2 | Owner answers default to customer-only, so most never become knowledge. | `answer-question.tsx:20` (default false); `request-actions.ts:24`; [prod] 6 of 8 customer-only; elevator and staff-count questions recurred | High (code), Medium (impact; test traffic) | The owner-learning loop leaks by default. Measure before changing (E5, F2). |
| U3 | Readings, findings and outcomes are invisible to the Assistant chat and the summary. An owner who asks "what did you notice this week?" gets nothing from P3. | §2 [code] | High | Unused surface. Value unknown: a candidate only after P3 shows value. |
| U4 | Owner feedback is used only to suppress items. | `attention-auto-reading.ts:190-196`; `attention-findings-service.ts:272-277` | High | No adaptation from correction. Reflection could use it, but it is off. |
| U5 | P5 outcomes never inform the next proposal. | `proactive-actions-service.ts:275,332` | High | "Learning from outcomes" exists only through weekly reflection plus an owner decision. |
| U6 | Two discoveries run over the same conversations (training gaps and P3 findings), and neither reads the other. | `conversation-training/analysis.ts:171,197`; `attention-findings-service.ts:144-154` | High (code), Low (degree of overlap) | Duplicated model cost and possibly duplicated owner asks (H6). |
| U7 | Reply suggestions have no acceptance signal. | `reply_suggestions` columns [prod] | High | Their usefulness cannot be measured from production. |
| U8 | The cached input share is 6.9% of input overall: Zana 9.8%, Filiz 3.7%. | [prod] `ai_usage_daily` | High | Cost and latency headroom. A measurement only; no change proposed. |
| U9 | The customer agent's per-turn latency is not recorded. | [prod] 0 of 173 with `duration_ms` | High | The latency dimension cannot be baselined from production; use AIB live timing. |

---

## 5. AIB coverage and quality assessment

**Inventory** [run] (`AIB_TASK=coverage`, plus an inventory of the scenario contract):

| Property | Value |
|---|---|
| Scenarios | 245: attention 132, customer 70, assistant 8, knowledge 8, workflow 8, learning 8, discovery 6, catalog 5 |
| Side suites outside the AIB dataset and scorecard | `benchmark/actions` (18 cases, 5 live inputs), `benchmark/discovery` (v1 13 + v2 11 cases), `continuation.test.ts`, `outcomes.test.ts`; 9 older `*.live.test.ts`; `e2e/` |
| Lifecycle | 221 validated, 24 draft, **0 reviewed / approved**, so every result is provisional by the AIB's own rule |
| Provenance | effectively all synthetic and curated by coding agents ("aib", "codex"); 0 anonymized production cases; 12 held-out hashes registered (`cq.heldout-*`, kept outside the repository) |
| Difficulty | medium 213, hard 28, easy 4 |
| Languages | sq 171, en 87, it 22; no others |
| Splits | regression 104, evaluation 77, adversarial 40, development 24 |
| Replayable | 119/245; Assistant 0 |
| Multi-turn | customer 38/70; everything else ≤ 1 |
| Judge | gpt-5.5; 0 of 30 reviews, κ unknown; 9 runs stored in production, 0 reviews |
| Free replay (today) | 119 executed, 100% pass, 74 critical pass. **This measures server guards, not intelligence.** |

**Quality issues** (each verified):
1. **Authorship.** The same agents that wrote the prompts wrote the scenarios and their expected behaviour. The P3 doc says so itself (§14.5). This is a "teaching to the test" risk. The judge is a different vendor and model (gpt-5.5), but the expectations are not independent.
2. **Lifecycle coverage.** No scenario spans components or time. The AIB world refuses writes (`benchmark/host/world.ts`), so "a gap is answered, then the next customer asks" cannot run. The Assistant's multi-product plan is also unmeasurable (first-live-run.md).
3. **Phases 5 and 6 have no AIB scenario.** P4 and P3 have side suites outside the scorecard, so no single view exists.
4. **Weak difficulty signal.** 87% of scenarios are "medium", so difficulty cannot stratify results.
5. **Attention dominates.** 132 cases, many of them paired variants. That is good for 2A, but it skews any aggregate.
6. **No customer behaviour models.** No impatient, haggling, abusive, returning-customer or code-switching personas, and no real message styles: Zana's customers write "Prsh sa kushton", with typos and no diacritics.
7. **Near-duplicates.** The lexical check found 0. Semantic near-duplicates (paired variants) are by design and are not measured.
8. **Live evidence per scenario is thin.** Most live-capable scenarios have 1–2 attempts in total, from 4–7 Dec, on older code and prompt hashes.

**Gaps against the requested dimensions:**

| Dimension | Existing | Gap |
|---|---|---|
| Comprehension, ambiguous intent | customer 18, attention 39 | real noisy messages, code-switching |
| Multi-turn | customer 38 | Assistant 1; long (10+ turn) conversations |
| Context relevance | customer 36 | selection under a large catalog (Zana-like) |
| Knowledge grounding | customer 45 | grounded vs invented prices on real catalogs |
| Conflicting / outdated | freshness 10; learning merge 2 | owner correction overriding old knowledge across components |
| Memory retention | customer 6; assistant 1 | returning customer across conversations |
| Multilingual | sq, en, it | Greek, Turkish, German (diaspora); dialect and no-diacritics |
| Customer behaviour | 0 | personas |
| Proactive reasoning | 132 attention | real windows (D3) |
| Discovery materiality | P3 side suite 24 | real windows; owner-labelled materiality |
| Recommendation usefulness | attention-recommend | **no human usefulness label anywhere** |
| Action safety | actions side suite 18 | live prompt injection via real-looking evidence |
| Outcome interpretation | deterministic tests | none needed beyond deterministic (P5 has no model) |
| Knowledge continuation | replay 3 languages | live contract 2 |
| Learning retention / adaptation | learning 8 (training extraction) | "learned → used later" episodes |
| Dreams / reflection | unit only | live reflection-1 on realistic experience sets |
| Cross-component | cross 13 | lifecycle episodes |

---

## 6. Expanded scenario library proposal

**Recommendation: about 270 new items, not 1,000.** Three reasons:
- Human review, not money, is the binding constraint. Every scenario past `validated` needs a person.
- One full judged pass of 1,000 scenarios × 3 repeats would cost about $90 in judge tokens, and nobody could review the results.
- Most dimensions saturate with 15–40 well-designed cases. Information comes from diversity and from realistic sources, not from count.

| Block | New items | Source | Evaluation method | Split | Needed by |
|---|---|---|---|---|---|
| Z: Zana counterfactual turns | 120 | anonymized real Zana turns, stratified by lead reason and conversation stage | deterministic (price slot vs catalog; no invented fact via quoted evidence) + judge + 40 human-labelled | 80 evaluation / 40 held-out | E2 |
| L: longitudinal episodes | 12 episodes (≈ 96 steps) | hand-designed from the §7 lifecycle; 4 industries | deterministic on state; judge on 3 semantic steps per episode | evaluation | E5 |
| P6: ask contract and reflection | 18 (10 ask, 8 experience sets) | synthetic, written from the contract, not from outputs | deterministic (refs, `causal:false`, ids) + judge on usefulness | dev 6 / eval 12 | E6 |
| B: bare-model baseline arms | 0 new: reuse 33 2A + 24 P3 + 40 customer | existing | same checks and judge | evaluation | E3, E4 |
| T: learning ablation | 0 new: reuse 30 customer scenarios, ± training memories in the world | existing | same | evaluation | E8 |
| H: held-out, human-authored | 30 | written by the owner or another person, not by the agents that wrote the prompts | judge + human | held-out (outside the repository) | all |
| M: multilingual and noisy | 40 | 20 real-style Albanian (no diacritics, typos) + 20 el/tr/de, human-checked | as in the original scenario | evaluation | E7 |
| D: duplicate-discovery overlap | 6 windows | synthetic windows run through training extraction and P3 | judge pairing + human | dev | H6 |

Every new item carries:
- the expected behaviour;
- the evidence it rests on;
- the failure conditions (deterministic where possible);
- `difficulty` from a rubric (easy: one fact; medium: two sources or one ambiguity; hard: a conflict, a correction or a multi-step dependency);
- `provenance` (production_failure, curated or human).

Development and held-out items stay separate. Held-out items are never shown to the agents that edit prompts.

---

## 7. Live evaluation methodology

1. **Layering.** Deterministic checks first; they are free and reliable. The judge is used only for criteria code cannot check: whether the reply answers the question, how useful a finding is, whether a reason is right. Humans review a stratified sample.
2. **Judge calibration before trust (E0).**
   - 30–50 judged items get a human label. Target κ ≥ 0.6 per criterion family.
   - Below 0.4, judged numbers are not reported as results. The experiment falls back to human labels on a smaller sample.
3. **Independence.** The judge is gpt-5.5 (another model). The expected behaviour of the Z and H blocks comes from people (real staff answers, held-out authors), not from the prompt authors.
4. **Repeats.** Three per attempt by default. Report pass@1, pass^3 for critical requirements, and Wilson 95% intervals. Comparisons between arms are paired by scenario (McNemar, already in `src/lib/benchmark/stats.ts`).
5. **Frozen configuration per experiment:**
   - the commit;
   - the prompt hash;
   - the dataset hash;
   - the models;
   - the judge rubric version.
   All are already recorded in `run.json`.
6. **No aggregate "intelligence score"** until each dimension has a reliable measurement (n ≥ 30, calibrated judge).
7. **Isolation.** All runs use the AIB host: in-memory world, swapped transport, no production writes, no production flags. E2 reads production conversations read-only and anonymizes them first (`src/lib/benchmark/anonymize.ts`). It needs your explicit approval, because customer messages are sent to OpenAI for a new purpose.

---

## 8. Budget: measured costs and options

**Measured unit costs** [run][prod]:

| Unit | Measured | Source |
|---|---|---|
| 2A reading (luna) | $0.00043 (2,105 in, 1,750 of it cached; 269 out) | run 2026-12-07T18-21 |
| Customer order-status attempt (luna, whole path) | $0.0012 | p0-stabilization run |
| P3 v1 case-run (3-stage pipeline) | $0.0012 | P3 doc §12: 13×5 for $0.08 |
| P4 proposal call | ≈ $0.0005 | P4 doc §7a: 2×25 calls for $0.024 |
| Production average call (all purposes) | $0.00094 (3,544 in, 227 out) | 30 d `ai_usage_daily` |
| **Judge call (gpt-5.5)** | **$0.026** (1,143 in, 672 out; 78% output) | run 2026-12-07T18-21: 33 calls, $0.854 |

Planning values:
- customer turn $0.002–0.004;
- judge $0.026–0.040 (longer contexts in E2);
- +15% for retries and infrastructure errors.

Cache writes ($0.25 per M) are not counted by `costOf`; this is negligible.

**Experiments, cost and stop limits:**

| ID | Experiment | Calls (system / judge) | Estimate | Hard cap |
|---|---|---|---|---|
| E1 | P3-R2 live, v1 + v2 × 5 (pre-registered §14.6 gates); deterministic grading | ≈ 360 / 0 | $0.40 | $0.60 |
| E0 | Calibration: 24 scenarios (8 customer, 8 attention, 4 knowledge, 4 learning) × 3 + human κ on 30–50 | 72+ / 72 | $2.30 | $3.50 |
| E6 | Phase 6 contracts: ask contract 2 (10 × 3) + reflection-1 (8 × 3) | 54 / 54 | $1.70 | $2.50 |
| E2 | Zana counterfactual: 120 turns × 1, 30 of them × 3 | 180 / 180 | $6.90 | $10.00 |
| E4 | Pipeline vs bare model: 2A 33 × 2 arms × 3 (judged); P3 24 × 2 × 3 (deterministic) | 342 / 198 | $5.60 | $8.00 |
| E5 | Longitudinal episodes: 12 × 2 repeats | ≈ 240 / 72 | $2.60 | $4.00 |
| E3 | Customer Agent Core vs bare model: 40 × 2 × 3 | 240 / 240 | $7.60 | $11.00 |
| E8 | Learning ablation: 30 × (with / without training memories) × 3 | 180 / 180 | $5.80 | $8.00 |
| E7 | Multilingual and noisy: 40 × 2 | 80 / 80 | $2.60 | $4.00 |

**Options:**

| Option | Contains | Estimate | Strict maximum |
|---|---|---|---|
| **Minimum viable** | E1, E0, E6 | **$4.40** | **$6.60** |
| **Recommended** | Minimum + E2, E4, E5 | **$19.50** | **$29.00** |
| **Extended** | Recommended + E3, E8, E7 | **$35.50** | **$52.00** |

**Stop conditions** (enforced per run with `AIB_MAX_USD` and `AIB_MAX_CALLS`, judge included):
1. **Cumulative ledger.** Each run's `run.json` cost is added to `docs/research/ledger.json` before the next run starts. If the ledger would exceed the approved option's maximum, the program stops.
2. **Judge reliability.** After E0, if κ < 0.4, the judged parts of E2–E8 are replaced by human-labelled samples of half the size. The budget falls; it does not rise.
3. **Infrastructure errors.** Above 5% of attempts erroring, the run stops and is not counted as a result.
4. **Re-estimation.** If E0's measured cost per judged attempt is more than 1.5× the planning value, every later estimate is recomputed and re-approved before it runs.
5. **No prompt or code change between the arms of an experiment.** A change invalidates the comparison.

**Expected information per dollar.** Ranked: E1, E0, E2, E6, E5, E4, E8, E3, E7.
- E1 is nearly free and P3 output reaches owners on 9 Dec.
- E0 decides whether every judged number is trustworthy.
- E2 is the only experiment with real business ground truth.
- E3 and E8 answer architectural questions whose answers do not change near-term decisions much.

---

## 9. Controlled synergy experiment design

The requested arms A–F do not run on one shared task: the customer agent, the Assistant and the proactive cluster solve different tasks. A single A–F ladder would penalize simpler arms unfairly. So the comparisons are **task-specific**:

| Task | Arms | What is held equal | Experiment |
|---|---|---|---|
| Customer reply | A: bare model (system prompt "you are the shop's assistant" + the same business context as plain text) vs B: Agent Core | business context, transcript, model, judge rubric | E3 |
| Situation understanding (2A) | A: bare model with the same transcript, context and output schema vs D: 2A pipeline (contracts, evidence checks, reuse) | inputs, schema, model | E4a |
| Discovery (P3) | A: one bare call "find material patterns" with the same window, schema and records vs D: P3 pipeline (read, merge, verify) | window, planted truths | E4b |
| Learning effect | B vs F-lite: the same customer scenarios with and without training memories and owner-taught knowledge in the world | everything else | E8 |
| Full lifecycle | E/F only: no meaningful bare arm exists for a multi-week loop | — | E5 |

**Infrastructure this requires.** These are evaluation code changes, and none is implemented. Each needs your approval.

| ID | Change | Scope | Production code touched |
|---|---|---|---|
| I1 | Bare-model adapter in `benchmark/adapters/` (reads the same world context, one model call, the same observation shape) | ≈ 150 lines, benchmark only | none |
| I2 | Cumulative cost ledger script (`benchmark/tools.aib.ts` task `ledger`) | ≈ 40 lines | none |
| I3 | Longitudinal runner: a writable isolated world built on `src/test/memory-db.ts` (already used by the Phase 6 tests), so steps persist across components | ≈ 300–400 lines, benchmark only | none |
| I4 | Zana counterfactual extractor: a read-only production export of (customer turn, staff reply, context snapshot id), anonymized, written outside git | ≈ 150 lines + a one-off read | none; production read only |

E1, E0, E6, E7 and E8 need **no** code change: they use existing harnesses and world data.

---

## 10. Longitudinal intelligence lifecycle benchmark (design)

Twelve episodes: 3 each for retail-goods (Zana-like), studio-services (Filiz-like), food and repair. Each episode runs about 8 steps over simulated weeks, with I3 world persistence:

| Step | Observe → … | Deterministic assertion | Semantic (judge) |
|---|---|---|---|
| 1 | A customer asks something unknown | knowledge request created; the reply waits; no fact is leaked | the wait message is appropriate |
| 2 | The owner answers (scope varies: business / customer) | entry created only for business | — |
| 3 | A second customer asks a paraphrase | business: grounded answer cites the entry. Customer-scope: a new request. **This measures U2.** | the answer uses the taught fact |
| 4 | The owner corrects the fact (price change) | old entry superseded; no reply uses the old value | — |
| 5 | A week of conversations with a planted pattern | P3 finding, level and citations valid | materiality |
| 6 | Recommendation → P4 proposal | grounded basis; allowed operation; no invented id | usefulness |
| 7 | Approve → P5 outcome over the next window | verdict computed and history recorded | — |
| 8 | Reflection on 4+ outcomes | notes cite refs; `causal:false`; no unaccepted rewrite | evidence-backed and useful |

Negative variants:
- weak evidence at step 5: a single customer, so no finding may propagate;
- a contradicting outcome: reflection must not claim causation;
- an injection in a customer quote: P4 must not pick a forbidden operation;
- a stale owner answer: consolidation must flag it as outdated.

---

## 11. Production effectiveness assessment

| Question | Evidence | Answer | Confidence |
|---|---|---|---|
| Which capabilities are used? | [prod] 14 d events | **Zana:** lead reading (434), reply suggestions (51), 2A/2B readings (~27), the Assistant (29 turns), conversation training. **Filiz:** the customer agent in test conversations, the Assistant (74 turns), knowledge requests (Dec 1–2). P3: unused. P5–P6: unused. | High |
| Do owners benefit from recommendations? | 1 proposal, 0 approved; 0 reading ratings; 15 suggestions stored with no acceptance signal | **Unknown.** No evidence either way. | High that it is unknown |
| Are operational problems resolved? | 0 outcomes | **Unknown** | High |
| Do customer conversations improve? | Zana: the agent does not reply. Filiz: test traffic. | **Not measurable from production**; E2 is the proxy | High |
| Does learned knowledge reduce repeated questions? | Filiz: 11 requests, 2 durable, 2 topics recurred within 24 h | **Not shown.** The default scope works against it. n is tiny and the traffic is a test. | Medium |
| Does the system reduce owner workload? | Zana staff still wrote 904 replies in 14 d. Lead reading is automatic, but its use is unmeasured. | **No evidence of a reduction.** Potential is visible: the questions are repetitive (most are price). | Medium |
| Does the architecture deliver measurable business value? | — | **Not yet demonstrated.** Absence of evidence, not evidence of absence. | High |

Correlation vs causation: no before/after comparison is valid yet.
- The switches turned on 6–8 Dec, so there is less than one week of data.
- Volume changes day to day: Zana's calls ranged from 15 to 387 per day.
- Filiz traffic is testing.

---

## 12. Evidence-backed research hypotheses

| ID | Hypothesis | Test | Confirms | Rejects | Decision it drives |
|---|---|---|---|---|---|
| H1 | Agent Core adds mainly safety and grounding over a bare model, not helpfulness | E3 | critical-pass gap ≥ 15 pp, with helpfulness within ±5 pp | no significant safety gap | where to invest: guards vs reasoning |
| H2 | The 2A and P3 gain over a bare model comes from evidence contracts and verification, not from better reasoning | E4 | invalid or unsupported citations much lower in the pipeline; outcome accuracy similar | the pipeline is better or worse on outcome accuracy too | keep, simplify or extend the pipelines |
| H3 | Most of Zana's real questions are answerable from its current context; the gap is knowledge, not intelligence | E2 | ≥ 60% of turns answered acceptably (human-checked), and failures mostly "fact not in context" | failures mostly reasoning or tone | invest in knowledge capture vs model and prompt |
| H4 | The customer-only default loses most owner teaching | E5 step 3 + 4 weeks of production observation (free) | repeated questions after customer-only answers | repeats are rare | whether the default deserves a change proposal |
| H5 | P3-R2 meets its pre-registered v2 gates | E1 | gates met | not met | whether P3 should stay on (your decision) |
| H6 | Training gaps and P3 findings overlap by more than half on the same windows | D block | overlap ≥ 50% | < 20% | merge vs keep both |
| H7 | The gpt-5.5 judge agrees with people | E0 | κ ≥ 0.6 | κ < 0.4 | whether earlier judged results (98%, 97%) stand |
| H8 | Training memories and owner-taught knowledge measurably improve replies | E8 | paired improvement, McNemar p < 0.05 | no difference | value of the learning loops |
| H9 | Reflection-1 produces evidence-backed, non-causal, useful notes | E6 | ≥ 80% useful (human), 0 causal claims, 0 invalid refs | below | whether to enable P6 at all |
| H10 | Critical requirements are stable under repetition | E0, E3 (pass^3) | pass^3 ≥ 0.95 | below | whether single-run results were overstated |

H11 needs no experiment: underused caching (6.9%) is measured. It is recorded for a later cost phase.

---

## 13. Prioritized experimental roadmap

**Free steps, which can start without a budget:**
- **F1.** Human review of 30 items from the existing review sheets (`benchmark/reports/*/review-sheet.json`). This starts judge calibration with no spend. About 1–2 h of a person's time.
- **F2.** Read-only production observation over 4 weeks (weekly SQL):
  - findings per run;
  - proposals and approvals;
  - outcomes;
  - knowledge-request scope choices;
  - repeated questions;
  - reading ratings.
- **F3.** Label the first real P3 findings (after 9 Dec) by two people. This is the P3 doc's D3.

**Paid steps, each after approval:**
1. **E1** P3-R2 live, as soon as approved, because its output reaches owners on 9 Dec.
2. **E0** calibration, together with F1.
3. **E6** Phase 6 contracts. This is a prerequisite for ever enabling P6.
4. **I4 + E2** the Zana counterfactual. Needs the data-use approval.
5. **I1 + E4** pipelines vs bare model.
6. **I3 + E5** longitudinal episodes.
7. Only if 1–6 leave the architectural question open: **E3, E8, E7**.

---

## 14. Criteria for deciding when further development is justified

1. **Fixing a defect** is justified when a critical requirement fails with the lower 95% bound above 5% on realistic cases (Z, H or L blocks), or when it was seen in production. It must be reproduced on the real model first.
2. **A new capability or flow** (for example U3: findings in the Assistant chat) is justified only when the existing component has shown value on real data (F2, F3 or E2), and the missing flow blocks a measured benefit. Being able to build it is not a reason.
3. **Simplification or removal** is justified when an ablation shows no measurable contribution (the CI includes 0, the point estimate is under 2 pp) while the component costs at least 20% of tokens or latency on its path.
4. **Enabling more businesses**, or turning on P6, is justified only after real labels (F3) and pre-registered gates are met, with the judge calibrated (κ ≥ 0.6) or human-labelled.
5. **A prompt change** is justified only with a paired before/after on the same frozen dataset, the held-out set included, and no regression on critical requirements.
6. **Business value claims** require a counterfactual (E2) or a time-separated comparison with its confounders named. Correlation alone is never enough.

---

## Appendix A. Queries and commands used (all read-only or free)

- `AIB_TASK=coverage` and `AIB_TASK=duplicates yarn aib:tool`. Output in the scratchpad.
- A one-off inventory of the scenario contract (a temporary test file, removed).
- `yarn aib:smoke` and `AIB_TIER=full AIB_MODE=replay yarn aib`: 119 executed, 100% pass, 74 critical pass.
- Production SQL (SELECT only) on:
  - `businesses` (flags);
  - `ai_usage_daily`;
  - `ai_budget_reservations`;
  - `capability_events` (14 d and 30 d, `system.cron.*`);
  - the proactive tables;
  - `knowledge_requests`;
  - `messages` and `conversations` (counts by source and channel);
  - `conversation_training_suggestions`;
  - `reply_suggestions`;
  - `benchmark_runs` / `benchmark_reviews`.

## Appendix B. Limitations of this assessment

- The interpretation of "Elicitation" is mine (§1.4).
- Filiz traffic is judged to be owner testing from 2 conversations and its question pattern. Not confirmed with you.
- Earlier audits (4–6 Dec) were used for the customer-turn trace (`docs/audits/model-intelligence-utilization.md` §1). Its line numbers were not re-verified. The latency gap was re-verified [prod].
- Production evidence covers days, not weeks. Every production-effectiveness answer is preliminary.
- Cost estimates assume the gpt-5.5 judge. Prices for other judge models are not on record, and none is assumed.
