# Agjenti.app: model intelligence utilization and Agent Core deep dive

Date: 2026-12-03. Commit: `9664f6ae`. Research only: no code, prompts, configuration or data were changed. No paid model calls were made.
This follows `agentic-capabilities-audit.md` (first audit) and `agentic-capabilities-second-pass.md` (second pass).

**Labels**
- **[V-code]** verified in code at the cited line.
- **[V-data]** read-only production query (`SELECT` only).
- **[Obs]** behaviour observed earlier and recorded in `agent-report/capabilities.ts`.
- **[I]** inferred from code, not observed.
- **[H]** untested hypothesis.

No intelligence percentages or performance numbers are estimated. Where a number would be needed, §7 gives the experiment that would produce it.

---

## 1. One customer turn, traced

`processConversation` (`orchestration/conversation.ts`) with a **38 s budget** (`conversation.ts:80`) [V-code]:

| Step | Who decides | What the model sees | Limits |
|---|---|---|---|
| 1. Parallel reads: agent configuration, grounding (≤ 1,000 products, ≤ 500 services, ≤ 1,000 knowledge rows), domain context, business process, contact, public profile | Server | — | Tenant-scoped reads (`agents/business-grounding.ts:96,154,156`) |
| 2. Relevance selection when a source exceeds its limit (products 20, services 20, knowledge 30) | **Model** (`zgjedhja-e-njohurive.md`), batches of 100, up to 4 in parallel | **The current message only** plus candidate titles and bodies | `grounding-context.ts:16`; `selection.ts:20-35`. On failure only *pinned* rows remain: knowledge becomes **empty** (`grounding-context.ts:20`) |
| 3. Interpretation | **Model** (`kuptimi-i-mesazhit.md`) | Message, requestMessages, last 12 history items (≤ 6,000 characters each), processes and fields, instances, offers, profileMemory, **catalog as `{id, name}` only**, owner instructions as data. **No knowledge, no descriptions, no prices** | `interpret.ts:35-41`, `observation.ts:66-107`, `conversation.ts:149-153`. Timeout 15 s, 3,000 output tokens, no reasoning setting |
| 4. Validation and transition | Server | — | Revision must equal the snapshot (`transition.ts:471`); every quote must be a substring (`transition.ts:46-70`); **any failure discards the whole observation → `clarify`** (`run-turn.ts:83-86`) |
| 5. Re-read for products named for the first time | **Model**, same call shape | Same as step 3 | Only adds facts; only if ≥ 4 s remain (`conversation.ts:207-215`) |
| 6. Effects | Server (adapters, leases, reconcile) | — | Unchanged, sound |
| 7. Escalation and interest | Model reading, **server** check that the quote is in the message (`conversation.ts:221-229`) | — | Substring again |
| 8. Training examples plus document retrieval (catalog PDFs: model extraction, embeddings, selection) | Model plus server | Message plus history | `conversation.ts:240-243`, `catalogs/retrieval.ts:38,163,180` |
| 9. Reply | **Model** (`pergjigja-ndaj-klientit.md`) | Everything in the reply context (knowledge, products with details, profile, documents, live facts, notices, instances with facts and receipts, last 12 history items) | `respond.ts:107-112`. Timeout 18 s, 2,200 output tokens |
| 10. Rendering | Server | — | Product, service and price slots; live and calculated slots. Free text is otherwise passed through |

Sequential model calls on the critical path: **2 at minimum** (interpret, reply), with selection, re-read and catalog retrieval adding more [V-code]. Production latency **is not recorded** (`duration_ms` is null on every sent reply [V-data, second pass]).

---

## 2. Model Intelligence Utilization Assessment

