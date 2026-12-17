# Roadmap prioritization: where the next effort should go (17 December 2026)

This is a recommendation for the owner's independent review. It does not change the master roadmap.

**Owner review (17 December, after this draft):** the direction is broadly accepted, with four corrections, applied below:
1. Backup status is *unverified*, not confirmed absent: Gazmiri may run an external backup mechanism.
2. Token and context optimization stays a strategic priority. Only its implementation is deferred until evidence supports
   it, and its value includes latency, context quality and scalability, not only today's dollar cost.
3. The minimal A-B-A dataset fix is separate from the supersession marker. It was integrated in task 1 (`07ec63f6`); the
   marker stays parked.
4. The product vision stays the Adaptive AI Business Partner, with PTA as the architectural North Star.

Accepted sequence: (1) correctness integration, (2) validate GenUI and progressive streaming, (3) passive telemetry,
(4) pilot readiness and Customer Agent phase 1 assessment, (5) the next optimization, chosen by real evidence.

**Method**
- No new audit was run. The inputs are:
  - the evening checkpoint (`assistant-evening-checkpoint-2026-12-17.md`, "CP");
  - the efficiency and PTA report (`intelligence-architecture-efficiency-and-pta-foundations-2026-12-17.md`, "EFF");
  - the correctness report (`intelligence-correctness-progressive-composition-and-pta-foundations-2026-12-17.md`,
    "COR");
  - the context report (`business-assistant-intelligence-correctness-and-context-2026-12-17.md`, "IC");
  - the round 3 report (on branch `feat/evidence-integrity-round3`, "R3");
  - `git` state on `main` `f5b9d603`;
  - `docs/fazat-e-agjentit.md`.
- No model calls, production reads or writes, migrations or deploys were made.

**Evidence labels:** **D** = production data, **C** = code or git, **E** = estimate, **J** = judgement.

---

## 0. Answer in one paragraph

Stop building new Business Assistant mechanisms and start finishing and proving them:
1. Integrate the correctness work that is already built (round 3 A–D).
2. Run one authenticated validation session, which closes most of the open gates at once.
3. Let production telemetry accumulate passively.
4. Then move effort to **pilot readiness**: backups, push delivery, Customer Agent phase 1, and choosing the first
   1–2 businesses.

Implementing token and context optimization (E2, E5, E6, context duplication) is not justified *yet*. It stays strategic,
because its value includes latency, context quality and scalability, but today's evidence cannot choose among the options:
- The whole platform spends about **$13 a month** on AI, and one Assistant turn costs about **$0.004–0.02** (EFF §3, D/E).
- The planner baseline is **8 calls** from admin turns only (EFF §2.4, D).
- Optimizing a cost that is close to zero, against a sample that is close to zero, consumes more development tokens
  than it could ever save.

The largest remaining uncertainty is not inside the code. It is whether real owners use the Assistant and what fails
for them. Only a pilot answers that.

---

## 1. Current state

### 1.1 Business Assistant

| State | Items | Source |
|---|---|---|
| **Production-verified** | Routing correctness (V5); Stage 1 progressive data for admins (G2 run 1 clean, first data at a median of about 4.75 s of 17.9 s); Stage 2a for admins (13 streamed turns, 0 drops, 0 invalid); streaming M0 for everyone; GenUI phases 2–4b at Zana (partly visual-accepted, 17 of 38); billing Phase 0; usage-attribution migration (objects, grants and totals verified) | memory, EFF §1, D |
| **Deployed, not validated by a real turn** | P0-2 (no refusal exit seen yet); P0-3 partial recovery (0 `partial_from_readings`); S1, S3 badge, S7, P0-4 residual, A5 (`8da5c176`); S2 dataset identity (`0a450983`); title off the critical path and attributed `assistant.turn` usage (`f5b9d603`, no Assistant turn since); suggestion-outcome report; owner-answer candidates | memory, D |
| **Implemented locally, not integrated** | `feat/evidence-integrity-round3`: A (collision), B (partial-reply scalars), C1–C3 (evidence classes, `owner_declared` compatibility), D and §4 (Sources capped with the omission named). Three branches stacked on it: `feat/s2-supersession-marker`, `feat/assistant-five-blocks` (migration not applied) and `feat/streamed-section-open` (E, also R-a) | C |
| **Incomplete or open gates** | Authenticated panel checks: reload, copy, 375 px, VoiceOver, disconnect (COR §8, CP §3). Stage 1 G1 and browser timing. `owner_declared` release (one line). Planner telemetry: about 5 turns, no baseline | CP §8, D |
| **Blocked externally** | Five-block migration: backup status is unverified. Coolify shows no backup schedule and `archive_mode` is off, but Gazmiri may run an external mechanism; confirmation is pending. E2E local stack (Docker 29, deferred by the owner) | memory |
| **Researched, not implemented** | E2 stable schema (B-2′); E5/P0-5 static-first input and B-3 cache key; E6/A2-b batched reads; E7 repairs; reconciliation R-b and R-c; Intelligence Continuity (research item only); contracts in IC §20; owner-answer decisions design | EFF §4, COR §7.2, IC |

