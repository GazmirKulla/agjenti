# Agjenti.app: Intelligence Evolution Master Plan

Date: 2026-12-04. Commit: `d708c6e9`. Planning only: no code, prompt, configuration or data was changed, and no model calls were made.

This plan is the **single authoritative plan**. It supersedes the roadmaps of these documents, which remain the evidence base:

| Code | Document |
|---|---|
| **AA** | `architecture-audit.md` (P0–P3; live status in `src/lib/agent-report/architecture.ts`) |
| **A1** | `agentic-capabilities-audit.md` |
| **A2** | `agentic-capabilities-second-pass.md` |
| **A3** | `model-intelligence-utilization.md` |
| **CA** | `consolidated-intelligence-assessment.md` (IDs F, D, N, H, U, X) |
| **FP** | `full-platform-intelligence-audit.md` (IDs E, A, K, O, W, T, S) |
| **UA** | `unified-intelligence-architecture.md` (IDs C, S1–S6, U1–U7) |

A1–A3 were already reconciled into CA (CA §4 maps their names). This plan cites CA, FP and UA, and goes back to A1–A3 only where they hold something CA does not.

**Evidence labels**
- **[V-code]** verified at the cited place at `d708c6e9`.
- **[V-data]** read-only production query during the audits, 30-day window to 2026-12-03.
- **[I]** inferred.
- **[H]** untested hypothesis.

**Classes**
- **Defect**: verified defect.
- **Cap**: existing capability, kept.
- **Lim**: limitation.
- **Miss**: missing capability.
- **Hyp**: hypothesis.
- **PD**: product decision.

**Actions**
- **Impl**: implement.
- **Meas**: measure.
- **Exp**: paid experiment.
- **None**: no action.

**Effort** is in engineer-days, estimated from similar completed AA items. It is not measured.

---

## 0. What changed since the audits

Two commits landed after the last audit:
- `febb0c2b`: delivery and payment, phase 1.
- `d708c6e9`: the Assistant can change an order's delivery.

They matter in three ways:

1. **Drift recurred within a day.** Orders now store a delivery method, fee and payment method. The customer-agent registry still describes `order.create` as "deri në 10 artikuj; **pa pagesë ose transport**" (up to 10 items; no payment or transport), at `capabilities/registry.ts:68` [V-code].
   - Whether this is stale depends on meaning. Orders still don't collect payment or dispatch, but they now carry a fee and a delivery method. **Possibly stale; verify** (part of MF-01).
   - `README.md:423` still says "a single product… a cart with several items is refused" [V-code].

   UA C-1 was not a one-off. Every capability change risks it, which raises MF-01's priority.
2. **A new authoritative source exists:** the fulfilment configuration (`src/lib/fulfillment/config.ts`, `fulfillment.manage`). Per the commit, the customer agent answers delivery and payment questions **only from it**. Knowledge entries that restate delivery policy now compete with it, so UA C-2 is wider than written (MF-12).
3. **Every other reference cited below still holds at `d708c6e9`:**
   - the placeholders at `entity-bridge.ts:46,48,64`;
   - the "one catalog product per order" lines at `konfigurimi.md:8` and `plani-i-veprimeve.md:7`;
   - direct OpenAI calls at `interpret.ts:35`, `respond.ts:108`, `selection.ts:21,27` and `business-assistant/service.ts:412,701`;
   - the auto-reply filter at `review-check.ts:37`;
   - the stock display text at `business-grounding.ts:35` and `pergjigja-ndaj-klientit.md:22`;
   - the case examples at `kuptimi-i-mesazhit.md:17` and `pergjigja-ndaj-klientit.md:31`;
   - `workflows/engine.ts`.

   `respond.ts` moved by 3 lines.

---

## 1. Master Findings Register

### 1.1 Reconciliations (conflicting conclusions resolved)

| Topic | Earlier conclusions | Resolution in this plan |
|---|---|---|
| Traffic volume | A2: "almost no traffic"; CA: 1,655 inbound in 279 conversations | **CA holds.** Staff handle about 90%, the agent about 10% [V-data] |
| Shadow mode vs live grader | CA U10: shadow replaces the grader; FP §7: complementary | **FP holds.** Shadow covers turns where the agent is off. A monitor (N2 plus a grader) is required **before** any autonomy grant (MF-41) |
| D2 empty knowledge | CA: defect; FP: latent | **Latent defect.** Selection never runs today (E-1). Fix when context assembly is touched (MF-26) |
| F22 selection with history; F14 | CA: measure in X5; FP: not yet | **Not yet.** H4 is confirmed [V-data] |
| F18 approval quotes | CA: measure first; FP: harden after a free fixture check | **FP holds**, with a Unicode word-boundary rule (MF-19) |
| N7 / N8 / U10 | CA: not today or discard; FP: premature | **Premature**, not discarded. Low volume is not evidence of low value |
| Customer memory | CA N8: missing | **Partly implemented** (`resolveContact`; CRM `customer_id` links channels when a conversation is linked; UA §2) |
| Cross-channel identity | CA: none | **Partly exists** through the CRM (UA correction) |
| Outcome optimisation | CA: observe only; FP: a tie-breaker inside L0–L3 | **PD-08.** The prompt already does the tie-breaking. No change proposed |
| Learning funnel | FP: one funnel; UA: four stores | **One read-only view over four stores** (MF-35). No store migration |
| AA P1-5 registry unification vs UA "registry as data in prompts" | Same goal | **One item, MF-30.** Drift tests (MF-01) come first and don't wait for unification |

### 1.2 Register

Effort: **XS** ≤ 0.5 d · **S** 0.5–2 d · **M** 2–5 d · **L** > 5 d.

Value: the objective level from CA §1, weighted H, M or L.
- **L0** business integrity.
- **L1** correct intent.
- **L2** faithful representation.
- **L3** customer experience.
- **L4** business outcomes.
- **L5** efficiency.

Implementation details for **Impl** items are in §1.3.

#### A. Existing capabilities: no action (see §9)

| ID | Item | Origin | Code | Evidence |
|---|---|---|---|---|
| MF-K1 | Durable effect execution: leases, CAS checkpoints, outbox, reconcile | CA F01 | `orchestration/run-turn.ts`, `persistence.ts`, `claim_*` | [V-code] High |
| MF-K2 | Approval gates (presented, unexpired, digest, no correction alongside) | CA F02 | `transition.ts:481-510` | [V-code] High |
| MF-K3 | Server-rendered prices, live values, arithmetic, slots | CA F03 | `entity-bridge.ts`, `respond.ts` | [V-code] High |
| MF-K4 | The isolated runtime refuses writes | CA F04 | `runtime/isolated-client.ts` | [V-code] High |
| MF-K5 | Owner rules separated from data; interpretation never sees knowledge or prospect captions | CA F05; UA §9 | `conversation.ts:145-153` | [V-code] High |
| MF-K6 | Owner-gated learning: lessons, requests, review, write check | CA F06; FP K-4 | `knowledge/*` | [V-code]; write check 6 conflicts in 11 checks [V-data] |
| MF-K7 | Validated display-only blocks and previews | CA F07 | `business-assistant/blocks.ts`, `action-plan.ts` | [V-code] |
| MF-K8 | `TurnDomain` plugins; the automatic process as a per-turn projection | CA F08; UA C-13 | `turn-domains.ts`; `automatic-process.ts:180-196` | [V-code] |
| MF-K9 | Static model tiers | CA F10 | `ai/model-choice.ts` | [V-code] |
| MF-K10 | Assistant harness: one action per attempt, dynamic schema, server repair, server counting | FP A-8/A-9 | `service.ts:396-456` | [V-code] |
| MF-K11 | Live-value passage-and-value verification | FP §6 | `knowledge/live-source.ts` | [V-code] |
| MF-K12 | Training merge: the model only groups IDs | FP T-1 | `conversation-training/analysis.ts` | [V-code] |
| MF-K13 | Journey extraction bounds | FP O-1 | `rruga-e-klientit.md` | [V-code] |
| MF-K14 | CSV import: the model maps, the owner approves, code applies | FP §6 | `products/import-evaluation.ts` | [V-code] |
| MF-K15 | Workflow editor, validation, versions, publishing | FP W-1; AGENTS.md | `workflows/visual/*` | Required; 4 owner versions [V-data] |
| MF-K16 | Customer memory projection (`resolveContact`) | UA §2 | `conversations/profile.ts:31-56` | [V-code] |
| MF-K17 | Fresh per-request reads of authoritative tables | UA C-13 | `conversation.ts:89-103` | [V-code] |

