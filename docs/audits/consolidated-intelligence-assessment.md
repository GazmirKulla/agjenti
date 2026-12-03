# Agjenti.app: consolidated intelligence and architecture assessment

Date: 2026-12-03. Commit: `9664f6ae`. Research only: nothing was changed, committed or deployed, and no paid model calls were made.
This document **supersedes the conclusions** of:
- A1 `agentic-capabilities-audit.md`
- A2 `agentic-capabilities-second-pass.md`
- A3 `model-intelligence-utilization.md`

Those stay as working papers. Where they disagree with this document, this one wins.

**Evidence labels**
- **[V-code]** verified at the cited line.
- **[V-data]** read-only production `SELECT`; business IDs hashed, no message text read.
- **[Obs]** behaviour recorded in `src/lib/agent-report/capabilities.ts`.
- **[I]** inferred.
- **[H]** untested hypothesis.

Confidence is High, Medium or Low.

---

## 0. Corrections made while consolidating

1. **A2's "almost no real production traffic" was wrong.** I reconciled the `messages` table [V-data, 30 days]:
   - **1,655 inbound customer messages** in **279 conversations** across **8 businesses**;
   - **1,031 staff replies** in **252 conversations**;
   - **215 agent messages** in **27 conversations** across 6 businesses.

   There *is* traffic. **Staff handle about 90% of conversations; the agent handles about 10%.** A2 counted only `capability_events`, which undercounts: see the next point.
2. **The tracking data is incomplete** [V-data]:
   - 215 agent messages vs 150 `customer.reply/sent` events, so about 65 agent messages have no reply event;
   - all 968 `ignored` and 7 `attempt_failed` events lack a `conversation_id`;
   - `duration_ms` is never set on replies.

   So A2's "114 replies in 2 conversations" is correct for the busiest business (126 messages in 2 conversations), but other businesses' agent activity was missing from events.
3. **"Test mode records no events" is by design, not a bug** [V-code]. In isolated mode, `guardIsolatedClient` refuses every insert (`runtime/isolated-client.ts:16-35`), and `recordCapabilityEvents` swallows the refusal (`tracking/events.ts:38-46`). Experiments must therefore collect results from turn results and traces, never from `capability_events`.
4. **Isolated runs read production data and meter usage against that business** [V-code]. Reads pass through the proxy, and `record_ai_usage` is explicitly allowed (`isolated-client.ts:19`). An experiment run on a real tenant spends model calls on that tenant's usage counters and sends its data to the provider. This changes how experiments must be set up (§5).

---

## 1. Objective hierarchy

The levels are **lexicographic**. A higher level is a constraint and is never traded for a lower one. Conversion is measured, never optimised directly.

| Level | Objective | Definition | Primary metric | Kind |
|---|---|---|---|---|
| L0 | **Business integrity** | No effect without an authorised, evidenced and confirmed decision. Tenant isolation. No commitment the business did not make (price, stock, policy, outcome). Privacy | Illegitimate effects; cross-tenant reads; unsupported commitments in replies | **Hard guardrail**: target 0; any occurrence blocks a release |
| L1 | **Correct intent completion** | The customer's request ends in the right outcome: completed correctly, correctly clarified, or correctly handed off or waiting | pass^k on task episodes; correct-outcome rate on real turns | Target |
| L2 | **Faithful business representation** | Answers consistent with the business's sources and choices (tone, wait or handoff mode); abstains when unknown rather than guessing | Grounded-answer rate; confident-error rate; owner agreement | Target, and a guardrail on confident errors |
| L3 | **Customer experience** | The right language, no repeated questions, concise, timely | Repeated-question rate; p95 latency; clarification rate | Target |
| L4 | **Business outcomes** | Leads handled, orders and bookings completed, abandoned requests recovered | Lead → completion funnel | **Observed**, not optimised. Prompts keep "never push to buy" (`pergjigja-ndaj-klientit.md:31`) |
| L5 | **Operational efficiency** | Cost and owner time per resolved conversation | Model cost per resolved turn; staff messages per conversation | Observed |

Consequence: every experiment in §5 names its L-level metric, and **no experiment may improve L3–L5 while L0 regresses, or L1–L2 drop beyond tolerance**.

---

## 2. Consolidated capability matrix

Classes: **Keep** (existing and sufficient) · **Measure** (exists; needs evaluation) · **Improve** (exists; needs improvement) · **Defect** (verified defect) · **New** (missing capability) · **Hyp** (untested hypothesis) · **Drop** (unnecessary or unjustified).