### 1.2 Customer Agent (outside Assistant scope)

- Phase 1 (Informacione) has been **in progress since 13 December**. Its open items are listed in
  `fazat-e-agjentit.md`:
  - a euro price asked together with another question (12 of 16);
  - owner answers that are not kept as knowledge, now partly addressed by the candidates;
  - `agent_turns.elapsed_ms` = 0;
  - live checks still owed on product explanations.
- `AGENTS.md` states that the **current phase is Customer Agent group 1**. Since then the work has gone almost entirely
  to the Business Assistant. That mismatch is the clearest sign of the focus problem the owner describes. The owner
  should reconcile the two, whichever way the decision goes (J).
- 3,417 customer turns in 30 days were skipped with auto-reply off (D). The Customer Agent's real exposure is far
  larger than the Assistant's.

### 1.3 Platform

- **Backups unverified** (no Coolify schedule, `archive_mode` off; an external mechanism may exist, Gazmiri to confirm).
  Two migrations were applied on 17 December before this was confirmed. Until confirmed, it is the largest open risk in
  the system. It is not just a blocker for the five-block
  migration (J).
- Mobile push: 319 failures in 30 days until 12 December. The changes made on 17 December have not been verified for
  delivery (EFF §12).
- Meta permissions and App Review for external accounts: not verified.
- Housekeeping: about 40 worktrees and 15 branches not merged into `main`. Each new session spends tokens working out
  what is current (J).

---

## 2. The preliminary roadmap, critically

| # | Proposed | Assessment |
|---|---|---|
| 1 | Intelligence Correctness | **Right to finish, wrong to keep open-ended.** What remains is integration (round 3) and validation, not new mechanisms. Set a closing scope, or it absorbs every new finding. |
| 2 | GenUI and Progressive Streaming | **Mostly built.** What remains is validation (authenticated panel gates), not development. Merge it into #5. |
| 3 | Token and Context Optimization | **Strategic, but implementation premature.** The dollar value is negligible today (§0); latency, context quality and scale are the real reasons, and none is measured yet. The mechanism (a schema change breaks the cache) rests on n=3. Move to LATER, and start it only when data triggers it. |
| 4 | Planner and Runtime Efficiency | **Split it.** Latency matters to owners and tokens do not. The cheap latency wins already exist: title (done) and E4 composed answers (a per-business switch, no code). Batched reads (E6) are the only large lever, and they pay only on multi-read turns, which are a minority today (reads per answer ≈ 0.8, D). |
| 5 | Business Assistant Validation | **Ordered too late.** Validation must come before optimization, because it decides what is worth optimizing. Move it to NOW. |
| 6 | Intelligence Continuity | **No evidence of need yet** (one follow-up case on 16 December). Wait for pilot evidence. |
| 7 | Intelligent Onboarding | **Right concern, wrong framing.** What pilots need first is *pilot readiness*, which is missing from the list: backups, push delivery, Customer Agent phase 1, Meta status, setup friction. Onboarding intelligence comes after the first pilots show where setup fails. |
| 8 | Observation and Assisted Intelligence | **Partly built already:** reply suggestions, the suggestion-outcome report, owner-answer candidates and usage attribution. Observation would become the dominant cost driver, about $5–51 a month for one business (EFF §3.3, E). It needs pilot data first. |
| 9 | Continuous Adaptive Learning | Its first step exists (owner-answer candidates, decisions design awaiting approval). LATER. |
| 10 | Progressive Delegation | North Star. Correct as written. |

**Missing from the list:**
- production backups;
- pilot readiness and real pilot validation;
- Customer Agent phase 1 closure;
- branch and worktree consolidation.

**Hidden dependency:** every PTA step (8–10) needs real owner behaviour data, and only pilots produce it. Without
pilots, items 6–10 can only be designed against synthetic cases.

---

## 3. Assessment of the named items

