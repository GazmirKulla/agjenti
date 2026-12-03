# Agjenti.app: full platform intelligence audit

Date: 2026-12-03. Commit: `9664f6ae`. Research only. No code, prompt, configuration or data changes; no paid model calls.
It extends `consolidated-intelligence-assessment.md` (the "consolidated assessment") to the whole platform. Where the two disagree, this document records the revision explicitly (§7).

**Labels**
- **[V-code]** code or prompt at the cited place.
- **[V-data]** read-only production `SELECT` (hashed IDs, no message text).
- **[I]** inferred.
- **[H]** hypothesis.

**Classes**
- **Implemented**: already implemented.
- **Unevaluated**: implemented but insufficiently evaluated.
- **Limitation**: verified limitation.
- **Defect**: verified defect.
- **Premature**: strategically valuable but premature.
- **Not yet**: not justified yet.
- **Not needed.**

---

## 0. New evidence that changes earlier conclusions

| # | Evidence | Source | Consequence |
|---|---|---|---|
| E-1 | No business exceeds the context limits. Active knowledge per business: median 3, max 29 (limit 30). Active products: median 4, max 18 (limit 20). 110 knowledge entries in all, averaging 190 characters | [V-data] | **LLM relevance selection never runs in production today** (`grounding-context.ts:12` returns everything below the limit). So D2 (silently empty knowledge) has **zero exposure today**, F22 (selection with history) is **Not yet**, and H4 is confirmed: the whole knowledge base fits in context |
| E-2 | The Assistant is used more than the customer agent: **893 Assistant messages in 110 conversations** in 30 days, vs 215 agent messages in 27 customer conversations | [V-data] | Assistant intelligence deserves at least equal attention |
| E-3 | Workflow authoring is nearly unused: 4 owner-authored workflow versions in 2 businesses (13 automatic versions in 6); 1 `assistant_workflow_changes` row, last on 2026-10-10 | [V-data] | The workflow-editor prompt (1,704 words) ships with **every** Assistant request (`business-assistant/service.ts:28,31`) |
| E-4 | Two Assistant prompt sections still say the order executor supports "one catalog product per order" | `prompts/asistenti/pjeset/konfigurimi.md:8`, `plani-i-veprimeve.md:7` [V-code] | Contradicts the multi-item basket (up to 10 items, `basket_full` in `pergjigja-ndaj-klientit.md:31`). **Verified defect (prompt drift)** |
| E-5 | Owner learning backlog: conversation-training suggestions are 38 applied, 48 pending, 55 superseded, 4 rejected. There are 35 active lessons in 4 businesses; knowledge requests are 9 answered and 4 dismissed | [V-data] | The learning loop is bottlenecked by **owner review throughput**, not by extraction quality [I] |
| E-6 | The write-time knowledge check found a conflict in 6 of 11 checks in 30 days | [V-data] | Conflicts are common at authoring time: the check earns its place |
| E-7 | The Assistant clarifies far more than it acts: 120 `assistant.clarify` vs single-digit counts per operation | [V-data] | `clarify` is also the answer channel (prompt: "return the answer in message with action clarify"), so the metric mixes answers with clarifications. **Tracking limitation** |

---

## 1. Full Platform Intelligence Capability Matrix