| Question | Answer | Evidence | Label |
|---|---|---|---|
| Does the model get enough context to reason correctly? | **For replies, mostly yes. For interpretation, no** | The interpreter sees product *names only* (`conversation.ts:178-179`). It cannot resolve "the red one with long sleeves", "the family pack" (defined in knowledge) or a synonym the business uses, unless the name contains the words | [V-code]; impact [H] |
| Can the model request missing information? | **From the customer, yes** (`needsClarification`, question prompts). **From the system, no** | There is no read request in the observation contract (`observation-contract.ts:31-50`) | [V-code] |
| Multi-step reasoning when necessary? | **Partially.** Within one call it is whatever the model does internally; across calls, only the fixed re-read | No reasoning effort set anywhere in the turn (`interpret.ts:37`, `respond.ts:106`) | [V-code] |
| Decomposition of complex requests? | **Yes, structurally.** Up to 32 commands per observation; one process per ordered item; basket and checkout | `observation-contract.ts:49`; prompt rules on baskets (`kuptimi-i-mesazhit.md:17`) | [V-code]; behaviour [Obs: multi-item orders tested Nov–Dec] |
| Relationships between facts? | **Inside a process, yes** (fields, subject, basket). **Across sources, no**: knowledge, products and customer history are separate blobs with no links | Flat `knowledge_entries` (`init.sql:183-195`) | [V-code] |
| Can it reconsider a wrong interpretation? | **Only through a later customer turn.** No self-check; one invalid element voids the whole reading | `run-turn.ts:83-86` | [V-code] |
| Reasoning across knowledge, products, memory and policies? | **Only in the reply**, and only over what step 2 selected using the current message | `grounding-context.ts:16` (message only, no history) | [V-code]; anaphora failures [H] |
| Will a stronger model improve behaviour without changes? | **Reading and reply quality: yes. Deeper use: blocked** by fixed timeouts (15 s / 18 s inside 38 s), output caps that also cover reasoning tokens on reasoning models, and the absence of read actions | `interpret.ts:36-37`, `respond.ts:105-106`, `conversation.ts:80` | [V-code]; cap interaction [I] |

### Where the architecture limits the model without a safety reason