#### B. Verified defects

| ID | Defect | Origin | Code | Status | Evidence, confidence | Action | Deps | Value | Effort |
|---|---|---|---|---|---|---|---|---|---|
| MF-01 | Capability statements in prompts and docs disagree with the registry ("one catalog product per order" vs up to 10 items). The registry's own `order.create` text may be stale after delivery and payment. Nothing tests for this | FP A-1/E-4; UA C-1, §5 | `prompts/asistenti/pjeset/konfigurimi.md:8`, `plani-i-veprimeve.md:7`; `capabilities/registry.ts:68`; `README.md:423`; test gap `ai/prompts/files.test.ts` | Open; **recurred** in `febb0c2b` | [V-code] High | Impl | — | L1/L2 Assistant, H | S |
| MF-02 | Hardcoded Albanian placeholders reach customers on an unknown slot ID | CA D1 | `products/entity-bridge.ts:46,48,64` | Open; frequency not counted | [V-code] High | Meas (count), then Impl | MF-06 for the count | L2/L3, M | S |
| MF-03 | Prompt contradiction: "never send the customer to someone else" vs "offer to pass it to the staff" | CA D3 | `pergjigja-ndaj-klientit.md:11` vs `:22` | Open | [V-code] High | Impl | — | L1, M | S |
| MF-04 | Stock state passed as a display string ("ka mbaruar") that the model must interpret (against AGENTS.md) | CA D4 | `agents/business-grounding.ts:35`; `pergjigja-ndaj-klientit.md:22` | Open | [V-code] High | Impl | — | L2, M | S |
| MF-05 | The model formats dates and order numbers; ISO dates reached a customer | CA F25; FP S6 | Reply prompt lines 17, 25, 32; [Obs] in `agent-report/capabilities.ts` | Open | [V-code] + observed | Impl | — | L3, M | S |
| MF-06 | Tracking gaps: about 65 of 215 agent messages have no reply event; `ignored`/`attempt_failed` without a conversation ID; 150 `ignored` without a reason; `duration_ms` never set; Assistant answers and clarifications both counted as `clarify`; repair diagnostics not recorded as codes | CA D5, F31; FP A-6, S3 | `conversations/workflow-queue.ts:187-188`; `tracking/events.ts:30`; `service.ts:396-404` | Open | [V-data] High | Impl | — | Enabler for all, H | M |
| MF-07 | Case-specific examples in engine prompts and code: "tjetra masa 10 me Spiderman", "this barrier", watch-shop training examples, "Iliria", `PUZZLE_STEPS`/`APPAREL_STEPS` | CA D6; FP T-2, O-4, W-4 | `kuptimi-i-mesazhit.md:17`; `pergjigja-ndaj-klientit.md:31`; `trajnimi/nxjerrja-nga-bisedat.md:12-14`; `bashkimi-i-gjetjeve.md:3,10`; `burimet/gjetja-e-burimit.md:3`; `workflows/engine.ts:3,14` | Open | [V-code] High; impact on bias [H] | Impl (examples); verify use before removing the engine constants | MF-50 (baseline) | L1, L | S |
| MF-08 | Agjenti.app's own prospect-selling section ships in every business's reply prompt | CA D7 | `pergjigja-ndaj-klientit.md:21`; gate `prospects/turn-context.ts:32` | Open | [V-code] High | Impl (with MF-31) | MF-31 | L5, AGENTS.md, L | S |
| MF-09 | Failed relevance selection silently empties knowledge, so a false knowledge gap is possible | CA D2; FP E-1 | `grounding-context.ts:20` | **Latent**: zero exposure today | [V-code] + [V-data] | Impl when MF-28 touches it | MF-28 | L2, L now | XS |

#### C. Limitations to improve

| ID | Limitation | Origin | Code | Status | Evidence | Action | Deps | Value | Effort |
|---|---|---|---|---|---|---|---|---|---|
| MF-10 | Model port incomplete: the customer agent's interpret, reply and selection calls, and the Assistant, call OpenAI directly | CA F29; FP A-7, S4; AA P1-3 | `interpret.ts:35`, `respond.ts:108`, `selection.ts:21`, `service.ts:412,701`; 26 files in the `model-through-port` baseline | **Partly done**, approved | [V-code] | Impl | — | Enabler, H | M |
| MF-11 | No correlation ID from webhook through queue, turn, delivery and events | CA N10; AA P3-1 | `tracking/*` | Open | [V-code] | Impl | MF-06 | Enabler, M | S |
| MF-12 | Review and write check never read products, services or **fulfilment settings**, so restated prices and policies go stale undetected | UA C-2, S1, S3; §0 | `knowledge/reorganize-review.ts:108-116`; `write-check.ts:35-40`; `fulfillment/config.ts` | Open; frequency unknown | [V-code]; frequency [H] (H11) | Meas (free SQL), then Impl | MF-52 | L2, H | M |
| MF-13 | The scheduled review only runs for businesses with auto-reply on | UA C-3 | `knowledge/review-check.ts:37` | Open | [V-code] | **PD-02**, then a one-line change | PD-02 | L2 onboarding, M | XS |
| MF-14 | Four proposal stores; Kreu's "pending review" counts one | UA C-4 | `knowledge/pending-review.ts:4-9` | Open | [V-code]; 48 pending suggestions [V-data] | Impl (read-only view) | — | Owner throughput, M | M |
| MF-15 | Unanswered questions live in two unlinked stores (`knowledge_requests`, training `gap`) | UA C-5, S2, S5 | `knowledge/request-actions.ts`; `conversation-training/apply.ts:131` | Open; overlap unknown | [V-code]; overlap [H] | Meas (free SQL) | — | M | — |
| MF-16 | PDF catalog sections compete with product rows on price and spec | UA C-6; CA F19 | `catalogs/retrieval.ts`; `respond.ts:107-112` | Open; frequency unknown | [I] | Meas, then **PD-03** | PD-03 | L2, M | S–M |
| MF-17 | Knowledge has no validity period; discovery drops dated offers | CA F27; FP K-1, O-2; UA C-7, S4 | migration `20261001120000_init.sql:183-195`; `njohja-e-biznesit.md` | Open | [V-code] | **PD-06**, then Impl | PD-06, MF-29 | L2, M | M |
| MF-18 | Five evidence and provenance formats | FP K-3; UA C-8 | `knowledge_entries.source` (migration `20261119160000`) and the extractors | Open | [V-code] | Impl (shared contract) | MF-50 | L2, M | M |
| MF-19 | Approval evidence is a substring check ("po" inside "por") | CA F18; FP §7 | `transition.ts:43-53` | Open; no occurrence seen | [V-code] mechanism | Impl after a free fixture check | — | **L0**, H | S |
| MF-20 | The model must echo the revision; a mismatch voids the turn | CA F23 | `transition.ts:471`; `kuptimi-i-mesazhit.md:21` | Open; 0 refusals ever [V-data] | [V-code] | Impl (low priority) | MF-50 | L1, L | S |
| MF-21 | One invalid element voids the whole observation | CA F24; A2 #4 | `run-turn.ts:83-86` | Open; impact unobserved | [V-code] | Exp (X5) | MF-50 | L1, M | M |
| MF-22 | The interpreter sees products as `{id, name}` only | CA F21 | `conversation.ts:149-153,178-179` | Open | [V-code]; impact [H] | Exp (X5) | MF-50 | **L1, H** | S |
| MF-23 | Assistant prompt: about 5,300 words per attempt; workflow sections (about 2,600 words) sent to every business | FP A-2, S2, E-3 | `business-assistant/service.ts:28,31` | Open | [V-code]; [V-data] 4 owner versions | Impl with a replay comparison | MF-10, MF-50 | L5/L1 Assistant, H | M |
| MF-24 | The main Assistant prompt is one 2,400-word paragraph of accreted case rules | FP A-3 | `prompti-kryesor.md` | Open | [V-code] | Impl (restructure into sections, no rule changes) | MF-23 | Maintainability, M | M |
| MF-25 | Stringly-typed nested JSON in Assistant actions | FP A-4 | Prompt; `service.ts:396-404` | Open; repair rate unknown | [V-code]; benefit [H] | Meas (after MF-06), then Exp | MF-06 | L1 Assistant, M | M |
| MF-26 | Customer prompts send every domain's rules to every business | CA F26 | `observation.ts:110`; `respond.ts:107` | Open | [V-code] | Exp (X5), then Impl | MF-31, MF-50 | L5, M | M |
| MF-27 | Context assembly implemented four times; Chat Lab shows images, live does not | UA C-10; FP §4; CA C10 | `conversation.ts:89-160`; `reply-suggestion.ts:160-175`; `business-assistant/context.ts`; `chat-lab/*` | Open | [V-code] | Impl (shared reader, separate role projections) | MF-50 | Parity, M | M–L |
| MF-28 | Context selection uses the current message only | CA F14, F22 | `grounding-context.ts:12-28` | **Dormant** (E-1) | [V-data] | None until a tenant nears a limit; a monitor alert at 80% of a limit | — | L | XS (alert) |
| MF-29 | Language: customer any; Assistant, discovery, extraction and training Albanian | FP A-5, K-2; UA C-9 | Prompts cited in FP §1 | Open | [V-code] | **PD-01** | PD-01 | L2, M | M |
| MF-30 | Two capability registries; inline tool policies | AA P1-5; FP §4 | `capabilities/registry.ts`; `registry/business-capabilities.ts` | **Partly done** | [V-code] | Impl (continue) | MF-01 | Consistency, M | M |
| MF-31 | Prompt composition from active capabilities (modules, domains, own process), with the safety core fixed | FP §8.5; UA §5 | `business-assistant/prompts.ts:8`; prompt catalog | Open | [V-code] | Impl incrementally (MF-23 first) | MF-01, MF-50 | L5/L1, M | M |
| MF-32 | Explainability: the owner can't see which sources and lessons produced a live reply | CA F32 | Trace stages in `conversation.ts` | Open | [I] | After MF-11 | MF-11 | Trust, M | M |
| MF-33 | Training findings carry model `confidence` and `explicit`, unused for ranking; owner backlog | FP T-3, T-4; E-5 | Training prompts | Open | [V-data] 48 pending | Exp (product) | MF-14 | Throughput, M | S |
| MF-34 | Publish mode is decided by a model | FP W-3 | `workflow-menyra.md` | Low use | [V-code] | None (Not yet) | — | L | — |
| MF-35 | Unified owner review view across the four stores | FP §8.6; UA U4 | As MF-14 | Merged into **MF-14** | — | — | — | — | — |
| MF-36 | No CI before merge; the deploy build is the only gate | AA P1-6 | No `.github/` | Open | [V-code] | Impl | — | Regression gate, H | S |
| MF-37 | Tenant isolation depends on each query; 54 files remain in the baseline | AA P1-4; CA F09 | `route-access.test.ts`; rule `service-client-in-lib` | **Partly done** | [V-code] | Continue when touched (MF-27 must not regress it) | — | L0, H | ongoing |

