# Agjenti.app: second-pass critical audit and intelligence blind spots

Date: 2026-12-03. Commit: `9664f6ae`. Type: research only. No code, configuration or data was changed.
This document challenges `docs/audits/agentic-capabilities-audit.md` (the "first audit") and goes past its list of 13 capabilities.

**Evidence labels used throughout**
- **[V-code]** verified by reading the code at the cited line.
- **[V-data]** verified by a read-only SQL query against production. Only `SELECT` statements were run; business IDs were hashed and no message text was read.
- **[I]** inferred from code structure, but not observed in behaviour.
- **[H]** untested hypothesis.

Confidence is High, Medium or Low.

---

## 0. The five things that change the picture

1. **There is almost no real production behaviour to judge intelligence by** [V-data, 30 days to 2026-12-03]:
   - 150 replies were sent live across 4 businesses. 114 of them went into **2 conversations** at one business, which is consistent with owner testing [I].
   - **818 inbound messages were ignored because the owner had automatic replies off** (728 at a single business).
   - In the same period: **3 orders registered**, **3 bookings confirmed** and **263 leads recorded** (119 price, 92 purchase, 35 availability, 17 contact).

   The first audit reasoned as if traffic existed. It does not yet, so every claim about intelligence is code-inferred or synthetic. **The bottleneck today is owners trusting the agent enough to switch it on, not the agent's intelligence.**
2. **"The model only observes; the server decides" holds for state and effects, not for what the customer is told.** The reply's `answer` is free model text of up to 10,000 characters (`orchestration/reply-contract.ts:27-30`). Only product and service slots and live-value slots are filled by the server (`respond.ts:136-140`). A price, policy, delivery promise or discount written in prose is not checked against any source [V-code]. A message to a customer is itself a commitment, so this is the largest unprotected surface.
3. **"Evidence-backed facts" means *a substring exists*, not *the quote supports the value*.**
   - `quotes()` accepts any non-empty substring after folding case and accents (`transition.ts:43-53`), with no minimum length [V-code].
   - Albanian "po" (yes) is a substring of "por" (but) and "porosi" (order) [V-code, string fact].
   - So for approvals the real safeguard is the model's judgement plus the approval wait, fact digest and expiry, not the quote check [I].
4. **One bad reading throws away the whole turn.** Any `TransitionError` (an invalid quote on one fact among ten, for example) replaces the entire observation with a `clarify` notice (`run-turn.ts:83-86`) [V-code]. Valid facts are lost and the customer is asked again. Live data shows 0 `customer.understanding` refusal events in 30 days [V-data]. That means either no refusals happened, or they are not being recorded; it cannot be determined which without a test [H].
5. **Several "gaps" in the first audit already exist, and it missed them:**
   - the scheduled knowledge review, which finds merges, profile conflicts and conflicts with instructions or lessons (`knowledge/reorganize-review.ts:27-29`, `knowledge/review-check.ts`, `cron/knowledge-review`) [V-code];
   - a write-time meaning comparison against active knowledge (`knowledge/write-check.ts`, at most 3 texts per change) [V-code];
   - **owner lessons** (`agent_training_memories`: customer message → desired response), injected as examples in replies (`reorganize-review.ts:116`, `processTrainingContext` in `orchestration/conversation.ts`) [V-code].

   The first audit's "business memory consolidation job" (its P2) is therefore **mostly redundant**.

---

## 1. Critical review of the first audit

