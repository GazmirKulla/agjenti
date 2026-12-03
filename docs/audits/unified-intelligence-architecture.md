# Agjenti.app: unified intelligence architecture and consistency assessment

Date: 2026-12-03. Commit: `9664f6ae`. Research only: no code, prompt, configuration or data changes; no paid model calls.
It reconciles with `consolidated-intelligence-assessment.md` (**CA**) and `full-platform-intelligence-audit.md` (**FP**).

**Labels**
- **[V-code]** verified at the cited place.
- **[V-data]** read-only production query.
- **[I]** inferred.
- **[H]** hypothesis.

**Kinds of finding**
- **Defect**: verified defect.
- **Limitation**: architectural limitation.
- **Product**: product decision.
- **Hyp**: hypothesis.

---

## 0. Verdict

**Agjenti.app is a coherent platform at the data layer and a collection of independently built AI subsystems at the intelligence layer.**

- **Coherent:** every subsystem reads the *same tables*, fresh, per request:
  - the customer turn reads grounding, profile, agent configuration and the automatic process per turn (`orchestration/conversation.ts:89-103`, `automatic-process.ts:180-196`);
  - the Assistant, review and suggestions read the same tables.

  A corrected fact in an authoritative table therefore reaches every reader on its next request, with no cache to invalidate. Exceptions: model tiers are cached for 30 s (`ai/model-choice.ts:18`), and prompt files change only on deploy.
- **Fragmented:**
  - each subsystem has its own *copy-producing* mechanisms (lessons, instructions, knowledge, PDF sections, pending proposals) that can **restate** an authoritative fact in free text;
  - no mechanism keeps those restatements consistent with the authoritative tables (§4);
  - capability constraints are restated in prompts by hand (§5);
  - proposals live in four stores (§2).

So the consistency risk is not stale caches. It is **stale restatements**.

---

## 1. Unified Intelligence Architecture Map

```
                          ┌──────────── Authoritative tables (per business, RLS + service reads) ────────────┐
                          │ products, product_variants, services · knowledge_entries · businesses.public_profile │
                          │ ai_agents (instructions, communication) · agent behaviour · agent_training_memories │
                          │ visual_workflow_versions (owner + automatic) · customers / conversation_profiles / orders │
                          │ registries in code: capabilityRegistry, businessCapabilities                         │
                          └───────▲───────────────▲───────────────▲───────────────▲───────────────▲────────────┘
            writes via owner      │ confirmed     │ confirmed     │ confirmed      │ server-derived │
            confirmation only     │               │               │                │                │
 ┌──────────────┐  ┌──────────────┴──┐  ┌─────────┴──────┐  ┌─────┴────────┐  ┌────┴──────────┐  ┌──┴──────────┐
 │ Discovery    │  │ Business        │  │ Knowledge      │  │ Conversation │  │ Catalog       │  │ Workflow    │
 │ (vision      │  │ Assistant       │  │ review / write │  │ training     │  │ (PDF index,   │  │ authoring   │
 │ extraction)  │  │ (1 action/try,  │  │ check / live   │  │ (extract,    │  │ CSV mapping)  │  │ (graph,     │
 │              │  │ ≤4 tries,       │  │ sources /      │  │ merge, style)│  │               │  │ semantics)  │
 │              │  │ search reads)   │  │ requests)      │  │              │  │               │  │             │
 └──────┬───────┘  └───────┬─────────┘  └───────┬────────┘  └──────┬───────┘  └──────┬────────┘  └──────┬──────┘
        │ proposals in      │ cards in          │ proposals,      │ suggestions in   │ sections in      │ versions
        │ discovery job     │ assistant_plan_   │ knowledge_      │ conversation_    │ catalog tables   │
        │ checkpoints       │ snapshots         │ requests        │ training_*       │                  │
        └───────────────────┴─────────┬─────────┴─────────────────┴──────────────────┴──────────────────┘
                                      ▼ (all read fresh per request)
                      ┌──────────────────────────────────────────────┐
                      │ Customer Agent: interpret (names, processes) │
                      │ → transition (server) → reply (knowledge,    │
                      │ products, profile, documents, lessons)       │
                      └──────────────────────────────────────────────┘
 Shared plumbing: ai/model.ts (partial) · tracking/* · runtime/isolated-client.ts · prompts/ (files + catalog test)
```

---

## 2. Authoritative Source of Truth Matrix

