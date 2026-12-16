# Business Assistant: analytical completeness S1–S3, implementation and verification

2026-12-16. Branch `fix/assistant-narrative-persistence`, on top of P1.1 (`448fc91e`) and the P1.2 characterization
(`0eeb863d`). Local only: not pushed, merged or deployed. No migration, paid model call, replay or production write.
Builds on `business-assistant-narrative-persistence.md` and `business-assistant-analytical-completeness-plan.md`.

## 1. Commits (each separately reviewable)

| Commit | Scope |
|---|---|
| `448fc91e` | P1.1: a composed narrative is stored whole and once (unchanged, its own milestone) |
| `0eeb863d` | P1.2 characterization (docs + characterization test) |
| `2ee64b6c` | **S1**: discovery cards say what was found |
| `5cf22386` | **P1.1 verification follow-up** (approved decision): a composed view never hides the message's evidence; short-answer notice on the `narrative_too_long` fallback |
| `d3fff9c3` | **S2 + S3**: relationship truth and completeness instructions; F-A…F-D fixtures |
| *(this doc)* | implementation report |

## 2. Production read-only verification (approved)

**Scope.** Zana Store, 2026-12-16, one Assistant conversation. Reads were single `SELECT` statements through the
existing service read path:
- `assistant_messages`: content, blocks and outcome of the four turns, plus the preceding turn that Case D refers to;
- `capability_events`: `assistant.*` between 12:39 and 12:46 Europe/Tirane;
- `businesses` switches;
- `business_attention_findings` / runs: counts and lengths only.

**Handling.**
- No credential was printed.
- Customer identifiers and words are not reproduced here.
- The local extract was deleted after analysis.
- **Coolify logs:** no access is configured on this machine, so `[assistant.planning]` lines were not read.

### 2.1 What ran and what was shown

Switches for the business: `assistant_surfaces`, `assistant_analytics`, `attention_findings`,
`learning_reflection`, `proactive_actions` and `attention_understanding` are all on.

| Turn | Readers that ran (`assistant.reader` / `assistant.analytics`) | Presentation | Shown prose | Sources | Sources cited only by the discarded message |
|---|---|---|---|---|---|
| B `20d7929c` (relationship) | analytics `questions.customers`, analytics `items.units` | composed (units by product) | 1 component, 107 characters, no marker | 2 | **2: both analytics results** |
| preceding `18a0d684` (what to improve) | analytics `items.units`, `questions.customers`, discovery (3 of 3 searches) | composed (2 finding cards + units) | 2 components, 297 characters, no marker | 3 | **3** |
| D `0e6416e5` (explain two discoveries) | discovery | composed (2 finding cards) | 2 components, 516 characters, 5 markers, 4 customer quotes | 5 | **0** |
| A `5fdc2ff0` (three obstacles) | discovery; a second identical discovery search refused as `repeated` | composed (2 finding cards) | 1 component, 104 characters, 2 markers | 5 | **3: customer conversations** |
| C `a3988c0a` (seven-day plan) | analytics `items.units` | none | none: `assistant.turn read_failed assistant_refusal` 63 s later, stored as interrupted | — | — |

How the last column was established:
- The message is not stored when a narrative replaces it, so its text is **not** inferred.
- `applyCitations` numbers prose markers first, then the message's markers, and lists both under "Burimet".
- So a source whose number never appears in the shown prose was referenced only by the discarded message. This is
  verified from the stored blocks and the code.

**Discovery evidence available at Case A's time:**
- 3 findings within the reader's 90-day window, **all `pattern` (recurring observations), no hypotheses**;
- two from the 14 December run (46 customers read), one from 9 December (23 read);
- statement lengths 84–153 characters;
- each with evidence quotes and a recommendation, none with a hypothesis test.

The model was offered **two** cards (the `slice(0, 2)` cap). Both carried the same generic title, "Zbulim nga bisedat ·
12 dhjetor 2026 · klientët e lexuar".

### 2.2 Characterization: what is now verified, and what remains unverified

