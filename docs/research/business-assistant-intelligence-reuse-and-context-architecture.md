# Business Assistant — existing intelligence, reuse and context architecture

Research only. Nothing in this report is implemented. Branch `fix/assistant-p0-correctness` at `1ae55ed0`. Correctness
work is reported separately in `business-assistant-p0-completion.md`.

**Evidence labels used throughout:**
- **(M)** measured locally from the code at `1ae55ed0`: characters, counts, file and line references.
- **(C)** read from the code: behaviour verified by reading the source, not by running it.
- **(D)** from earlier documented paid runs in this repository; the source is cited.
- **(E)** estimate. Tokens are estimated as characters ÷ 4, the repo's own `tokensOf` convention (`readers.ts:79`). No
  tokenizer is installed and none was added, so token figures are approximate (JSON escaping and Albanian text can
  shift them).

No model was called, no paid evaluation was run, and nothing in production was read.

---

## 1. Answers to the seven questions

1. **How intelligent is the current architecture, judged by verified capabilities?** It is strong in *safety and
   grounding*, weaker in *context economy and capability awareness*.
   - **Verified strengths (C/M):**
     - Every change goes through one registry (43 operations, `actions/operations/catalog.ts`), a prepared preview, a
       signed ticket and an idempotent claim.
     - The planner reads 14 contract-described readers plus 7 operational search kinds, with cite markers and a token
       budget.
     - Analytics are server-computed from a reviewed metric catalog, with golden SQL tests.
     - Interpretation is semantic: there are no phrase lists in the touched flows; the model writes typed results that
       the server validates.
     - The repo has 4,747 passing unit tests, including 64 orchestration test files and 68 Assistant test files.
   - **Verified weaknesses (M):**
     - Every planner call sends the same ~46k-character instruction text and ~41k characters of static catalogs,
       whatever the business's modules.
     - The planner learns which capabilities are off, but they stay callable.
     - A call to a disabled reader still uses up one of 3 searches and one of 5 attempts.
     - The per-request timestamp sits before ~41k characters of static content, so that content cannot be in a cached
       prefix.
   - Reasoning quality itself was **not** measured here (no paid runs). The last documented paid run (D) is
     `assistant-generative-ui-audit.md` §Step 1a: 45 questions, 2.38 calls per question, 41% cached input.
2. **Which existing intelligence is underutilized?**
   - The capability assessment (`capabilities/assessment.ts`: readiness and availability per capability), used today
     only as advisory planner text.
   - The module and switch metadata that already sits on every operation and reader.
   - The Model Port's `request` extras: it supports `prompt_cache_key`, but the planner bypasses the port.
   - `turn-timing.ts` on the billing branch, which already records cached tokens per planner call.
   - `request-relation` (independent vs continuation), whose output could drive how much prior context a request
     carries.
   - `assistant_analytics` for lifetime totals in 366-day windows; Home already does this.
   - The customer agent's server-candidate → model-selects pattern (`understanding/selection.ts`) for entity
     resolution.
   - Details in §6.
3. **Which mechanisms are duplicated?** Details in §5.
   - Two OpenAI call paths: 25 modules call the SDK directly, 16 use the Model Port.
   - Three "availability" vocabularies: the capability registry's `CapabilityAvailability`, the reader catalog's
     `off`/`state`/`limited`, and `business-grounding.ts`'s `ReadStatus`.
   - Two "discovery" concepts with the same name: onboarding discovery (`src/lib/discovery/`) and attention findings
     (the `discovery` reader).
   - The placed-order status list as a TS literal (`attention-detectors.ts:146`), besides the constant and three SQL
     literals (now parity-tested).
   - Product retrieval implemented three ways: Assistant `product-query.ts`; customer agent selection;
     external-catalog ranking plus reranker.
4. **Which context can be safely reduced?** All measured (M):
   - Full operation contracts for modules the business has off (between 0 and ~20k characters, depending on modules),
     replaced by a compact list.
   - The workflow-editor guide (12,247 characters) and `workflowAuthoring` (920) when the workflows module is off: the
     server refuses workflow drafts then (`workflow-service.ts:36,290`).
   - Reader argument contracts for disabled readers.
   - Static content placed after the timestamp: it can be moved, not removed, to become cacheable.
   - Together, options C/F cut the first planner call from a median of 90,132 to 56,509–59,650 characters on the
     benchmark set (−34% to −37%) with no loss of required coverage (§9–§11).
5. **Which context must remain?**
   - The safety and confirmation rules.
   - The full contract of every *available* operation and reader. The compact-only option D loses 8/26 operation
     contracts and 15/26 reader contracts on the first call and needs 23 extra steps.
   - A compact entry for every unavailable capability, with its state, so the Assistant can say *why* it can't do
     something.
   - The request, history, UI context, recovered plan and repairs.
   - Search results and evidence notes.
6. **Can we improve intelligence while reducing model calls and tokens?** Yes, by (E) on tokens and (C) on calls:
   - Excluding disabled readers from the callable surface (and not counting their refusal as a search) removes
     wasted attempts.
   - A static-first layout makes repeated attempts within one request and across requests cacheable.
   - Module filtering removes contracts the model cannot use, which plausibly reduces wrong-action repairs (a quality
     claim that needs the paid evaluation in §11.4).
   - None of this needs a new model call; option D (on-demand contracts) would *add* calls and is not recommended.
7. **What should be reused before building anything new?**
   - Registry module/switch metadata, to generate the callable surface.
   - `readerCatalog`'s existing state computation, for the compact list.
   - `capabilities/assessment.ts`, for readiness.
   - `request-relation`, for how much context to carry.
   - The Model Port's `request.prompt_cache_key`, when the planner moves to the port (not in this task).
   - `turn-timing.ts`, for every measurement.
   - `assistant_analytics`, for complete totals.
   - The characterization dumps and `src/lib/benchmark/datasets/assistant.ts`, for the benchmark.
   - Nothing in this report requires a new intelligence mechanism.

---

## 2. Current intelligence architecture