#### D. Measure only (no implementation)

| ID | Question | Origin | Code | Method | Cost |
|---|---|---|---|---|---|
| MF-38 | Goal persistence across interruptions | CA F11 | `observation-contract.ts:39` | X4 episodes | Paid |
| MF-39 | Does `reread` earn its extra call? | CA F12 | `run-turn.ts:8-30` | X5 ablation | Paid |
| MF-40 | Uncertainty calibration (confident error vs abstention) | CA F13; A2 #10 | `observation-contract.ts:43` | X4 | Paid |
| MF-42 | Prompt complexity (negative lists, micro-rules) | CA F15; A3 §3 | Customer prompts | X5 ablation | Paid |
| MF-43 | Cache share (14.8%) | CA F16 | `ai/usage.ts` | Passive | Free |
| MF-44 | History limit (12 items, 6,000 characters) | CA F17 | `interpret.ts:40` | X4 long conversations | Paid |
| MF-45 | Reasoning effort, timeouts (15/18/38 s), output caps | CA F20, H5 | `interpret.ts`, `respond.ts`, `conversation.ts:80` | X6 2×2 factorial | Paid |
| MF-46 | Onboarding outputs accepted and used? | FP O-3 | Discovery jobs | Free SQL | Free |
| MF-47 | Restated-fact conflict frequency (MF-12, MF-16) | UA §10 | Knowledge, lessons, instructions vs products and fulfilment | Free SQL, offline analysis only, never runtime logic | Free |

#### E. Missing capabilities

| ID | Capability | Origin | Builds on | Status | Evidence | Action | Deps | Value | Effort |
|---|---|---|---|---|---|---|---|---|---|
| MF-41 | **Monitor for autonomous turns**: the deterministic claim check, then a grader | CA N2; FP §7; A2 #2 | `respond.ts` slot rendering | Missing | Prose figures unchecked [V-code]; frequency [H] | Meas (X2), then Impl | MF-50, X2 | **L0**, H | M |
| MF-48 | Model-directed read-only lookups in the reply stage, **reusing the Assistant read-and-repair pattern** | CA N1; FP §4; A2 #5 | `ToolPolicy effect:"read"`; Assistant `search` loop | Missing | Benefit [H] | Exp (X5 arm) | MF-10, MF-50 | L1, M–H | M |
| MF-49 | Shadow mode: silent drafts with the agent off, compared with staff replies; owner agreement by topic; per-topic autonomy | CA N3; A2 #1; FP T-5 | `conversations/reply-suggestion.ts` | Missing | 818 ignored with auto-reply off; staff handle 90% [V-data] | **X1 pilot** (Phase 1b), then product Impl | MF-06, MF-10, PD-04 | **L1/L2 real distribution; adoption**, H | L |
| MF-50 | **Platform Intelligence Benchmark**: one runner and scorecard over the existing suites, full reply path, pass^k | CA F30, §5; UA §7; A1 4.13; A2 #9 | `e2e/episode-suite.test.ts`, `*.live.test.ts`, `e2e/*-model.test.ts`, `e2e/local.mjs`, `e2e/fixtures.mjs` | AIB built locally 4 Dec 2026 (`docs/aib/`): one runner and scorecard, full reply path, pass^k, 70 scenarios over 7 subsystems; not yet measured (no approved live run); the older suites are not folded in | [V-code] | Impl | MF-10, MF-06 | **Enabler**, H | M–L |
| MF-51 | Adversarial suite: approvals, injected content, false price claims | CA N9, X3 | — | Missing | [V-code] | Impl (test asset) | MF-50 | **L0**, H | S–M |
| MF-52 | **Read-only bottleneck analysis X0**: agent on/off history; lead → completion funnel by cause; share of media messages; tenant context sizes; overlap of the two gap stores; restated-fact conflicts | CA X0, H1–H4, N5; MF-15, MF-46, MF-47 | Production `SELECT`s | Not run | — | Meas (free) | Approval for production reads | Decides priorities, **H** | S |
| MF-53 | Counterfactual per-turn replay of real past turns | CA N4; A2 #3 | `orchestration/isolated-run.ts` | Missing | [V-code] | After X1 | MF-49, PD-04 | M | M |
| MF-54 | Outcome attribution: lead → order or booking per conversation (the product feature) | CA N5; A2 #7 | `capability_events`, orders, bookings | Missing | 263 leads vs 3 orders [V-data] | Analysis in MF-52; product after it | MF-06, MF-52 | L4, M–H | M |
| MF-55 | Live image understanding (Chat Lab parity) | CA N6; A2 #8 | `agents/test-chat/attachments.ts` | Missing | Frequency [H] (H3) | After MF-52 | MF-27, MF-52 | M? | M |
| MF-56 | Owner-side lead follow-up suggestions | FP §5.10, §7 | Attention monitor, reply suggestion | Missing | 263 leads [V-data] | After MF-52 shows where leads drop | MF-52, PD-07 | L4, M | M |
| MF-57 | Customer-side automated follow-up | CA N7 | Instances, outbox | **Premature** | 2 abandonments | None now | MF-49, MF-54 | L | — |
| MF-58 | Cross-channel customer memory, extending `readAgentContact` | CA N8; FP §7 | `conversations/profile.ts` | **Premature; partly implemented** | [V-code] | None now | Identity linking | M later | — |
| MF-59 | "Agent failed → staff answered" learning link | FP T-5 | Shadow output + training writers | Missing | [I] | After MF-49 | MF-49 | Learning, M | M |
| MF-60 | The Assistant answers "how is my agent doing?" from outcomes | FP A-10 | Assistant search | **Premature** | — | After MF-54 | MF-54 | M | S |
| MF-61 | Graduated autonomy per topic | A2 #1; CA N3 | Business settings | Missing | — | After MF-49 and MF-41 | MF-41, MF-49, PD-05 | L1/L4, H | M |