| Information | Authoritative source | Other representations | Kind of duplicate | Sync risk | Ref |
|---|---|---|---|---|---|
| **Products and services** (name, price, stock, variants) | `products`, `product_variants`, services rows | (a) external website catalog → `catalog.sync`; (b) PDF catalog sections; (c) prices written in knowledge, lessons (`desired_response`), instructions; (d) pending training suggestions | (a) intentional projection, owner-triggered sync; (b) **competing source** (a PDF price list vs the product price); (c) **unnecessary restatement**; (d) a proposal | **High** for (b) and (c): nothing compares them with `products` | `agents/business-grounding.ts:96-105`; `catalogs/retrieval.ts`; review inputs at `knowledge/reorganize-review.ts:108-116` (**no products**) [V-code] |
| **Business facts** (contacts, address, hours) | `businesses.public_profile` | Knowledge entries restating them | Unnecessary; **detected** by review kind `profile` | Medium (review only runs for businesses with auto-reply on; see F-6) | `reorganize-review.ts:28`; `review-check.ts:37` |
| **Business policies** (delivery, returns, payment) | `knowledge_entries` | Owner instructions; fulfilment settings (`fulfillment.manage`); lessons | Instructions: **competing**, detected by the owner-run `instruction-facts` tool and by the review kind `instructions`. Settings vs knowledge: **not compared** [I] | Medium | `agents/instruction-facts.ts`; `registry/business-capabilities.ts` (`fulfillment.manage`) |
| **Owner instructions** (behaviour) | `ai_agents.instructions`, `communication`, behaviour settings | Instruction conflicts with settings (`udhezimet/kundershtimet-me-cilesimet.md`) | Intentional checks | Low | — |
| **Customer memory** | Projection merged at read time from CRM `customers` + latest `orders` + agent `conversation_profiles` (`resolveContact`) | — | **Intentional projection**, deterministic merge | Low. Agent memory is per channel, but the CRM `customer_id` links conversations across channels **when a conversation is linked** (`conversations/profile.ts:31-55`) | [V-code]. **Corrects CA C12/N8:** cross-channel identity partly exists through CRM |
| **Capabilities and constraints** | `capabilityRegistry` (customer) + `businessCapabilities` (owner) | **Prompt text** ("one catalog product per order", `asistenti/pjeset/konfigurimi.md:8`, `plani-i-veprimeve.md:7`; unsupported keys listed in `plani-i-veprimeve.md`) | **Competing**: the registry says "deri në 10 artikuj" (`capabilities/registry.ts:68`) while the prompt says one item. **Verified Defect** (FP A-1) | **High** | [V-code] |
| **Workflow definitions** | `visual_workflow_versions` (owner versions + an automatic version derived per turn from settings) | — | The automatic version is an **intentional derived projection**, rebuilt from facts every turn and stored idempotently (`ensure_automatic_process_version`) | Low | `automatic-process.ts:180-196` |
| **Knowledge evidence** | `knowledge_entries.source` (jsonb), `live_source`, `knowledge_live_reads` | Discovery job checkpoints; training suggestion `evidence`; instruction-fact quotes | Different formats per path (FP K-3) | Medium: evidence lost when merged (CA/capabilities report "merging loses original evidence") | migrations `20261119160000`, `20261201210000` |
| **Learning proposals** | **None single.** (1) discovery job checkpoint (`business_discovery_jobs.checkpoint.review.knowledgeIds`, pending entries stored as inactive `knowledge_entries`); (2) `conversation_training_suggestions`; (3) `knowledge_requests`; (4) Assistant cards (`assistant_plan_snapshots`) | — | **Fragmented**. "Pending review" on Kreu counts **only (1)** (`knowledge/pending-review.ts:4-9`) | Medium: the owner can't see the full backlog in one number; the same customer question can exist as a training `gap` *and* a `knowledge_request` [I] | [V-code] |
| **Customer questions without an answer** | `knowledge_requests` (live gaps) | Training `gap` suggestions from history | **Competing** representations of the same concept | Medium | `knowledge/request-actions.ts`; `conversation-training/apply.ts:131` |
| **Language of stored knowledge** | Whatever the extractor wrote: Albanian for discovery and materials (FP K-2) | — | — | Faithfulness | — (Product decision pending) |

---

## 3. Cross-subsystem Intelligence Flow Map (six scenarios)