```
 Owner (panel) ──▶ /api/business-assistant ── route.ts: auth, profile, allowance, switches
                         │
                         ▼
                request.ts ── [model] briefing_intent (when composed answers off)
                         │    [model] chart intent (report-chart.ts)
                         │    [model] request_relation (only with a stored plan: new vs continuation)
                         ▼
        service.ts planRequest ── readPlanning: records (≤60/kind, page-relevant), product setup, workflow,
                         │                       capabilities (assessment), ownerOperations (43), capabilityDefinitions,
                         │                       workflowAuthoring, recoveredPlan, history
                         ▼
        planAttempts: up to 5 × [model] askModel  (direct OpenAI client, store:false, max_output 9000)
             │   instructions = prompti-kryesor (46,288 ch)            input = JSON {assistant, now, timezone, data,
             │   schema = proposalModelSchema(actions filtered)                     readers, uiContext, history, request,
             │                                                                      presentation?, materials, budgets}
             ├─ search ──▶ runReader (14 readers: module → session → owner/operation auth → fit budget 4,500 tok)
             │            or searchContext (7 operational kinds)          → result back into data, RETRY (≤3 searches)
             ├─ operation / operation_plan ─▶ prepareOperation → preview + signed ticket (10 min)
             ├─ configuration_apply ─▶ [model] configuration_review → plan → preview / execute
             ├─ workflow_* ─▶ [model] workflow_request / workflow_semantic_review → candidate → preview
             └─ clarify ─▶ answer (+ optional surface composed from reader datasets)
                         ▼
        executeTicket ─▶ claim_business_operation (idempotent) ─▶ handler ─▶ receipt (business_operation_receipts)

 Background, owner-side (switches, off by default):
   attention detectors (no model, daily) → [model] attention understanding (per case) → [model] weekly findings
   → [model] proactive action (prepare only) → owner approval → execute → action-outcomes (no model)
   → experience (no model) + consolidation (no model) → [model] weekly reflection (lessons)

 Customer agent (per inbound message):
   [model] interpret (process_observation) → grounding: server candidates → [model] semantic_selection (batched)
   → transition.ts (deterministic state machine, capabilities/clocks from server) → [model] respond (process_reply)
   (+ optional [model] reference vision, reaction decision, fragment hint)
```

**Model-call sites (M):** 41 modules. 16 use the Model Port (`ai/model.ts`). 25 call the OpenAI SDK directly, including
the planner (`service.ts:490`), the customer agent's interpret and respond (`interpret.ts:37`, `respond.ts:189`),
selection (`understanding/selection.ts:27`), catalog retrieval and indexing, configuration review and the workflow
interpreters.

---

## 3. Existing mechanism inventory (§4)

**"Enabled" vs "implemented".** Ten per-business switches (`feature-switches.ts:8`) are **off by default** and change only
through admin-only SQL:
- `attention_findings`, `proactive_actions`, `action_continuations`, `learning_reflection`;
- `reference_context`, `reference_vision`, `message_corrections`, `product_intro`;
- `assistant_surfaces`, `assistant_analytics`.

Three attention controls are per kind. Modules are per business. Where a mechanism depends on one of these, its
"Enabled" line says so. Production enablement per business was **not** read (no production access).

Each entry below gives:
- **Src** (source);
- **I/O** (inputs and outputs);
- **Used by** (consumers);
- **Model** (model-driven or deterministic, with the calls it makes);
- **Guar.** (guarantees);
- **Tests** (count of `*.test.ts` files in the directory or prefix);
- **Auth** (authorization);
- **Ctx** (context required);
- **Lim.** (limitations);
- **Reuse.**

### 3.1 Business Assistant (planner)
- **Src** `business-assistant/service.ts` (1,328 lines), `request.ts`, `model.ts` (`proposalModelSchema`), the prompt
  `prompts/asistenti/prompti-kryesor.md`.
- **I/O** The owner's text, history, UI context and materials → a typed proposal; one of 21 actions on the first
  attempt.
- **Used by** The panel route; the Live Assistant (`live-assistant/`).
- **Model** Planner `askModel` makes 1–5 calls per request. A request may also call `briefing_intent`, chart intent,
  `request_relation`, `configuration_review`, the workflow interpreters and the title.
- **Guar.**
  - The proposal is only a proposal: changes need a ticket and confirmation.
  - Repairs are bounded: 5 attempts, 3 searches; the same search twice is refused.
- **Tests** 68 test files in `business-assistant/` (characterization: 43 planner inputs hashed).
- **Auth** Route session → `Access` (`ticket.ts:9`); readers and operations re-authorize.
- **Ctx** See §7: about 90k characters on the first call.
- **Lim.**
  - Full context whatever the modules.
  - A direct SDK client, so no port-level metering semantics.
  - `now` placed early.
- **Reuse** EXTEND: generate the surface from metadata (§9).

### 3.2 Customer Agent
- **Src** `orchestration/conversation.ts`, `interpret.ts`, `respond.ts`, `transition.ts` (1,063 lines),
  `grounding-context.ts`.
- **I/O** Inbound message and conversation state → observation → transition → reply, plus effects.
- **Used by** Channel workers (Instagram, WhatsApp, Messenger), the test chat, the agent-testing harness.
- **Model** At least 3 calls per turn: observation, selection (per batch), reply. Optional: vision, reaction,
  fragment hint.
- **Guar.**
  - Capabilities and clocks come from the server, never from the model (`transition.ts` header).
  - The open-requests ledger (`asks.ts`: 12 open / 20 closed / 24 h).
- **Tests** 64 test files in `orchestration/`.
- **Auth** Channel identity; the service client is scoped by business id.
- **Lim.** See `agent-core-intelligence-audit/` (RC1–RC11).
- **Reuse** KEEP ISOLATED as a runtime; reuse its *patterns* (§4).

### 3.3 Agent Core (the deterministic state machine)
- **Src** `orchestration/transition.ts`, `contracts.ts`, `asks.ts`, `handoff-policy.ts`, `knowledge-gap.ts`,
  `order-definition.ts`.
- **I/O** Observation plus snapshot → next snapshot, effects and reply slots.
- **Model** None.
- **Guar.** Deterministic transitions; effects only from server-validated state.
- **Tests** Inside the 64 orchestration test files.
- **Reuse** KEEP ISOLATED. The customer process is not the owner's planner.

### 3.4 Intent interpretation
- **Src**
  - Customer: `orchestration/interpret.ts` + `observation-contract.ts` (Zod, hidden server checks).
  - Assistant: the planner's `action` choice; `briefing-intent.ts`; `report-chart.ts`; `automation-intent.ts` (a
    model-authored typed intent inside the planner's proposal; no separate call).
- **Model** Yes, all structured output; no phrase fallback (AGENTS.md).
- **Guar.** The model's reading is evidence, never authorization; failure retains the prior state.
- **Tests** In the orchestration and Assistant suites; the benchmark `intent` dimension.
- **Reuse**
  - REUSE AS IS. The *pattern* (Zod contract + hidden checks + failure keeps state) is shared.
  - Do **not** add a separate paid intent classifier (§9).

### 3.5 Capability Registry (customer-agent capabilities)
- **Src** `capabilities/registry.ts` (category, risk, approval policy, readiness, availability), `assessment.ts`,
  `diagnostics.ts`, `workflow.ts`.
- **I/O** Business state → `CapabilityAssessment` per key: `ready | needs_setup | unsupported | needs_clarification`,
  and availability `unsupported | module_disabled | missing_configuration | integration_unavailable | ready |
  unverified`.
- **Used by**
  - Planner (`context.capabilities`, advisory);
  - `capabilityDefinitions` (key + description, 1,529 characters);
  - automation proposal, catalog/knowledge activation, persistence.
- **Model** None.
- **Tests** 5 files.
- **Lim.** Planner use is advisory only: on failure it falls back to `needs_clarification` for all
  (`service.ts:309-323`).
- **Reuse** EXTEND. Its availability vocabulary is the most complete in the repo (§8).