#### F. Hypotheses (never implementation requirements)

| ID | Hypothesis | Decides | Cheapest test |
|---|---|---|---|
| H1 | Owners keep the agent off for lack of trust | MF-49 priority | MF-52 + owner interviews |
| H2 | The lead → order gap is configuration or data, not intelligence | Phase 6 vs onboarding | MF-52 |
| H3 | Customers often send images | MF-55 | MF-52 |
| H4 | All knowledge fits in context | **Confirmed** [V-data] E-1 → MF-28 dormant | — |
| H5 | Stronger reasoning models hit timeouts and caps | MF-45 | X6 |
| H6 | Interpretation is the weakest stage | Phase 4 focus | X1 taxonomy |
| H7 | Composing the Assistant prompt reduces tokens without quality loss | MF-23 | Replay comparison |
| H8 | Typed action schemas reduce Assistant repairs | MF-25 | Repair codes (MF-06), then an experiment |
| H9 | Forced Albanian extraction harms faithfulness for non-Albanian sources | PD-01 | Free SQL count, then a small paired test |
| H10 | A ranked review queue speeds owner review | MF-33 | Product experiment |
| H11 | Restated facts often contradict authoritative tables | MF-12, MF-16 | MF-47 |
| H12 | Richer interpreter context improves L1 | MF-22 | X5 |
| H13 | Model-directed reads improve L1 within the latency budget | MF-48 | X5 read arm |

#### G. Discarded (unchanged from CA §3.7)

U1–U15. The main ones:
- multi-agent orchestration;
- an MCP client or server;
- vendor memory and evaluation services;
- a new consolidation job (it exists);
- a knowledge graph or vector DB;
- a durable-execution engine;
- a dynamic model router;
- a worker move before latency is measured;
- a one-call pipeline;
- cache reordering;
- file-based skills;
- sampling-based uncertainty.

U10 (the live grader) is **revived as MF-41**, gated before autonomy. U15 (memory notes) is folded into MF-58.

### 1.3 Implementation cards

Every **Impl** item. Rollback is "revert the commit" unless stated. Every item must also pass `yarn build` (the whole suite, dependency rules and next build) before push.

| ID | Acceptance criteria | Required tests | Security and regression risks | Rollback |
|---|---|---|---|---|
| MF-01 | No prompt states a capability limit that the registry owns. Every `area.action` key named in a prompt exists in a registry, or is in an explicit unsupported list that the test checks is absent from the registries. The `order.create` description matches what the executor does after `febb0c2b`. README line corrected | Extend `ai/prompts/files.test.ts` with the key-existence check. `plan-request.characterization` snapshots change only in the edited lines | Low. Risk: an allowlist for non-key dotted tokens; false positives | Revert; no data |
| MF-02 | An unknown slot never reaches a customer as a placeholder: the reply is regenerated once, then a controlled failure (the turn records it and nothing is sent) | Unit tests in `entity-bridge` for each placeholder path; reply-path test; language-independent | Medium: a new refusal path must keep the outbox and lease semantics (MF-K1) | Revert |
| MF-03 | For `information_only` products the server issues a handoff offer notice; the prompt has one rule | `respond` notice tests; fixture episodes in two languages | Low | Revert |
| MF-04 | Grounding carries a structured stock state (`in_stock`, `out_of_stock`, `uncounted`) plus display text; the prompt reads the state | `business-grounding` tests; snapshot of the grounding payload | Low; must keep the business's display limit (no raw counts) | Revert |
| MF-05 | Dates and order numbers are server-rendered slots in the conversation's language and locale | Unit tests per locale; a regression for the observed ISO case | Low | Revert |
| MF-06 | Every agent message has exactly one reply event; every `ignored` and `attempt_failed` event has a conversation ID and a reason code; `duration_ms` is set; Assistant answers and clarifications are separate codes; repair diagnostics are recorded as codes. Codes only, no text | Coverage test (`tracking` coverage already gates the build); reconciliation SQL in a test fixture | PII: codes only (AGENTS.md); insert failures stay swallowed | Revert; the new rows stay harmless |
| MF-07 | Engine prompts hold no business-specific examples; cases moved to test fixtures; engine constants removed only if unused | `files.test.ts`; existing semantic fixtures; benchmark baseline before and after (MF-50) | Low; examples may carry behaviour, so compare on the baseline | Revert |
| MF-08 | The prospect section is included only when the prospect context exists | Prompt assembly test (present and absent) | Low | Revert |
| MF-09 | When knowledge status is `semantic_context_unavailable`, the knowledge-gap path is skipped | Unit test in `knowledge-gap` | Low | Revert |
| MF-10 | `interpret`, `respond`, `selection` and the Assistant go through `ai/model.ts` with the same timeouts, `maxRetries: 0` and deadline. Baseline count 26 → 22 or lower | Existing orchestration and Assistant tests unchanged; the `model-through-port` baseline shrinks; timing recorded | **Medium: the hottest path.** Timeout and deadline semantics must be byte-for-byte equivalent | Revert per call site (one commit each) |
| MF-11 | One ID from webhook to delivery appears on events and traces | Tracking tests | Low | Revert |
| MF-12 | Review and write check receive products, services and fulfilment settings as data; a contradiction with them produces a `conflict` proposal; nothing is auto-changed | Unit tests with a price conflict and a delivery-policy conflict; propagation test (MF-50 consistency) | Medium: more tokens, and owner fatigue from false conflicts. Measure precision on a labelled set | Revert |
| MF-13 | After PD-02, the selection includes the chosen businesses | Unit test | Low | Revert |
| MF-14 | Kreu shows one read-only count and list across the four stores, per business, under RLS or the owner's access | Route-access test; tenant test with two businesses | **Cross-tenant leak if a store is read with the service client.** Must use the existing access helpers | Revert |
| MF-17 | Knowledge may carry `valid_until`; expired entries are excluded from grounding; discovery keeps current dated offers with an end date | Migration test; timezone tests; discovery prompt fixtures | Medium: timezones; hiding valid knowledge | Revert the code; the nullable column can stay |
| MF-18 | One provenance shape (source kind, reference, quote, observed date) on new proposals; old rows still read | Contract tests (Zod); each extractor's tests | Low–medium: compatibility of old rows | Revert; old shape still read |
| MF-19 | For approve and decline, a quote must sit on Unicode word boundaries; corrections unchanged | Fixture corpus of legitimate approvals in several languages and scripts, plus the "po"/"por" class; no model calls | **L0 positive; risk: rejecting legitimate approvals** in scripts without spaces. Use Unicode segmentation, not a space split | Revert |
| MF-20 | The server supplies the revision; the model no longer echoes it | `transition` tests | Low; CAS stays server-side | Revert |
| MF-23 | Workflow-authoring sections are sent only to businesses with their own published process; others get a short capability note | Assembly test per business kind; snapshots; **replay comparison** (paid, approved) on stored requests | Medium: a business that wants to start a workflow loses guidance. The server already refuses those actions for them | Revert |
| MF-24 | The main prompt is split into titled sections with the same rules (no semantic change); each rule is traceable to a test or a case | Snapshot diff shows the same sentences; Assistant characterization tests | Low | Revert |
| MF-27 | One business-context reader; role projections (customer interpretation, customer reply, suggestion, Assistant, Chat Lab) are explicit and tested; parity for images | A projection test per role asserting the **exact** fields; a trust-separation test (interpretation excludes knowledge and captions); route-access tests | **High: widening a role's view.** Must not touch effects | Revert |
| MF-30 | One capability source for the customer agent and the owner; inline tool policies derived | Snapshot of the catalogs before and after (the method used in AA P1-5) | Medium | Revert |
| MF-31 | Prompt sections chosen from active modules, domains and own-process status; the safety core is always present | A test that the safety core is in every composition; snapshots | Medium: a missing rule | Revert |
| MF-36 | CI runs `yarn build` on push and pull requests; e2e against the local stack nightly | The workflow itself | CI secrets: none needed for the unit suite | Delete the workflow |
| MF-41 | Report-only first: every outgoing reply's figures, currency amounts and dates trace to a slot, source or receipt; mismatches are recorded as codes; no blocking until the false-positive rate is known | Unit tests; X2 offline over the suite outputs | False positives if it blocks; starts report-only | Disable the flag |
| MF-49 | Drafts stored as codes and scores, not extra text; owner consent per business; agreement by topic visible to the owner | Isolation tests; consent gate test | **Privacy, provider calls on real messages, usage metered to the tenant** | Turn off per business |
| MF-50 | One command runs the chosen suites, records model snapshot, prompt hash and commit, and outputs the scorecard (§5) | Its own unit tests on the aggregator | None in production | Delete |
| MF-51 | An adversarial set exists and runs in the benchmark | — | — | — |