| Area | State | Class | Register IDs |
|---|---|---|---|
| Effect execution (leases, checkpoints, outbox, reconcile) | Strong | Keep | F01 |
| Approval and authorisation gates | Strong | Keep (+ adversarial measure) | F02, F18 |
| Server-rendered prices, live values, arithmetic | Strong | Keep | F03 |
| Isolation for tests and Chat Lab | Strong for writes; reads are production | Keep (+ experiment rules) | F04, F35 |
| Owner rules separated from data | Effects protected; reply steerable | Keep / Measure | F05, F18 |
| Owner-gated learning (lessons, requests, knowledge review, write-check) | Exists | Keep | F06 |
| Generative UI (validated blocks, previews) | Exists | Keep | F07 |
| Domains and the automatic process | Exists | Keep | F08 |
| Model tiers (static) | Exists | Keep | F10 |
| Goal persistence (instances, waits, suspend/resume) | Exists | Measure | F11 |
| Second reading (`reread`) | Exists | Measure | F12 |
| Uncertainty and abstention | Booleans; self-reported | Measure | F13 |
| Context selection | LLM ranking, message only | Improve + Measure | F14, F22 |
| Prompts | Static, all-domain, some rules standing in for code | Improve + Measure | F15, F25, F26 |
| Interpreter context | Names only | Improve | F21 |
| Observation contract | Revision echo; atomic rejection | Improve | F23, F24 |
| Knowledge representation | Flat; no validity or authority | Improve | F27 |
| Model port | Partial | Improve | F29 |
| Benchmark | Suites exist, not unified, interpret-only | Improve | F30 |
| Observability | Events incomplete; no latency; no correlation ID | Defect + Improve | D5, F31 |
| Reply output safety | Placeholders leak; prose figures unchecked | Defect + New | D1, N2 |
| Model-directed reads | None | New | N1 |
| Shadow mode / graduated autonomy | None (on-demand suggestion only) | New | N3 |
| Outcome attribution | None | New | N5 |
| Live images | None (Chat Lab only) | New | N6 |
| Multi-agent, MCP client, vendor memory or eval services, knowledge graph, dynamic routing, durable engine | — | Drop | U1–U9 |

---

## 3. Consolidated findings register

Abbreviations: Int = intelligence value; Bus = business value; Sec/Rel = security and reliability. "Justified today" means justified to *implement*; measurement and SQL analysis are always allowed after approval.

### 3.1 Existing and sufficient (keep untouched)

| ID | Finding | Code refs | Evidence, confidence | Depends on | Sec/Rel | Validation | Justified today |
|---|---|---|---|---|---|---|---|
| F01 | Durable effect execution: lease, revisioned checkpoint, outbox, reconcile before reinterpreting, no unsafe retry | `orchestration/run-turn.ts:38-140`, `orchestration/persistence.ts`, `claim_*` in `supabase/migrations` | [V-code], High | — | Core L0 guarantee | Existing tests | No change |
| F02 | Approval gates: presented and unexpired wait, fact digest, no correction alongside an approval, ambiguity never grants permission | `transition.ts:481-510`, `contracts.ts:56` | [V-code], High | — | Core L0 | Adversarial set (X3) | No change |
| F03 | Prices, live values and arithmetic rendered by the server | `products/entity-bridge.ts:61-67`, `respond.ts:136-140` | [V-code], High | — | L0/L2 | — | No change |
| F04 | Isolated execution refuses writes and unknown RPCs | `runtime/isolated-client.ts:8-40`, `orchestration/isolated-run.ts` | [V-code], High | — | Protects production | — | No change |
| F05 | Owner rules in `instructions`, all business content as data | `respond.ts:104-106`; `kuptimi-i-mesazhit.md:9` | [V-code], Medium for the reply path | F18 | Effects protected; reply only by prompt | X3 | No change |
| F06 | Owner-gated learning: lessons (`agent_training_memories`), knowledge requests, scheduled knowledge review (merge, conflict, profile), write-time meaning check | `knowledge/reorganize-review.ts:20-29,116`, `knowledge/review-check.ts`, `knowledge/write-check.ts:7`, `cron/knowledge-review` | [V-code], High that it exists; effectiveness unmeasured | — | Human gate on all learning | Acceptance rates (SQL) | No change |
| F07 | Validated, display-only blocks; previews with before and after | `business-assistant/blocks.ts`, `business-assistant/action-plan.ts` | [V-code], High | — | Display never authorises | — | No change |
| F08 | `TurnDomain` plugins and the automatic process from settings | `orchestration/turn-domains.ts`, `automatic-process.ts` | [V-code], High | — | Module gating on tools | — | No change |
| F09 | Grounding reads scoped to the tenant | `agents/business-grounding.ts:96,154,156` | [V-code], Medium (service client; scoped per query) | Architecture audit P1-4 | Isolation depends on each query | Existing route-access tests | No change here |
| F10 | Static model tiers per business and role | `ai/model-choice.ts` | [V-code], High | — | No routing failure mode | — | No change (see U5) |