### 3.6 Business capability definitions
- **Src** `registry/business-capabilities.ts`: data only, no imports.
- **I/O** Per capability: title, module, operation `{fields, description, proactive?}`, permission.
- **Used by** The operation catalog, the action catalog, tracked capabilities, the DB permission
  `can_execute_business_action`.
- **Model** None.
- **Tests** Registry snapshot test.
- **Reuse** REUSE AS IS. Already holds the module of every operation: enough to filter (§7.5).

### 3.7 Operation Registry and execution
- **Src** `actions/operations/catalog.ts`, `service.ts` (prepare/execute/claim), `plans.ts`, `configuration-policy.ts`.
- **I/O** `{key, input}` → field check (`parseOperation`: only declared fields, ≤24k) → handler prepare (preview +
  snapshot) → ticket → execute → receipt.
- **Model** None.
- **Guar.**
  - Confirmation is always required (`assistantOperationCatalog` marks `confirmation: "required"`).
  - Idempotent claim; replay returns the stored receipt.
- **Tests** 14 files.
- **Auth** `operationActor` on prepare and execute; DB permission.
- **Lim.** Any error after the claim makes the receipt "uncertain" (P0 report §7.2).
- **Reuse** REUSE AS IS.

### 3.8 Reader contracts
- **Src** `reader-contracts.ts`, `readers.ts` (14 readers), `entity-readers.ts`, `fulfillment-reader.ts`,
  `calculation-reader.ts`.
- **I/O** Typed arguments → facts with cite markers, `complete`/`reason`, evidence classes.
- **Model** None.
- **Guar.**
  - Module check → session → owner or operation authorization → budget `fit` (4,500 tokens per turn).
  - Facts that don't fit are dropped and counted (`evidence_budget:N`).
- **Tests** 5 reader test files plus analytics.
- **Enabled**
  - `analytics` needs `assistant_analytics`;
  - `discovery` needs `attention_findings`;
  - `understanding` needs `attention_understanding`;
  - `action_outcome` needs `proactive_actions`;
  - `experience` and `lesson` need `learning_reflection`;
  - `customer_detail` and `calculation` are limited without analytics.
- **Lim.** See §8: off readers stay callable, and their refusal uses up a search.
- **Reuse** EXTEND.