| Dimension | Customer Agent | Business Assistant | Knowledge acquisition and organisation | Discovery / onboarding | Workflow authoring | Conversation training | Catalog (PDF, CSV) |
|---|---|---|---|---|---|---|---|
| Model use | Interpretation, then reply (2+ calls) | Single-action proposal, ≤ 4 attempts with server repair | Extraction, comparison, review, live-value read | Vision extraction, business type, customer journey | Capability semantics, publish mode, graph edits | Extract, merge, style | Indexing, ranking, CSV column mapping |
| Model-directed reads | **None** | **Yes**: `search`, `workflow_load` (≤ 2 searches) | No | No | Via the Assistant | No | No |
| Evidence contract | Substring quote | IDs from context; server re-resolves | Exact quote (materials), passage-verified (live), quote span (instructions) | Exact quote or image reference | Quoted behaviour descriptions | Turn references + model `confidence` | Section text |
| Human gate | Approval waits for effects | Confirmation card for every write | Owner review of proposals | Owner confirms profile and knowledge | Draft, then publish | Owner applies suggestions | Owner confirms the import or index |
| Model port (`ai/model.ts`) | No (`interpret.ts`, `respond.ts`, `selection.ts`) | No (`service.ts:412`) | Partly | Partly [I] | Partly [I] | Partly [I] | Partly [I] |
| Language | Any | **Albanian only** ("Answer in Albanian", main prompt) | **Albanian output** ("Extract … in Albanian", `nxjerrja-nga-materialet.md`) | Albanian output (`njohja-e-biznesit.md`) | Any (`workflow-aftesite.md`) | Albanian output | — |
| Temporal awareness | Live values only | `now` + timezone | Live sources only; discovery **drops** dated content | Drops dated offers | — | Dates on turns | — |
| Stronger model helps without changes? | Reading and reply: yes; reads: blocked | Yes (fewer repairs) [H] | Yes | Yes | Yes | Yes | Yes |
| Status | Implemented; several Limitations (consolidated F21, F23, F24) | Implemented; Defect (E-4); Limitation (§2.2) | Implemented; fragmented (§4) | Implemented; Unevaluated | Implemented; low use | Implemented; Unevaluated (owner backlog) | Implemented; Unevaluated |

---

## 2. Subsystem assessments

### 2.1 Customer Agent
The consolidated assessment covers it, with these revisions from E-1:
- **D2 → latent:** correct the mechanism eventually, but there is no exposure today.
- **F14/F22 → Not yet:** selection does not run.
- **F21 (interpreter sees names only) stays the main context Limitation.**

New point: the Assistant already contains a working pattern of model-directed reads with a server repair loop (§2.2). The customer agent's proposed read loop (N1) should **reuse that pattern**, not invent another (§4).

### 2.2 Business Assistant

**How it works** [V-code, `business-assistant/service.ts:408-456`]
- One model call per attempt, at most 4 attempts.
- Each returns **one** action from a dynamic list. The schema narrows the allowed actions per attempt: no `search` on the last attempt; repair-only actions after a failed workflow or configuration.
- The server validates, repairs (`proposalRepair` with a diagnostic, `service.ts:396-404`), runs searches, and adds results to `data.searchResult` before the next attempt.
- Every write becomes a confirmation card. Counting, ranking and filtering are **always** done by a server query; the prompt forbids the model from counting rows.

This is a sound harness, and it is **the platform's best example of "model-directed reads, server-directed writes"**.

**Context:** business data, UI selection, history, materials, the business's settings, product fields, `ownerOperations`.
- **The prompt is about 5,300 words on every attempt:** the main prompt (2,421) plus `konfigurimi` (378), `workflow-planifikimi` (141), `automatizimet` (194), `workflow-editori` (1,704), `plani-i-veprimeve` (297) and `workflow-rregullat` (146), assembled at `service.ts:28,31` [V-code].
- Output cap: 9,000 tokens.

**Findings**

| ID | Finding | Evidence | Class |
|---|---|---|---|
| A-1 | Stale capability statement: "one catalog product per order", twice | E-4 | **Defect** |
| A-2 | Workflow authoring guidance (about 2,600 words with planning, automation, editor and rules) is sent to every business. The main prompt meanwhile tells businesses without their own process never to propose workflow actions, and the server refuses them | `service.ts:28,31`; main prompt; E-3 | **Limitation**: prompt overload and contradictory guidance. Possible wasted repair attempts [H] |
| A-3 | **Monolithic patch accretion.** The main prompt is one paragraph of about 2,400 words mixing product removal over 10 items, CSV import, channel diagnostics, search operators, naming, formatting, bookings and agent configuration. Rules read as fixes to observed cases ("Never claim a missing ID merely because a prior assistant message gave a different count"; "Never promise automatic archive fallback on product.delete") | `prompti-kryesor.md` | **Limitation** (maintainability; ablation impossible) |
| A-4 | **Stringly-typed nested JSON.** Operations and plans are passed as `changes:[{field, value: JSON.stringify(...)}]`. Strict schemas cannot check the inner JSON, so errors surface as server repairs, which cost attempts | Prompt: `operation_plan`, `operation`, `configuration_apply`; `service.ts:396-404` | **Limitation**. The repair rate is unmeasured [H that typed per-action schemas reduce repairs] |
| A-5 | Albanian only ("You are the Albanian dashboard action agent… Answer in Albanian") | Main prompt | **Limitation** (a product decision, but inconsistent with AGENTS.md "në çdo gjuhë" and with the multilingual customer agent) |
| A-6 | `clarify` doubles as the answer channel, so tracking cannot tell answers from real clarifications | E-7; main prompt ("return the answer in message with action clarify") | **Limitation** (measurement) |
| A-7 | Calls OpenAI directly, not through the model port | `service.ts:412` | **Limitation** (already architecture P1-3) |
| A-8 | Server-side counting, filtering and grouping; the model never counts | Main prompt; `service.ts:123-160` | **Implemented**: keep |
| A-9 | Knowledge, instruction and lesson authoring rules (synthesise from the conversation; never promote assistant suggestions or customer claims) | Main prompt, final paragraph | **Implemented** (good L2 rule) |
| A-10 | No visibility of customer-agent quality. The Assistant can search conversations and unanswered questions, but cannot answer "how is my agent doing?" from outcomes | Search kinds in the main prompt; no outcome data exists (consolidated N5) | **Premature** (depends on N5) |