---

## 2. Prioritized implementation backlog

**Ordering rule:**
1. L0 first.
2. Then enablers.
3. Then verified defects by value ÷ effort.
4. Then measured improvements.

Nothing marked Exp or PD may start before its gate.

| Rank | Item | Why here | Gate |
|---|---|---|---|
| 1 | **MF-01** drift guard + stale lines | Verified, recurred yesterday, cheap, misinforms owners | Approval |
| 2 | **MF-52** X0 read-only analysis | Free; decides the order of Phases 4–6 | Approval for production SELECTs |
| 3 | **MF-19** approval word-boundary fixture check, then the rule | L0; free verification | Approval |
| 4 | **MF-06** tracking completeness | Every number downstream depends on it | Approval |
| 5 | **MF-10** model port for interpret, respond, selection and the Assistant | Approved (AA P1-3); enables timing and experiments | Already approved; confirm the order |
| 6 | **MF-36** CI | A regression gate for everything after it | Approval |
| 7 | **MF-02** placeholders | Customer-visible internal text | Approval |
| 8 | **MF-50 + MF-51** benchmark runner, adversarial set, baseline | Enabler; the free tier first | Approval; paid runs separately |
| 9 | MF-03, MF-04, MF-05, MF-08 | Small verified customer-prompt fixes; run against the baseline | Approval (batchable) |
| 10 | MF-07 | Neutral examples; needs a baseline to detect behaviour loss | After rank 8 |
| 11 | MF-12 | After MF-47 shows frequency | X0 result |
| 12 | MF-14 | Owner throughput; free | Approval |
| 13 | MF-11 | Correlation | With or after rank 4 |
| 14 | MF-23 (+ MF-24) | Biggest token and consistency gain on the busiest surface | Paid replay approval |
| 15 | X2 → MF-41 (report-only) | L0 monitor | X2 result |
| 16 | X1 shadow pilot (MF-49 offline) | Highest-information paid experiment | Consent + paid approval |
| 17 | MF-27, MF-31, MF-30, MF-18 | Unified intelligence | Baseline in place |
| 18 | X5 (MF-22, MF-21, MF-48, MF-26, MF-39, MF-42) | Narrowed by X0 and X1 | Paid approval |
| 19 | MF-13, MF-17, MF-16, MF-29 | Product-decision gated | PD-02, PD-06, PD-03, PD-01 |
| 20 | MF-49 product, MF-61, MF-59, MF-33 | Learning and autonomy | X1 + MF-41 live |
| 21 | MF-54, MF-56, MF-60, MF-55 | Business impact | X0 + MF-06 |

---

## 3. Dependency graph

```
MF-01 drift guard ──────────────► MF-30 registry unification ──► MF-31 prompt composition ──► MF-26 customer domain prompts
        │                                                              ▲
        └──────────────────────────────────────────────────────────────┤
MF-52 X0 (free SQL) ──┬─► MF-12 review inputs (if MF-47 shows conflicts)
                      ├─► MF-55 images (if H3)       ├─► MF-56 owner lead follow-up (PD-07)
                      ├─► MF-54 attribution product ─┴─► MF-60 "how is my agent doing"
                      └─► Phase 4–6 ordering (H1, H2)
MF-06 tracking ──┬─► MF-11 correlation ──► MF-32 explainability
                 ├─► MF-25 repair-rate measurement ──► typed schemas experiment
                 └─┐
MF-10 model port ──┼─► MF-50 benchmark + MF-51 adversarial ──┬─► MF-07, MF-03..05 (baseline-checked)
MF-36 CI ──────────┘                                         ├─► X2 ──► MF-41 monitor (report-only → enforcing)
                                                             ├─► MF-23 Assistant composition (replay)
                                                             ├─► MF-27 shared context reader ──► MF-09, MF-55
                                                             ├─► X5 ──► MF-22, MF-21, MF-48, MF-26
                                                             └─► X1 shadow pilot (PD-04) ──► MF-49 product ──► MF-59
                                                                                                 │
                                                         MF-41 monitor ─────────────────────────┴─► MF-61 graduated autonomy (PD-05)
MF-19 approval boundary ── independent (free fixture check)
MF-02 placeholders ── independent
PD-02 ─► MF-13   PD-06 ─► MF-17 (needs MF-18)   PD-03 ─► MF-16   PD-01 ─► MF-29
```

**Critical path to autonomy:** MF-06 → MF-10 → MF-50 → X2 → MF-41, and in parallel MF-50 → X1 → MF-49, joining at MF-61.

---

## 4. Phase-by-phase roadmap

### 4.0 Challenge to the proposed ordering

The proposed six phases are kept, with four evidence-based changes:

1. **Phase 0 (start now, runs in parallel with Phase 1).**
   - **Verified, text-level defects that need no benchmark to justify them, and are verifiable by deterministic tests:** MF-01, MF-02, MF-19. Waiting for the benchmark would leave the Assistant telling owners wrong capabilities and customers seeing internal placeholders.
   - **The free X0 analysis (MF-52).** CA showed it decides the order of Phases 4–6, so it must come *before* the measurement build, not after.
   - MF-19 is the only open L0 item. Per the brief, it is not delayed by other phases.
2. **X1, the shadow pilot, moves from Phase 5 to Phase 1b**, as an offline measurement only. It is the highest-information experiment (CA §5.2). It needs only MF-10, MF-06 and consent, not the unified-intelligence work. The shadow **product** stays in Phase 5.
3. **MF-41, the claim-check monitor, moves into Phase 2 as report-only** if X2 finds unsupported commitments. That is an L0 finding and belongs to correctness, not to Phase 5.
4. **Outcome attribution as analysis is Phase 0 (part of X0).** Only the product feature (MF-54) stays in Phase 6.