Value is the user's value, effort is the implementation effort, and tokens are the development tokens it would consume.

| Item | Value | Effort | Tokens | Verdict | Why |
|---|---|---|---|---|---|
| **Evidence Integrity Round 3 (A–D)** | Medium: correctness on every reply that has Sources, honest partial replies, evidence classes (a PTA foundation) | S (built, tested, 5,227 passing) | Low to medium (rebase, review of B and C) | **NOW** | Sunk cost: the work is done, and leaving it unmerged costs more (rebases, confusion) than integrating it. A and D are already accepted. |
| `owner_declared` release | Low to medium | XS (one line) | Low | **With round 3**, if the owner approves | The compatibility path already exists (`44649ed7`). |
| **Dataset Supersession** (marker branch) | Low *today*: it covers a record whose content changes between two reads in one request. No production occurrence has been shown | S (built) | Medium (review, plus the planner sentence changes the instructions fingerprint) | **DEFER** | Solves a case that has not been observed. Revisit if stored replies show `_r2` readings. The latest-only comparison (A-B-A) is a real bug but also unobserved; take it alone only if it is trivially separable. |
| **Five blocks** | Low: the round 3 fallback already names every omitted Source, so the remaining gap is "named but not linked" | S (built) | Low | **DEFER (blocked)** | Needs a migration, and migrations wait for backups. Revisit after backups if owners actually hit capped Sources. |
| **Progressive-to-final reconciliation** (R-a = branch E) | Medium for streamed turns, which are admin-only today | S (built) | Low | **Decide inside the validation session** | Needs an authenticated live turn, and that is exactly what task 2 provides. R-b and R-c: LATER. Do not build R-b until R-a has proved insufficient. |
| **Authenticated panel validation** | High: it closes the gates of Stage 1, Stage 2a, F2, Sources/A5, title and attribution in a single pass | S | Low to medium | **NOW** | It is the cheapest way to turn "deployed" into "verified". It needs a few paid admin turns (≈ cents). |
| **Usage Attribution and title** | Already deployed | — | Very low | **Observe only** | The first real Assistant turn proves both. No development is needed. |
| **E2 stable planner schema** | Low in dollars (a share of < $0.01 per turn). Latency effect unknown | M | Medium to high (slot design, live eval) | **LATER, data-triggered** | Rests on n=3. Needs a paid evaluation. Trigger: 7 days of telemetry showing second calls are frequent *and* a measured cached-vs-uncached latency gap. |
| **E5 context and caching** (P0-5, B-3) | Low; it helps only attempt 0 and calls whose schema does not change | S–M | Medium | **LATER, after E2**. Exception: B-3 becomes **required** when moving to a model that appends `instructions` after the input (GPT-6.2+, IC §3 B2) | A model upgrade is the real trigger, not the current cost. |
| **E6 batched reads** | Medium to high for multi-part analytics (−3.5 to −6 s per call avoided, E). Low elsewhere | M–L | High (coordinates S1, S2, Stage 2 emission, live eval) | **NEXT, conditional** | It is the largest latency lever, but it should be chosen by pilot traffic. Trigger: a meaningful share of real owner turns with ≥ 2 reads. |
| **Context duplication** (≈ 98% static, `ownerOperations` 25.8k characters re-sent) | Low | S–M | Medium | **DROP for now** (fold into E5 if E5 is ever done) | Cost is negligible, and module scoping saves ≤ 4% (IC B-5). |
| **Planner call and repair reduction** (E7) | Low to medium; `group_by` caused 10 of 19 invalid reads in 30 days | S if done as a reader-contract clarification | Low to medium | **LATER**, opportunistic | Real but small. Bundle it with the next planner change rather than opening a stream for it. |
| **Intelligence Continuity** | Unknown: one observed case | M–L | High | **LATER, need-triggered** | Do the cheapest first step (structured reference to an earlier turn through the existing relation step) only when pilots show references beyond 4 turns. |

---

## 4. Recommended execution sequence

**At most two active tasks.** Task 3 is passive observation and runs from the start.

### Task 1: Close Evidence Integrity Round 3

- **Why now:** the work is built and tested, and A and D are already accepted. It is the last open correctness branch,
  and its fixes are what task 2 should validate.
- **Scope:** round 3 A–D plus follow-ups §3 and §4. The `owner_declared` release is optional, by owner decision.
  **Excluded:** E, the supersession marker and five blocks. Those branches are parked with a one-line note in this
  document's §6 and are not rebased.