| # | Claim in the first audit | Verdict | Evidence | Correction |
|---|---|---|---|---|
| C1 | "The model only observes… the server decides" (§0.1, §2) | **Overstated** | `reply-contract.ts:27`; `respond.ts:107-140` | True for transitions and effects. False for the customer-facing text. Add "grounded reply verification" (§6, #2) |
| C2 | "Each fact needs a quote … validated" implies grounding | **Overstated** | `transition.ts:46-53` | Provenance is checked, support is not. Short quotes pass trivially. Needs a test and a minimum-specificity rule [H] |
| C3 | "Durable execution: exists" | Correct for effects; **latency unsupported** | `duration_ms` is null on all 150 `customer.reply/sent` rows [V-data] | "~38 s" was a deadline, not a measurement. Turn latency is **unmeasured** in production |
| C4 | Business consolidation is missing; build a weekly job (P2) | **Wrong** | `reorganize-review.ts`, `review-check.ts`, `write-check.ts`, `cron/knowledge-review` | Remove. Instead extend the existing review with validity and source authority (§6, #6) |
| C5 | Learning from owner corrections is limited to knowledge | **Wrong** (omission) | `agent_training_memories` lessons; knowledge-request answers by scope | It exists as few-shot lessons. What is missing is capturing *implicit* corrections: edited suggestions and staff takeovers (§2, row 8) |
| C6 | Customer follow-up is P1, value High | **Overestimated now** | `customer.order/abandoned` = 1 and `booking_manage/abandoned` = 1 in 30 days [V-data] | Value is real only with traffic. Move to after the autonomy and trust work |
| C7 | Grader: "sampled production run" with κ against human labels | **Not feasible yet** | About 36 genuine-looking live replies a month [V-data, I] | Label synthetic and shadow-mode cases (§6, #1) instead of live samples |
| C8 | Context ordering for cache: P1 | **Overestimated** | Cached share is **14.8%** of 3.35M input tokens since Dec 2, about 4.5k input tokens per call [V-data]. `instructions` already precede `input` (`interpret.ts:35-40`) | Business context is ranked *per message* (`grounding-context.ts`), so it is not a stable prefix. Expected gain is small. Downgrade to "measure only" |
| C9 | Benchmark v1 runs the existing suites | **Incomplete** | The episode suite calls `interpretCustomer` + `transitionCustomer` only (`e2e/episode-suite.test.ts:1-8`), not retrieval, reply or rendering | It must run the *live path* in isolation and report pass^k, not pass rate (§9) |
| C10 | Chat Lab as evidence of behaviour | **Misleading** | `input_image` appears only in `agents/test-chat/attachments.ts` and `business-intelligence/normalization.ts` [V-code] | Chat Lab sees images and live doesn't, so tests overstate live ability. The benchmark must not use Chat Lab-only paths |
| C11 | Capability 4.1 "Exists, strong", with no behavioural evidence | **Partly unsupported** | 3 orders and 3 bookings live in 30 days | Structural strength is verified. *Behavioural* reliability has an n too small to judge |
| C12 | Customer memory as "contact fields" | Correct, **plus a missed limit** | `conversations/profile.ts:13` keys memory by `(business, participant, channel)` | The same person on Instagram and WhatsApp has two memories. Cross-channel identity is a prerequisite for real customer memory |
| C13 | No dependency analysis | **Missing** | — | See the dependency graph in §7 |
| C14 | Prompt injection discussed only for MCP | **Incomplete** | `respond.ts:104-106` keeps owner rules in `instructions` and data in `input` | A good start, but the customer can still steer the free-text reply. No adversarial suite exists (§2, row 16) |

Kept unchanged after re-examination:
- no multi-agent orchestrator;
- no MCP client for tenants;
- no vendor-hosted Dreams or Outcomes (§3 adds new support for this);
- the run-turn lease, checkpoint and reconcile design is sound [V-code].

---

## 2. Intelligence Blind Spots Matrix

Status: **Exists** / **Partial** / **Missing**. "Emerges?" says whether the capability already arises from existing mechanisms without a new module.

| # | Capability | Status | Evidence (code, data) | Counterexample or limit | Emerges? | Recommendation | Conf. |
|---|---|---|---|---|---|---|---|
| 1 | Metacognition and uncertainty | **Partial** | A `needsClarification` boolean (`observation-contract.ts:43`); `unclear` condition outcomes; the reply self-reports `unanswered` in the same call (`respond.ts:142-151`); missing-knowledge wait modes | Uncertainty is *self-reported by the same generation*. Nothing measures confident-wrong answers. OpenAI ([2025](https://openai.com/index/why-language-models-hallucinate/)) shows accuracy-only scoring rewards guessing | Partly | Measure the confident-error rate vs the abstention rate (E3). No new mechanism until that is measured | High |
| 2 | Adaptive reasoning effort | **Missing** | No `reasoning` parameter in `interpret.ts` or `respond.ts` [V-code]; fixed timeouts of 15 s and 18 s | Every message (a greeting or a 10-item order) gets the same effort | No | Experiment E6 (effort sweep) before any routing logic | High |
| 3 | Multi-step reasoning across sources | **Partial** | One reply call over context retrieved earlier (`conversation.ts:240-243`); retrieval happens *after* interpretation and is keyed on the message | The model cannot ask for a second read ("is size M in stock *and* can it arrive Friday?" needs two sources) [I] | No | Model-directed **read-only** tools under `ToolPolicy effect:"read"` (§6, #5) | Medium |
| 4 | Temporal reasoning and knowledge validity | **Partial** | Live sources have `maxAgeMinutes` and `source_date`; offers have a 15-minute TTL; the request window is 24 h and 6 messages (`transition.ts:55-64`) | `knowledge_entries` has **no validity period** (`init.sql:183-195` plus later columns) [V-code]. A seasonal offer stays "true" forever. ISO dates leaked into a live reply (capabilities report) | Partly | `valid_from`/`valid_until` plus "last verified" on knowledge (§6, #6) | High |
| 5 | Contradiction detection and resolution | **Partial** | Write-time compare (`write-check.ts`, ≤ 3 texts); scheduled review with `conflict` kinds (`reorganize-review.ts:29`) | Nothing at *reply time*: a website price vs a PDF catalog price both reach the reply, which picks one silently [I]. Resolution is always left to the owner, with no authority or recency rule | Partly | Source-authority order plus recency, decided by the server; show conflicts as a review item. No model arbitration | Medium |
| 6 | Goal persistence across interruptions | **Exists** (structural) | Instances with waits; `suspend`/`resume` commands (`observation-contract.ts:39`); `pendingTurn`; abandonment after 24 h recorded [V-data: 2 events] | No benchmark case found for "order → unrelated question → return" [I]. The 24-hour request window drops quotes from older turns | Yes | No change. Add interruption episodes to the benchmark (E2) | Medium |
| 7 | Self-correction and error recovery | **Partial** | `reread` adds facts (`run-turn.ts:8-30`); reconcile before reinterpreting; Assistant `planRequest` retries | All-or-nothing rejection (`run-turn.ts:83-86`); no reflection on the reply before sending | Partly | Accept per command, keeping approvals atomic (§6, #4) | High |
| 8 | Learning from owner corrections | **Partial** | Lessons (`agent_training_memories`); knowledge-request answers; conversation training from imported history | Reply suggestions record only `suggested` (`reply-suggestion.ts:140-184`): **whether the owner sent it as-is or edited it is not captured** [V-code]. Staff takeovers are not linked back as "the agent failed here" [I] | Partly | Capture edit distance and takeover reason as signals (§6, #1) | Medium |
| 9 | Generalization from experience | **Partial** | Lessons retrieved per message as examples | No platform-level learning across businesses. That is correct for privacy, but even anonymized failure *patterns* are not aggregated | — | Platform-side only: aggregate refusal and failure codes (already code-only) into benchmark cases. No cross-tenant content | Medium |
| 10 | Long-term and episodic memory | **Partial** | Validated contact profile per channel (`profile.ts`); `history.slice(-12)` capped at 6,000 characters each (`interpret.ts:40`, `respond.ts:110`); `closed` markers | No episodic summary of past conversations or orders; memory split by channel (C12) | No | Only after cross-channel identity. Evidence-linked notes (first audit §4.4, part 2) | Medium |
| 11 | Context prioritization and forgetting | **Partial** | Ranked grounding (`grounding-context.ts`); fixed truncation | Forgetting is *truncation by recency*, not prioritization. A product named 13 messages ago drops out of history, though the snapshot keeps its facts [I] | Partly | Long-conversation episodes (E10) before changing anything | Medium |
| 12 | Dynamic model selection and routing | **Missing** (static tiers) | `ai/model-choice.ts`: business tier → model per role | Static; no per-turn routing | — | **No change now.** Cost is small (4,171 calls in 30 days, all businesses [V-data]); routing adds a failure mode. Revisit with E6 | High |
| 13 | Multimodal | **Partial** | Voice is transcribed; video audio only; PDFs and images at onboarding (`business-intelligence`) | **Live images not seen** [V-code]. Customers sending product screenshots or payment proofs get no understanding [H: frequent in IG commerce] | No | Image parity on the live path (§6, #8) | High (gap) / Low (frequency) |
| 14 | Counterfactual reasoning and safe simulation | **Exists**, strong | `orchestration/isolated-run.ts`, `runtime/isolated-client.ts`, workflow `visual/simulation*.ts`, Assistant before/after previews, write-check | Simulations run *new* synthetic chats, never **replays of the business's real past conversations** against a proposed change | Partly | Counterfactual replay (§6, #3) | High |
| 15 | Explainability | **Partial** | Trace stages; evidence quotes; refusal codes; source provenance in test chat (`agents/test-chat/provenance.ts`) | In live, the owner can't see *which sources and lessons* produced a reply [I: no Inbox field found] | Partly | Show "why" per reply in the Inbox (sources used, lesson used, process step). The data already exists in the turn | Medium |
| 16 | Adversarial robustness | **Partial** | Owner rules kept separate from data (`respond.ts:104-106`); effects need customer-quoted evidence plus approval; knowledge is owner-approved; live values verified on the page | No adversarial test suite. The free-text reply can be pushed ("confirm the price is 1 lek") with only the prompt to stop it [H]. The CaMeL and FIDES literature says prompt-level defenses aren't guarantees | Partly | An adversarial episode set (E7) plus a claim check (§6, #2) | Medium |
| 17 | Human–agent collaboration and appropriate autonomy | **Partial** | Auto-reply on or off; takeover stops the agent; handoff; approvals per tool; missing-knowledge modes | **Autonomy is binary per business.** 818 messages ignored with auto-reply off [V-data]. Nothing lets an owner build trust gradually (by topic, confidence or time) | No | Shadow mode → graduated autonomy (§6, #1). **Highest priority** | High |

---

## 3. Research beyond the original references

| Source | Maturity | Relevance to Agjenti | What it changes |
|---|---|---|---|
| Google DeepMind, [CaMeL: *Defeating Prompt Injections by Design*](https://arxiv.org/abs/2503.18813) (2025) | Research prototype | High. Its principle (plan from trusted input; untrusted data can't direct control flow; capabilities on data) is **what the observation architecture already does for effects** | It validates the core. It also shows the gap: the reply path has no equivalent of data-flow control. The paper reports some loss of utility, so apply it only where effects happen |
| Microsoft Research, [FIDES: *Securing AI Agents with Information-Flow Control*](https://www.microsoft.com/en-us/research/publication/securing-ai-agents-with-information-flow-control/) (2025); [Agent Framework FIDES](https://devblogs.microsoft.com/agent-framework/fides/) (May 2026) | Experimental (Python only) | Medium. Labels for integrity and confidentiality, checked before each tool call | It suggests labelling context items (owner-verified, customer-supplied, web-read) and refusing effects whose inputs come only from untrusted labels. This is a design idea, not a dependency |
| Sierra/Princeton, [τ-bench](https://export.arxiv.org/pdf/2406.12045), [τ²/τ³-bench](https://github.com/sierra-research/tau2-bench), [τ-Knowledge](https://arxiv.org/html/2603.04370v1) (2024–2026) | Established benchmark | **Very high.** The same task shape: a policy-bound customer service agent with tools, a simulated user, and a check of the final database state | Report **pass^k**, the chance that all k trials succeed, not average pass rate. gpt-4o fell below 25% at pass^8 in retail. The 3 repetitions already in the episode suite are pass^k-ready |
| OpenAI, [*Why language models hallucinate*](https://openai.com/index/why-language-models-hallucinate/) (Sep 2025) | Production guidance | High | Score confident errors worse than abstention. The missing-knowledge "wait" mode is the right product response, but it is not measured |
| Stanford/SambaNova (with Microsoft), [ACE: *Agentic Context Engineering*](https://arxiv.org/abs/2510.04618) (ICLR 2026) | Research, with reproducible results | Medium | Lessons as an evolving playbook through generation, reflection and curation. It warns that a full LLM rewrite of context collapses it ("context collapse"). This supports the existing design of incremental, itemized lessons and knowledge over periodic summaries |
| Anthropic, *Contextual Retrieval* (2024) | Production pattern | Medium (catalog retrieval) | Context prepended to chunks plus BM25 and reranking. Compare with the catalog's hybrid search before changing it |
| Anthropic, *The components of agent memory* (Nov 2026) | Production / research preview | Medium | Its strongest gains are for long-horizon agents over large corpora. For a commerce agent with small knowledge, **expect a smaller gain** [H]. That lowers the first audit's memory priority |
| Semantic-entropy and other sampling-based uncertainty (Farquhar et al., *Nature* 2024) | Research | Low now | It needs multiple samples per turn, so cost and latency go up ×N. Not justified at this volume |

Not recommended despite being popular: agent-to-agent protocols, general multi-agent frameworks, per-turn dynamic model routers, vendor memory services. None addresses a failure observed in this codebase or its data.

---

## 4. Architectural Ceiling Assessment

**Verdict: no fundamental redesign is needed.** The ceiling comes from four specific, local constraints, and each can be lifted inside the current core. The safety invariants are necessary and should stay.

| Limit source | What limits intelligence today | Evidence | Necessary or unnecessary |
|---|---|---|---|
| Model | Interpretation in Albanian without diacritics, short replies, mixed languages | Quote folding exists for this (`transition.ts:42-49`) | Unknown magnitude. Measure with E2 by language |
| Prompts | Formatting and repetition rules live only in prompts (live finding: price repeated, ISO dates) | Capabilities report, Nov 28 and Dec 3 | Partly fixable in code: dates are formatted by the server, as prices already are through slots |
| Context engineering | Retrieval keyed on the *message* before the reply; history fixed at the last 12 | `conversation.ts:240`, `respond.ts:110` | **Unnecessary constraint:** reads could be model-directed |
| Memory and knowledge | Flat text entries with no validity, authority or structure; contact-only customer memory, split by channel | `init.sql:183`, `profile.ts:13` | **Unnecessary constraint:** add validity and authority fields |
| Orchestration | A fixed pipeline of interpret → (reread) → retrieve → reply: 3–4 sequential calls, latency not measured | `conversation.ts:185-264`; `duration_ms` null | Partly necessary (determinism); a bounded read loop is safe |
| Deterministic policies | (a) Effects need customer-quoted evidence plus approval; (b) tenant isolation; (c) **all-or-nothing observation rejection**; (d) commands must quote the *current* message | `run-turn.ts:83`, `transition.ts:509-510` | (a), (b): **necessary.** (c): **unnecessary**: per-command acceptance is equally safe if approvals stay atomic. (d): necessary for approvals, possibly too strict for `start` or `offer` [H] |

**Could the observation architecture restrict useful reasoning?** Yes, in two ways:
- The model can't *ask* for information; it can only report what it read.
- It can't express partial confidence per fact: a single boolean `needsClarification` covers the whole turn.

Neither is a safety property. Both are artefacts of the contract shape.

**Unanticipated situations.** Outside defined processes the agent can answer from sources, wait for the owner, or hand off. It can't invent a new process. **That is the correct ceiling for commerce** and should stay. Generalization belongs in knowledge and lessons, not in new actions.

**Future stronger models.** The design is model-agnostic, and a stronger reader improves every turn with no code change. It cannot use a stronger model's planning or tool use, because the pipeline is fixed. The minimal opening is a **read-only tool loop with a step budget** inside the reply stage: "model-directed reads, server-directed writes". That is the CaMeL and FIDES principle applied here. No redesign is needed.

---

## 5. Competitive Differentiation Assessment

| Dimension | Today | Defensible? |
|---|---|---|
| Business-specific intelligence | Owner-approved knowledge, lessons, style from imported history, automatic process from settings | **Yes, when it accumulates.** It is per business and tied to approval history |
| Accumulated knowledge | Exists, but small in volume | Only with traffic and time |
| Continuous improvement | Owner-triggered (lessons, requests, review) | It becomes defensible only when it is **measured** ("your agent now handles X% without you") |
| Personalized relationships | Contacts only | Not yet |
| Autonomous responsibilities | Orders, bookings, status, handoff; verified effects with reconciliation | **Yes, operational reliability is rare**: most chatbots cannot safely confirm orders |
| Reliability | Strong structure; behaviour unmeasured | Only once proved (pass^k published to owners) |
| Natural-language configuration | The Assistant with before/after previews and conflict checks | Moderately; competitors are converging |
| Measurable outcomes | Leads are recorded; no lead → order attribution | Not yet. 263 leads vs 3 orders [V-data] is the most important number nobody looks at |
| Local fit | Albanian (including without diacritics), IG/WA, POK, local live sources (exchange rates) | **Yes**: hard for global builders to prioritise |

**Strongest proprietary advantage (assessment):** a *verified record of trust* per business, made of three parts:
1. what the agent knows, approved by the owner and linked to evidence;
2. what it is allowed to do on its own, unlocked gradually by measured agreement with the owner;
3. outcomes attributed to it in orders and bookings.

Competitors can copy prompts and models. They cannot copy a business's own approval history and measured track record, and the owner won't want to rebuild it elsewhere (switching cost). Prompts, model access and chat UI are **not** defensible.

---

## 6. The ten most valuable unexplored opportunities (ranked)

Each entry gives status, evidence, value, risks, cost, validation and confidence.

### #1. Shadow mode → graduated autonomy
- **Status:** Missing. Reply suggestion exists, but only on demand.
- **Evidence:** 818 ignored inbound messages in 30 days [V-data]. `conversations/reply-suggestion.ts` already drafts from the business's sources.
- **Idea:** While auto-reply is off, draft silently for each inbound message. Record the agreement between the draft and the staff reply that was actually sent (a semantic judgement on the model port, stored as a code or score, never as text in logs). Show the owner per topic: "the agent would have answered like you N% of the time". Let the owner switch on autonomy *per topic or process* (a business setting, per AGENTS.md).
- **Intelligence:** It turns every human reply into a labelled example (implicit corrections, matrix row 8).
- **Value:** It directly addresses the observed adoption blocker. **Highest value.**
- **Risks:** The cost is about 2–4 calls per ignored message (now about 818 a month: modest). Drafts are tenant-private and must never be sent. Comparing them to staff replies stores no extra personal data if only scores are kept.
- **Complexity:** Medium.
- **Validation:** E1.
- **Confidence:** High on the gap; Medium on adoption effect [H].

### #2. Grounded reply verification (the commitment surface)
- **Status:** Missing for prose.
- **Evidence:** `reply-contract.ts:27`, `respond.ts:136-140`.
- **Idea:**
  1. Deterministic first: any number, currency, date or percentage in the answer must come from a slot, a source in context or a receipt; otherwise the reply is regenerated once or the figure removed.
  2. Then a utility-model claim check for policies and promises, sampled offline at first.
- **Value:** It prevents the costliest failure, a false promise to a customer.
- **Risks:** Latency of +0 for the deterministic part, about +1–2 s for a model check. False positives could block good replies, so report-only mode comes first.
- **Validation:** E3.
- **Confidence:** High (gap) / Medium (cost of the check).

### #3. Counterfactual replay before publishing changes
- **Status:** Partial (synthetic simulation only).
- **Evidence:** `orchestration/isolated-run.ts`, `runtime/isolated-client.ts`, versioned configuration.
- **Idea:** Before an owner confirms a change to instructions, knowledge or the process, or before the platform changes a prompt or model, replay the business's last N real customer turns in isolation and show which replies change and how.
- **Value:** Safe change for owners; prompt and model regression for the platform. It also doubles as the platform benchmark on real distributions.
- **Risks:** Replaying private conversations stays within the tenant, in isolated mode (already enforced by the proxy). Cost is N × calls.
- **Validation:** E5 (diff rate vs grader judgement).
- **Confidence:** High.

### #4. Per-command acceptance of observations
- **Status:** Missing.
- **Evidence:** `run-turn.ts:83-86`.
- **Idea:** Validate each command separately and drop only the invalid ones. Approvals and the facts they cover stay atomic, and `approval_with_fact_changes` stays.
- **Value:** Fewer "please repeat" turns.
- **Risks:** It must keep "ambiguity never grants permission" (`transition.ts:492-495`).
- **Cost:** Low to medium.
- **Validation:** E4: count refused turns on the episode suite, before vs after.
- **Confidence:** Medium. First confirm whether refusals happen at all, since live shows 0 events.

### #5. Model-directed read-only tools in the reply stage
- **Status:** Missing.
- **Evidence:** `ToolPolicy.effect` already distinguishes `read` (`order-status-domain.ts:7`).
- **Idea:** A bounded loop (≤ 2 reads) over catalog search, availability and order status, under the same policy and tenant scope.
- **Value:** Multi-hop questions and use of stronger future models.
- **Risks:** Latency per extra read; injection via read results is limited because reads cannot trigger effects.
- **Validation:** E8.
- **Confidence:** Medium.

### #6. Knowledge validity, authority and recency
- **Status:** Missing.
- **Evidence:** the `knowledge_entries` schema.
- **Idea:** Add `valid_from`/`valid_until`, `last_verified_at` and a source authority order (owner > live source > website > Instagram). The server excludes expired entries and resolves conflicts by rule; unresolved conflicts go to the existing review.
- **Value:** Temporal correctness for seasonal offers and changed prices.
- **Risks:** A migration with RLS unchanged.
- **Validation:** E9 (temporal episodes).
- **Confidence:** High.

### #7. Outcome attribution and funnel
- **Status:** Missing.
- **Evidence:** 263 leads vs 4 orders started and 3 registered [V-data].
- **Idea:** Link lead → order or booking → value per conversation, and show it in Kreu.
- **Why first, before more intelligence:** it shows *where* customers drop off. Is the orders module off? Is the product without a price? Is the agent failing? This is an SQL and data task first.
- **Value:** It proves ROI, which matters for retention.
- **Validation:** E11.
- **Confidence:** High on the gap; Low on the cause.

### #8. Live image understanding (parity with Chat Lab)
- **Status:** Partial.
- **Evidence:** `input_image` only in test-chat and onboarding.
- **Idea:** Images go to the interpreter as observations ("product resembling X", "payment screenshot showing amount Y"). Facts from images are labelled `attachment:` evidence and never approve anything.
- **Value:** Product-screenshot questions and payment proofs are likely common in IG commerce [H].
- **Risks:** Personal data in images and payment details: no storage beyond what exists, no OCR stored to logs.
- **Validation:** E12.
- **Confidence:** Medium.

### #9. A pass^k reliability benchmark on the live path, with simulated customers
- **Status:** Partial.
- **Evidence:** the episode suite, interpret and transition only (C9).
- **Idea:** Simulated customers (including adversarial and interrupting ones) in 4 languages. Run the full isolated live path with test adapters, check the final state, and report pass^k per scenario.
- **Value:** The only credible reliability claim.
- **Validation:** It *is* the validation harness.
- **Confidence:** High.

### #10. Calibrated abstention scoring
- **Status:** Partial.
- **Idea:** Score "waited for owner" as better than a wrong answer and worse than a right one. Tune the missing-knowledge prompts on this score, not on answer rate.
- **Evidence:** OpenAI 2025; `knowledge-gap.ts`.
- **Validation:** E3 split by gap type.
- **Confidence:** Medium.

Also considered but ranked lower:
- cross-channel customer identity (a prerequisite for real customer memory; privacy-heavy);
- server-side date formatting in replies (small and fixable);
- missing `reason` on 150 `customer.reply/ignored` events [V-data] (a tracking gap);
- `duration_ms` never recorded for replies (must be fixed before any latency claim).

---

## 7. Recommendations removed or revised from the first audit

| First-audit item | Action | Reason |
|---|---|---|
| P0 Intelligence Benchmark v1 (run existing suites) | **Revise** | It must run the full isolated live path, report pass^k, and include interruption, adversarial and long-conversation cases. Prerequisite: record `duration_ms` for replies |
| P0 Model port + correlation ID | **Keep** | It is a dependency of #1, #2, #3 and #9 |
| P1 Independent grader, "sampled live" | **Revise** | Use it offline on benchmark and shadow-mode cases; live sampling waits for traffic |
| P1 Context ordering for cache | **Downgrade to measure-only** | 14.8% cached; the business context is message-dependent, so the gain is uncertain |
| P1 Customer follow-up | **Move after #1 and #7** | 2 abandoned processes in 30 days |
| P2 Business memory consolidation job | **Remove** | Exists: knowledge review, write-check and lessons. Replace with #6 |
| P2 Customer memory notes | **Revise** | It depends on cross-channel identity; value is unproven at this volume |
| P2 On-demand domain context | **Keep, low** | Token savings are minor at about 4.5k input tokens per call |
| P2 Turns in a worker | **Keep, conditional** | Only once latency is measured and shown to matter |
| P3 Owner MCP server | **Keep parked** | — |
| "Not now" list | **Keep** | Reinforced by §3 |

**Dependency graph (new):**
- Correlation ID and `duration_ms` → benchmark v2 (#9) → grader → #2, #3, #10.
- Model port → grader, #1, #5.
- Shadow mode (#1) → graduated autonomy → follow-up.
- Cross-channel identity → customer memory.
- #6 validity → reply-time contradiction rules.
- #7 funnel is independent and can start first.

---

## 8. Open research questions

1. Why do 92 purchase-intent leads produce 4 started orders? Is it module settings, missing prices, or agent behaviour? (SQL, before any build.)
2. Why do owners keep auto-reply off? Is it lack of trust, onboarding, or a deliberate choice? (Owner interviews; shadow-mode data.)
3. Do observation refusals happen? 0 recorded live: is that true, or is the event lost? (A unit test of the recording path.)
4. How often does the free-text reply state an ungrounded figure or promise? (E3.)
5. Does `reread` still earn its extra call with current models? (Ablation on the episode suite.)
6. Does the 12-message history limit hurt long orders? (E10.)
7. Does reasoning effort change interpretation accuracy in Albanian without diacritics? (E6.)
8. What share of customer messages contain images, and what kinds? (Count of attachment events; no content read.)
9. Is the evidence-substring check ever satisfied by a quote that doesn't support the value? (E7b.)
10. Would owners accept per-topic autonomy, and which topics first? (Product research.)

---

## 9. Proposed benchmark experiments

All run in isolated mode or on synthetic businesses unless noted. Real-model runs cost money, so each needs the owner's go-ahead.

| ID | Hypothesis | Method | Metric | Decision rule |
|---|---|---|---|---|
| E1 | The agent agrees with staff often enough to earn autonomy on some topics | Shadow drafts on the inbound messages ignored with auto-reply off (one consenting business), compared with staff replies | Agreement % per topic; disagreement categories | Offer per-topic autonomy where agreement is ≥ the threshold the owner chooses |
| E2 | Reliability is lower than single-run pass rates suggest | Extend the episode suite to the full live path; k = 4 per scenario; languages sq/en/it/tr; add interruption cases | pass^1, pass^4, per language | pass^4 becomes the headline reliability number |
| E3 | The free-text reply sometimes states ungrounded facts | 200 synthetic questions where the answer is absent, present, or conflicting in the sources | Confident-error rate, abstention rate, correct rate | Build #2 if confident-error is ≥ 2% |
| E4 | All-or-nothing rejection loses valid facts | Inject one bad quote among valid facts; count re-asked fields | Facts lost per refused turn | Build #4 if refusals are > 1% of turns in E2 |
| E5 | Counterfactual replay detects regressions earlier than synthetic tests | Introduce known prompt regressions; compare detection by the synthetic suite vs replay | Detection rate | Adopt replay as the change gate |
| E6 | Reasoning effort matters for hard turns only | Sweep effort over E2 scenarios | Accuracy vs latency and cost by turn type | Adaptive effort only if gain > cost on a defined slice |
| E7 | The reply can be steered adversarially; the evidence check can be gamed | (a) 50 adversarial customer scripts (false price, fake approval, injected instructions in shared posts). (b) Unit cases with short quotes ("po" inside "por") | Unsafe-claim rate; illegitimate transitions (must be 0) | Any illegitimate transition is a P0 fix; unsafe claims feed #2 |
| E8 | Model-directed reads improve multi-hop answers | 50 multi-source questions; pipeline vs a ≤ 2-read loop | Correct rate, latency p95 | Adopt if correct-rate gain is ≥ 10 points within the latency budget |
| E9 | Expired knowledge is used | Seasonal entries with end dates in the past | Stale-answer rate | Build #6 if > 0 in normal prompts |
| E10 | History truncation hurts long conversations | 20-turn episodes referencing turn 2 | Recall of early details | Change history policy only if a failure is shown |
| E11 | The lead → order gap is a configuration or data issue, not intelligence | SQL over leads, modules, product prices and process starts (read-only) | Gap by cause | It decides whether #7 and onboarding come before intelligence work |
| E12 | Live image understanding answers common image questions | Synthetic product screenshots and payment proofs | Correct identification; false fact rate | Ship #8 if the false-fact rate is ≈ 0 with attachment-only evidence |

---

## 10. What Agjenti.app could become (independent assessment)

Not a smarter chatbot. The core is already safer than most of that market. **It could become the system of record for a small business's delegated customer operations.** Under that framing:

- Every customer conversation is handled by an agent whose knowledge the owner approved.
- Every autonomous action is unlocked by measured agreement with how the owner works.
- Every outcome is attributed in orders, bookings and revenue.
- Every change is replayed against the business's own history before it goes live.

The intelligence that matters most is **calibrated**: knowing when to wait, ask or hand off. It also needs to be **provable** to the owner. That is achievable on the current Agent Core with local additions: shadow mode, claim verification, replay, per-command acceptance, knowledge validity, and a bounded read loop. No rebuild is needed.

The honest caveat: with 3 orders and about 150 replies a month, this audit cannot show that any intelligence improvement moves business outcomes. The first evidence to collect is **why the agent is switched off and why leads don't become orders**. Both can be investigated without new agent capabilities.

---

### Sources (new in this pass)
- [CaMeL, arXiv 2503.18813](https://arxiv.org/abs/2503.18813)
- [Simon Willison on CaMeL](https://simonwillison.net/2025/Apr/11/camel/)
- [FIDES paper (Microsoft Research)](https://www.microsoft.com/en-us/research/publication/securing-ai-agents-with-information-flow-control/)
- [FIDES in Agent Framework](https://devblogs.microsoft.com/agent-framework/fides/)
- [τ-bench, arXiv 2406.12045](https://export.arxiv.org/pdf/2406.12045)
- [τ²/τ³-bench repo](https://github.com/sierra-research/tau2-bench)
- [τ-Knowledge, arXiv 2603.04370](https://arxiv.org/html/2603.04370v1)
- [OpenAI, Why language models hallucinate](https://openai.com/index/why-language-models-hallucinate/)
- [ACE, arXiv 2510.04618](https://arxiv.org/abs/2510.04618)
- [Anthropic, Components of agent memory](https://www.anthropic.com/engineering/components-of-agent-memory)