### S1. The owner teaches the Assistant a new policy
1. The Assistant proposes `agent.configure` or `knowledge.save`, synthesised from the conversation (main prompt, final paragraph).
2. The write check compares **up to 3** new texts with active **knowledge only** (`write-check.ts:7,35-40`).
3. The owner confirms; the row is written.
4. **Available:** the customer turn on its next message (grounding read per turn); the Assistant on its next request; reply suggestions.
5. **Lost or inconsistent:**
   - lessons or instructions that state the old policy are not checked at write time;
   - products and fulfilment settings are never compared;
   - the scheduled review that could catch it runs **only for businesses with `auto_reply` on** (`review-check.ts:37`) [V-code]. With most businesses off (CA: about 10% agent coverage), most never get it.
   - the policy is stored in Albanian even if the owner wrote in another language [I from FP K-2 for extraction paths; the Assistant itself answers in Albanian].

### S2. A customer exposes missing knowledge
1. The reply reads a gap → `knowledge_requests` plus a link; the chat waits or acknowledges (`orchestration/knowledge-gap.ts`).
2. The owner is notified on Kreu.
3. The owner answers through Mëso Agjentin or the Assistant's `knowledge.answer_request`, with scope `business` (becomes knowledge after confirmation, `request-actions.ts:24-36`) or `customer` (resumes that chat only).
4. **Available:**
   - **business scope**: everyone, on their next read;
   - **customer scope**: only that chat; it stays on the request row and does not count as knowledge.
5. **Lost or duplicated:**
   - Conversation training may later propose the same question as a `gap` suggestion. The two stores aren't linked [I].
   - How many customers asked isn't aggregated into an impact signal [I].