- **Benefit:**
  - every [n] in a reply resolves to a Source;
  - partial replies show the values they read;
  - evidence classes separate the owner's statements from imported ones (a PTA foundation).
- **Dependencies:** none (rebase on `f5b9d603`).
- **Effort:** S. **Tokens:** low to medium.
- **Definition of done:**
  - rebased on `main`, with B and C reviewed;
  - full `yarn build` green, plus the 23 replays;
  - merged and deployed, with Coolify Success;
  - capability report entries updated;
  - the round 3 branch and worktree retired.
- **Paid evaluation:** no.
- **Owner:** CLI rebases (it is the author). Desktop reviews, integrates and deploys, as in earlier rounds.

### Task 2: One authenticated validation session (Business Assistant)

- **Why now:** most "deployed" items above become "verified" through a single owner-panel session. It also decides,
  with evidence, whether E (R-a) is worth shipping.
- **Scope:** on production, as an admin, about 10–15 turns that exercise:
  - Stage 1 and Stage 2a units;
  - a reply with Sources and fragment links (A5);
  - a five-currency or many-Sources reply (D fallback);
  - a first turn (title written after the reply);
  - reload, copy, 375 px and disconnect;
  - VoiceOver, done manually by the owner.

  Then read Agent Health for `assistant.turn` attribution and the title points. The result is a single pass/fail
  table, with defects filed as small fixes.
- **Benefit:** it closes the CP §8 and COR §8 gates, gives the first real data on title latency and attribution, and
  produces a go/no-go on widening Stage 2a beyond admins.
- **Dependencies:** task 1 deployed, so that its fixes are covered. The owner authorizes paid turns, with a suggested
  cap of $1 (E: about $0.01–0.02 per turn).
- **Effort:** S. **Tokens:** low to medium (browser work).
- **Definition of done:**
  - a checklist with pass or fail for each gate, saved in `docs/research/`;
  - every failure either fixed or explicitly deferred by the owner;
  - a decision recorded on E/R-a: ship it after a local check, or drop it.
- **Paid evaluation:** yes, small, owner-authorized.
- **Owner:** Desktop (built-in browser, or Chrome where the owner is signed in).

### Task 3 (passive, starts now): telemetry window

- **Why now:** E2, E5 and E6 depend on data that only accumulates with time.
- **Scope:**
  - save the container log before every deploy (CP §9);
  - after 7 days, or ≥ 50 Assistant turns, run `planner-calls-report.mjs`;
  - read the usage split by role from the attribution table.
- **Benefit:** turns E2 and E6 from assumptions into decisions.
- **Effort:** XS. **Tokens:** very low.
- **Definition of done:** one page recording:
  - calls per turn;
  - cached share on attempt 0 versus later attempts;
  - p50 and p90 latency;
  - the share of turns with ≥ 2 reads;
  - cost by role.
- **Paid evaluation:** no.
- **Owner:** Desktop.
- **Caveat:** admin traffic is about 5 turns a day, so the window may stay thin until a pilot starts. That is a
  further argument for task 4.

### Task 4: Pilot readiness gate (platform and Customer Agent)

- **Why:** every later phase needs real owners. Without this task, more internal optimization is the only option
  available, and that is the trap the owner describes.
- **Scope:**
  1. Backups: Gazmiri's confirmation, plus one tested restore.
  2. Push delivery verified on a real device.
  3. Meta permissions and App Review status checked.
  4. The owner decides what "phase 1 closed enough for a pilot" means, possibly a pilot with auto-reply off plus
     suggestions (EFF §12).
  5. Choose 1–2 businesses and their per-business switches, including E4 composed answers.
- **Benefit:** it unblocks real-world validation and unblocks every migration (five blocks included).
- **Dependencies:** an external party for backups; owner decisions.
- **Effort:** M, mostly operations and decisions. **Tokens:** low.
- **Definition of done:**
  - the restore has been tested;
  - push has been delivered on a real device;
  - the pilot businesses are named and configured;
  - a pilot scorecard is defined from existing signals: Health exits, suggestion outcomes, `partial_from_readings`,
    attribution.
- **Paid evaluation:** no.
- **Owner:** Desktop, together with the owner.

### Task 5 (conditional): first data-driven efficiency change

Choose **one** of the following, based on task 3 plus pilot data:
- **E6 batched reads**, if multi-read turns are common among real owners;
- **E2 stable schema**, if second calls are frequent *and* caching measurably reduces latency;
- **neither**, if p50 latency is acceptable to the pilots.