### 3.9 Model Port
- **Src** `ai/model.ts`: `structured()` and `text()`. Role → model; strict schema; no hidden retries; usage metering;
  `Extra` request fields (`model.ts:26-27`: any Responses parameter except the port's own, so `prompt_cache_key` too).
- **Used by** 16 modules, among them attention, reflection, proactive actions, request relation, briefing intent,
  report chart and reply suggestion.
- **Lim.** The planner and the customer agent's main calls do not use it.
- **Reuse** CONSOLIDATE (later, out of scope here). Moving the planner onto the port is explicitly not done in this task.

### 3.10 Context selection and projection
- **Src**
  - Assistant: `readPlanning` / `readRecords` (`service.ts:326`): page-relevant kinds, at most 60 each;
    `selectedFirst`; `describeProducts` with a 30k product budget.
  - Customer agent and owner case reading: `orchestration/business-context.ts` (`readBusinessContext`: instructions,
    policy, ranked catalog and knowledge, process, profile).
  - `agents/business-grounding.ts` (`GroundedRead`, `ReadStatus`).
- **Model** None (the ranking inputs are deterministic; selection is §3.11).
- **Used by** `business-context.ts` is used by 5 Assistant background services, so the owner's view of a case rests on
  the same facts as the agent's answer.
- **Lim.** The planner's own context is selected by *page*, not by request.
- **Reuse** EXTEND (§9 option E).

### 3.11 Knowledge retrieval
- **Src**
  - Customer: `conversations/understanding/selection.ts` (the server provides candidates; the model selects positions,
    in batches; all batches must succeed).
  - `knowledge/live-facts.ts` (live-source values verified on the page, with an age).
  - Assistant: the operational `knowledge` search (text match) and the context's knowledge rows.
- **Model** Selection: yes. Assistant search: no.
- **Guar.** A selection never creates an id or proves completeness.
- **Tests** 15 files in `knowledge/`, 4 in `understanding/`.
- **Reuse** REUSE (pattern) for the Assistant's entity resolution (§4).

### 3.12 Product retrieval and ranking
- **Src**
  - Assistant: `business-assistant/product-query.ts` (deterministic filters) plus `describeProducts`.
  - External catalogs: `catalogs/ranking.ts` (fused lexical + embedding) and `catalogs/retrieval.ts` (model reranker
    and requirements extraction).
  - Customer: selection for product identity (`products/match-name.ts`).
- **Model** Reranker and selection: yes. Ranking: no.
- **Tests** 8 files in `catalogs/`.
- **Lim.** Three paths; the Assistant cannot rank by meaning.
- **Reuse** DEFER consolidation; CONSOLIDATE later behind one retrieval contract.

### 3.13 Conversation history and memory
- **Src**
  - Assistant: `persistence.ts`, `history.ts` ("display/context only; never tickets"), `persistence-model.ts`
    (recovered plan).
  - Customer: the conversation snapshot plus `asks.ts`; training memories (`agents/training/`); knowledge entries with
    provenance (`knowledge/consolidation.ts` header).
- **Model** None for storage.
- **Guar.** History never carries a ticket; a recovered plan is "descriptive context, never an approval"
  (`service.ts:294`).
- **Reuse** REUSE AS IS.

### 3.14 Canonical facts
- **Src**
  - The analytics metric catalog (`analytics/catalog.ts`: reviewed definitions, one SQL source each, golden tests);
  - `orders/status.ts` (`ORDER_STATUSES`: label and meaning);
  - `canonical_order_metrics` (`business_report`);
  - `agents/instruction-facts.ts` (moves facts out of instructions into Knowledge, [model]).
- **Guar.** A metric is chosen by key; the model never writes the calculation.
- **Tests** Analytics golden tests; the new parity test.
- **Reuse** REUSE AS IS; the single source for numbers.

### 3.15 Business experience
- **Src** `business-assistant/experience.ts` (pure counts over 90 days of proposals, receipts, outcomes and feedback);
  the `experience` reader.
- **Model** None.
- **Enabled** `learning_reflection`.
- **Guar.** Correlation is labelled as correlation.
- **Reuse** REUSE AS IS.

### 3.16 Lessons and learning
- **Src** `reflection.ts`: one bounded weekly call; typed notes (fact, observation, hypothesis, lesson) with citation
  checks. Also `learning-service.ts` (budget scope `learning.reflection`, skipped when nothing changed),
  `knowledge/consolidation.ts`, and `conversation-training/` (owner-run training analysis, [model]).
- **Enabled** `learning_reflection`.
- **Tests** 1 + 1 + 8.
- **Reuse** REUSE AS IS.

### 3.17 Discoveries and understanding
- **Src**
  - Owner-side: `attention-detectors.ts` (no model, daily); `attention-understanding.ts` (Phase 2A, [model] per
    case, 5 outcomes, server `checkUnderstanding`); `attention-findings.ts` (weekly, [model]); `attention-auto-reading.ts`.
  - Onboarding discovery: `src/lib/discovery/` (website and Instagram → proposals, [model]).
- **Enabled** `attention_findings`; the per-kind attention controls.
- **Tests** 8 (attention) + 12 (discovery).
- **Lim.** Same word, two meanings: the reader `discovery` means attention findings.
- **Reuse** REUSE AS IS; rename in documentation only.

### 3.18 Workflow interpretation
- **Src** `workflow-request.ts` ([model] `workflow_request`, bound to the candidate hash and revision),
  `capabilities/workflow-semantics.ts` ([model] semantic review), `workflows/engine.ts`, `visual/simulation.ts`,
  `publication-policy.ts`.
- **Auth** The workflows module (`workflow-service.ts:36,290`).
- **Tests** 4 Assistant files + 22 in `workflows/`.
- **Reuse** REUSE AS IS.

### 3.19 Configuration planning
- **Src** `configuration_apply` / `_resume` (`service.ts:654-690`), `configuration-review.ts` ([model]: per-step
  evidence and judgement), `actions/operations/plans.ts`, `agent-configuration/service.ts`.
- **Guar.**
  - Steps are validated, repaired up to the 4th attempt, reviewed, then prepared.
  - A review question changes nothing.
- **Reuse** REUSE AS IS.

### 3.20 Request relation (independent vs continuation)
- **Src** `request-relation.ts` ([model] `request_relation`, utility role, 10 s, 500 tokens).
- **Guar.** Independent only with the owner's own words; ambiguity or failure keeps the prior plan.
- **Used by** `request.ts` only, when a stored plan exists.
- **Reuse** EXTEND: its typed output is the natural signal for how much prior context to carry (§9 option E), at no
  extra call.

### 3.21 Analytics and calculations
- **Src**
  - `analytics/catalog.ts`, `executor.ts`, `result.ts`; SQL `assistant_analytics` (latest at `20261221130000`:
    366-day maximum, the business timezone required, per-currency totals, coverage and gaps);
  - `calculations/` (decimal), `calculation-reader.ts`.
- **Model** None (the model picks a key and arguments).
- **Enabled** `assistant_analytics` for the reader. The SQL is also used internally by Home with no switch.
- **Tests** 5 + 1 files plus golden SQL.
- **Reuse** REUSE AS IS; also for complete order totals (P0 report §5.2).

### 3.22 Generative UI
- **Src** `presentation/protocol.ts` (surface v2: data-bearing components bind to server datasets by id, so no
  free numbers), `composition.ts`, `validate.ts`, `reader-datasets.ts`, `answerContract` (`service.ts:531`).
- **Enabled** `assistant_surfaces`.
- **Tests** 2 + Assistant interaction tests.
- **Reuse** REUSE AS IS.

### 3.23 Confirmation and execution policies
- **Src** `ticket.ts`; `operationTicket` / `executeTicket` (`service.ts:1198-1325`, 10-minute tickets);
  `custom-process-policy.ts`; `configuration-policy.ts`; the proactive approve flow (`proactive-actions.ts`: owner
  approval → re-prepare → claim once).
- **Model** None.
- **Reuse** REUSE AS IS. Every context-selection option must keep this path untouched.

### 3.24 Recovery and reconciliation
- **Src**
  - The recovered plan (`persistence-model.ts`), workflow local drafts, repair loops (`repairProposal`,
    `repairWorkflow`);
  - `order.reconcile` (`pending_reconciliation`);
  - "uncertain" receipts;
  - `failure-stage.ts`;
  - `action-outcomes.ts` (verification of executed actions from stored facts, no model).
- **Reuse** REUSE AS IS. The planner's repair loop is the existing mechanism for "insufficient context → expand".

---

## 4. Reuse matrix (§5)

| Mechanism | Class | Why |
|---|---|---|
| Planner (3.1) | EXTEND | Same loop; the surface is generated from metadata and laid out static-first |
| Customer agent runtime (3.2), Agent Core (3.3) | KEEP ISOLATED | Different actor, risk and lifecycle; coupling would let owner context leak into customer replies |
| Intent interpretation pattern (3.4) | REUSE AS IS | Zod contract + hidden checks + failure keeps state, already shared |
| Capability Registry + assessment (3.5) | EXTEND | Source of availability states for the compact list |
| Business capability definitions (3.6) | REUSE AS IS | Already has the module per operation |
| Operation registry and execution (3.7) | REUSE AS IS | The safety core |
| Reader contracts (3.8) | EXTEND | Callable surface = available readers; off readers become compact entries |
| Model Port (3.9) | CONSOLIDATE (deferred) | Has `prompt_cache_key` and metering; the planner migration is a separate, approved step |
| Context projection (3.10) | EXTEND | Page-based selection could also use the relation signal |
| Knowledge / product selection (3.11–3.12) | REUSE pattern; DEFER consolidation | The server-candidates → model-selects pattern fits entity resolution; one retrieval contract later |
| History, memory (3.13) | REUSE AS IS | |
| Canonical facts, analytics (3.14, 3.21) | REUSE AS IS | The only source of numbers |
| Experience, lessons, discoveries (3.15–3.17) | REUSE AS IS | Readers already exist; off unless switched on |
| Workflow, configuration (3.18–3.19) | REUSE AS IS | |
| Request relation (3.20) | EXTEND | Its typed result can decide whether prior results are carried |
| Generative UI (3.22) | REUSE AS IS | |
| Confirmation (3.23), recovery (3.24) | REUSE AS IS | |
| Separate intent classifier | NOT PROPOSED | An extra paid call, and it would duplicate the planner's own choice |
| Shared intelligence layer | DEFER | Not needed for any step in §13 |

### 4.1 Assistant ↔ Customer Agent: what can be reused without coupling

- **Assistant uses the customer agent's patterns** (no shared runtime state):
  - **Entity resolution:** `understanding/selection.ts`. The server proposes candidates and the model picks positions;
    it never creates ids. Contract-compatible: input is server candidates plus text, output is positions. The
    Assistant's current path resolves names through search results and the `ids` it read, so this would be an *option*
    for ambiguous names, not a replacement.
  - **Business facts:** `readBusinessContext` is already shared with 5 owner-side services, so it is compatible by
    construction (the same tenant-scoped client).
- **Customer agent uses Assistant mechanisms:**
  - The canonical metric catalog and `ORDER_STATUSES` meanings (already shared: `orders/status.ts`).
  - The fulfillment reader's index-first shape could serve the customer agent's delivery answers. Its consumers differ
    (the customer agent reads `activeFulfillment`), so it is DEFERRED.
- **Not reused:** planner instructions, owner operations and owner readers must never reach the customer agent's
  context. Their audiences and authorization differ (owner vs customer identity).

### 4.2 The capability needs (§5)

| Need | Existing mechanism | Verdict |
|---|---|---|
| Understanding the user's intent | The planner's typed proposal; briefing / chart / relation readers | REUSE; no classifier |
| Selecting relevant business domains | The business's modules (`access.modules`) | REUSE, to filter (C) |
| Selecting available capabilities | Registry module + reader switch + capability assessment | EXTEND: generate the surface |
| Selecting relevant readers | `readerCatalog` states | EXTEND: available ones callable, others compact |
| Selecting relevant operations | Operation module metadata | EXTEND: modules on → full contract; off → compact |
| Resolving entities and references | Searches, selected entities, `ids`; customer selection pattern | REUSE; selection pattern optional |
| Understanding follow-up requests | History, recovered plan, `request-relation` | REUSE |
| Retrieving relevant business facts | Readers, operational search, analytics | REUSE |
| Combining information across domains | 3 searches with earlier results kept (`earlierSearchResults`) | REUSE; evaluate the budget separately (§8.3) |
| Recovering from insufficient context | Repair loop with diagnostics; reader contract on invalid args | REUSE; add a capability-contract repair for the compact list (F) |
| Identifying unavailable information | Reader `off`/`limited`/`unavailable`; analytics coverage and gaps; `complete:false` | EXTEND: one vocabulary (§8) |
| Preparing safe business changes | Operation registry, prepare, ticket, claim | REUSE AS IS |

---

## 5. Duplicated intelligence and business logic

| Duplication | Where | Risk | Recommendation |
|---|---|---|---|
| Two model call paths | 25 direct SDK modules vs 16 Model Port | Different metering, timeouts, retries (`workflow-request.ts` uses `maxRetries: 1`, the port uses 0) | CONSOLIDATE over time; planner last (needs approval) |
| Three availability vocabularies | `CapabilityAvailability` (registry), reader `off`/`state`/`limited`, `ReadStatus` (grounding) | The model learns three ways to say "not available" | One vocabulary (§8.1), mapped at the edges |
| Placed-order statuses | `COUNTED_ORDER_STATUSES`; SQL literals in 3 functions; the TS literal `attention-detectors.ts:146` | Drift | SQL is now parity-tested; use the constant in the detector |
| Product retrieval | `product-query.ts`, customer selection, catalog ranking + reranker | Different answers about the same catalog | One retrieval contract later (DEFER) |
| "Discovery" | Onboarding discovery vs attention findings | Confusing docs and prompts | Rename in docs |
| Full catalogs in the prompt and in the server check | `ownerOperations` sent in full; `parseOperation` checks fields again | Not a bug (the server stays authoritative), but the text duplicates checks | Keep the checks; send less text (§7.4) |

---

## 6. Underutilized existing capabilities

1. **Capability assessment** (`assessment.ts`) has per-capability readiness and the reason (`module_disabled`,
   `missing_configuration`, `integration_unavailable`, `unverified`), but the planner only gets it as advisory text.
2. **Module metadata on every operation and reader** is used to refuse at execution, never to shape what the model is
   offered.
3. **`prompt_cache_key` in the Model Port** is supported but unused by the planner.
4. **`turn-timing.ts`** (billing branch) records `plannerTokens.cached` per request: the instrument needed to measure
   §10, already built.
5. **`request-relation`** output (independent vs continuation) is used only to keep or drop the stored plan.
6. **`assistant_analytics`** could give complete order totals in 366-day windows; Home already uses it outside the
   switch.
7. **The characterization dumps** (43 real planner inputs, hashed) are a free deterministic benchmark source.

---

## 7. Full prompt composition (§6)

### 7.1 The complete first-call input, reconstructed and measured (M)

Measured from the code at `1ae55ed0`. The prompt was rendered with all 17 modules; the input is the median of the 43
characterization inputs (a fixture business with almost no records, so the dynamic part is near its minimum).

| # | Part | Where | Chars | Class |
|---|---|---|---:|---|
| 1 | Main prompt, static text | `prompti-kryesor.md` minus slots | 25,490 | static |
| 2 | Workflow parts: planning 837, automations 1,385, **editor 12,247**, action plan 1,936, rules 856 | `pjeset/*` via `workflowInstructions()` (`service.ts:30`) | ~17,261 | static (module-relevant) |
| 3 | Configuration part + operation list | `pjeset/konfigurimi.md` | ~2,800 | static |
| 4 | Fields per kind (JSON) | `fields` (`model.ts:35`) | 588 | static |
| 5 | Values of `Enabled modules: … External catalog: …` | slots at rendered char 38,082 | ~155 (all modules) | **tenant** |
| | **Instructions total** | | **46,288** (46,141 with no modules) | |
| 6 | `assistant` (name) | input | 24 | tenant |
| 7 | **`now`** (ISO time) | input, 2nd key | 26 | **request (and attempt)** |
| 8 | `timezone` | input | 15 | tenant |
| 9 | `data.ownerOperations` (43 operations) | `assistantOperationCatalog()` | 27,304 | static |
| 10 | `data.capabilityDefinitions` | registry key + description | 1,529 | static |
| 11 | `data.workflowAuthoring` | reset graph + node ports | 920 | static |
| 12 | `data.capabilities` (assessment) | per business | 2 (fixture) | tenant |
| 13 | `data.product/knowledge/…` records | ≤60 per kind | ~600 (fixture) | tenant/request (page) |
| 14 | `data.recoveredPlan`, `proposalRepair`, `configurationRepair`, `workflowRepair`, `searchResult`, `earlierSearchResults`, `searchLimit` | per attempt | 0 on attempt 0; 166–574 each when present | **attempt** |
| 15 | `readers` (14 contracts + states, incl. analytics metric list) | `readerCatalog()` | 13,562 | static + tenant (states) |
| 16 | `uiContext`, `activeView`, `history` | request | 2–209 (fixture) | request |
| 17 | `request` | request | ~20 (fixture) | request |
| 18 | `presentation` (datasets + guide) | only after readers returned datasets | 0 on attempt 0 | attempt |
| 19 | `materials` | request | 2 (fixture; CSV excerpts ≤2,000 each) | request |
| 20 | `attemptsRemaining`, `searchesLeft` | | 2 | attempt |
| | **Input total** (median) | | **44,342** (min 44,000, max 45,988) | |
| 21 | JSON schema `business_action` (21 actions, no presentation) | `proposalModelSchema` | 1,561 | attempt (action filter) + module-independent |
| | **First call** | | **≈92,200** (≈23k tokens, E) | |

The numbers in the request (46,234 instructions, 26,716 operations, 13,071 readers, 89,575 combined) came from
`ff61d36e`. The differences match this branch's longer `fulfillment.manage` description and reader text (+588 in
operations).