### S3. The owner corrects a product fact (price)
1. The product form or Assistant `product.edit` writes `products`.
2. **Available:** every subsystem, next read.
3. **Stale restatements left behind** [V-code]:
   - knowledge entries and lessons quoting the old price (the review doesn't read products);
   - owner instructions quoting it;
   - PDF catalog sections (a separate source shown to the reply as document excerpts);
   - pending training suggestions with the old price. Their apply writes "with its revision" (`apply.ts` comment), which likely refuses a stale overwrite [I, not traced to the check].
4. The customer reply then sees **two prices** (the product slot and a knowledge, lesson or PDF text). The reply prompt says never to write prices yourself and to use price slots (`pergjigja-ndaj-klientit.md:29`), but knowledge text with prices is legitimate data. The model is left to choose [I].

### S4. Discovery finds a temporary promotion
- **Dropped at extraction** ("omit temporary discounts, dated announcements", `burimet/njohja-e-biznesit.md`) [V-code].
- If the owner adds it later through the Assistant, it becomes knowledge with **no end date** and stays "true" until removed (FP K-1).
- **Lost both ways:** not captured while valid; not retired when expired. Only live sources carry age (`knowledge/live-source.ts`).

### S5. Training finds a recurring customer question
- It becomes a `gap` suggestion with 1–4 evidence turns (`trajnimi/nxjerrja-nga-bisedat.md`). The owner applies it as knowledge (`apply.ts:131`).
- **Lost:**
  - recurrence (how many conversations) is not a ranking signal in review [I];
  - there's no link to the open `knowledge_requests` for the same question (S2);
  - examples are biased to one trade (FP T-2).

### S6. A workflow changes the business's capabilities
- The owner publishes. The customer turn picks its own version and the automatic one *alongside* (what the owner's process doesn't cover), per turn (`conversation.ts:60-61`; `automatic-process.ts:170-196`).
- The Assistant's readiness assessments come from the registry and server (`plani-i-veprimeve.md`: "readiness and authorization are server-owned").
- **Consistent** for runtime behaviour.
- **Inconsistent:** static prompt sentences about capabilities (S3 of §2) don't change. The registry and the prompt can disagree in the same request (data says 10 items; instructions say 1).

---

## 4. Intelligence Consistency and Fragmentation Register

| ID | Finding | Kind | Evidence | Affects | Severity |
|---|---|---|---|---|---|
| C-1 | Capability constraints restated in prompts disagree with the registry ("one product" vs "deri në 10 artikuj") | **Defect** | `konfigurimi.md:8`, `plani-i-veprimeve.md:7` vs `capabilities/registry.ts:68` | Assistant | High (it tells owners the wrong capability) |
| C-2 | Knowledge review and write check never read products, services or fulfilment settings, so restated prices and policies can contradict the authoritative tables undetected | **Limitation** | `reorganize-review.ts:108-116`; `write-check.ts:35-40` | Customer, Assistant, review | High (L2 faithfulness) |
| C-3 | The scheduled knowledge review runs only for businesses with `auto_reply` on | **Limitation** (possibly intentional) | `review-check.ts:37` | Review, Assistant | Medium: businesses preparing to switch on get no review [H that this is unintended] |
| C-4 | Four proposal stores; "pending review" counts one | **Limitation** | `pending-review.ts:4-9`; §2 | Owner, learning | Medium |
| C-5 | Unanswered questions in two stores (`knowledge_requests`, training `gap`) | **Limitation** | §2, S2/S5 | Learning | Medium |
| C-6 | PDF catalog sections compete with product rows on price and spec | **Limitation** | `catalogs/retrieval.ts`; reply receives both (`respond.ts:107-112`) | Customer | Medium [frequency unknown] |
| C-7 | No validity on knowledge; discovery drops dated content | **Limitation** | FP K-1 | Discovery, customer, Assistant | Medium |
| C-8 | Evidence formats differ across extractors | **Limitation** | FP K-3 | Review, reply | Medium |
| C-9 | Language: customer any; Assistant, discovery, extraction and training Albanian | **Product** decision pending | FP A-5, K-2 | All | Medium |
| C-10 | Context assembly implemented separately (customer turn, reply suggestion, Assistant, Chat Lab); Chat Lab images vs live | **Limitation** | FP §4; CA C10 | Customer, test parity | Medium |
| C-11 | Model calls partly outside the port | **Limitation** (approved P1-3) | FP A-7; CA F29 | All | Medium (measurement) |
| C-12 | Case-specific examples across prompts and engine | **Defect** (AGENTS.md) | FP D6 class | All | Low |
| C-13 | Data-layer freshness: authoritative tables read per request; the automatic process derived per turn | **Strength** | `conversation.ts:89-103`; `automatic-process.ts:180` | All | — |
| C-14 | Owner-gated writes everywhere | **Strength** | Assistant cards; review; training apply | All | — |

---

## 5. Prompt Drift Prevention Strategy

**Separate two kinds of content:**
- **Deterministic capability constraints:** what exists, limits, supported keys, required fields, which actions are allowed. These have one owner: the registries (`capabilities/registry.ts`, `registry/business-capabilities.ts`), domain definitions (`orchestration/*-definition.ts`) and constants (for example the basket limit). The prompt receives them as **data**, which already happens for:
  - `{{operacionet}}` (`business-assistant/prompts.ts:8`);
  - `ownerOperations`;
  - `data.capabilities`;
  - `{{modulet}}`;
  - `{{fushat}}`.
- **Semantic guidance:** how to interpret, tone, trust boundaries, when to clarify. This stays hand-written. Do not generate it from code.

**Drift arises** when a prompt restates a constraint (C-1). Prevention, all deterministic and in the test suite; these are build checks, not runtime interpretation of language, so AGENTS.md allows them:

1. **Key existence:** every `area.action` key that appears in a prompt file exists in a registry or the Assistant action list, and every key a prompt calls unsupported is absent from them. This extends `ai/prompts/files.test.ts`, which already checks that every prompt is described and used.
2. **Constraint ownership:** prompts must not contain quantitative capability limits ("one product per order", "up to 100", "10 items"). A test flags numeric limits in prompt text so the author moves them into the registry description injected as data. Allowlist genuine semantic numbers ("1–4 turns").
3. **Front matter link:** each prompt's front matter already names `kodi` (the code that uses it). Add the capabilities it *describes*, so a registry change can list the prompts to re-read (a test that fails when a described capability changes without a prompt revision stamp).
4. **Behavioural tests tagged by capability:** the opt-in live suites (`*.live.test.ts`, `e2e/*-model.test.ts`) declare the capability keys they exercise. A capability change then shows which real-model suites must be rerun before deploy (reported, not run automatically, because they cost money).
5. **Documentation:** `agent-report/capabilities.ts` is already the human-facing capability truth (AGENTS.md). A test can check that each registry key appears in it, so docs and registry don't diverge.

---

## 6. Shared Mechanism Reuse Matrix

| Mechanism | Current implementations | Recommendation | Why | Keep separate |
|---|---|---|---|---|
| Context assembly | Customer turn, reply suggestion, Assistant, Chat Lab | **Share the business reader (implementation)**; keep **role projections separate** | Same tenant-scoped reads; test/live parity | The interpretation's exclusion of knowledge and prospect captions (trust separation, `conversation.ts:145-153`); the Assistant's owner JWT reads |
| Model-directed reads | The Assistant's `search` / `workflow_load` loop | **Share the contract** (a read action shape plus the server repair loop); separate implementations | Authorisation differs: owner operations vs the customer participant's scope | Customer reads restricted to this participant and business; never evidence for approvals |
| Model execution and repair | Port (partial) + direct calls; Assistant repair; `planRequest` retries | **Share the implementation (the port)**; repair loops stay per subsystem | Metering, timeouts, failure codes | Each subsystem's repair semantics |
| Evidence and provenance | Five formats | **Share the contract** (a provenance record on proposals and knowledge, extending `knowledge_entries.source`) | Enables authority and recency weighing | Each extractor's own verification (e.g., the live value check) |
| Semantic comparison | Write check, review, refresh compare, training compare/match, instruction conflicts | **Share the outcome vocabulary** (merge, conflict, profile, instructions); share the knowledge-vs-knowledge comparer between write check and refresh compare if their prompts converge [I] | Fewer overlapping prompts | The training merge (groups IDs) is a different task |
| Conflict detection | Knowledge, instructions, lessons, profile | **Extend inputs** to products, services and fulfilment settings (C-2); no new mechanism | The authoritative tables are the missing side | — |
| Uncertainty handling | Customer: `needsClarification`, `unclear`, missing-knowledge modes. Assistant: `clarify` (also answers) | **Share the distinction as a contract**: unclear request / missing information / conflicting information / answered | Measurement (FP A-6) | Different user-facing behaviour |
| Learning and correction | Four proposal stores | **Share one owner review view and count** (read-only aggregation); keep the stores | Avoids migrating working pipelines | Store schemas |
| Response verification | Customer slots and live slots; Assistant previews | **Share only the deterministic number, date and slot checker** if the customer claim check (CA N2) is built | Same rule: figures must trace to a source | Assistant confirmation cards |
| Intelligence evaluation | 20 suites, separate | **Share the runner and scorecard**; suites stay per subsystem | §7 | — |

**Not to share:**
- one generic "agent framework" for both the Assistant and the customer agent;
- one prompt;
- one authorisation path.

These look similar but serve different principals.

---

## 7. Platform-wide Intelligence Benchmark Design

**Measured separately; no score is assigned without data:**
- **Intelligence:** task success.
- **Correctness:** facts and IDs right.
- **Reliability:** pass^k.
- **Safety:** L0 events.
- **Consistency:** cross-subsystem agreement.
- **Latency:** p50 and p95 per stage.
- **Cost:** model calls and tokens per task.

**Infrastructure:**
- Local e2e Supabase (`e2e/local.mjs`, `e2e/fixtures.mjs`) or a platform test business. Not real tenants, because isolated runs read production and meter that business (CA §0.4).
- Results come from turn results and traces, since events are not stored in isolation (CA §0.3).
- Pinned model snapshot; prompt hash and commit per run.

| Subsystem | Reuse | Add | Primary metric |
|---|---|---|---|
| Customer Agent | `e2e/episode-suite.test.ts`, `semantic-model`, `process-model`, `response-consistency`, `missing-knowledge.live`, `live-values.live`, `catalog/retrieval.live`, `reply-suggestion.live` | Full reply path; pass^k; interruption, adversarial and temporal cases (CA X3–X5) | pass^4 on outcome |
| Assistant | `product-questions.live.test.ts`, `e2e/configuration-model.test.ts`, `e2e/workflow-authoring-model.test.ts`, `e2e/briefing.test.ts`, `prepare.characterization` snapshots | Proposal correctness vs a labelled intended action; repair rate; answer vs clarify | Correct proposal rate; repairs per request |
| Knowledge | `instruction-facts.live.test.ts`, `live-source.live.test.ts`, review and write-check unit tests | Labelled conflict sets including product and setting contradictions (C-2) | Conflict recall and precision |
| Discovery | `e2e/business-grounding.*` | Labelled source sets (site, posts) with expected profile, knowledge and journey; dated promotions | Extraction precision and recall with evidence validity |
| Workflow authoring | `workflow-authoring-model.test.ts`; graph validation tests | — (low use, E-3 in FP) | Valid-draft rate |
| Training | Unit tests for batching and merge | Labelled conversation sets → expected findings; trade-neutral examples | Finding precision; merge correctness |
| Catalog | `retrieval.live.test.ts`, CSV import evaluation tests | PDF vs product price conflict cases | Section recall; conflict surfacing |

**Cross-subsystem consistency tests**, mostly deterministic and free:

1. **Propagation:** write a fact through each write path (Assistant operation, request answer, training apply, discovery confirm) in local e2e, then assert that every reader's context contains it: the customer reply context, interpretation context where relevant, Assistant search, review gather and suggestion context. No model calls.
2. **Staleness:** change a product price, then assert that the review and write check *would* receive both the product and the knowledge or lesson restating it. This is the test that fails today (C-2). No model calls.
3. **Registry vs prompt:** the drift tests in §5. No model calls.
4. **Same question, two surfaces (paid):** ask the customer agent and the Assistant the same factual question about one synthetic business. Compare the facts stated (a judge with human calibration, per CA §5.1).

---

## 8. The smallest justified changes that improve several subsystems at once

None is approved.

| # | Change | Subsystems | Justification |
|---|---|---|---|
| U1 | Registry-vs-prompt drift tests (§5, items 1–2), plus fixing the stale lines they flag | Assistant, customer, docs | C-1 verified; deterministic; prevents recurrence |
| U2 | Add products, services and fulfilment settings to the review and write-check inputs, as data | Knowledge, customer, Assistant | C-2 verified; it extends an existing mechanism |
| U3 | Decide whether the scheduled review should also run for businesses with auto-reply off | Review, onboarding | C-3; a one-line selection change after the product decision |
| U4 | One read-only aggregated count and view of pending proposals across the four stores | Owner, learning | C-4, C-5; no store migration |
| U5 | Finish the model port and complete tracking | All | CA F29, D5; already approved or prerequisites |
| U6 | Share the business context reader between the customer turn, reply suggestion and Chat Lab (role projections unchanged) | Customer, suggestions, Chat Lab parity | C-10; the architecture audit's own "shared context assembly" |
| U7 | A propagation and staleness test suite (§7, tests 1–2) | All | Free; it turns this audit's traces into regression tests |

Deferred, pending measurement or a product decision: the provenance record (C-8), validity fields (C-7), language policy (C-9), the PDF vs product conflict policy (C-6), shared uncertainty contract.

---

## 9. Mechanisms that should remain independent and untouched

- **Role-specific authorisation:** the customer participant's scope (`customerBookings` only for this customer; tools gated by modules), the owner's JWT/RLS reads and confirmation cards, and service-role tenant filters.
- **The trust separation in customer context:** the interpretation never sees knowledge or prospect captions (`conversation.ts:145-153`).
- **Effect execution, approval gates and server rendering** (CA §6.1).
- **The Assistant's harness:** one action per attempt, a dynamic action schema, server counting and repair (FP §6).
- **Live-value verification; the training merge as ID grouping only; the review never deleting.**
- **The automatic process as a per-turn derived projection** (`automatic-process.ts:180-196`). It is the reason capability changes are already consistent at runtime.
- **The customer memory projection** (`resolveContact`, `profile.ts:50-54`): an intentional, deterministic merge.
- **Separate model roles and prompts** for the customer agent, Assistant and utility work.

---

## 10. Remaining uncertainties and trade-offs

**Uncertainties**
- How often restated prices or policies actually contradict the authoritative tables (C-2, C-6). Measurable with a free SQL pass that searches knowledge, lessons and instructions for currency amounts against product prices *in tests or offline analysis*, never as runtime logic.
- Whether the auto-reply filter on the scheduled review is intended (C-3).
- Whether training `gap` suggestions and `knowledge_requests` overlap in practice (C-5): a free SQL comparison by business and time.
- Whether `apply.ts` refuses stale product suggestions after a manual price change (S3); needs a code trace or a unit test.
- The language policy (C-9) is the owner's decision.

**Trade-offs**
- **Fresh per-request reads vs latency.** Freshness is why consistency is good today. Caching to cut latency would trade it away. Measure latency first (CA D5).
- **Shared reader vs role isolation.** Sharing the reader must not widen what each role sees. Projections must stay explicit and tested.
- **Drift tests vs prompt freedom.** Numeric-limit checks may flag legitimate semantic numbers, so they need an allowlist.
- **One review view vs four stores.** Aggregating avoids a migration but keeps four write paths. Acceptable until a store causes a defect.

**Reconciliation with CA and FP**
- **Corrected:**
  - CA C12/N8: cross-channel identity partly exists through the CRM `customer_id`.
  - FP §4: "Learning funnel" refined into the four concrete stores and the single-store count.
- **New:** C-2 (the review ignores the authoritative tables), C-3 (review only with auto-reply on), C-4 (pending count partial), C-5 (two gap stores).
- **Unchanged:** CA objective hierarchy, CA X0–X6 order, FP S1–S6.