| Case | Earlier statement | Now |
|---|---|---|
| A | Cards generic and capped at two (PD) | **Verified**: 2 of 3 findings offered, identical generic labels. |
| A | Evidence retrieved but not used (RU) | **Refined, verified:** the evidence *was* used, but in the message, which the one-sentence narrative replaced. This is **LP (lost in composition)**, not RU. The sources list kept 3 customer conversations the owner could not see referenced. |
| A | Sales-side evidence not retrieved (NR) | **Verified:** only discovery ran. One of the three searches was wasted on a repeat. |
| A | Facts vs hypotheses | **Verified GU:** no hypotheses existed. A complete answer would have said so. |
| B | Questions not linked to products (GU) | **Verified** (schema + contract). The answer stated that no unanswered questions were recorded this month. |
| B | Missing synthesis (MS) | **Refined:** both analytics results were cited only in the discarded message (LP). The shown prose said only that no unanswered questions were recorded. Discovery was not read in this turn. |
| C | Contract / length | Pre-dates the new contract. No `assistant.planning` event, because the old code recorded none for a thrown planning. **Cause still unknown:** no rejected output was recorded, and the Coolify log was not read. |
| D | Positive example | **Verified:** the prose carried all 5 sources and 4 quotes. |

**Still unverified:**
- the content and length of the discarded messages;
- the cause of the Case C refusal;
- real-model behaviour after S1–S3.

## 3. P1.1 verification gaps

| Question | Finding |
|---|---|
| **Can accepted analytical information disappear when the composed view exceeds 12,000?** | Yes, for content that exists only in the prose: the view and its prose are not shown. The model is told the message is "the plain answer used if the surface cannot be shown", and the message is always shown whole (≤ 3,998). Nothing is cut silently, the event `rejected:narrative_too_long` records it, and the 12,000 bound is unchanged. |
| **Is the owner told?** | Before: no. **Now** (`5cf22386`, approved): a fixed server line follows the message: "Pamja e plotë e kësaj përgjigjeje ishte shumë e gjatë për t’u shfaqur; kjo është përgjigjja e shkurtër." Its room comes from the data's text form (`blockReply` `reserve`), never from the message: a 3,998-character message stays whole beside the largest appendix (test). `blockCaption` strips either appendix. |
| **Citations and evidence still valid?** | Yes. On fallback, citations are re-resolved for the message alone, so the sources list matches the text shown (integration test). |
| **Is the fallback message enough on its own?** | By contract only. A scripted model cannot prove the real model writes a standalone message. Measure `narrative_too_long` after deploy. |
| **History-size reduction across fixtures** | **Holds.** Synthetic fixtures: after ≤ before in all five (P1.1 report §4). On the four **real** stored narratives, rebuilding with the P1.1 code: 539 → 430, 1,153 → 852, 1,534 → 1,014, 666 → 560 characters (−16 to −34 %), and every prose component once instead of twice. |

### 3.1 Significant issue found and fixed (approved before S2/S3)

**What happened:**
- A narrative replaced the message unconditionally, and a one-sentence narrative dropped the message's evidence.
- This happened in 3 of 4 production analytical turns.
- It also left sources under "Burimet" that no shown sentence used.
- S3 would have made those messages fuller, which would have made the loss larger.

**Fix:** `finish()` keeps the message as the answer when it references any cite or quote marker that the prose does
not (`referencedEvidence`).
- The surface is then shown **under** the message, as supporting data (`narrative` flag removed).
- Telemetry records `composed` with reason `message_kept:<n>`.
- Case D's shape (prose carrying everything) is unchanged.
- The check reads markers as formats only. It is language-neutral and needs no model call.
- The presentation guide now states the same rule to the model.

## 4. S1: meaningful discovery presentation (`2ee64b6c`)

Only `reader-datasets.ts` changed: `discoveryDatasets` and the local `Fact` type.

**Card title.**
- Each card's label is the reader's own cited kind and date, followed by the finding's statement:
  `Zbulim nga bisedat · 12 dhjetor 2026: <statement>`, or `Hipotezë nga bisedat · …` for a hypothesis.
- This preserves the observation/hypothesis classification.
- A label over 200 characters ends in "…", so a shortened statement cannot be read as the whole one.
- A fact without text keeps the old label.

**Up to four cards.**
- Up to four findings (was two), in the reader's order (safety, still observed, newest).
- All within the existing shared limit of 8 datasets per turn: with 6 already offered, only 2 are added (test).
- The model is not required to bind any of them.

**Evidence and notes.**
- `provenance.evidence: "ai_interpretation"`: support is the discovery run's reading. The panel badge, the text
  form and the offer all say "interpretim i AI-së". Before this, these cards defaulted to *verified*.
- `note`: "Klientë të lexuar: N.", plus "Nuk u pa në leximin e fundit." for a stale finding.