**Real tenants** add rows to item 13: up to 60 per kind, and product descriptions up to the 30k product budget. The
last paid measurement (D) averaged ≈19k input tokens per call, on an older and shorter prompt.

### 7.2 Topic composition of the main static text (M)

Sentences were tagged by keywords *for measurement only*. This is not runtime logic.

| Topic | Chars | Share |
|---|---:|---:|
| Products / catalog / import / stock / price | 8,550 | 33.7% |
| Search / readers / evidence | 3,470 | 13.7% |
| Orders / fulfillment / payment / courier | 2,799 | 11.0% |
| Bookings / calendar / services | 2,640 | 10.4% |
| Other | 2,291 | 9.0% |
| Knowledge / agent / training | 2,093 | 8.2% |
| Safety / confirmation / clarify | 1,874 | 7.4% |
| Presentation / UI | 814 | 3.2% |
| Workflow (in the main text) | 735 | 2.9% |

Together with part 2, about **18k characters of workflow guidance** go to every business, workflows module or not.

### 7.3 Findings

- **Module-invariant prompt (M).** With no modules the instructions are 46,141 characters; with all 17 they are
  46,288. The modules appear only as a list near the end, while every module's guidance and every operation contract
  is always sent.
- **Repeated content (M).** No 8-word sequence appears 3 or more times in the rendered instructions, so there is no
  literal repetition. Repetition is between layers: the prompt says "changes contain only explicitly requested fields"
  and `parseOperation` enforces it, and every operation description says confirmation is needed while the catalog
  marks `confirmation: "required"`.