### 2.3 Knowledge acquisition and organisation
**Paths** [V-code]:
- **materials:** `business-intelligence/normalization.ts`, `nxjerrja-nga-materialet.md`;
- **discovery:** `njohja-e-biznesit.md`;
- **conversation training:** `trajnimi/nxjerrja-nga-bisedat.md`;
- **instruction facts:** `agents/instruction-facts.ts`, `udhezimet/faktet-te-njohurite.md`;
- **live sources:** `knowledge/live-source.ts`;
- **source refresh comparison:** `knowledge/proposal-compare.ts`, `burimet/krahasimi-i-propozimit.md`;
- **Assistant authoring:** main prompt;
- **knowledge-request answers:** `knowledge/request-actions.ts`;
- **review:** `knowledge/reorganize-review.ts`;
- **write check:** `knowledge/write-check.ts`.

**Strengths**
- Every path requires evidence and ends in owner review.
- The live-value path verifies the passage *and* the value on the page (`live-source.ts`, `verifyLiveValue`).
- The review prompt (`rishikimi-i-njohurive.md`) is clear, typed (merge, profile, conflict, instructions) and forbids deletions.

**Findings**

| ID | Finding | Evidence | Class |
|---|---|---|---|
| K-1 | **Dated content is dropped instead of represented.** Discovery is told to "omit temporary discounts, dated announcements, expired offers… do not turn a time-limited promotion into a permanent policy" | `njohja-e-biznesit.md` | **Limitation**: a prompt rule standing in for missing validity fields (consolidated F27). Current offers are lost, not just expired ones |
| K-2 | **Output language forced to Albanian** for extraction from materials and discovery | `nxjerrja-nga-materialet.md` ("Extract structured business data in Albanian"), `njohja-e-biznesit.md` | **Limitation**. A business with Italian or English sources gets translated knowledge; exact-quote evidence no longer matches the stored text. L2 faithfulness risk [I] |
| K-3 | **At least five evidence contracts:** exact quote, image reference, turn references with model-assigned `confidence`, quote span, passage plus value verification | §4 | **Limitation (fragmentation)**. No common provenance model, so the reply cannot weigh sources (connects to consolidated F27 authority) |
| K-4 | Contradictions are handled at write time and in scheduled review; conflicts are found often (E-6) | `write-check.ts`, `reorganize-review.ts:29` | **Implemented and justified** |
| K-5 | Knowledge is small (E-1) | [V-data] | **A knowledge graph, vector store or new retrieval is Not needed** |

### 2.4 Discovery and onboarding
**How:**
- vision extraction of profile and knowledge from posts, images and the website (`njohja-e-biznesit.md`);
- business type (`lloji-i-biznesit.md`);
- customer journey (`rruga-e-klientit.md` → `discovery/business-process.ts`), passed to the customer agent as `businessProcess` context (`conversation.ts:118`);
- profile completion (`plotesimi-i-profilit.md`);
- product skeleton (`onboarding/skeleti-i-produkteve.md`).

**Findings**