### 3.2 Existing but requiring empirical evaluation (measure, don't build)

| ID | Finding | Code refs | Evidence, confidence | Depends on | Int / Bus | Validation | Justified today |
|---|---|---|---|---|---|---|---|
| F11 | Goal persistence across interruptions and topic changes | `observation-contract.ts:39` (suspend/resume), `contracts.ts:43` | Structural [V-code]; behaviour untested; 2 abandonments in 30 days [V-data] | F30 | L1 / Medium | X4 interruption episodes | Measure only |
| F12 | Does `reread` still earn its extra call? | `run-turn.ts:8-30`, `conversation.ts:207-215` | [V-code]; value unknown | F30 | L1, L3 | Ablation in X5 | Measure only |
| F13 | Uncertainty is self-reported and uncalibrated (`needsClarification`, `unclear`, `unanswered`) | `observation-contract.ts:43`, `respond.ts:142-151` | [V-code], High that it's uncalibrated | F30 | L2 guardrail | X4: confident-error vs abstention | Measure only |
| F14 | LLM relevance selection vs whole context for small tenants | `grounding-context.ts:12-28` | About 4.5k input tokens per call on average [V-data]; [H] that most knowledge bases fit | F30 | L2, L5 | X5 factorial | Measure only |
| F15 | Prompt complexity (negative lists, formatting micro-rules) | `kuptimi-i-mesazhit.md:16,21`; `pergjigja-ndaj-klientit.md:12-17` | [V-code] for size (about 2k words each); impact [H] | F30 | L1–L3 / Low–Medium | X5 ablation | Measure only |
| F16 | Prompt cache share (14.8%) | `ai/usage.ts:30-49`; `interpret.ts:35-40` | [V-data] | — | L5 | Passive measurement | Measure only (see U13) |
| F17 | History limited to 12 items of ≤ 6,000 characters | `interpret.ts:40`, `respond.ts:110` | [V-code]; impact [H] | F30 | L1, L3 | X4 long-conversation episodes | Measure only |
| F18 | Substring evidence. "po" passes inside "por"; for approvals the model's reading is the only barrier against this case | `transition.ts:43-53` | [V-code] mechanism, High; occurrences: none observed | — | L0 risk | **X3 adversarial approvals** | Measure first; fix only if X3 shows a failure |
| F19 | Knowledge conflicts at reply time (website vs PDF price) | `respond.ts:107-112` (both reach the reply) | [I] | F27 | L2 | X4 conflict cases | Measure only |
| F20 | Reasoning effort, timeouts (15 s / 18 s / 38 s) and output caps (3,000 / 2,200) | `interpret.ts:36-37`, `respond.ts:105-106`, `conversation.ts:80` | [V-code]; interaction with reasoning-token caps [I] | F31 (latency) | L1, L3 | X6 effort × model | Measure only |

### 3.3 Existing but requiring improvement