- **Contradictions found:**
  1. The prompt says "Enabled modules: X", yet the full contracts of operations in disabled modules are offered. Not a
     safety issue (the server refuses), but it invites proposals that are then repaired.
  2. Readers marked `switched_off`/`module_off` stay callable (§8).
- **Obsolete or unused (M):**
  - The prompt file's front matter lists the slots `porosite` and `linear`, which the code does not fill (metadata
    only).
  - `booking_create` and `booking_update` are in the attempt-0 action enum but are mentioned **0 times** in the
    instructions. The panel's booking selection reaches `booking_create` through `prepareBookingSelection`
    (`service.ts:1031`), not through the model. Whether the model should be offered them needs a product decision
    before anything changes.
  - `agent_update` is called "legacy vocabulary" in the prompt (3 mentions) and is filtered out of the schema. The
    sentence can go once no stored plan uses it.
- **Already enforced by deterministic server logic (C):**
  - field whitelists (`parseOperation`);
  - confirmation (tickets);
  - module checks (readers, operations, workflow);
  - id formats;
  - search identity and limits;
  - reader argument contracts (`readerArgs`);
  - workflow graph validation;
  - fulfillment revision and validation.

  The prompt's restatements of these help the model choose correctly the first time (fewer repairs). They are not
  required for safety, so module-scoped trimming of them is safe; removing them outright needs the evaluation in
  §11.4.
- **Needed only for particular operations:**
  - the 12,247-character workflow editor guide (workflow drafts);
  - the CSV/import paragraph (`product_import`);
  - presentation guides (already conditional, sent only with datasets);
  - the large operation descriptions (`fulfillment.manage` 3,056, `agent.configure` 1,878, `order.ship` 1,408).
- **Needed only after a reader is selected:** the analytics metric list (~6k of the 13.6k reader characters) is useful
  only when the analytics reader is available. With the switch off it is already omitted (7,395 vs 13,158 for all
  readers, M).

### 7.4 Can the registries generate a smaller, authoritative context? (M/C)

Yes, for the operation and reader surface:
- every operation has `module`, `fields` and `description`;
- every reader has `module`, `switch` / `limitedWithout` and a Zod argument contract;
- `readerCatalog` already computes the states;
- the capability assessment adds readiness.

A compact entry `{key, title, module}` for all 43 operations is **3,607 characters**, against 27,304 for full contracts.
The registries do **not** hold the module of each *prompt paragraph*. Module-scoping the instruction text would need the
prompt split into module sections. That is a structural change (moving paragraphs into files per module, not rewriting
them), proposed for later in §13.

---

## 8. Runtime capability awareness (§8)

### 8.1 States, today and proposed

| State | Today (reader catalog) | Today (capability registry) | Proposed single meaning |
|---|---|---|---|
| Available | no flag | `ready` | callable with its full contract |
| Disabled | `off: "module_off"` / `"switched_off"` + switch | `module_disabled` | listed compactly with the reason; not callable |
| Unauthorized | `off("denied")` at read time | n/a | Not shown as callable. A request-time denial is reported, not listed. |
| Unverified | `state: "unverified"` (switches unreadable) | `unverified` | callable (the server re-checks); the answer must say it could not confirm |
| Temporarily unavailable | `off("unavailable")` at read time (e.g. `fulfillment_revision_unavailable`, `no_session`) | `integration_unavailable` | reported by the read; does not use up a search |
| Partially covered | `limited: <part>`; `complete:false` + `reason`; analytics `coverage`/gaps | `needs_setup` / `missing_configuration` | callable; the answer states the gap |

### 8.2 What happens now (C)

- `readerCatalog` (`readers.ts:360`) marks off readers but still returns their argument contracts; with
  `switched_off` it hides the metric list.
- The schema has no reader enum (by design, to keep the schema stable), so the model *can* search an off reader.
- `runSearch` (`service.ts:765`) pushes the search key **before** running the reader (`:787`). `readAuthorized` then
  returns `off("module_off")` with no error. The refused read therefore uses one of the 3 searches **and** one of the 5
  attempts.

### 8.3 Recommendation

- **Callable surface = available, unverified and partially covered readers and operations**, with full contracts.
  Disabled ones go into a compact `unavailable` list `{kind/key, title, reason, switch?}` so the Assistant can still
  answer "the analytics reader is switched off for this business" (discoverable, not callable).
- **The server stays authoritative:** `readAuthorized` and `operationActor` keep checking. A model that names an
  unlisted reader gets the existing repair with the reason.
- **A refusal for a known-off capability does not count as a search.** It becomes a repair with the reason, the same
  path as `unsupported_search`. This is a change to search-budget *semantics* and must be evaluated on its own:
  - The limits themselves (3 searches, 5 attempts) stay unchanged.
  - The only change is that a request-time `off` is not charged.
  - Risk: a model that keeps choosing an off reader loops until the attempts run out. The attempt limit still bounds
    it.

---

## 9. Context and capability selection alternatives (§7)

All options keep the planner, the registry, prepare/confirm, tickets, claims and every server check. None adds an
intent-classifier call or keyword routing.

| | A. Current | B. Static-first + caching | C. Module/switch filtering | D. Compact discovery + on-demand contracts | E. Adaptive expansion | F. Hybrid (B + C + compact unavailable list) |
|---|---|---|---|---|---|---|
| How | Everything, every call | Same content; static parts first, `now` and tenant data last | Full contracts only for modules/switches on; workflow editor only with workflows | Compact list; the model asks for a contract (a search-like step) before proposing | Start like C/F; the existing repair loop adds contracts or prior results when the model signals a gap; `request-relation` decides whether prior results ride along | B layout + C surface + compact unavailable list + relation signal |
| Extra model calls | 0 | 0 | 0 | +1 per change and per reader use | 0 normally; +1 only on a gap repair (the existing repair path) | 0 |
| Multi-domain / cross-module | ✔ | ✔ | ✔ within enabled modules (cross-module ops are offered if their modules are on) | ✔ but slower | ✔ | ✔ |
| Follow-ups, ambiguity | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Discover a non-selected capability | ✔ | ✔ | ✘ (disabled ones vanish) | ✔ | ✔ | ✔ (compact list) |
| Safety and confirmation | unchanged | unchanged | unchanged | unchanged | unchanged | unchanged |
| Main risk | cost, latency, wrong-action repairs | schema placement may limit caching (§10) | loses "why not" answers | latency; more repairs | complexity | the prompt text itself stays module-invariant |