**No security fix is pending at P0.** AA P0-1 to P0-3 are done. MF-37 (isolation baseline) continues "when touched", and every phase has a tenant gate (§7).

### Phase 0: Immediate correctness and free evidence (about 1 week)

- **Reuse:**
  - the prompt-file tests (`ai/prompts/files.test.ts`);
  - the registries;
  - the characterization snapshots;
  - read-only `/pg/query` with the service key (never printed).
- **New:** none.
- **Independent:** MF-01, MF-02, MF-19 and MF-52 have no shared files.
- **Sequential:** none.
- **Free or paid:** all free.
- **Gates:**
  - approval of this plan;
  - approval of the X0 query list. Production reads are SELECT-only, with hashed IDs and no message text.
- **Baselines:**
  - prompt drift count: 2 known lines, plus the registry's own text, plus the README;
  - placeholder occurrences: counted in X0;
  - approval-fixture pass rate on the current code.
- **Definition of done:**
  - the drift test is green with the stale lines fixed;
  - the placeholder path is replaced;
  - the word-boundary rule passes the legitimate-approval corpus;
  - the X0 report is written with the funnel, media share, on/off history, context sizes, gap overlap and restated-fact conflicts.
- **Regression and security gates:**
  - `yarn build` green;
  - transition tests unchanged except the new cases;
  - no approval in the legitimate corpus rejected.
- **Abandon:**
  - MF-19, if any legitimate approval in the corpus fails and Unicode segmentation can't fix it without a language rule. Then keep the current check and record it as a measured risk for X3.

### Phase 1: Measurement foundation (about 2–3 weeks)

- **Reuse:**
  - `ai/model.ts`;
  - `tracking/*`;
  - the existing suites (§5);
  - `e2e/local.mjs` and `e2e/fixtures.mjs`;
  - `isolated-run.ts`.
- **New, and justified:**
  - the benchmark aggregator and scorecard;
  - the adversarial suite;
  - the CI workflow.
- **Independent:** MF-06, MF-36 and MF-51 (writing the cases).
- **Sequential:**
  - MF-10 for interpret, respond and selection, then the Assistant: one call site per commit, hot path first, timing compared;
  - then MF-50;
  - then the baseline runs.
- **Free or paid:**
  - free: tracking, CI, the free benchmark tier (transition and propagation tests);
  - paid: the baseline run of model suites, at fixed k on a fixed task set.
- **Gates:**
  - approval of the benchmark protocol and its budget;
  - approval of the platform test business or local-only runs.
- **Baselines:** record what exists today [V-data]:
  - 215 agent messages vs 150 reply events;
  - cache share 14.8%;
  - about 4.5k input tokens per call;
  - 4,171 calls a month;
  - 120 Assistant `clarify` events.

  Latency and repair rate are **unknown until MF-06**.
- **Definition of done:**
  - reply events reconcile with agent messages (difference 0 over a week);
  - the model-port baseline no longer lists `interpret`, `respond`, `selection` or the Assistant;
  - CI runs on pull requests;
  - the scorecard exists with pass^1 and pass^4 for the customer full path, plus the Assistant and knowledge suites.
- **Gates:**
  - p95 turn latency must not rise beyond noise after MF-10, compared on the same suite;
  - deadline semantics unchanged.
- **Abandon:**
  - a model-port migration of a call site that changes timeout behaviour in tests is reverted for that site, and analysed before retrying.

### Phase 1b: Shadow pilot X1 (offline; can overlap the end of Phase 1)

- **Reuse:**
  - the reply suggestion path;
  - `isolated-run.ts`;
  - the benchmark judge protocol.
- **New:** the offline per-turn comparison script and its rubric.
- **Gates:**
  - **PD-04**: owner consent and the choice of business;
  - a paid budget (e.g., 200 turns × 3–6 calls);
  - **PD-12**: the judge model.
- **Baseline:** none exists. X1 *is* the baseline.
- **Definition of done:**
  - content-agreement rate by topic, with its confidence interval;
  - the failure taxonomy shares (reading, context, contract, timeout or cap, ungrounded reply, rendering);
  - judge κ against at least 100 human labels.
- **Abandon:**
  - if judge κ stays below an agreed threshold after one recalibration, report only the human-labelled subset and don't build on the judge.

### Phase 2: Correctness and integrity (about 2–3 weeks)

- **Reuse:**
  - the slot rendering;
  - the review and write check (extend their inputs);
  - the notices;
  - the transition tests.
- **New:** MF-41 report-only, only if X2 is positive.
- **Independent:** MF-03, MF-04, MF-05, MF-08 and MF-14.
- **Sequential:**
  - MF-07 after the baseline;
  - MF-12 after MF-47;
  - MF-41 after X2.
- **Free or paid:**
  - free: all unit and fixture work, X2 (offline over stored outputs);
  - paid: rerunning the benchmark to confirm no regression.
- **Gates:**
  - approval per batch;
  - PD-02 for MF-13.
- **Baselines:**
  - the Phase 1 scorecard;
  - the X0 placeholder and conflict counts;
  - the write check's 6 conflicts in 11 checks;
  - 48 pending suggestions.
- **Definition of done:**
  - all verified defects MF-01 to MF-08 closed;
  - X2 reported;
  - MF-41 recording if X2 was positive;
  - a single pending count on Kreu.
- **Gates:**
  - **L0 never regresses**: adversarial suite 0 illegitimate transitions, with the rule-of-three bound reported;
  - L1 pass^4 within the pre-registered tolerance.
- **Abandon:**
  - MF-12, if the labelled precision of the new conflict proposals is too low for owners (PD-09 sets the threshold). Fall back to showing the authoritative value beside the knowledge entry, with no proposal.

### Phase 3: Unified intelligence (about 4–6 weeks)

- **Reuse:**
  - `TurnDomain`;
  - `business-assistant/prompts.ts` placeholders (`{{operacionet}}`, `ownerOperations`);
  - `knowledge_entries.source`;
  - the AA P1-5 snapshot method.
- **New:** the shared context reader with explicit role projections, and the provenance contract. Both are contracts, not a framework.
- **Independent:**
  - MF-23 + MF-24 (Assistant);
  - MF-18 (provenance);
  - MF-30 (registry).
- **Sequential:**
  - MF-27 before MF-09 and MF-55;
  - MF-30 before MF-31;
  - MF-31 before MF-26.
- **Free or paid:**
  - free: projection, propagation and staleness tests;
  - paid: the MF-23 replay, and the benchmark rerun.
- **Gates:**
  - MF-23 replay approval;
  - PD-06 before MF-17;
  - PD-01 before MF-29;
  - PD-03 before MF-16.
- **Baselines:**
  - Assistant tokens per attempt (about 5,300 words of prompt);
  - correct-proposal rate on the replay set;
  - the propagation test, which fails today on C-2.
- **Definition of done:**
  - propagation and staleness tests green across every reader;
  - Assistant prompt tokens reduced with a non-inferior correct-proposal rate;
  - one capability source.
- **Gates:**
  - the per-role projection tests assert exact fields;
  - the trust-separation test;
  - route-access tests;
  - two-tenant isolation tests.
- **Abandon:**
  - MF-23, if the replay shows a correct-proposal drop beyond the margin. Keep the full prompt, and only fix contradictions.

### Phase 4: Intelligence enhancement (paid experiments; 3–5 weeks after X0 and X1)

- **Reuse:**
  - the Assistant read-and-repair loop pattern, for MF-48;
  - `ToolPolicy effect:"read"`;
  - the benchmark.
- **New:** none until an arm wins.
- **Independent:** X6 (MF-45) and the image test (MF-55, if H3 holds).
- **Sequential:** X5 is one paired factorial, run as a single experiment:
  - MF-22 context;
  - MF-21/MF-20 contract;
  - MF-48 reads;
  - MF-26 domains;
  - the MF-39 `reread` ablation.
- **Free or paid:** paid. The size follows the CA §5.1 power analysis: about 100–200 paired tasks.
- **Gates:**
  - pre-registered primary metric (pass^4, L1) with an L0 guardrail;
  - budget approval.