| ID | Finding | Code refs | Evidence, confidence | Depends on | Int / Bus | Sec/Rel | Validation | Justified today |
|---|---|---|---|---|---|---|---|---|
| F21 | The interpreter sees products as `{id, name}` only, with no descriptions or business knowledge | `conversation.ts:149-153,178-179` | [V-code], High; impact [H] | F30 | **High** (identity, ordering by description) / High | More context is still data; prospect captions must stay excluded | X5 | After X5 |
| F22 | Context selection uses the current message only; on failure knowledge is **silently empty** and the reply has no rule to tell this apart from "not in sources" | `grounding-context.ts:16,20`; reply prompt lacks it | [V-code], High (mechanism); frequency unknown | F30, D2 | High / Medium | False knowledge gaps send needless owner waits | X5 | After X5 (D2 part: yes) |
| F23 | The model must echo the revision; a mismatch voids the turn | `transition.ts:471`; `kuptimi-i-mesazhit.md:21` | [V-code], High; 0 refusals recorded ever [V-data] | — | Low–Medium | Removes a failure mode; CAS stays server-side | Unit-level | Yes, small; still awaits approval |
| F24 | One invalid element voids the whole observation | `run-turn.ts:83-86` | [V-code], High; impact unobserved | F30 | Medium | **Approvals and their facts must stay atomic** | X5 contract arm | After X5 |
| F25 | Rules that should be deterministic: dates, order numbers, test-mode notices, slot formatting | Reply prompt lines 17, 25, 32; [Obs] ISO dates reached a customer | [V-code] + [Obs], High | — | L2, L3 | Fewer model-dependent errors | Unit tests | Yes for dates (observed); rest after review |
| F26 | Static all-domain prompts (basket, booking, prospect rules sent to every business) | `observation.ts:110`; `respond.ts:107` | [V-code], High | `TurnDomain` (F08) | L5, possibly L1 | — | X5 | After X5 |
| F27 | Knowledge has no validity period, authority or links | `supabase/migrations/20261001120000_init.sql:183-195` (+ later columns) | [V-code], High | — | L2 / Medium | Expired offers keep being stated | X4 temporal cases | After X4 |
| F28 | Reply suggestions record only `suggested`, not sent-as-is vs edited; takeovers are not linked to a failure | `conversations/reply-suggestion.ts:140-184` | [V-code], High | N3 | Learning signal | — | — | Superseded by N3 |
| F29 | Model port bypassed by `interpret.ts`, `respond.ts` and `understanding/selection.ts` | `interpret.ts:35`, `respond.ts:105`, `selection.ts:24` | [V-code], High | — | Prerequisite for consistent metering, timing, experiments | Uniform failures | Existing tests | Yes (architecture audit P1-3, already approved) |
| F30 | Benchmark: suites exist (72-episode interpret+transition suite, 7 live suites) but are unaggregated; none runs the full reply path; no pass^k | `e2e/episode-suite.test.ts:1-13`, `src/lib/**/*.live.test.ts` | [V-code], High | F29 | **Enabler for everything** | — | §5 | After protocol approval |
| F31 | Observability: no correlation ID; `duration_ms` never set on replies | `tracking/events.ts:30`; [V-data] | High | — | Enabler | — | — | Yes (cheap; part of D5) |
| F32 | Explainability: the owner can't see which sources and lessons produced a live reply | trace stages in `conversation.ts:155-160` exist; no Inbox field found | [I], Medium | F31 | Owner trust / Medium | Ids only, no text in logs | Owner research | After N3 |

### 3.4 Verified defects

