# Handoff to the intelligence-correctness work (Claude Desktop): S1, S2, S3, S7, and evidence/notice preparation

**From:** Progressive Rendering (Claude CLI), branch `research/progressive-tool-results`, base `main` `25b08e47`.
**For:** Claude Desktop, branch with `2e9d5c21` and `6f1f9b58`, and its research
`business-assistant-intelligence-correctness-and-context-2026-12-17.md` (called "Desktop's research" below).
**Status:** research and characterization only. **No root fix is implemented here** (owner instruction). Every defect
below exists today on `main` with every progressive switch off. It affects composed answers, not only Stage 2.

How to read the labels: **VERIFIED** means a test in this branch shows it. **INFERRED** means it follows from code that
was read but not executed. **PROPOSAL** is a suggestion, for Desktop to accept or change.

## 1. Summary

| # | Defect | Severity today | Proposed owner | Pinned by |
|---|---|---|---|---|
| S1 | A dataset (and its label in the planner's offer) is built for evidence the fitting budget kept from the model | Low in production (0 budget drops in 45 days, S6); higher once Desktop changes the budget or context | Desktop (evidence fitting / offer) | `progressive-correctness.characterization.test.ts` "S1" |
| S2 | Non-analytics dataset keys are positional; a second read of the same reader cannot add its own records, and the first holder keeps the key | Medium for discovery (two reads in one turn bind the wrong finding); low elsewhere | Desktop (dataset identity) | "S2" |
| S3 | `Metric` and `Chart` show no evidence class; a discovery count (`ai_interpretation`) looks like a verified number | Medium for discovery answers; none for analytics (its label already says it) | Shared: renderer change prepared here (§6), wording of text/history is Desktop's | "S3" (two cases) |
| S7 | The discovery note is cut at 160 characters, and the stale notice is its last sentence | Low (large counts only) | Desktop (discovery labels) | "S7" (two cases) |

None of these is fixed by Stage 2a, and Stage 2a does not depend on their fixes. `follow_up` and `order_detail` are the
only new readers, and the guards in §5 keep Stage 2a correct whichever way S1 and S2 are fixed.

## 2. S1 · Datasets beyond the fitted evidence

- **Code.** `readers.ts:469`: `if (fitted.facts.length) collectDatasets(kind, output, …)`. It passes the **whole**
  `output`, not `fitted`. `fit` (`readers.ts:512–532`) skips facts that do not fit (`:525 continue`) and sets
  `reason: evidence_budget:<n>_facts_left_out` (`:531`). `describeOffer` (`reader-datasets.ts:273`) then sends every
  offered dataset's label to the planner.
- **Fixture.** `turn.tokens = MAX_EVIDENCE_TOKENS - 460`, discovery with two findings (the second has a long statement).
  The result is `reason = evidence_budget:1_facts_left_out`. Finding 2's fact is absent, yet `finding2_support` is in
  `turn.datasets` and in `describeOffer`, and its label holds finding 2's statement.
- **Root cause.** The dataset builders read the reader output, not the fitted subset. The two were the same before
  budgets were common.
- **Impact today.** The planner may bind a dataset whose evidence it never saw, and the label leaks the omitted
  statement into model context. Production frequency: 0 of 247 reads had a budget reason (S6, 45 days to 2026-12-17,
  mostly admin traffic). So the defect is latent, but **any context reduction in Desktop's B-workstream makes it live**.
- **Root fix (PROPOSAL, Desktop's).** Build datasets from the fitted facts. Datasets are built per fact group (finding
  i, order N), so this needs a stable fact→dataset relation (ties into S2). Alternatively, drop datasets whose source
  fact was not fitted.
- **When fixed.** Invert the S1 test (`finding2_support` absent). Stage 2a's E-FIT guard (§5) can stay. It becomes
  redundant but harmless.

## 3. S2 · Positional dataset identity

- **Code.** `reader-datasets.ts:259`: `const fresh = built.filter(([key]) => !(key in offer))`, so the first holder of a
  key wins. The keys are `finding{1..4}_support` (`:125`), `follow_ups`, `order{N}_items|_total|_timeline` and
  `readiness`. Analytics keys are content hashes (`analytics/result.ts:98`), so analytics is immune.
- **Fixture.** Two discovery reads in one turn (A, then B with `status: observed`). The second adds nothing, and
  `finding1_support` still says "Gjetja A", while the evidence of the second read lists B.
- **Root cause.** Keys encode position, not identity.
- **Impact today.** When the planner reads discovery twice, a composition binding `finding1_support` may show a finding
  it does not mean. For orders, the key carries the order number, so a second read of the **same** order adds nothing,
  which is correct. `follow_ups` is one per turn, and its second read is a different filter. That is the same class of
  issue, at low frequency.
- **Root fix (PROPOSAL).** A content-derived key: the finding id (hashed to the key grammar `^[a-z][a-z0-9_]{0,47}$`),
  or the args hash for `follow_ups`. This changes the offer's ids and therefore the planner input. That is why it
  belongs to Desktop, behind their path-diff characterization.
- **Stage 2 dependency.** Stage 2b (discovery) uses E-FIRST (the first discovery read of the turn only) until this is
  fixed. Stage 2a is unaffected: `order_detail` keys include the order number, and E-FRESH sends only ids the read
  added.

## 4. S3 · Evidence class missing on metric and chart

- **Code.** `presentation-surface.tsx:30–43` (`Metric`) and `:52–57` (`Chart`) render no `EVIDENCE_LABEL`. `Status`
  (`:69`) and table/detail columns (`labelWithEvidence`, `fields.ts:63`) do. The text form has the same gap:
  `text.ts:66–77` (metric, chart) add no evidence, while status (`:85`) does.
- **Fixture.** Discovery's support count (`provenance.evidence = ai_interpretation`, `partial: true`) renders "të
  paktën" and the partial footer, but not "Interpretim i AI-së". An `ai_interpretation` series renders without it, and a
  distribution renders with it.
- **Root cause.** The badge was added per component, and `Metric`/`Chart` predate the evidence field.
- **Impact today.** An owner can read a stored AI interpretation as a verified count. This is handoff §11 requirement
  1 ("shown with its label, note and evidence class").
- **Fix split.**
  - Renderer (display only, no model input): prepared in §6 as a PROPOSAL. It is not applied in this branch because
    it changes every composed answer that binds such a metric, which should be reviewed with Desktop's A4.
  - Text form `text.ts`: this **is** model history (the stored reply's text), so it is Desktop's call, with a
    path-diff.

## 5. S7 · Discovery note cut

- **Code.** `reader-datasets.ts:127`: `note.slice(0, 160)`. The parts are joined with the stale notice last.
- **Fixture.** With customers 4 of 146 and 12 contradicting quotes, the whole notice is kept. With 400 of 1,460 and
  120, the note is 160 characters and the notice is cut.
- **Root cause.** A fixed-length cut over a joined sentence list, with the most important sentence last.
- **Root fix (PROPOSAL, §7).** Priority order and whole-sentence fitting, or a structured field.

## 6. Stage 2 eligibility guards (kept independently testable)

Implemented in `read-data.ts` as pure functions of codes and identities (no text):
- **E-FRESH**: only ids this read added.
- **E-FIT**: the read's `reason` does not start with `evidence_budget:`.
- **E-STANDING** (orders): every fitted fact of the read is `current` and the read's status is `read`.
- **E-FIRST**: specified for 2b, not implemented.

**Revalidate after Desktop changes evidence fitting or dataset identity.** The guard tests
(`read-data.stage2.test.ts`, "eligibility") pin the reason-code prefix and the standing values. If Desktop renames
the code, changes `Standing`, or makes keys content-derived, those tests fail first. That is intended: rerun them, and
then the Stage 2 integration test, before enabling any Stage 2 reader.

## 7. Sources omission and `service.ts` integration (coordination)

- **Sources omission.** Desktop's R4/P0-4: `parseBlocks` cuts to 4 before filtering, so "Burimet" is lost. The Stage 1
  section **cannot** cause or worsen it:
  - `withReadData` adds the section only when `answer.length + 1 ≤ MAX_BLOCKS` (F1, `read-data.ts`).
  - F4 proves the stored answer blocks are byte-identical and in order.
  - The section is always the block that yields.

  After P0-4, the answer is ≤ 4 blocks by priority, and the section fits only beside ≤ 3. **Nothing requested is ever
  discarded to keep the section.** Test: `read-data.test.ts` F1/F4 cases.
- **Order of landing (PROPOSAL).**
  1. Desktop P0-4, P0-1 and the other `service.ts` work land on `main`.
  2. This branch rebases. Conflicts are expected only in `service.ts`:
     - imports at `:46` (Desktop adds `planner-calls` at `:32` and a type import at `:49`, adjacent but not the same
       line);
     - `readDataCollected` and its call in `runSearch`, which Desktop does not touch.
  3. Rerun: the Stage 1 and Stage 2 integration tests (planner inputs identical on/off), the characterization tests
     here (invert any S-test Desktop fixed), and the full gates.
- **Shared fields.** Stage 2a adds no `Planning` field. `ReadUnit` gains `kind`, and the hook receives the reader result.
  Desktop's `calls: PlannerCall[]` is independent.

## 8. Workstream D preparation (research; nothing enabled)

### 8.1 Evidence badge correction (PROPOSAL)

- **Source of truth:** `dataset.provenance.evidence` (protocol enum `verified | declared | ai_interpretation`) and
  `field.evidence` for columns. **Never** the label text. The badge is `EVIDENCE_LABEL[evidence]`, as `Status` does.
- **Verified records vs stored AI interpretations.**
  - **VERIFIED.** Builders set the dataset class explicitly in code:
    - discovery: `ai_interpretation` (`reader-datasets.ts:125`);
    - analytics AI metrics: `ai_interpretation` (`analytics/result.ts:229`);
    - customer-detail declared fields: `declared` per field (`:202`);
    - everything else: unset, which renders as `verified`.

    The `BUILDERS` registry (`:242`) has no builder for readings, experience, lessons or outcomes, and none is added
    (owner instruction).
  - **PROPOSAL** for any future builder: map the reader's `EVIDENCE_CLASSES` to the protocol enum as a fixed table in
    code:
    - `verified` → `verified`;
    - `customer_declared` → `declared`;
    - `ai_interpretation`, `recurring_observation` and `hypothesis` → `ai_interpretation`;
    - `measured_outcome` and `lesson` need their own decision.

    A stored AI interpretation must never default to the unset (verified) class.
- **Change:** in `Metric` and `Chart`, render `<small className="presentation-evidence" data-evidence=…>` beside the
  label when `EVIDENCE_LABEL[d.provenance.evidence]` is non-null. CSS exists (`presentation-rich.css:3–6`). There is no
  model input change.
- **Analytics duplicate.** AI metrics also carry " (interpretim i AI)" in their **label** (`analytics/result.ts:231`),
  so the badge would repeat it. Do **not** hide the badge by matching the label (AGENTS.md: no phrase matching).
  Options:
  - (a) accept the repetition;
  - (b) drop the suffix from the analytics label once every surface renders the badge. That label is in the offer
    (model context) and in `text.ts` (history), so (b) is a Desktop, path-diffed change.

  **Recommended:** ship (a) with the renderer change, and (b) with Desktop's A3/A4.
- **Text form.** `text.ts` metric/chart should append `EVIDENCE_TEXT` like status. This changes stored text, so it is
  Desktop's.
- **Tests to add with the change:**
  - Invert the S3 cases.
  - Every component type × every evidence value renders the badge iff the label is non-null.
  - A `verified` dataset renders no badge (no noise).

### 8.2 Stale and partial notices without losing meaning (PROPOSAL)

- **Today.** The notes are free text joined and cut (S7). `partial` is structured (`provenance.partial`) and already
  rendered as a footer, so it never depends on the note.
- **Option A (no protocol change).** Order the parts by importance (stale first, then exactness, then counts), and fit
  whole sentences only: stop before a sentence that would pass 160, and never cut inside one.
- **Option B (protocol).** A structured `standing` on provenance (`stale | superseded | incomplete`), rendered by the
  client from a fixed label table, like `partial`. This is a protocol change, so it needs its own amendment.
- **Recommended:** A now (Desktop, builders), and B considered with Stage 2b.

### 8.3 Discovery eligibility test plan (Stage 2b; not enabled)

Preconditions: the S3 badge is deployed; S2 is fixed or E-FIRST is implemented; S1 is fixed or E-FIT is kept.

| # | Case | Expected |
|---|---|---|
| D1 | First discovery read, all facts fitted, finding `observed` | one unit per `finding{i}_support`, scalar, `ai_interpretation`, "të paktën" when not exact |
| D2 | Second discovery read in the turn | no unit (E-FIRST, `skipped:repeat_kind`) |
| D3 | Budget drop (`evidence_budget:`) | no unit for that read (E-FIT) |
| D4 | Finding `standing` stale | unit sent with the whole stale notice, or skipped if §8.2 is not done |
| D5 | Customer quotes | never in a unit (the dataset holds counts only) |
| D6 | Unit rendered live | badge "Interpretim i AI-së" visible; partial footer; no bare number without "të paktën" when inexact |
| D7 | Answer binds finding 1, not 2 | finding 1 `bound`, finding 2 `sectioned`, with no `partial_unit` (per-dataset units) |
| D8 | Planner inputs and call counts with `discovery` in the allowlist on vs off | identical |
| D9 | `ASSISTANT_STREAM_DATA_READERS` without `discovery` | no discovery unit, Stage 2a unchanged |

## 9. Ownership and decisions requested

| Item | Proposed owner | Decision for the owner |
|---|---|---|
| S1 root fix | Desktop | — |
| S2 content keys | Desktop | — (changes planner input; needs the path diff) |
| S3 renderer badge | CLI implements after Desktop agrees, or Desktop | Accept the analytics repetition (8.1 a) until the label is changed? |
| S3 text form | Desktop | — |
| S7 / §8.2 A | Desktop | — |
| Stage 2b discovery | CLI, after the above | Separately gated (O-S2-4) |