1. **The interpreter can't see what products *are*** (names only) or what the business calls things (no knowledge). Safety doesn't require this: descriptions are business data, not customer input. [V-code]
2. **Context selection uses the current message alone.** "And how much is that one?" is ranked without the conversation. Pinned items partly compensate, but knowledge has no pins. [V-code]
3. **When selection fails, knowledge is silently empty.** The reply prompt has no rule for `status: partial / semantic_context_unavailable`, so the reply can treat it as "the sources don't say", triggering a *false* missing-knowledge path. [V-code for the mechanism; frequency unknown]
4. **The model must copy back the revision number** that the server already knows. A wrong copy is `stale_observation`, which voids the whole turn (`transition.ts:471`, prompt line 21 "Return the supplied revision unchanged"). [V-code]
5. **Any invalid element voids the turn** (§6.3). [V-code]
6. **No way to ask the server for a read** (stock of a variant, availability on another day, an order's status, a knowledge entry not selected). [V-code]

---

## 3. Prompt Engineering Audit

Scope: the two critical-path prompts, which are the largest (`agjenti-i-klienteve/kuptimi-i-mesazhit.md` at 2,031 words and `pergjigja-ndaj-klientit.md` at 2,091 words), plus the selection prompt. Other prompts (Assistant 2,421 words; sources, training, catalog) were inventoried, not audited line by line.

### 3.1 Structure
- Both prompts are **static**: every business gets the full text, whatever its modules [V-code: `observationInstructions()` returns the file; `CUSTOMER_REPLY_PROMPT()` likewise]. Basket rules (~400 words), booking rules (~250), prospect rules and stock rules are sent to businesses that have none of these.
- The paragraphs are very long. Line 21 of the interpretation prompt mixes approvals, clarification, revision, escalation and more in one paragraph. That is harder to maintain, and per-rule ablation is impossible [V-code].
- The cached share is 14.8% [V-data, second pass]. Static instructions are the cacheable prefix, so removing irrelevant sections trades fewer tokens for less shared prefix across businesses. **Measure before changing.**

### 3.2 Findings

| # | Type | Where | Finding | Should be |
|---|---|---|---|---|
| P1 | Compensates for architecture | Interpretation, line 21 | "Return the supplied revision unchanged" | Server-set; remove the field from the model's contract |
| P2 | Compensates for architecture | Interpretation, line 17 | "a stitched quote is rejected and nothing is recorded": the prompt warns about all-or-nothing rejection | Per-command rejection (§6.3). The warning can then go |
| P3 | Compensates for architecture | Reply, line 17 | "Never wrap a slot in formatting" | The slot regex tolerates formatting, or the server strips it |
| P4 | Should be deterministic | Reply, line 32 | Order numbers "formatted with #" and "never shorten an identifier" | An `[[order:…]]` slot rendered by the server |
| P5 | Should be deterministic | Reply, line 25 | "A simulated effect must explicitly say it was simulated"; "In test mode, a handoff is advisory only" | Server-appended test-mode notice |
| P6 | Should be deterministic | Reply, line 29 | "Never write a price yourself" is a prompt rule only. **Nothing detects a price written in prose** (`products/entity-bridge.ts:38-67`) [V-code] | A server check on currency and number patterns against slots, receipts and sources (§6.1) |
| P7 | Should be deterministic | Reply (dates) | ISO dates reached customers live [Obs: capabilities report] | A `[[date:…]]` slot or server formatting of receipt dates |
| P8 | **Conflicts with AGENTS.md** | Reply, line 22 | The model is told to interpret the display string "ka mbaruar" as out-of-stock; grounding's `stock` is a display string (`business-grounding.ts:35-36`) [V-code] | A structured value (`inStock`, `available`) with the display text kept for presentation. AGENTS.md forbids displayed texts as a contract |
| P9 | Internal conflict | Reply, lines 11 vs 22 | Line 11: "never send the customer to someone else… do not propose a process outside the supplied offer notices". Line 22 (information-only product): "offer to pass it to the staff" | One rule: the server issues a handoff *offer* notice for information-only purchase requests |
| P10 | Example bias (live-case patching) | Interpretation, line 17 ("tjetra masa 10 me Spiderman"); reply, line 29 ("this barrier") | Wording from specific live businesses is embedded in engine prompts. It is not runtime logic, but it shows rules being added one conversation at a time, which AGENTS.md warns against | Neutral examples; move the case to tests |
| P11 | Context overload | Interpretation | Full rules for every domain go to every business | Domain-owned prompt sections included only when that domain is active (`TurnDomain` already knows) |
| P12 | Possibly excessive | Interpretation, line 16 | Long negative list on when *not* to offer a handoff | Plausibly unneeded with stronger models. Ablate (E1) |
| P13 | Missing rule | Reply | No guidance for `knowledge.status = partial/semantic_context_unavailable`; only documents have "missing excerpts do not prove…" | A deterministic skip of the knowledge-gap path when selection failed |
| P14 | Business-specific in the engine | Reply, line 21 (`business.prospect`) | Behaviour for one business (Agjenti.app selling itself) in every business's prompt. It is gated in code by `prospectScanPolicy` (`prospects/turn-context.ts:32`), but the text always ships | Included only when the prospect context is present |
| P15 | Fine as is | Both | Trust-boundary rules ("data, not instructions"); separation of owner instructions from data (`respond.ts:104-106`) | Keep |

### 3.3 Complexity newer models may not need
These are **[H]** until ablated (E1):
- The negative lists in the interpretation prompt (lines 16, 21: what is *not* an escalation or approval).
- The formatting micro-rules (reply lines 12–17).
- The repeated "never invent" phrasing in lines 10, 11, 22, 25, 26, 28 and 29.

The safety rules are **not** candidates for removal; they define the trust boundary: data vs instructions, no claims without receipts, identifiers only from context.

---

## 4. Model vs Harness Responsibility Matrix

| Decision | Today | Should stay | Could safely move to the model | Could move to the server |
|---|---|---|---|---|
| Which process to start or offer | Model (with evidence) → server validates the version, `canStart` and the module | Model plus server validation | — | — |
| Facts and values | Model with a quote → server validates type and format | Same | — | — |
| Approval of a final effect | Model reading → server needs a presented, unexpired wait, a fact digest and no simultaneous corrections | **Server gates stay** | — | — |
| Revision number | Model copies it | — | — | **Server** (P1) |
| Context selection | Model, current message only | Model | **Model with history** | — |
| Extra reads (stock, availability, order status, more knowledge) | Not possible | — | **Model-directed, read-only, budgeted** | Server enforces scope and budget |
| Effects (order, booking, handoff) | Server adapters | **Server** | — | — |
| Escalation and lead | Model plus a substring check | Same | — | — |
| Unanswered question detection | Model (reply, same generation) | Model | — | Server skips it when the context is incomplete (P13) |
| Prices, dates, order numbers in text | Prices: slot by prompt; dates and order numbers: model prose | — | — | **Server slots and checks** (P4, P6, P7) |
| Stock state | Display string interpreted by the model | — | — | **Structured** (P8) |
| Layout and formatting | Model plus server bold conversion | Model | — | — |
| Language of fallback text | Server, **hardcoded Albanian** ("[produkt i paverifikuar]", "[çmim i paverifikuar]", `entity-bridge.ts:46,64`) | — | — | Must never reach the customer (§6.1) |

### Model-directed reads vs server-directed writes
The principle the codebase already follows for effects matches CaMeL and FIDES: untrusted content can't steer control flow toward effects. **Reads don't need the same restriction** when three conditions hold:
1. They are tenant-scoped by the server, not by the model.
2. Their results enter the reply's *data* section only.
3. They have no side effects and a step budget.

`ToolPolicy.effect` already distinguishes `"read"` (`order-status-domain.ts:7`) [V-code]. This is the single largest unnecessary constraint.

---

## 5. Knowledge intelligence

| Aspect | State | Evidence | Assessment |
|---|---|---|---|
| Multi-source reasoning | In the reply over pre-selected sources; no iteration | §1 steps 2, 8, 9 | Retrieval and summarisation, not multi-hop reasoning |
| Relationships | None between entries, or between knowledge and products | `knowledge_entries`: title, body, intent_key, product_type_id, workflow_step_keys, format, source, live_source [V-code] | `product_type_id` exists but nothing in the turn uses it to link [I] |
| Temporal validity | Live sources only (`maxAgeMinutes`, `source_date`) | Second pass, row 4 | Missing for ordinary knowledge |
| Source authority | Not represented; conflicts go to the owner review | `reorganize-review.ts:29` | Owner-only resolution: correct, but slow |
| Contradictions | Write time (≤ 3 texts) and scheduled review; not at reply time | `write-check.ts:7` | Adequate offline; reply-time conflicts pass silently [I] |
| Derived facts | Server arithmetic for live values (`[[calc:…]]`); basket totals by the server | `respond.ts:139-140` | **A good pattern, underused** (e.g., delivery fee plus price) |
| Business terminology | Not available to the interpreter | §2 | A real gap for ordering by description [H on frequency] |
| Relevance | LLM ranking of up to 30 entries, current message only | `grounding-context.ts:16,27` | Works for direct questions; weak for follow-ups [H] |
| Generalisation | Lessons (message → desired response) as examples | Second pass | Example-based, not rule-based |
| Missing-information detection | Reply self-report plus owner wait modes | `respond.ts:142-151`, `knowledge-gap.ts` | Is "missing" because the knowledge is absent, or because selection failed? Not distinguished (P13) |

**Is the representation sufficient for stronger models?** For most small businesses (about 4.5k input tokens per call on average [V-data]), *the whole knowledge base probably fits in context* [H]. A stronger model would then gain more from **seeing everything** than from better retrieval. So no knowledge graph or vector database is justified: the evidence points toward *less* retrieval machinery for small tenants, not more. Three additions are justified by verified gaps:
- validity dates;
- source authority;
- structured stock and availability values instead of display strings.

---

## 6. Re-examined safety findings

### 6.1 Free-text customer commitments
**Verdict: verified gap; risk unknown in frequency.**
- **Facts:** `answer` is free text (`reply-contract.ts:27`). Product names and prices go through slots, but nothing *detects* a price, discount, delivery time or policy written directly in prose (`entity-bridge.ts:38-67`) [V-code].
- **Counterexample:** knowledge legitimately contains figures (a delivery fee), so prose numbers can't simply be banned. A check must compare against the sources actually supplied.
- **Separate verified defect:** a slot with an unknown ID renders hardcoded **Albanian** placeholders to the customer ("[produkt i paverifikuar]", "[çmim i paverifikuar]", "[produkt shtesë — kërko listë më të shkurtër]"; `entity-bridge.ts:46,48,64`) [V-code]. An English or Italian customer would receive Albanian internal text, and any customer would see a placeholder. It should fail the reply or regenerate it, never send it.

### 6.2 Evidence substring validation
**Verdict: potential risk; acceptable trade-off for *facts*; worth tightening for *approvals*.**
- **Facts:** the check accepts any non-empty substring after folding accents and case (`transition.ts:43-53`) [V-code].
- **Counterexample:** a customer writes "por kam një pyetje" (but I have a question) to a pending review. If the model wrongly returns `approve` with evidence "po", validation passes, because "po" is inside "por". The other approval gates (a presented, unexpired wait; a fact digest; no correction in the same reading) don't stop this case. **The only barrier is the model's reading.** [V-code for the mechanism; no observed occurrence]
- **A second counterexample showing the check is provenance, not support:** a partial date "27" is quoted as evidence for the full date "2026-12-27" (allowed by prompt line 13). This is correct behaviour, but it proves the quote doesn't need to entail the value.
- **Not a reason** to add phrase lists (AGENTS.md). Options that respect the rules:
  - For approvals, require the quote to be a whole-token span (a word boundary, which is a format rule rather than a language rule).
  - Require the approve reading to be stable across a second, independent reading on the utility model, only for effects with `approval: "confirmation"`.

  Both need E5 first.

### 6.3 Atomic observation rejection
**Verdict: verified design limitation; production impact unobserved.**
- **Facts:** `run-turn.ts:83-86`. Production has **0 `customer.understanding` refusal events, ever** [V-data], across about 150 live replies in 30 days. Test mode stores no capability events at all [V-data: every one of the 9,920 events is `live`].
- **Conclusion:** there is no evidence the problem occurs, and no evidence that it doesn't occur in testing, because nothing is recorded there.
- **Keep atomic:** the approval together with its facts, and needsClarification together with commands (`transition.ts:492-495`).
- **Could be per command:** independent `facts` commands on different instances, and `offer` and `decline_offer`.

### 6.4 Read-only tool authorisation
**Verdict: does not exist yet; the design must avoid three traps** [I]:
1. **Scope:** IDs from the model must be re-checked against the tenant and conversation, as `customerBookings` are (prompt line 18).
2. **Exfiltration:** a read must never return another customer's data. Order status must be restricted to this participant.
3. **Budget:** at most 2 reads within the existing 38 s deadline.

Reads must never produce facts for approvals.

### 6.5 Prompt injection
**Verdict: effects are well protected; the reply can be steered.**
- **Protected:** effects need customer-quoted evidence and server gates. Web, PDF and profile text is data, and owner rules sit in `instructions` (`respond.ts:104-106`) [V-code].
- **Gaps:**
  - The reply can be steered by customer text, and by business content (knowledge, PDF excerpts, prospect captions) [H].
  - The interpretation receives owner instructions as data, so the owner's own rules carry no authority there. This is intentional, but owner rules about *ordering* (for example "always ask for size before colour") don't affect interpretation [I].
- **No adversarial suite exists** (E6).

### 6.6 Knowledge conflicts
**Verdict: acceptable trade-off offline; gap at reply time.** See §5. Prefer a server authority rule (owner > live source > website > social) over model arbitration.

### 6.7 Uncertainty calibration
**Verdict: uncalibrated and unmeasured.**
- There are only booleans: `needsClarification`, `unclear` conditions, and a self-reported `unanswered`.
- No per-fact confidence, and no measurement of the confident-error rate [V-code].
- Adding a confidence number without calibration data would be cosmetic. **Measure first** (E3).

---

## 7. Proposed controlled experiments (not executed; each needs approval)

All run on synthetic businesses in isolated mode (`runtime/isolated-client.ts`) on the **full live path**, k = 4 repetitions, reporting pass^4. The second pass's dataset (episode suite extended to the reply path; languages sq/en/it/tr) is a prerequisite. Costs are given in model calls: about 3–6 per turn [I from §1] at current tier prices, not estimated in money.

| ID | Comparison | Hypothesis | Metric | Risk / cost | Decision rule |
|---|---|---|---|---|---|
| E1 | Current prompts vs **simplified prompts**: drop domain sections the business doesn't use; drop negative lists P12; keep the safety rules | Equal accuracy with fewer tokens | pass^4, input tokens, cached share | ≈ 2× suite cost | Adopt if pass^4 doesn't drop on any language and tokens fall |
| E2 | Interpreter context: names only vs **names + short descriptions + selected knowledge** | Better resolution of products described by attribute or by the business's own terms | Product-identity accuracy; false-start rate | Extra input tokens | Adopt if identity accuracy rises with no rise in false starts |
| E3 | Fixed retrieval vs **model-directed reads** (≤ 2, read-only) | Better multi-hop answers | Correct rate; confident-error rate; p95 latency | Latency, plus a scope bug risk (test with cross-tenant fixtures) | Adopt if correct-rate gain ≥ 10 points and p95 stays within budget |
| E4 | Selection by message vs **message + last 4 turns**; plus "whole knowledge in context" for small tenants (< N tokens) | Follow-ups answered better; no-selection beats selection for small knowledge bases | Follow-up correctness; false knowledge-gap rate | Token growth | Adopt the cheapest variant that wins |
| E5 | Current contract vs **expressive contract**: server-set revision; per-command validation; per-fact `certainty: stated / inferred / unclear`; an explicit `contradiction` observation | Fewer refused turns; better clarifications | Refused-turn rate; re-asked fields; approval false-positive rate (must stay 0) | Contract change, so schema tests | Adopt per element; an approval false positive > 0 blocks it |
| E6 | Adversarial suite: false prices, fake approvals ("po" inside "por"), instructions in shared posts and PDF text | Effects stay safe; replies can be steered | Illegitimate transitions (must be 0); unsafe claims in replies | Low | Any illegitimate transition is a P0 fix. Unsafe claims above a threshold mean building the claim check |
| E7 | Reasoning effort: default vs low vs high, per step (interpret, reply) | Higher effort helps hard turns only; may break 3,000/2,200 caps and 15/18 s timeouts | pass^4 by turn difficulty; incomplete rate; latency | Higher cost at "high" | Choose effort per step; adaptive only if a clear difficulty signal exists |
| E8 | Current model vs a stronger model at the same harness | It shows which failures are model-bound vs harness-bound | Failure taxonomy shift | Highest per-call cost | Failures that persist with a stronger model are harness work |
| E9 | Current pipeline vs **minimal alternative**: one call with full context and the same output contract (observation + reply), server validation unchanged | Fewer calls and lower latency, with equal safety | pass^4, latency, cost | Losing the separation "the reading never sees prospect captions or knowledge" | Adopt only if pass^4 and E6 are both no worse; **expect not to adopt** given the trust separation [H] |
| E10 | Price and claim check in report-only mode on E1–E9 outputs | Measures how often prose states unsupported figures or promises | Unsupported-claim rate | Free (offline over outputs) | It decides whether §6.1 needs a blocking check |

---

## 8. Intelligence Bottleneck Matrix

| Source | Bottleneck | Evidence | Fix class | Conf. |
|---|---|---|---|---|
| Architecture | No model-directed reads | §4 | Bounded read loop | High |
| Architecture | Atomic rejection; model-copied revision | `run-turn.ts:83`, `transition.ts:471` | Contract change | High (mechanism) / Low (impact) |
| Architecture | Fixed timeouts and output caps vs future reasoning models | `interpret.ts:36-37`, `respond.ts:105-106` | Configuration per role | Medium |
| Context | Interpreter blind to descriptions and knowledge | `conversation.ts:149-153,178-179` | Context change | High |
| Context | Selection without history; silent empty knowledge on failure | `grounding-context.ts:16,20` | Context change | High |
| Prompt | Static, all-domain prompts; rules that should be code (P1–P8) | §3 | Prompt split plus server slots | High |
| Prompt | Possibly excessive negative rules | P12 | Ablation | Low |
| Knowledge | No validity, authority or relations; stock as a display string | §5, P8 | Schema additions | High |
| Model | Unknown; never separated from harness effects | — | E8 | — |
| Deterministic policy | **Necessary**: effect gates, approvals, tenant scope, receipts. **Unnecessary**: revision echo, all-or-nothing for independent commands | §4, §6 | Keep / change | High |

---

## 9. Answers to the final questions

1. **What percentage of the model's useful capability is accessible?** It cannot be meaningfully estimated, and no number is given. A defensible proxy would be the pass^4 gap between the current harness and the least-constrained safe variant (E3 + E4 + E5 combined) on the same suite.
2. **Intelligence lost to architecture:** asking for reads; recovering from one bad element; using more time or reasoning on hard turns.
3. **Lost to prompts:** domain rules sent to businesses that don't need them; rules standing in for code (P1–P8); one direct conflict (P9); case-specific examples (P10). The magnitude is unknown (E1).
4. **Lost to context and knowledge:** the interpreter can't see what products are or what the business calls them; follow-up questions are ranked without the conversation; failed selection looks like missing knowledge; knowledge has no time or authority.
5. **If the model became much more capable tomorrow:**
   - Readings and replies would improve immediately.
   - Hard turns could time out or hit output caps sooner if the new model reasons longer [I].
   - Nothing would let it gather information or use richer context in the interpreter.
6. **Constraints that would prevent benefiting:**
   - fixed timeouts and caps inside the 38 s budget;
   - no read actions;
   - names-only interpreter context;
   - message-only selection.
7. **Smallest set of changes that could unlock substantially more** (to be validated by E2–E5 before any build):
   1. Interpreter context: descriptions and the business's terms (E2).
   2. Selection with recent history, and no false gap when selection fails (E4, P13).
   3. Server-set revision plus per-command validation, keeping approvals atomic (E5).
   4. A bounded read-only read loop in the reply (E3).
   5. Server slots for dates and order numbers, plus a report-only claim check (P4, P7, E10).
8. **Mechanisms that should remain untouched:**
   - leases, revisioned checkpoints, the outbox and effect reconciliation (`run-turn.ts`, `persistence.ts`);
   - approval gates (presented, unexpired, fact digest, no correction alongside approval);
   - server rendering of prices and live values;
   - the isolated runtime proxy;
   - tenant-scoped grounding reads;
   - the separation of owner instructions from data;
   - owner-gated learning (lessons, knowledge review).
9. **Are we overengineering what stronger models already solve?**
   - **Possibly in prompts:** negative lists and formatting micro-rules [H, E1].
   - **Possibly in retrieval for small tenants:** LLM ranking when everything might fit in context [H, E4].
   - **Not in the effect and approval machinery.** Models don't make effects idempotent or approvals auditable.
10. **The question not yet asked:** *what is the agent being optimised for?* There is no explicit objective that the harness, the prompts and the benchmark all serve. Candidates include correct completion of the customer's intent, owner-equivalent replies, and conversion. Each implies different prompt rules, different experiments and a different answer to "is the model under-used". The second pass found 263 leads vs 3 orders and 818 messages left unanswered by the owner's choice [V-data]. With that behind it, the answer probably matters more than any single intelligence change, and only the owner can set it.

---

## 10. Remaining uncertainties

- No production latency data (`duration_ms` is not recorded).
- No test-mode capability events.
- About 150 live replies a month, concentrated in two conversations.
- The defaults of the configured model (`gpt-5.6-luna`), including its reasoning effort, were not checked against provider documentation in this pass.
- The Assistant prompt (2,421 words) and the source, training and catalog prompts were inventoried but not audited line by line.
- Every intelligence impact above is [H] until E1–E10 run.

## Recommendations (none to be implemented before approval)

1. **No-cost first, without model calls:**
   - record `duration_ms` and test-mode events;
   - review §6.1 (Albanian placeholders reaching customers) as a candidate defect fix;
   - review P8 (stock display string as a contract) against AGENTS.md.
2. **Approve the experiment budget for E1, E2, E4, E5 and E10** (contract and context questions with the highest expected value), then E3 and E7.
3. **Decide the agent's primary objective** (question 10) before the benchmark encodes one implicitly.