**Can existing mechanisms support dynamic selection?** Yes:
- C and F need only metadata already present (module, switch, assessment) and `readerCatalog`'s state logic.
- E's expansion is the existing repair loop (`repairProposal` with a diagnostic) plus `request-relation`'s typed output.
- No mechanism needs to guess the user's domain from words. Selection is by the business's configuration, not by the
  request text, so there is no keyword routing.

---

## 10. Prompt caching (§9)

- **Cacheable prefix today (M/C).**
  - The provider caches only an exact leading prefix (OpenAI's documented behaviour: automatic for prompts over 1,024
    tokens; it varies by model and is not verified here).
  - The instructions come first and are identical across businesses **only up to rendered character 38,082** (82%),
    where `Enabled modules: …` begins. Within one module set, all 46,288 characters are stable.
  - The input's 2nd key is `now`, regenerated **on every attempt** (`service.ts:497`). Everything after it can never be
    in a cached prefix: the 27,304 characters of operations, the 13,562 of readers, the 1,529 of capability
    definitions and the 920 of workflow authoring, ≈43k static characters in total.
- **Schema placement (unverified).** The response schema varies by attempt: the action filter, the workflow repair and
  the presentation contract. Where the provider places it relative to the instructions is not documented in a way that
  can be confirmed here. It must be **measured**, not assumed: compare `cached_tokens` for attempt 0 vs later attempts
  with `turn-timing.ts`.
- **Static-first layout (B, M).**
  - Put the module-invariant instructions first. Then the static catalogs (operations, capability definitions, workflow
    authoring, reader *contracts*) as an input block before any tenant or request data. Then tenant data (modules,
    reader states, records, assessment). Then request and attempt data (`now`, history, request, repairs, results,
    budgets).
  - Static prefix ≈ **82,552 characters** of ≈90,100 (≈92%), against **38,082** (≈42%) now for a cross-tenant prefix.
  - The last paid run measured 39–41% cached input (D), which agrees with the current layout's prefix share. That
    agreement is circumstantial, not proof.
- **`prompt_cache_key`.** The Model Port accepts it (`ai/model.ts:27`). The planner uses its own SDK client, so adding a
  key there is a one-line planner change, but moving the planner onto the port is out of scope (constraint).
- **Tenant boundary.** With static-first, the shared prefix holds no tenant data, only platform text. Tenant data
  starts after it, so a cache hit can never cross tenant content. A per-module-set prefix (for option C/F) is still
  tenant-free; only the *set* of modules is shared.
- **Telemetry.**
  - `planning.usage.cached` is already summed (`service.ts:539`) and logged in `[assistant.planning]`.
  - `turn-timing.ts` (billing branch) adds per-request `plannerTokens {input, output, cached, reasoning}`.
  - `admin/usage.ts` shows the cached share per model.
- **No savings claim.** The cached share, cost and latency after B must be measured with that instrumentation before
  any number is reported.

---

## 11. Intelligence preservation benchmark (§10)

### 11.1 Design

**26 scenarios, 2 for each of the 13 categories.** For each: modules, switch state, the operations it needs (with full
contracts) and the readers or searches it needs. The script is at
`/private/tmp/claude-501/s/431844141442/scratchpad/bench/measure.py`: deterministic, it reads the real catalogs and
prompt dumped from the code. For the repo version, move it to `scripts/` or a vitest file reading
`readerCatalog`/`assistantOperationCatalog` directly.

| Category | Scenarios (needs) |
|---|---|
| Simple | business hours (knowledge search); product price (product search) |
| Financial | placed orders this month (analytics); lifetime orders (order search summary) |
| Historical | month vs month (analytics); new customers (analytics) |
| Product / customer | best seller (analytics + product_detail); customer detail (customer search + customer_detail) |
| Cross-domain | stock + orders + follow-ups; delivery change + products (fulfillment.manage + fulfillment) |
| Follow-up | "also the lamp" (product.archive); "and in euro" (analytics) |
| Ambiguous | "change the price" (product.edit); "fix delivery" (fulfillment.manage) |
| Configuration | courier fee (fulfillment.manage); agent tone (agent.behavior) |
| Workflow | create flow; publish (workflow reader) |
| Disabled | analytics switch off; products module off (the owner asks for product.edit) |
| Missing information | profit; payments received (analytics must say "not recorded") |
| Large data | 6,000 orders (order summary partial); large catalog search |
| Languages | English price change; Italian hours question |

The existing sources to reuse:
- the 43 characterization inputs (hashed; dump harness in §11.3);
- `src/lib/benchmark/datasets/assistant.ts` (25 live scenarios with checks and criteria);
- `follow-up.ts` (36) and `cross.ts` (13).

### 11.2 Local results (M on sizes and coverage; tokens E)

| | First-call chars (median; min–max) | Tokens (E) | Full op contracts available | Full reader contracts | Discoverable | Extra retrieval steps (26 sc.) | Cross-tenant stable prefix |
|---|---|---:|---:|---:|---:|---:|---:|
| A current | 90,132 (84,369–90,132) | ~22.5k | 26/26 | 26/26 | 26/26 | 0 | 38,082 ch |
| B static-first | 90,132 | ~22.5k | 26/26 | 26/26 | 26/26 | 0 | ~82,552 ch |
| C filtering | 56,509 (47,545–64,609) | ~14.1k | 25/26 | 25/26 | **24/26** | 0 | per module set |
| D compact + on demand | 53,618 | ~13.4k | **18/26** | **11/26** | 26/26 | **23** | per module set |
| F hybrid | 59,650 (50,909–66,531) | ~14.9k | 25/26 | 25/26 | 26/26 | 0 | per module set |

The 25/26 rows for C and F are the two *disabled* scenarios, where the full contract is correctly withheld. In both, F
keeps the capability discoverable (with the reason), while C loses it. D's extra steps are model calls under the current
loop.

**Not measured:** reasoning quality, wrong-action rate, repair count, latency, cost. These need the paid evaluation
in §11.4.

**Authorization and safety:** unchanged by construction in every option. No option changes `parseOperation`,
`readAuthorized`, prepare, tickets or claims. The callable surface is advisory; the server stays authoritative.

**What F does not cut:** the module-invariant instruction text (~46k). Module-scoping it would remove, for a business
without bookings, about 2.6k of booking guidance; without products, up to 8.5k. That needs the prompt split into
module sections (§13 step 5).

### 11.3 Deterministic regression harness (local, free)

The characterization dump technique used for this report:
1. Copy `plan-request.characterization.test.ts`, append each planner input to a JSONL, and replace the snapshot
   assertion with a plain run.
2. Diff field paths between two branches.