**Unchanged:**
- the support, contradicting and other parts, and `partial` coverage;
- citations: still the reader's facts, all of which reach the model;
- tenant and switch checks, which are reader-side and dataset `businessId`-bound;
- evidence for findings beyond four still reaches the model.

**Context:** the offer grows by **+523 serialized characters** for three production-length findings, measured on
`describeOffer`. This applies on discovery turns, on the answer call only.

## 5. S2 + S3: relationship truth and completeness (`d3fff9c3`)

Existing sentences were rewritten in place. No new section, no template, nothing business-, product- or
language-specific.

### Main prompt (`prompts/asistenti/prompti-kryesor.md`, evidence paragraph)

**Standing.**
- **Before:** "Say what a stored AI finding, reading or lesson is…"
- **After:** keep each statement's standing as its fact's class gives it (verified record, customer said, AI
  observation, hypothesis, reading, lesson). Never present AI output as a verified fact or a statistic.

**Completeness.** Added to the incomplete-result sentence:
- answer every part asked;
- give as many items as asked when the evidence holds them, otherwise say how many it holds;
- for an unanswered part, say so and why;
- a recommendation rests on cited evidence, with the asked priority;
- its outcome names a recorded analytics metric or a step's measured outcome, or says it is not measurable;
- a proposed target is a future number, never an observed one.

**Relationships.** Added to the existing "never turn separate counts into a conversion rate, lost sales or a cause".
Say which of three cases holds:
1. a result links the two things record by record;
2. the results share a grouping: a side-by-side comparison, never correlation, attribution or cause;
3. they are recorded on different keys: the relationship cannot be established; say why and give each result.

### Metric contract (`analytics/catalog.ts` `about`, which reaches the model in `input.readers`)

- `questions.asked`: "Not linked to a product or an order."
- `questions.customers`: the same, plus where a legitimate alternative exists:
  - `products.referenced` is what customers pointed at, by product;
  - discoveries describe recurring topics of conversations.

**Alternatives checked before declaring the information unavailable** (verified in code and schema):
- `products.presented`, `products.referenced` and `products.requested` group by product, as `items.units` does, so a
  side-by-side comparison is possible.
- Discoveries cite conversations and may name products in their statements.
- `knowledge_request_conversations` links a question to a conversation and so to a customer. But no metric or reader
  joins questions to that customer's orders: it would be a new join, which is deferred.

### Presentation guide (`service.ts`)

A surface replaces the message only when its prose carries everything the message says. Otherwise the message is shown
with the surface under it. This matches the `finish` guard.

### Measured static size (serialized, all modules, all switches on)

| Part | Before | After | Δ |
|---|---:|---:|---:|
| Main prompt (`OWNER_ASSISTANT_PROMPT`) | 46,418 | 47,382 | +964 |
| Presentation guide (answer calls with an offer) | 2,492 | 2,553 | +61 |
| Reader catalog (`readerCatalog`) | 12,758 | 13,010 | +252 |
| **Total** | | | **+1,277 (~2.1 %)** |

This is more than the plan's ~550 estimate. It is static, so the cacheable prefix changes once at deploy.

**Unchanged:**
- no model calls added;
- `MAX_SEARCHES` (3), planning attempts (5), proposal repairs (2), output budgets and limits (3,998 / 12,000);
- no tables, migrations, classifiers or jobs.

## 6. Verification

### Deterministic guarantees (server code; hold whatever the model writes)

**`narrative-persistence.test.ts`**
- the narrative is stored whole and once;
- a 3,998-character message plus the notice beside the largest appendix stays whole, and the appendix is marked;
- `referencedEvidence`: known markers only; Albanian and Japanese.

**`generative-ui.integration.test.ts`**
- reading-order storage;
- a long narrative kept whole;
- `narrative_too_long` falls back to the message, with the notice and the message's own sources;
- the guard keeps the message when the prose leaves evidence out (`message_kept:1`), and the caption is the message.

**`analytical-completeness.characterization.test.ts`**
- S1 labels, kind and evidence;
- four-card cap and shared-limit behaviour;
- a long statement visibly shortened;
- stale and partial findings;
- fewer findings than asked;
- switched off;
- questions have no product dimension.