It needs a paid live evaluation. CLI owns E6 (it owns the S1/S2/Stage 2 code). Desktop owns E2.

**Order and concurrency:**
- Task 1 runs together with task 3, which is passive.
- Task 2 follows once task 1 is deployed.
- Task 4 can run alongside task 2, because it is mostly operations and owner decisions, not development.
- Task 5 starts only after its triggers are met.

### Stopping point for this Business Assistant cycle

The cycle ends when all three of the following hold:
1. Task 1 is deployed.
2. Task 2's checklist has passed, with its defects fixed or deferred.
3. Task 3 has produced its first baseline page.

After that, **Business Assistant feature development is frozen**. Only defects found in production or by pilots are
fixed, until pilot evidence names the next investment.

### When to switch to pilot validation

**As soon as task 4's gates are met. Do not wait for E2, E5 or E6.**

- Expected: within about 1–2 weeks, with backups as the gating item (E).
- Every week of internal optimization before then optimizes against admin-only traffic, about 5 turns a day.

---

## 5. Revised roadmap

**NOW**
1. Round 3 A–D integration (task 1).
2. Authenticated validation session (task 2).
3. Passive telemetry window (task 3).
4. Observation of usage attribution and the title path: no development.

**NEXT**
1. Pilot readiness gate (task 4): backups, push, Meta status, Customer Agent phase 1 decision, pilot selection.
2. 1–2 business pilots with a scorecard built from existing signals.
3. One data-triggered latency change (task 5).
4. Housekeeping: retire superseded worktrees and branches. The list goes to the owner for confirmation; nothing is
   deleted unasked.

**LATER** (each starts only when its trigger is seen in production or pilot data)
- E2 stable schema, then E5/P0-5. B-3 becomes required on a model upgrade.
- E7 `group_by` contract clarification, bundled with the next planner change.
- Reconciliation R-b and R-c, if R-a proves insufficient.
- Intelligence Continuity, first step only, if pilots show references beyond 4 turns.
- Owner-answer decisions (the design exists), then context-scoped corrections. This is the start of adaptive learning.
- Observation Mode pilot: interpretation only, one business, auto-reply off, metered by attribution.
- Onboarding intelligence, shaped by the setup failures pilots reveal.

**NORTH STAR**
- Progressive Trust and Autonomy: competence by category built from suggestion outcomes and action outcomes, then
  delegation per category, owner-approved.
- Foundations already laid:
  - evidence classes;
  - partial versus answered;
  - proposal and execution separation;
  - suggestion outcomes;
  - usage attribution;
  - owner-answer candidates.

**DEFER or DROP**

| Item | Verdict | Condition or reason |
|---|---|---|
| Supersession marker | Defer | Until `_rN` readings are observed |
| Five blocks | Defer | Blocked by backups, and the round 3 fallback suffices |
| Context duplication as a separate stream | Drop | — |
| Widening Stage 2a beyond admins | Defer | Until task 2 passes |
| Streamed discovery | Defer | — |
| A unified planner, shared agent framework, trust score, autonomy engine or mobile approval system | Not yet | EFF §15 still holds |
| A larger `MAX_SEARCHES` or more attempts | Drop | — |

**Differences from the preliminary roadmap, in short:**
- Validation moves from 5th to NOW.
- Pilot readiness, backups and the Customer Agent phase 1 decision are added and placed before every PTA phase.
- Token and context optimization moves from 3rd to LATER and becomes data-triggered.
- "Planner efficiency" shrinks to one data-chosen latency lever.
- GenUI and streaming become validation work, not development.
- Phases 6–9 become trigger-based, not sequential.

---

## 6. Parked branches (unchanged, not deleted)

| Branch | Head | Parked until |
|---|---|---|
| `feat/s2-supersession-marker` | `731c367a` | `_rN` readings observed in stored replies |
| `feat/assistant-five-blocks` | `8d62453e` | Backups confirmed, and owners hit capped Sources |
| `feat/streamed-section-open` | `33bb9e05` | Task 2 decision on R-a |

## 7. Uncertainties

- Costs are at list price and exclude cache writes. Per-role figures were estimates until attribution has been
  running for a while.
- The production commit and the exact switch values were inferred from deploy times. Coolify masks the values (CP §11).
- The Customer Agent phase 1 state comes from `fazat-e-agjentit.md`, not from a new test.
- Whether composed answers (E4) are already on for Zana or Filiz was not checked.
- This document adds no runtime logic. No language heuristics were introduced or audited.