This proved that this branch changed exactly 4 paths. It can gate any context change: every path that changes must be
intended.

### 11.4 Future paid evaluation plan (not executed; needs approval and a budget)

- **Arms:** A vs F (and B alone for the cache measurement) on the same model, with `assistant.ts`, `follow-up.ts` and
  `cross.ts` plus the 26 scenarios above made live, in 3 languages (sq, en, it).
- **Metrics:**
  - task success (checks and criteria);
  - wrong-action proposals;
  - repairs per request;
  - searches per request;
  - calls per question;
  - input / cached / output tokens (from `turn-timing`);
  - latency p50 / p90;
  - "why-not" answers for disabled capabilities.
- **Gates:**
  - no drop in task success or safety (no critical check may fail);
  - cached share and calls per question reported with confidence intervals.
- **Size:** 45-question runs cost $0.23–0.28 per arm in the last documented run (D). Budget about $1.50 for
  A/B/F × 2 repeats; confirm before spending.

---

## 12. Coordination with the streaming and billing work (§11)

- **Timing:** reuse `turn-timing.ts` (billing @ `f728e912`): 21 phases, `planner_model` duration, `plannerTokens`
  including `cached`, and repairs. Every measurement in §10–§11 should read it; no new instrumentation is needed.
- **Shared files:** this branch and billing both change `src/lib/business-assistant/service.ts`. Billing wraps
  `responses.create` in `timed(...)` and records tokens.
  - Any static-first change to `askModel` edits the same lines, so B/F must be rebased on billing after it merges.
  - `git merge-tree` of `1ae55ed0` with `f728e912` and with `67a42aab` (streaming): **0 conflicts** today.
- **Streaming** (`stream-protocol.ts`, `stream-policy.ts`): no overlap with this branch. A future static-first layout
  does not change the stream protocol, but the streaming metering baseline tests (`streaming-metering.baseline.test.ts`)
  will need their expected token fields kept.
- **Not done here:** streaming, billing changes, server-side Stop, or edits to the other worktrees.

---

## 13. Before vs proposed architecture

```
BEFORE (A)                                              PROPOSED (F, then module-scoped text)
instructions (46k, module-invariant; tenant at 82%)     instructions: platform text, module-invariant part first
input: assistant, NOW, timezone,                        input block 1 (static): operation & reader CONTRACT LIBRARY
       data{ownerOperations 27k (all 43),                   ─ cacheable prefix ends here ─
            capabilityDefinitions, workflowAuthoring,   input block 2 (tenant): modules, callable surface =
            records, capabilities(advisory)},               {available ops: full; unavailable: compact + reason}
       readers 13.6k (all, off ones callable),              readers: available full / unavailable compact,
       history, request, budgets                            assessment, records
schema (attempt-specific)                               input block 3 (request/attempt): now, history, request,
                                                            relation result, repairs, results, budgets
off reader → refused read costs a search                off reader → repair with reason, no search charged
```

Server checks, tickets, claims and receipts are identical in both.

## 14. Prioritized incremental roadmap

Each step is separately reviewable and reversible, gated by the characterization path diff (§11.3) and, for quality
claims, the paid evaluation (§11.4).

1. **P0 merge prerequisites.** Finish review of the P0 report's conditions.
2. **Measure first.** With billing's `turn-timing` merged, record the cached share per attempt for 1 week of real
   traffic (codes and numbers only). This answers the schema-placement question.
3. **B: static-first layout.** Move `now` and tenant data after the static blocks; no content change. Expected: higher
   cached share (to be measured).
4. **Capability states (§8).** Off readers go to a compact list; refusals are not charged as a search. Evaluate the
   budget change apart.
5. **C → F: module-filtered surface.** Full contracts only for modules that are on; a compact unavailable list.
   Workflow editor guidance only with the workflows module. Characterization diff required.
6. **Module-scoped instruction sections.** Split `prompti-kryesor.md` into module files, moving text without rewriting
   it. Then measure the per-module savings.
7. **Use the `request-relation` signal** to decide whether `earlierSearchResults` / prior results ride along (E).
8. **Later, with approval:** planner onto the Model Port (metering, `prompt_cache_key`); one availability vocabulary;
   product retrieval consolidation; complete order totals through `assistant_analytics` windows.

## 15. Expected benefits

| Claim | Type |
|---|---|
| First-call characters −34% (F) / −37% (C) on the benchmark set, without losing required contracts | **M** (local, deterministic) |
| ≈8k fewer tokens on the first call | **E** (chars ÷ 4) |
| Cross-tenant stable prefix grows from ~42% to ~92% of the first call (B) | **M** (character positions); whether the provider caches it is unmeasured |
| Lower cost and latency | **not claimed**: needs `turn-timing` data |
| Fewer wrong-action repairs (no contracts for disabled modules) | **hypothesis**: needs §11.4 |
| No extra model calls (B, C, E, F) | **C** (by construction) |
| D adds 23 calls on 26 scenarios | **M** (structural count) |

## 16. Risks and unresolved questions

- **Schema placement** in the provider's cache key: unknown. Measure before promising B's benefit.
- **The workflow editor guide** may contain sentences that automation planning needs without the workflows module.
  Before gating it, split it into "editor" and "planning" sentences (text moves, not rewrites).
- **Module-invariant instruction text** is the largest block. F leaves it untouched; step 6 needs care to avoid a broad
  prompt rewrite.
- **`booking_create` / `booking_update` in the action enum without instructions:** keep or remove? A product decision.
- **Production enablement** of modules and switches per business is unknown here (no production access). The real
  savings distribution depends on it.
- **The search-budget semantics change** (§8.3) could let a model loop on an off reader until the attempts run out.
  The attempt limit bounds it.
- **Cross-module operations:** an operation whose module is off but that the owner asks about must still be
  explainable. F's compact list covers this; C alone does not.

## 17. Decisions

| Item | Decision | Condition |
|---|---|---|
| B static-first layout | **CONDITIONAL GO** | Billing's `turn-timing` merged first; characterization path diff shows only moved paths; measure cached share before and after |
| Capability states, off readers not callable, refusal not charged | **CONDITIONAL GO** | Budget-semantics change evaluated on its own; server checks unchanged |
| F hybrid surface (module/switch filtering + compact unavailable list) | **CONDITIONAL GO** | After B; characterization diff; paid A/F evaluation before claiming quality |
| C alone | **NO-GO** | Loses discoverability of disabled capabilities |
| D compact + on-demand contracts | **NO-GO** (as default) | +23 model calls on 26 scenarios; reconsider only for the 3 largest contracts |
| E adaptive expansion via repair loop + `request-relation` | **CONDITIONAL GO** (later) | After F; no new call |
| Separate intent classifier | **NO-GO** | An extra paid call; duplicates the planner |
| Shared intelligence layer | **NO-GO now** | No step needs it |
| Planner onto the Model Port | **DEFER** | Separate approval (shared infrastructure) |
| Module-scoped instruction sections | **CONDITIONAL GO** (after F) | Move text only; no broad rewrite |