**F-A…F-D** (`analytical-completeness.fixtures.integration.test.ts`): the offer and the contract the model receives,
through the real readers.
- Three findings, with statements and AI evidence.
- The `about` text for `questions.customers` reaches the model.
- `products.referenced` is groupable by product.
- `payments.collected` is `not_recorded` and gets no offer.
- A failed run marks coverage incomplete.
- Switched-off discoveries offer nothing.
- At most 3 searches.
- A message over 3,998 is refused with `message_too_long` and repaired. That costs one extra model call, the
  existing behaviour.

### Scripted-model characterization

Each fixture case has a complete answer and a degraded one. The deterministic acceptance checks
(`analytical-acceptance.fixture.ts`) pass the first and fail the second:
- **Numbers:** an invented "80%" relationship is flagged.
- **Targets:** a proposed target counts as ungrounded unless the fixture declares it proposed, so observed and
  proposed numbers are not confused.
- **Narrative guard:** the production shape of Case A (thin prose) keeps the message.
- **Case D:** passes in Albanian and English.
- **Every marker resolved:** no marker is left unresolved in the stored text.

**This does not show that the real model follows the new instructions.**

### Human semantic evaluation (not done; rubric in the plan §4)

Needs reviewers scoring stored answers 0–2 on each of:
- parts addressed;
- facts vs observations vs hypotheses;
- what the evidence supports;
- recommendations tied to evidence;
- priorities and outcomes;
- missing information;
- no causal claim.

### Real-model behaviour: unverified

- Whether the model now answers every part, writes complete prose, or keeps the analysis in the message (the guard
  makes either safe).
- Whether a 7-day plan fits within 3,998.
- How often `message_kept` or `narrative_too_long` occurs.

Measure after deploy in one segment (`assistant.presentation` reasons, `assistant.planning`).

### Checks

| Check | Result |
|---|---|
| Full `vitest run` (`d3fff9c3` tree) | **613 files passed, 21 skipped; 4,870 passed**, 165 skipped, 42 todo |
| Snapshots | `plan-request.characterization` input hashes: 27 snapshots updated, **hash lines only**, verified by diff (the prompt and reader catalog are part of the hashed input) |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors, 17 warnings (none in changed files) |
| `depcruise --ignore-known` | 1 known worktree artifact (`transcription.ts → openai`, symlinked `node_modules`) |
| `module-pairs` | known baseline `lib/integrations <-> lib/products` |
| `next build` | passes |
| Language heuristics (AGENTS.md) | The touched runtime flow reads only markers (`\[[cq]\d+\]`) and lengths: formats, never meaning. The number check is test-only. No phrase lists were added. Older heuristics elsewhere were not audited in this task. |

## 7. Remaining limitations

**Format-only number check.** A small proposed number that also occurs inside a date of the evidence (e.g. "10" in
"2026-12-10") passes as grounded. It catches invented quantities, not every coincidence.

**Guard granularity.**
- The guard compares references, not wording. A message with *more analysis but the same citations* as a thin prose
  is still replaced.
- A message with *no* citations is always replaced by a narrative, as before.
- Measure `message_kept` before tightening it. A length rule was not added, because it would be arbitrary.

**Non-narrative surface with prose.** In the guard case, the stored text is message + appendix. The appendix's text
form repeats the (short) prose, a small duplication within the old non-narrative path.

**Earlier messages.**
- Messages stored before P1.1 keep their duplicated and cut text.
- Messages stored before this guard keep their missing analysis: the discarded message cannot be recovered.

**Deferred** (as instructed):
- cross-metric joins, including questions to orders through the conversation's customer;
- search-budget changes;
- prose-only presentation;
- the Case C cause (needs the container log of that time, likely gone after redeploys).

**`MAX_BLOCKS` 4.** This can still drop the last block (sources) when search tables, a surface, currency parts and
sources all occur together. Pre-existing.

## 8. Coordination and independent-review requirements

**Desktop (M1).**
- No changes to the streaming protocol, routes, timing, `request.ts`, `persistence.ts`, `src/lib/ai/**` or client
  streaming.
- **Overlap:** `src/lib/agent-report/capabilities.ts`. This branch edits the Generative UI entry (around line 255);
  `feat/assistant-streaming-m1` adds a line around 310. These are separate hunks, so no textual conflict is expected.
- Nothing of Desktop's was merged or rebased.

**Review focus.**
1. **The guard** (`service.ts` `finish`). Check:
   - quote markers count as evidence;
   - the surface without `narrative` stores and renders correctly (message caption + surface);
   - telemetry is recorded once per answer.
2. **The notice budget** (`blocks.ts` `reserve`, `blockCaption` trying both appendix sizes, `formatOwnerReply`
   `shortened`).