| ID | Finding | Evidence | Class |
|---|---|---|---|
| O-1 | The journey extraction is well-bounded: steps only with quotes; unknowns listed; at most 8 steps; contradictions → omit and list | `rruga-e-klientit.md` | **Implemented** |
| O-2 | Discovery drops dated content (K-1) and outputs Albanian (K-2) | — | **Limitation** |
| O-3 | Whether onboarding outputs are accepted and used is unmeasured: 12 discovery cron runs in 30 days; no acceptance metric found | [V-data]; [I] | **Unevaluated** |
| O-4 | A prompt example names a specific publisher ("Iliria") | `burimet/gjetja-e-burimit.md:3` | Minor **Defect** (D6 class) |

### 2.5 Workflow and process authoring
**How:**
- The Assistant edits the graph (`workflow-editori.md`).
- Capability semantics are checked by a model (`workflow-aftesite.md` → `capabilities/workflow-semantics.ts`).
- Publish mode is decided by a model (`workflow-menyra.md` → `workflow-request.ts`).
- Validation, versions and simulation are server-side (`workflows/visual/*`).

**Findings**

| ID | Finding | Evidence | Class |
|---|---|---|---|
| W-1 | Nearly unused since the automatic process (E-3) | [V-data] | It remains required by AGENTS.md for businesses with published processes. **Keep; no investment** |
| W-2 | Its prompt cost is paid by every Assistant request (A-2) | — | **Limitation** |
| W-3 | `workflow-menyra` asks a model whether to publish, draft or only show. Publication is an owner decision with a server-checked state | `workflow-menyra.md` | **Not yet** changed. The server already gates publishing; low use makes this unimportant |
| W-4 | Legacy business-specific step templates (`PUZZLE_STEPS`, `APPAREL_STEPS`) in the engine | `workflows/engine.ts:3,14` | Minor **Defect** (D6 class; verify use before removing) |

### 2.6 Conversation training and continuous learning
**How:**
- Batched extraction of findings (4 in parallel, checkpointed);
- a merge step where the model only groups IDs;
- style measured, then described;
- owner review;
- writes through the existing writers with revisions (`conversation-training/analysis.ts`, `apply.ts`).

**Findings**

| ID | Finding | Evidence | Class |
|---|---|---|---|
| T-1 | The pipeline is sound: model groups, server writes; owner gate | `analysis.ts` (consolidate: "the AI only groups ids, it writes no data") | **Implemented**: keep |
| T-2 | The extraction prompt's examples are from one trade (watch straps, batteries, "Ora që ngel mbrapa") | `trajnimi/nxjerrja-nga-bisedat.md:12-14`, `bashkimi-i-gjetjeve.md:3,10` | **Defect** (D6 class: example bias) |
| T-3 | Model-assigned `confidence` and `explicit` exist on findings, but nothing shows they are used to rank or filter owner review [I] | Prompt fields | **Unevaluated** |
| T-4 | Owner review backlog (E-5) | [V-data] | **Limitation**: learning throughput is gated by owner attention |
| T-5 | Live customer-agent conversations, handoffs and staff takeovers are not a structured learning source. Training reads imported or Inbox history (`inbox-import.ts`), but there is no link "agent failed here → staff answered → lesson candidate" | [I] | **Premature**: the natural home of shadow mode (consolidated N3) |

### 2.7 Cross-module intelligence and consistency
See §4. In short: **the same intelligence functions are implemented several times with different contracts**: extraction, comparison, selection, context assembly, harness loop, model client and language policy.

---

## 3. Model vs harness responsibility, per subsystem

| Subsystem | Model decides | Harness decides | Should move to harness | Could move to model |
|---|---|---|---|---|
| Customer Agent | Reading, facts, offers, escalation and interest, reply text | Transitions, approvals, effects, prices, live values | Revision echo; dates and order numbers; stock state as structure (consolidated F23, F25, D4) | Read-only lookups (reuse A-pattern); richer interpreter context |
| Assistant | Which single action; inputs; search queries; message text | Allowed action set per attempt; validation and repair; all counting and filtering; confirmation; execution | Inner JSON validation through typed schemas (A-4); which prompt sections apply (A-2) | — (already uses reads) |
| Knowledge | Extraction; same-topic grouping; conflict detection; live-value reading | Evidence verification (live: passage and value), owner review, versioned writes | Validity, authority and recency rules (K-1, K-3) | — |
| Discovery | Profile, knowledge, journey, business type | Owner confirmation; quote checks [I] | Keeping dated content with validity instead of dropping it | — |
| Workflow authoring | Graph edits; capability classification; publish mode | Graph validation, versions, publication checks, simulation | Publish mode could be a plain owner choice (W-3, low priority) | — |
| Training | Findings, grouping, style description | Batching, checkpoints, writes, owner gate | Ranking the review queue by evidence count, explicitness or recency (T-3/T-4) | — |
| Catalog | Section indexing, ranking, CSV column mapping | File parsing, the owner-approved plan, writes | — | — |