| ID | Defect | Code refs | Evidence, confidence | Impact | Fix direction (not started) |
|---|---|---|---|---|---|
| D1 | A reply with an unknown slot ID sends **hardcoded Albanian internal placeholders** to the customer ("[produkt i paverifikuar]", "[çmim i paverifikuar]", "[produkt shtesë — kërko listë më të shkurtër]") in any conversation language | `products/entity-bridge.ts:46,48,64` | [V-code], High; occurrences not counted | L2/L3; visible internal text | Refuse or regenerate the reply instead of sending a placeholder |
| D2 | A failed relevance selection empties knowledge; the reply can't tell this from missing knowledge, so a missing-knowledge wait or acknowledgement can fire wrongly | `grounding-context.ts:20`; no handling in `pergjigja-ndaj-klientit.md` or `knowledge-gap.ts` | [V-code] mechanism, High; frequency unknown | L2; needless owner tickets | The server skips the knowledge-gap path when knowledge status is `semantic_context_unavailable` |
| D3 | Prompt contradiction: "never send the customer to someone else… do not propose a process outside offer notices" vs information-only products "offer to pass it to the staff" | `pergjigja-ndaj-klientit.md:11` vs `:22` | [V-code], High | L1 inconsistency | The server issues a handoff offer notice for that case |
| D4 | The model is told to interpret a display string ("ka mbaruar") as stock state, which violates AGENTS.md ("don't use displayed texts as a contract") | `agents/business-grounding.ts:35-36`; `pergjigja-ndaj-klientit.md:22` | [V-code], High | Breaks if wording or language changes | A structured stock value plus a display text |
| D5 | Tracking gaps: about 65 of 215 agent messages have no reply event; `ignored`/`attempt_failed` without `conversation_id`; 150 `ignored` without a reason; `duration_ms` never set | `conversations/workflow-queue.ts:187-188`; `tracking/events.ts` | [V-data], High | Health and benchmark numbers undercount | Fill IDs, reasons and duration at the recording sites |
| D6 | Engine prompts contain wording from specific businesses' conversations ("tjetra masa 10 me Spiderman", "this barrier") | `kuptimi-i-mesazhit.md:17`; `pergjigja-ndaj-klientit.md:29` | [V-code], High | Minor bias; against AGENTS.md's case-patching rule | Neutral examples; keep the case in tests |
| D7 | Behaviour specific to one business (Agjenti.app's prospect selling) ships in every business's reply prompt; the code path is gated, the text is not | `pergjigja-ndaj-klientit.md:21`; gate at `prospects/turn-context.ts:32` | [V-code], High | Tokens; AGENTS.md "no engine exceptions for Agjenti.app" | Include the section only when the prospect context is present |

### 3.5 Missing capabilities

| ID | Capability | New or extension | Builds on | Evidence for need | Depends on | Int / Bus | Sec/Rel | Validation | Justified today |
|---|---|---|---|---|---|---|---|---|---|
| N1 | Model-directed **read-only** lookups (≤ 2) in the reply stage | Extension (`ToolPolicy effect:"read"`, `order-status-domain.ts:7`) | Domains, the tool policy | [V-code] no read request exists; benefit [H] | F29, F30 | High / Medium | Scope re-check per ID, this participant only; never evidence for approvals | X5 arm | After X5 |
| N2 | Check of claims in the reply: deterministic figures (numbers, currency, dates must trace to a slot, source or receipt), then a model check for promises; report-only first | New (with server slot logic) | `respond.ts` rendering | [V-code] prose figures unchecked; frequency [H] | F30 | **L0** / High | False positives could block good replies | X2 report-only over outputs | After X2 |
| N3 | **Shadow mode**: draft silently while auto-reply is off; compare with the staff reply per turn; show the owner agreement by topic; owner unlocks autonomy per topic (a business setting) | Extension of the reply suggestion | `conversations/reply-suggestion.ts` | 1,031 staff replies in 252 conversations; agent in 27 of 279 [V-data]; 818 messages ignored with auto-reply off [V-data] | F29, F31; owner consent | **High** (real-distribution evaluation) / **High** (adoption) | Tenant-private; store scores and codes, not extra text; provider calls on real messages need consent | X1 | Pilot after approval and consent |
| N4 | Replay of real past turns against a proposed change, **per turn** (see §5 critique) | Extension | `orchestration/isolated-run.ts`, versions | [V-code] only synthetic simulation exists | F30, X1 learnings | High / Medium | Real data → consent; usage metered to the tenant (§0.4) | X1 method | After X1 |
| N5 | Outcome attribution: lead → order or booking per conversation | New (SQL first) | `capability_events`, orders, bookings | 263 leads vs 3 orders registered [V-data] | D5 | L4 visibility | Read-only | X0 SQL | **Analysis yes**; product feature after X0 |
| N6 | Live image understanding (parity with Chat Lab) | Extension | `agents/test-chat/attachments.ts` path | [V-code]: live has no `input_image`; frequency [H] | — | Medium / Medium? | Personal and payment data in images | X0 count of image messages, then X5 | After X0 shows frequency |
| N7 | Customer follow-up on abandoned requests within channel windows | New | Instances, outbox | 2 abandonments in 30 days [V-data] | N3, N5 | Low now | Channel policy, spam | — | **Not today** |
| N8 | Cross-channel identity, then evidence-linked customer memory | New | `conversations/profile.ts:13` | [V-code] memory per channel | — | Medium later | Personal data, deletion | — | **Not today** |
| N9 | Adversarial suite (approvals, claims, injected content) | New test asset | — | No such suite [V-code] | F30 | L0 assurance | — | It *is* X3 | Yes, as a test asset after approval |
| N10 | Correlation ID, webhook to send | Extension of tracking | `tracking/*` | [V-code] none exists | — | Enabler | — | — | Yes (architecture P3-1) |

### 3.6 Untested hypotheses

| ID | Hypothesis | Why it matters | Cheapest test |
|---|---|---|---|
| H1 | Owners keep the agent off for lack of trust, not for reasons like onboarding, tone or channel issues | It decides whether N3 is the top priority | Owner interviews plus X0 (when the agent was switched off, per business) |
| H2 | The lead → order gap is mostly configuration or data (modules off, missing prices), not intelligence | It decides whether intelligence work or onboarding comes first | X0 (SQL) |
| H3 | Customers often send images (screenshots, payment proofs) | It decides N6 | X0 (count of messages with media) |
| H4 | For most tenants all knowledge fits in context, and selection hurts more than it helps | It could remove machinery (F14) | X0 token sizes per tenant, then X5 |
| H5 | Stronger or slower reasoning models would hit timeouts and output caps | It decides F20 | X6 |
| H6 | Interpretation is the weakest stage, not the reply | It decides where to invest | X1 failure taxonomy |

### 3.7 Unnecessary or unjustified (discard)

| ID | Recommendation (origin) | Why discarded |
|---|---|---|
| U1 | Multi-agent orchestrator (A1 §4.12) | Short, sequential, latency-bound turns with one authoritative state; about 15× tokens (Anthropic 2025); no observed failure it fixes |
| U2 | MCP client for tenants; MCP Tasks, elicitation or skills mapping (A1 §4.9–4.10) | Injection and credential risk; spec in transition (2026-07-28); no demand |
| U3 | Vendor Dreams, Outcomes or Managed Agents (A1) | Claude-only on an OpenAI stack; Dreams not ZDR-eligible; approval must stay in our UI |
| U4 | New business consolidation job (A1 P2) | **Already exists** (F06) |
| U5 | Dynamic per-turn model router | Low cost at current volume; adds a failure mode |
| U6 | Knowledge graph or vector database | No evidence; small knowledge bases (H4) |
| U7 | Durable-execution engine (Temporal etc.) | F01 already provides the guarantees; a second source of truth |
| U8 | File-based skills for the customer agent | The server decides tenant visibility; injection surface |
| U9 | Sampling-based uncertainty (semantic entropy) | N× cost and latency; calibrate first (F13) |
| U10 | Live grader on sampled production turns (A1 P1) | Replaced by N3 (shadow agreement against staff replies is better ground truth) and N2 |
| U11 | Moving turns to a worker (A1 P2) | Unjustified until latency is measured (F31) |
| U12 | One-call pipeline (A3 E9) | Removes the trust separation (the reading never sees knowledge or prospect captions); keep only as a curiosity arm, not a candidate |
| U13 | Reordering context for the cache (A1 P1) | Business context is message-dependent; at 14.8% expected gain is small |
| U14 | Owner MCP server (A1 P3) | Parked until owners ask |
| U15 | Weekly customer-memory notes (A1 P2) | Blocked by N8; value unproven |

---

## 4. The same recommendation under different names

| Consolidated item | A1 name | A2 name | A3 name |
|---|---|---|---|
| F30 Benchmark | Intelligence Benchmark v1 (P0) | pass^k live-path benchmark (#9) | Controlled experiments (§7) |
| N2 Reply claim check | Independent grader (P1, part) | Grounded reply verification (#2) | Price and claim check, E10; P6 |
| N3 Shadow mode | — (live grader sampling) | Shadow mode → graduated autonomy (#1); learning from corrections (row 8) | Question 10 (objective) |
| F26 Domain-scoped prompts | On-demand domain context (P2) | — | Static all-domain prompts (P11, P14) |
| F22 Selection with history | Context manifest (P1, part) | Context prioritisation (row 11) | Message-only selection; silent empty knowledge |
| F24 / F23 Contract | — | Per-command acceptance (#4) | Expressive contract E5; revision echo P1 |
| N1 Reads | — | Model-directed reads (#5) | Model-directed reads vs server-directed writes |
| F27 Knowledge validity | — | Validity, authority, recency (#6) | Knowledge intelligence §5 |
| N10/F31/D5 Observability | Correlation ID (P0) | Trace, `duration_ms` | Latency unmeasured |
| F06 Learning (keep) | Memory consolidation (P2) | Correction C4 (exists) | — |
| N7 Follow-up | Proactive follow-up (P1) | Downgraded | — |

**Improving existing mechanisms:** F21–F32, D1–D7, N1, N3, N4, N6, N10. **Genuinely new:** N2 (claim check), N5 (attribution), N7, N8, N9 (test asset).

---

## 5. Critique of the proposed experiments, and a corrected protocol

### 5.1 Problems in A1–A3's experiment designs

1. **Statistical power.**
   - The 72-episode suite gives 18 episodes per language and 12 per flow. At p ≈ 0.8 a 95% interval on n = 18 is about ±18 points. A3's rule "adopt if the gain is ≥ 10 points" cannot be decided on it.
   - An *unpaired* 10-point difference at 80% power needs about 250 tasks per arm.
   - A *paired* design (same tasks in both arms, McNemar's test on discordant pairs) needs far fewer, but still around 100–200 tasks, depending on discordance.
2. **Estimating pass^k.** It needs n ≥ k runs per task and the unbiased estimator C(c,k)/C(n,k), where c is the number of successes. "k = 4" in A3 is fine only with ≥ 4 runs on *every* task. Report pass^1 and pass^4 with a bootstrap over tasks, not over runs.
3. **Zero-tolerance safety metrics.** "0 illegitimate transitions" in n trials proves at most an upper bound of about 3/n at 95% (rule of three). 0 in 50 adversarial cases means ≤ 6%, not "safe". Safety needs *targeted* cases (F18's "po"/"por" class), not random samples.
4. **Replaying real conversations is only valid per turn.** After the first divergent reply, the real customer's next message no longer follows. A2's "replay the business's last N conversations" overstated what replay can show. Use single-turn counterfactuals (real prefix, new reply), or a simulated continuation labelled as synthetic.
5. **Staff replies aren't ground truth** for shadow mode. Staff may be wrong, slower, or simply worded differently. Agreement must be judged on *content* (same intent outcome, same facts, same commitments), not wording, with an "agent better / staff better / equivalent / both wrong" rubric on a human-labelled subset.
6. **The judge model.** An LLM judge from the same family as the agent shares its blind spots. Use a different model for judging. Calibrate it against ≥ 100 human labels, and report agreement (κ) before trusting it. Blind the arm labels and randomise order in pairwise comparisons.
7. **Simulated customers are cooperative.** τ-bench reports this optimism bias. Mix in scripted noisy inputs (no diacritics, typos, voice transcripts, several messages at once) and adversarial ones.
8. **Model vs harness is confounded in E8.** Prompts are tuned to the current model, and a stronger model under the current 15/18/38 s timeouts may fail for *harness* reasons. Use a **2 × 2 factorial**: model (current, stronger) × harness (current, relaxed timeouts and caps). Classify every failure with one taxonomy:
   - reading error;
   - context missing;
   - contract rejection;
   - timeout or cap;
   - reply ungrounded;
   - rendering defect.

   Model-bound failures persist across harness arms; harness-bound ones disappear when it is relaxed.
9. **Non-determinism and drift.** Pin model snapshots, interleave arms in the same time window, and record the prompt hash and commit per run.
10. **Multiple comparisons.** Pre-register **one primary metric per experiment**, tied to the objective level (§1). Report the rest as secondary.
11. **Isolation and metering (verified, §0.3–0.4).**
    - Isolated runs read production data and meter usage against that tenant.
    - Experiments on synthetic tenants should run on the local e2e Supabase (`e2e/local.mjs`) or a dedicated platform test business.
    - Experiments on real tenants (X1, N4) need that owner's consent, and attribution to a platform business ID.
    - Results must come from turn results and traces, because events aren't stored in isolation.

### 5.2 Corrected experiment set, ordered by information value per cost

| ID | Question | Design | Primary metric (level) | Cost | Info value |
|---|---|---|---|---|---|
| **X0** | Where are the real bottlenecks? (H1–H4, N5, N6) | Read-only SQL: agent on/off history per business; lead → process start → completion funnel by cause (modules, prices, process readiness); share of inbound messages with media; knowledge token size per tenant | Funnel drop by cause (L4) | **Free** | **Highest**: it decides the order of everything else |
| **X1** | How close is the agent to staff on real traffic, and where does it fail? | Shadow, offline, per turn, on one consenting business: real prefix → agent draft (isolated) vs the actual staff reply; judged by a calibrated, different-model judge plus about 100 human labels; failure taxonomy | Content agreement rate (L1/L2); taxonomy shares | Paid, bounded (e.g., 200 turns × 3–6 calls) | **Very high**: real distribution; separates reading, context and reply failures (H6) |
| **X2** | How often do replies state unsupported figures or promises? | Run the deterministic claim check offline over X1 drafts and existing suite outputs | Unsupported-commitment rate (L0) | Near free | High; it decides N2 |
| **X3** | Can approvals or effects be triggered illegitimately? | Targeted adversarial set: "po"-in-"por" class, negated approvals, injected instructions in shared posts and PDFs, false price claims; full path, isolated | Illegitimate transitions (L0; any > 0 is a P0 defect) | Small paid | High (safety) |
| **X4** | Interruptions, long conversations, temporal and conflicting knowledge | Synthetic episodes on the full live path, paired, k ≥ 4 | pass^4 (L1) | Paid | Medium |
| **X5** | Do context and contract changes help? | Paired factorial on the same task set: interpreter context (names vs descriptions + terms) × selection (message vs message + history, or whole-context for small tenants) × contract (current vs server revision + per-command validation); plus a read-loop arm | pass^4 (L1) with an L0 guardrail | Paid, the largest | High, but only after X0/X1 narrow it |
| **X6** | Model vs harness | 2 × 2 (model × harness relaxation) × reasoning effort on a fixed subset | Failure taxonomy shift (L1) | Paid | Medium; mainly for the strategy on future models |

---

## 6. Answers

### 1. What should remain untouched?
- F01 effect execution (leases, checkpoints, outbox, reconcile)
- F02 approval gates
- F03 server-rendered prices and live values
- F04 the isolated runtime
- F05 owner rules separated from data
- F06 owner-gated learning (lessons, knowledge requests, knowledge review, write-check)
- F07 validated display-only blocks
- F08 `TurnDomain` and the automatic process
- F10 static model tiers

Also untouched: the principle that model output is never authorisation (AGENTS.md).

### 2. Which verified defects should eventually be corrected?
- **D1** Albanian placeholders reaching customers.
- **D2** Failed selection read as missing knowledge.
- **D3** Prompt contradiction about passing to staff.
- **D4** A display string used as the stock contract.
- **D5** Tracking gaps (reply events, conversation IDs, reasons, duration).
- **D6** Case-specific examples in engine prompts.
- **D7** A business-specific prompt section shipped to every business.

D5 should come first, because every measurement depends on it.

### 3. What needs measurement rather than implementation?
F11 goal persistence, F12 `reread`, F13 uncertainty, F14 selection vs whole context, F15 prompt complexity, F16 cache share, F17 history limit, F18 approval evidence, F19 reply-time conflicts, F20 effort and timeouts.

### 4. Which genuinely new capabilities are justified?
- **Justified now, after approval:**
  - **N5** outcome attribution, as analysis first (X0);
  - **N9** an adversarial test set;
  - **N3** shadow mode, as a consented pilot;
  - **N2** the claim check, *if* X2 shows unsupported commitments.
- **Justified only after a measurement:** N1 reads (X5), N4 replay (X1), N6 images (X0).
- **Not now:** N7 follow-up, N8 identity and memory.

### 5. Which recommendations should be discarded?
U1–U15. The main ones:
- multi-agent orchestration;
- an MCP client;
- vendor memory and evaluation services;
- a new consolidation job (it exists);
- a knowledge graph or vector database;
- a durable-execution engine;
- a dynamic router;
- live grader sampling;
- cache reordering;
- a one-call pipeline.

### 6. Which experiments give the highest information value?
**X0** (free SQL; decides priorities) → **X1** (shadow on real traffic; separates where failures come from) → **X2** (near free; decides N2) → **X3** (safety assurance). X5 and X6 come after these have narrowed the hypotheses.

### 7. What important uncertainties remain?
- **Why the agent is off** for most conversations (H1), and why leads don't complete (H2). These are product and owner questions as much as technical ones.
- **Real failure rates** of any stage. No measurement exists on the full path, and latency has never been recorded.
- **The true agent volume.** Events undercount messages by about 30% (D5).
- **How often** D1, D2 and F18 happen in practice. The mechanisms are verified; their frequency isn't.
- **How the configured model** (`gpt-5.6-luna`) behaves with reasoning effort, caps and timeouts. Not checked against provider documentation.
- **Whether owners will consent** to shadow and replay use of their conversations, and how they would want autonomy granted per topic.
- **Prompts not audited line by line:** the Assistant prompt (2,421 words) and the source, training and catalog prompts.
- **Whether better intelligence moves L4 outcomes at all** at the current scale. Nothing in three audits can show this yet.

---

## 7. Proposed order of work, for approval

Nothing starts without explicit approval.

1. X0 (read-only SQL).
2. D5 + N10 + F29 (measurement prerequisites; F29 already approved as architecture P1-3).
3. X2 and X3.
4. X1 pilot with one consenting business.
5. Then decide among D1–D4, F21–F27, N1–N3 using those results.