3. **The S1 labels:** classification wording, the 200-character shortening, evidence marking. Confirm that the third
   and fourth cards fit beside other datasets in real turns.
4. **The S2/S3 wording:** read it as instructions, for overlap with existing ones. +1,277 static characters.
5. **The F-A…F-D fixtures:** whether the degraded variants are realistic, and whether the acceptance checks are
   reasonable as regression gates.
6. **Before deploy:** mark a metric boundary for `assistant.presentation` (new reasons `message_kept:N` and
   `narrative_too_long`) and for `assistant.timing` (the static prompt changes).

## 9. After the independent review (GO): P2-1 implemented, P2-2…P2-6 deferred

Review: `business-assistant-analytical-completeness-independent-review.md` (commit `61dff108`, reviewed at `faaec1d0`).

### P2-1: replaced-message lengths in presentation telemetry

**When.** A narrative replaces the message: the guard found no evidence missing, and the narrative fits.

**What is recorded.** The existing `assistant.presentation` `composed` event carries two lengths in its reason:
`replaced:<messageChars>:<proseChars>`.
- Both lengths are in characters, as the owner would read them: citations resolved, quotes expanded. The prose is
  joined.
- The reason is appended after any existing code, e.g. `completed:2:replaced:1534:104`.
- Nothing else is added: no text, no customer data.

**Compatibility.** Unchanged:
- **Classification:** same capability, the `composed` point and the `success` outcome.
- **Existing codes:** `completed:N[:fallback]`, `message_kept:N` and `rejected:narrative_too_long`.
- **Mutual exclusivity:** `message_kept` and `replaced` never occur together, because the guard removes the narrative.

Grouping by point is unaffected. Grouping by reason must now read the `replaced:` prefix, not the exact value.

**No silent truncation.** The event store keeps a reason only if it matches `^[A-Za-z0-9_.:-]{1,80}$`. Otherwise it
stores `"other"`; it never truncates.
- **The longest reachable reason** is `completed:48:fallback:replaced:12000:12000` (42 characters). A test shows it is
  stored as written.
- **If a future change made it longer,** the lengths are dropped and the earlier codes are kept, so the reason is
  never lost as "other".

**Behaviour.** No change to composition, prompts, model calls, reader budgets or output limits.

**Reading it.** A large gap between the message and prose lengths is a **diagnostic signal, not proof of semantic
information loss**:
- prose can say the same thing in fewer words;
- prose can leave to the data beside it what the message spelled out.

A large gap marks answers to sample for the human rubric (plan §4). It is the only post-deploy measure of the guard's
blind spot (review P2-1: content that is uncited, or cited the same way, in a longer message).

**Commit:** `fix(assistant): presentation telemetry records replaced-message lengths (P2-1)`.

**Tests:**
- **`presentation-reason.test.ts`:** combinations with existing reasons; the longest reason stored as written through
  `capabilityRows`; digits and codes only, in any answer language.
- **`generative-ui.integration.test.ts`:** an end-to-end narrative records the exact lengths.

Focused run: 98 files, **1,033 passed**. `tsc` clean. Lint clean on the changed files.

### Deferred follow-ups (not implemented)

| | Follow-up | When to revisit |
|---|---|---|
| P2-2 | On the kept-message path, the surface's own prose can repeat or contradict the message on screen and in the text form. Option: do not render prose in a non-narrative surface (a panel decision). | If `message_kept` is frequent after deploy |
| P2-3 | `SHORT_ANSWER_NOTICE` is fixed Albanian text stored in the message, like "Burimet" and "Të dhëna të paplota.". Fix together with them: store a code and render the label in the panel's language. | With the stored server strings' localization |
| P2-4 | On the kept-message path, the turn's `cited` / `fabricated` / `quoted` counts describe the prose, not the message the owner reads. This affects telemetry only. | With the next citation telemetry change |
| P2-5 | Discovery labels now carry AI statement text (≤ 200). The 200-character cut can split a surrogate pair, the same pattern as `cut()`. Citation labels in "Burimet" are unchanged. | If a split label is ever observed; fix with `cut()` |
| P2-6 | `ungroundedNumbers` (test only) treats any digit run in the evidence (ids, timestamps, counts) as grounding, so small invented numbers pass. Keep it as a gate for invented large numbers only; semantic correctness stays with the human rubric. | Before relying on it beyond regression |