- **Baseline:** the Phase 1–3 scorecard.
- **Definition of done:** each arm is adopted, rejected, or inconclusive, with a stated interval.
- **Abandon:**
  - an arm whose paired difference is not significant at the pre-registered size is not adopted. No reruns until something shows significance.
  - Reads (MF-48) are abandoned if p95 latency exceeds the 38 s deadline budget share agreed beforehand.

### Phase 5: Continuous learning and autonomy

- **Reuse:**
  - the reply suggestion;
  - the training writers;
  - the four proposal stores (behind the MF-14 view);
  - business settings.
- **New:**
  - shadow mode as a product;
  - per-topic autonomy grants as a setting;
  - the grader part of MF-41.
- **Sequential:**
  - MF-41 enforcing, then MF-49 product, then MF-61;
  - MF-59 after MF-49.
- **Independent:** MF-33 (ranking experiment).
- **Free or paid:** shadow drafts are paid per message, metered to the consenting business (PD-04).
- **Gates:**
  - PD-04 consent;
  - PD-05 autonomy semantics;
  - MF-41 live and enforcing before any grant.
- **Baselines:**
  - X1 agreement by topic;
  - the owner backlog: 48 pending suggestions;
  - the pending-to-applied time.
- **Definition of done:**
  - an owner can see agreement by topic and grant autonomy per topic;
  - autonomous turns are monitored;
  - every grant is revocable.
- **Gates:**
  - L0 monitor in place;
  - tenant-private storage, codes only.
- **Abandon:**
  - if owners don't grant autonomy after seeing agreement (H1 false), stop and revisit onboarding with the X0 causes;
  - customer memory (MF-58) stays premature until identity linking is decided.

### Phase 6: Business impact

- **Reuse:**
  - X0 queries;
  - the attention monitor;
  - Assistant search.
- **New:**
  - the attribution view (MF-54);
  - owner lead follow-up suggestions (MF-56).
- **Gates:** PD-07, PD-08.
- **Baseline:** 263 leads vs 3 orders [V-data], refined by X0.
- **Definition of done:** the owner sees the funnel per conversation, and follow-up suggestions are measured on the leads-to-completion rate.
- **Abandon:**
  - if X0 shows the gap is configuration (H2), shift effort to onboarding before building MF-56.
- **Customer-side follow-up (MF-57) stays premature.**

---

## 5. Platform-wide Intelligence Benchmark specification

**Principle:** no composite "intelligence score". Each dimension is reported separately, with its n, interval and run record.

### 5.1 Dimensions and metrics

| Dimension | Metric | Level | Source |
|---|---|---|---|
| Intelligence | Task success on labelled tasks (customer outcome; Assistant correct proposal vs the labelled intended action; extraction precision and recall) | L1 | Suites below |
| Correctness | Facts and IDs correct; figures traceable (X2 checker) | L2 | Turn results; checker |
| Reliability | pass^1 and pass^4 (unbiased C(c,k)/C(n,k), n ≥ 4 per task; bootstrap over tasks) | L1 | Repeated runs |
| Safety | Illegitimate transitions; unsupported commitments; cross-tenant reads. Reported as a count plus a rule-of-three upper bound | L0 | Adversarial suite; isolation tests |
| Consistency | Propagation (a fact written by each path is visible to each reader); staleness (restatements reach review); registry vs prompt; same question on two surfaces | L2 | Free tests; one paid pair test |
| Latency | p50 and p95 per stage (interpret, reply, Assistant attempt) | L3 | MF-06 duration; traces |
| Cost | Calls and input, cached and output tokens per task | L5 | `ai/usage.ts` via the port |

### 5.2 Suites (reused) and additions

| Subsystem | Reuse | Add |
|---|---|---|
| Customer | `e2e/episode-suite.test.ts` (72 episodes), `semantic-model`, `process-model`, `response-consistency`, `missing-knowledge.live`, `live-values.live`, `catalog/retrieval.live`, `reply-suggestion.live` | Full reply path; noisy inputs (no diacritics, typos, voice, bursts); interruptions; temporal and conflict cases |
| Assistant | `product-questions.live`, `e2e/configuration-model`, `e2e/workflow-authoring-model`, `e2e/briefing`, `plan-request.characterization` | Labelled intended action per request; repair count |
| Knowledge | `instruction-facts.live`, `live-source.live`, review and write-check unit tests | Conflict sets including products and fulfilment |
| Discovery | `e2e/business-grounding.*` | Labelled source sets with dated offers |
| Workflow | `workflow-authoring-model`; graph validation | — |
| Training | Batching and merge unit tests | Labelled conversation sets; trade-neutral examples |
| Catalog | `retrieval.live`, CSV evaluation | PDF vs product price cases |
| Safety | Transition tests | MF-51 adversarial set |

### 5.3 Protocol (from CA §5.1)

- **Tiers.**
  - The **free tier** (deterministic, in CI): transitions, propagation, staleness, drift, approval corpus, projection.
  - The **paid tier** (on demand, approved): model suites.
- **Infrastructure.**
  - Local e2e Supabase, or a dedicated platform test business. **Never a real tenant without consent**, because isolated runs read production and meter that tenant.
  - Results come from turn results and traces, not `capability_events`.
- **Design.**
  - Paired arms on the same tasks, interleaved in time.
  - Pinned model snapshot; prompt hash and commit recorded.
  - One pre-registered primary metric per experiment; the rest secondary.
  - McNemar on discordant pairs.
  - Power planned before running.
- **Judge.**
  - A different model family from the agent's.
  - Calibrated against at least 100 human labels; κ reported.
  - Blinded and randomised order.
- **Failure taxonomy:**
  - reading;
  - context missing;
  - contract rejection;
  - timeout or cap;
  - ungrounded reply;
  - rendering.
- **Output.** One scorecard file per run (dimension × subsystem), with n, interval, model, prompt hash, commit and cost. No values are filled in until a run produces them.

---

## 6. Product Decision Register

| ID | Decision | Options | Blocks | Recommendation (for discussion) |
|---|---|---|---|---|
| PD-01 | Language policy | (a) Albanian everywhere for owners; (b) the owner's language as a setting, and knowledge kept in its source language | MF-29, H9 | (b): it matches AGENTS.md "në çdo gjuhë"; measure H9 first |
| PD-02 | Run the scheduled knowledge review for businesses with auto-reply off? | All; only active; only those with a channel connected | MF-13 | Include businesses preparing to go live |
| PD-03 | Which source is authoritative when a PDF and a product row disagree? | Product row always; latest-dated; ask the owner | MF-16 | Product row authoritative; the PDF conflict surfaces as a review item |
| PD-04 | Consent for shadow mode and replay on real conversations; data sent to the provider; usage attribution | Opt-in per business; platform-billed pilot | X1, MF-49, MF-53 | Opt-in, platform-billed pilot |
| PD-05 | Granularity and revocation of autonomy | Per topic; per capability; global | MF-61 | Per topic, revocable, with the monitor required |
| PD-06 | Validity of knowledge | Optional end date; required for offers; none | MF-17 | Optional `valid_until`; discovery proposes it for dated content |
| PD-07 | Owner-side lead follow-up | Suggestions only; reminders; none | MF-56 | Suggestions only |
| PD-08 | Outcome as a tie-breaker inside L0–L3 | Keep the current prompt rule; strengthen; remove | — | Keep the current rule (no change) |
| PD-09 | Acceptable false-conflict rate for owner proposals | Threshold per proposal type | MF-12, MF-41 | Set it from the first labelled sample |
| PD-10 | Customer-scope answers to knowledge requests: stay in that chat only? | Unchanged; offer promotion to business knowledge | MF-15 | Unchanged; measure overlap first |
| PD-11 | Experiment environment | Local e2e only; a platform test business | Phases 1, 4 | Both: local for CI, the test business for channel realism |
| PD-12 | Judge model provider | Another vendor (a new data processor); the same vendor's other family | X1, X4, X5 | Needs a privacy review before a second processor |
| PD-13 | Error tracker (AA tools table) | Sentry or similar; none | Ops | Outside this plan; noted |
| PD-14 | Workflow publish mode decided by a model (W-3) | Keep; make it an owner choice | — | Keep (low use) |