---

## 4. Duplicated or fragmented intelligence mechanisms

| Function | Implementations | Refs | Problem | Direction (extend, not new) |
|---|---|---|---|---|
| **Extraction with evidence** | Materials/discovery, conversation training, instruction facts, live sources, catalog indexing, CSV evaluation, Assistant authoring | `business-intelligence/normalization.ts`; `conversation-training/analysis.ts`; `agents/instruction-facts.ts`; `knowledge/live-source.ts`; `catalogs/indexing.ts`; `products/import-evaluation.ts` | Five evidence formats; confidence in one; language forced in some | One shared **provenance record** (source kind, reference, quote, observed date) attached to knowledge proposals. It extends the existing `knowledge_entries.source` jsonb (migration `20261119160000`) |
| **Meaning comparison** | Write check, reorganise review, source-refresh comparison, training compare/match, instruction-vs-settings conflicts | `knowledge/write-check.ts`; `knowledge/reorganize-review.ts`; `knowledge/proposal-compare.ts`; `conversation-training/compare.ts`, `match.ts`; `udhezimet/kundershtimet-me-cilesimet.md` | Overlapping prompts and outcome types | Converge on the review's typed outcomes (merge, conflict, profile, instructions) as the platform vocabulary |
| **Selection and ranking** | Understanding selection (relevance, identity), catalog ranking, catalog embeddings, Assistant server search | `conversations/understanding/selection.ts`; `catalogs/ranking.ts`; `catalogs/retrieval.ts:180`; `business-assistant/service.ts:123-200` | Relevance selection is unused (E-1); several rankers | No change now (E-1). Document that small tenants get everything |
| **Context assembly** | Customer turn, reply suggestion, Assistant context, Chat Lab | `orchestration/conversation.ts:89-160`; `conversations/reply-suggestion.ts:160-175`; `business-assistant/context.ts`; `chat-lab/*` | Each decides independently what "the business" is to the model; Chat Lab shows images but live does not (consolidated C10) | One business context reader used by all (the architecture audit's "shared context assembly") |
| **Harness loops** | Customer pipeline; Assistant 4-attempt repair loop; `planRequest` retries | `run-turn.ts`; `service.ts:396-456` | Two philosophies | The customer read loop (N1) **reuses the Assistant's repair-loop pattern** |
| **Model client** | Port vs direct OpenAI | `ai/model.ts` vs `interpret.ts:35`, `respond.ts:105`, `selection.ts:24`, `service.ts:412` | Inconsistent timeouts, metering, failure types | Architecture P1-3 (approved) |
| **Capability registry** | `capabilityRegistry` (agent) and `business-capabilities` (owner) | `capabilities/registry.ts`, `registry/business-capabilities.ts` | Two sources | Architecture P1-5 (in progress) |
| **Language policy** | Customer: any. Assistant, extraction, discovery, training: Albanian | Prompts cited in §1 | Inconsistent; conflicts with AGENTS.md "në çdo gjuhë" | One explicit platform policy: owner-facing language as a setting; source language preserved in knowledge |
| **Case-driven examples** | Customer prompts (Spiderman, barrier), training (watches), sources (Iliria), engine (puzzle, apparel) | Cited above | Example bias; AGENTS.md | One review pass to neutralise examples and move cases to tests |

---

## 5. Opportunities missed by the previous four audits

1. **The Assistant is the busier AI surface** (E-2), and its prompt is about 5,300 words with stale and contradictory sections (A-1, A-2). A **prompt-composition fix** (send only the sections that apply) is likely the single largest token and consistency gain on the platform [H; measurable with no new capability].
2. **Reuse the Assistant's read-and-repair loop for the customer agent's reads**, instead of building a new mechanism.
3. **Typed action schemas for the Assistant** (A-4) could reduce repair attempts. Measure the repair rate first; the diagnostics already exist (`service.ts:396-404`).
4. **A shared provenance record** across all extraction paths (K-3). It unlocks source authority and recency for the reply *and* the review, without a knowledge graph.
5. **Validity instead of omission** for dated content (K-1). Discovery could keep current offers, with end dates.
6. **Language policy** (A-5, K-2): preserve source language in knowledge; make the owner-facing language a setting.
7. **Prioritise the owner review queue** (T-3, T-4) by evidence strength and customer impact (for example, gaps customers actually hit). The data exists: `knowledge_requests`, suggestion evidence counts.
8. **An "agent failed → staff answered" learning link** (T-5) as the natural output of shadow mode. It turns staff work into lesson candidates.
9. **Measurement fixes in the Assistant:** split `clarify` into answers vs clarifications in tracking (A-6), and record repair diagnostics as codes.
10. **Owner-side follow-up on leads**, not customer-side messaging. 263 leads vs 3 orders (consolidated) can become *owner* suggestions through the existing attention monitor and reply suggestion, with no channel-policy risk.

---

## 6. Existing mechanisms that should remain untouched

Everything in consolidated §6.1, plus:
- **Assistant harness:** a single action per attempt, a dynamic allowed-action schema, server repair, server-side counting, filtering and grouping, and confirmation cards for every write (`service.ts:396-456`; main prompt counting rules).
- **The knowledge review prompt and its typed outcomes**, which never delete (`rishikimi-i-njohurive.md`, `reorganize-review.ts`).
- **The live-value verification** of passage and value (`knowledge/live-source.ts`).
- **The training merge step** where the model only groups IDs (`analysis.ts` consolidate).
- **The journey extraction bounds** (`rruga-e-klientit.md`).
- **The CSV import:** the model proposes a mapping, the owner approves, code applies (`products/import-evaluation.ts`).
- **The workflow editor, validation, versions and publishing** (required by AGENTS.md).

---

## 7. Re-challenged decisions from the consolidated assessment

| Decision | Consolidated | Revised | Why |
|---|---|---|---|
| Independent evaluation vs shadow mode | Shadow replaces live grader sampling (U10 discarded) | **Complementary, not substitutes.** Shadow (N3) evaluates where the agent is *off*, against staff. An evaluator (the deterministic claim check N2, plus a model grader) is what monitors turns where the agent is *on*, which has no staff reply to compare against. Live grading is **Premature** (to follow autonomy grants), not **Not needed** | Graduated autonomy without a monitor on autonomous turns would remove the only check |
| Customer memory | "Not today" (N8) | **Premature; partly implemented.** `readAgentContact` already gives the turn "saved customer, latest order, agent memory" (`conversation.ts:99`). Extend that record, not a new memory system; cross-channel identity is still the prerequisite | Low current volume is not evidence of low value |
| Proactive follow-up | "Not today" (N7), from 2 abandonments | **Split.** *Owner-side* lead follow-up suggestions are **justified to evaluate now** (opportunity 10). *Customer-side* automated messages stay **Premature** | The "2 abandonments" figure reflects 27 agent conversations; staff conversations hold the 263 leads |
| Outcome optimisation | L4 observed, never optimised | **Allowed as a tie-breaker inside L0–L3**: among replies equally faithful and correct, prefer the one that helps the customer complete (an available alternative, a clear next step; already in `pergjigja-ndaj-klientit.md:22`). Never persuasion pressure, never hiding information | It keeps integrity first while not ignoring business value |
| Approval evidence validation | Measure first (F18) | **Small hardening justified once verified on a free fixture set.** For approve and decline, require the quote to sit on token boundaries, a *format* rule and not a language rule. Verify with a corpus of legitimate approvals in tests (no model calls) | An L0 risk, a deterministic near-zero-cost fix, and no phrase logic |
| Low adoption as evidence | Used to discard N7, N8, U10 | **Corrected.** With about 27 agent conversations a month, absence of evidence is not evidence of absence. These are **Premature**, not **Not needed** | Statistical honesty |
| D2 (empty knowledge on failed selection) | Verified defect | **Defect, latent (no exposure today)** | E-1 |
| F22 (selection with history) | Improve after X5 | **Not yet** | E-1 |

---

## 8. Unified intelligence strategy

**Principle:** one platform pattern, applied everywhere.
- **The model reads, proposes and explains.**
- **The server verifies, decides effects and keeps provenance.**
- **The owner approves what becomes truth or autonomy.**

All subsystems already follow this. The strategy is to make it *uniform* and *measured*, not to add agents.

1. **One model gateway.** Every call goes through `ai/model.ts` (P1-3), with role, timing and failure codes. This enables every measurement below.
2. **One business context**, read once by a shared reader and used by the customer turn, reply suggestion, Assistant and Chat Lab. Small tenants get their whole knowledge (E-1). Parity between test and live (images) is enforced there.
3. **One provenance model** for all extracted knowledge (§4). The reply and the review weigh sources by authority and recency; dated content carries validity instead of being dropped.
4. **One read-and-repair loop pattern** (the Assistant's) available to the customer agent for read-only lookups.
5. **Prompts composed from the active capabilities** (modules, domains, own-process status), with safety rules as a fixed core. Case-specific examples live in tests.
6. **One learning funnel:** imports, live gaps, staff answers (shadow), and owner corrections become proposals, ranked by evidence and impact. The owner approves. The existing review and lesson writers are the only write path.
7. **One measurement spine:**
   - the consolidated objective hierarchy (L0–L5);
   - complete tracking (consolidated D5; A-6);
   - offline experiments on isolated tenants;
   - shadow mode for real-distribution evaluation;
   - a monitor for autonomous turns once autonomy is granted.
8. **One language policy:** customers in any language; the owner's language as a setting; sources kept in their language.

---

## 9. The smallest justified changes (cross-subsystem)

None is approved; each lists the evidence that justifies it today.

| # | Change | Subsystems helped | Justification |
|---|---|---|---|
| S1 | Fix the stale prompt statements (A-1), the contradictions (consolidated D3, A-2 guidance) and the case-specific examples (D6 class: T-2, O-4, W-4) | Assistant, customer, training, discovery | Verified defects; text-only |
| S2 | Compose the Assistant prompt from applicable sections; send workflow-authoring sections only to businesses with their own process | Assistant (most-used surface) | E-2, E-3; ~2,600 words per attempt for 2 businesses |
| S3 | Complete tracking: reply event coverage, conversation IDs, reasons, duration; answers vs clarifications in the Assistant; repair diagnostics as codes | All | Consolidated D5, A-6; a prerequisite for every experiment |
| S4 | Finish the model port for the Agent, selection and Assistant calls | All | Already approved (P1-3) |
| S5 | Approval-evidence token-boundary rule, verified on a fixture set | Customer (L0) | §7 |
| S6 | Server rendering for dates and order numbers; structured stock state | Customer | Observed ISO dates; AGENTS.md (D4) |

Deferred until measured: richer interpreter context (F21), the read loop (N1), the provenance record, validity fields, the language policy, review-queue ranking, shadow mode.

---

## 10. Remaining uncertainties and validation

| Uncertainty | Validation (cost) |
|---|---|
| How much S2 reduces Assistant tokens, repairs and latency, and whether quality holds | Replay of stored Assistant requests (isolated; paid; needs approval) comparing composed vs full prompt; primary metric: correct proposal rate vs the original confirmed action |
| Assistant repair rate and causes (A-4) | Free once S3 records diagnostics; before that, not measurable |
| Whether forced Albanian output harms faithfulness for non-Albanian sources (K-2) | Count businesses with non-Albanian sources (free SQL over source metadata), then a small paired test |
| Whether owners act faster on a ranked review queue (T-4) | Product experiment; observe the pending → applied time |
| Whether discovery outputs are used (O-3) | Free SQL: proposals created vs confirmed per onboarding |
| Every consolidated uncertainty (§6.7 there) | Unchanged: X0–X6 |

**Proposed order for approval:** consolidated X0 (free SQL), then S3 + S4 (measurement), then S1 (text fixes) and S2 (with the replay comparison), then consolidated X1–X3.