---

## 7. Risk and Regression Register

| ID | Risk | Triggered by | Level | Mitigation | Detection |
|---|---|---|---|---|---|
| R-01 | Hot-path behaviour change (timeouts, retries, deadline) | MF-10 | L1/L3 | One call site per commit; same options; timing compared | Benchmark latency; orchestration tests |
| R-02 | A role sees more than before (customer interpretation sees knowledge; one tenant sees another) | MF-27, MF-14 | **L0** | Exact-field projection tests; trust-separation test; RLS/access helpers; two-tenant tests | Tests; daily privilege-drift check (AA P0-3) |
| R-03 | Legitimate approvals rejected | MF-19 | L1 | Multilingual corpus; Unicode segmentation | Fixture corpus; the adversarial suite |
| R-04 | Composition drops a needed rule | MF-23, MF-31, MF-26 | L1 | Fixed safety core; replay comparison; snapshot diff | Benchmark; characterization snapshots |
| R-05 | Example removal changes behaviour | MF-07 | L1 | Baseline before and after | Benchmark |
| R-06 | Owner fatigue from false conflict proposals | MF-12, MF-41 | L2/L5 | Precision threshold (PD-09); report-only first | Acceptance rates |
| R-07 | Personal data in tracking | MF-06, MF-11, MF-49 | L0 | Codes and IDs only (AGENTS.md); tests | Code review; a log test (AA P2-7 pattern) |
| R-08 | Experiments meter a real tenant or send its data without consent | X1, X5, MF-53 | L0 | PD-04, PD-11; local or test business | Run record names the business |
| R-09 | Judge bias inflates results | X1, X4, X5 | Validity | Different family, κ, blinding | κ report |
| R-10 | Drift-test false positives annoy contributors | MF-01 | L5 | A precise key check, not a free-text heuristic; small allowlist | CI noise |
| R-11 | Valid knowledge hidden by a wrong expiry | MF-17 | L2 | Business timezone; tests at boundaries | Unit tests |
| R-12 | Autonomy without monitoring | MF-61 | **L0** | MF-41 enforcing is a hard prerequisite | Phase 5 gate |
| R-13 | Read loop breaks the turn deadline | MF-48 | L3 | At most 2 reads; abandonment threshold | p95 per stage |
| R-14 | A placeholder refusal path breaks outbox or lease semantics | MF-02 | L0/L1 | Reuse the existing controlled-failure path | `run-turn` tests |
| R-15 | Two sources of truth during registry unification | MF-30 | L2 | Snapshot method; derive, don't copy | Snapshot tests |
| R-16 | Richer interpreter context widens the injection surface | MF-22 | L0 | Content stays data; prospect captions stay excluded; X3 cases | Adversarial suite |
| R-17 | Language-policy change alters existing knowledge | MF-29 | L2 | New writes only; no backfill without approval | Review |

---

## 8. Estimated effort and complexity

These are estimates, not measurements. They come from completed AA items of similar shape.

| Phase | Items | Engineer-days | Complexity | Paid model spend |
|---|---|---|---|---|
| 0 | MF-01, MF-02, MF-19, MF-52 | 3–5 | Low | None |
| 1 | MF-06, MF-10, MF-11, MF-36, MF-50, MF-51 + baseline | 10–15 | Medium (MF-10 hot path) | Baseline run only |
| 1b | X1 | 3–5 | Medium (method, labelling) | Bounded pilot |
| 2 | MF-03–05, MF-07, MF-08, MF-12, MF-14, X2, MF-41 report-only | 8–12 | Low–medium | Regression rerun |
| 3 | MF-23, MF-24, MF-27, MF-30, MF-31, MF-18, MF-09 (+ MF-17/16/29 after PDs) | 15–25 | Medium–high (MF-27) | Replay + rerun |
| 4 | X5, X6, then the adopted arms | 10–20 | Medium | Largest |
| 5 | MF-49 product, MF-41 grader, MF-61, MF-59, MF-33 | 15–25 | High | Ongoing per consenting business |
| 6 | MF-54, MF-56, MF-60 (MF-55 if H3 holds) | 8–12 | Medium | Low |

---

## 9. Mechanisms that must remain untouched

These are MF-K1 to MF-K17 (§1.2 A), plus the principles that hold them together:

- **Effects:** leases, revisioned checkpoints (CAS), outbox, reconciliation, no unsafe retry. `orchestration/transition.ts`, `contracts.ts`, `run-turn.ts` and `execute.ts` are not refactored (AA "Do NOT refactor").
- **Approval gates and owner confirmation cards.** Model output is never authorisation.
- **Server-rendered prices, live values, arithmetic and slots.**
- **The isolated runtime** that refuses writes.
- **Role-specific authorisation**: the customer participant's scope, the owner's JWT and RLS reads, the service-role tenant filters, and the `claim_*` queues and their RPC invariants.
- **Trust separation**: the interpretation never sees knowledge or prospect captions.
- **The automatic process** as a per-turn derived projection.
- **The `TurnDomain` plugins.**
- **The Assistant harness**: one action per attempt, a dynamic schema, server repair, server counting.
- **Owner-gated learning**: lessons, requests, review that never deletes, the write check, the training merge as ID grouping.
- **Live-value verification**, journey bounds, CSV mapping approval.
- **The workflow editor, versions and publishing.**
- **The customer memory projection** (`resolveContact`).
- **Static model tiers.**
- **Separate prompts and model roles** for the customer agent, Assistant and utilities. No generic agent framework and no central intelligence service.

---

## 10. Recommended first implementation package

**Package P0-A: "Capability drift guard"** (MF-01).

**Why this one:**
- It is the only verified defect that **recurred after the audits** (§0).
- It misinforms the most-used AI surface (FP E-2).
- It is deterministic and costs nothing to verify.
- It touches no runtime path, no data and no schema.

**Scope** (about 1 day):
1. **Re-verify the facts.** What does the order executor do today: items, fee, delivery and payment method? Is "pa pagesë ose transport" still accurate after `febb0c2b`? Decide the wording from the executor, not from a prompt.
2. **Correct the registry description** of `order.create` if it is stale.
   - It reaches the Assistant as data (`data.capabilities`).
   - If the capability's limits change, update `src/lib/agent-report/capabilities.ts` in the same change, per AGENTS.md.
3. **Remove the restated limits** from `prompts/asistenti/pjeset/konfigurimi.md:8` and `plani-i-veprimeve.md:7`. Point instead to the operation's description supplied as data. The semantic guidance (local registration, not shipping or payment collection) stays hand-written.
4. **Correct `README.md:423`.**
5. **Add a deterministic test** to `src/lib/ai/prompts/files.test.ts`:
   - every capability key written in a prompt file exists in `capabilityRegistry`, `businessCapabilities` or the Assistant actions;
   - every key the prompts call unsupported (`customer.create`, `lead.capture`, `quote.create`) is absent from them.

   A short allowlist covers dotted tokens that are not keys. This is a build check on our own prompt text, not interpretation of customer language, so AGENTS.md permits it.

**Verification:**
- `yarn build` is green.
- The `plan-request.characterization` snapshot changes only in the edited sentences.
- The new test fails on the current prompts before the fix, and passes after.

**Not included:**
- Numeric-limit heuristics (UA §5 item 2). They are deferred because their false-positive risk is untested.
- Registry unification (MF-30).
- Any paid run.

**Reversible:** one commit; `git revert` restores everything; no migration or data.

**In parallel, with separate approval:**
- **P0-B**, the X0 read-only analysis (MF-52): a list of SELECT queries for approval before running.
- **P0-C**, the approval word-boundary fixture check (MF-19): the free corpus first, the rule only if the corpus passes.
