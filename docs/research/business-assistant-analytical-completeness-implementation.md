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

## 10. Live evaluation at Zana Store (16 December, 18:53–19:04): the remaining planning failure

**Method.** An approved, read-only production investigation:
- `assistant_messages` (content and blocks of one conversation);
- `capability_events` (`assistant.*`, `customer.product_interest`, `customer.reply`);
- `business_attention_findings` (counts only);
- `product_interest_events` and `assistant_record_coverage` (counts only);
- `fulfillment_methods` and zones (shape only: no labels, fees or notes).

**Not available:**
- **Container log (`[assistant.planning]`):** there is no Coolify access on this machine. So model calls, repairs and
  token use are not known for any turn.
- **The original generated message:** it is not retained when a narrative replaces it, and its content is not inferred
  here.

The local extract was deleted after analysis. No customer identifiers or words are reproduced.

### 10.1 The seven-day plan (request `abef5e5c`, 19:01:19 → 19:01:59)

| Evidence | Value |
|---|---|
| Readers | **1**: analytics `items.units` (19:01:28). No discovery, follow_up, experience, fulfillment or other reader. `assistant.planning answered`, `ref=reads:1`, 36.4 s |
| Presentation | `composed`, reason **`replaced:3998:351`**: the message as shown was **3,998 characters**, exactly `PROPOSAL_LIMITS.message`. The narrative prose replacing it was 351 characters |
| Stored surface | `narrative: true`: prose "intro" (units 78 / 64 / 14, "a baseline, not proof of causation"), a product plot, and a section "Si do ta vlerësosh javën" naming four metric keys (`orders.count`, `items.units`, `products.requested`, `products.presented`) |
| Sources block | "Burimet e lexuara … jo të lidhura me fjali të veçanta": neither the prose nor the message cited the one result |
| Stored text | 699 characters. It contains no action, priority or action-specific evidence |
| Other | `assistant.clarify requested/clarified` (the answer path); `conversation_title failed` (unrelated) |

**Server-side shortening ruled out (code):**
- `finish` measures `cited.message`: the model's message with markers resolved.
- Nothing slices the message before that point.
- No markers were resolved or removed, because nothing was cited.
- So the model's `message` field was 3,998 characters.

### 10.2 Causes: confirmed versus hypotheses

| | Question | Finding | Standing |
|---|---|---|---|
| A | A complete plan replaced during composition? | A **3,998-character message was replaced by 351 characters of prose**, and the stored answer has no plan. The guard could not intervene: it compares cited evidence, and the message cited nothing (review P2-1, now measured). What the 3,998 characters said is **not known**. That they held the plan is likely, given the request, but unproven. | Replacement: **confirmed**. Content lost: **likely, not proven**. |
| B | Incomplete from the beginning? | The **narrative** was incomplete from the beginning: it answers none of the parts asked, contrary to the guide ("replaces your message only when its prose carries everything the message says"). For the message: a length of exactly the schema's `maxLength` is unlikely for free text. Two explanations remain: (1) the provider's strict decoding stopped the string at `maxLength`, so the message was cut mid-text; (2) a `message_too_long` repair asked for "at most 3998", and the rewrite landed on the bound. Provider enforcement was already recorded as unverified (response-contract implementation §Provider). No other stored answer since 10 December is at or near 3,998 (0 of 369), so there is one data point. | Narrative incomplete: **confirmed**. Message cut by the provider: **hypothesis**; the container log for `abef5e5c` (repairs count) would settle it. |
| C | Reader selection? | Only `items.units` was read, with 2 of 3 searches unused. The readers that held the evidence for actions all ran successfully one to three minutes later in the same conversation: `discovery`, `follow_up` (57+ items), `experience`. So the plan had **no action-specific evidence available** to cite: the model chose not to search. | **Confirmed** (contributing). |
| D | Another contract or constraint? | (1) The guard's blind spot for uncited content (A). (2) The prompt's S3 sentence asks for outcomes that name "a recorded analytics metric". The model named metric **keys**, which reached the owner verbatim. Two of them (`products.*`) are never recorded for this business (§10.4). | **Confirmed** (contributing). |

**Summary.**
- Two failures are **confirmed**: the model did not read the evidence a plan needs, and it then composed a thin
  narrative that **replaced a message at the length limit** without the server being able to tell.
- Whether that message held the full plan, or a plan cut at 3,998, cannot be established without the container log.

### 10.3 Successful cases (qualitative live observations, not benchmark results)

| Request | Readers | Presentation | Observation |
|---|---|---|---|
| Compare mentioned vs ordered products, 12–16 Dec (`2e2597a6`) | `products.referenced` (`coverage_partial`), `items.units`, `products.referenced` | declined | Refused the comparison because coverage is partial, and gave units separately. |
| Combine orders, discoveries and waiting customers (`11e7710d`) | discovery, follow_up | composed, `message_kept:14` | Cross-source recommendations: discoveries + waiting customers + stalled orders, with priorities and a measurement line. The guard kept the 3,061-character message, which cited 14 records the prose did not. |
| What have we learned (`75d86400`) | experience, discovery | declined | Recorded experience and past decisions. It separated resolved operational actions from measured sales improvement. |
| One hour today (`5be59686`) | follow_up | declined | Prioritisation from actual pending work. |

These are single observations by one evaluator, with no rubric scoring. The S2/S3 instructions show the intended
behaviour in them, but that is not a measured rate.

### 10.4 Secondary correctness observations (investigated, not changed)

**1. Product-mention coverage "partial" for 12–16 December.**
- Coverage starts at `assistant_record_coverage.product_interest.since` = **12 Dec 14:11**, platform-wide. A period
  starting 12 Dec 00:00 is therefore partial. That part is correct.
- **The larger issue:** Zana Store has **0** `product_interest_events` ever. Since 12 December all **794** inbound
  customer messages were `customer.reply ignored: auto_reply_off`. Interest is recorded only after a committed agent
  turn (`handle-inbound.ts` → `recordTurnInterest`), so for this business nothing can be recorded at all.
- The analytics coverage is platform-wide, not per-business. A future period wholly after 12 Dec would therefore be
  reported as **complete with zero**.
- The 16 December answer ("0 does not mean no mentions") was right, but partly for the wrong reason.
- **Confirmed.** This is a correctness gap for `products.presented`, `referenced` and `requested` at any business
  with auto-reply off.

**2. "Ten customers across three discoveries"** (`75d86400`). Supporting customers summed over the three findings is
10; **distinct is 7** (counted over the findings' `customers` arrays, counts only). The findings also come from
readings with different denominators (46 and 23 customers). The sum overstates. **Confirmed** overcount.

**3. Proposed measurement metrics.**

| Metric | Available | Recorded for Zana |
|---|---|---|
| `orders.count` | yes | yes |
| `items.units` | yes | yes |
| `products.requested` | yes (catalog) | **never**, per item 1 |
| `products.presented` | yes (catalog) | **never**, per item 1 |

The plan named two metrics that cannot measure anything here. The metric keys themselves were shown to the owner.
**Confirmed.**

**4. Delivery-promise recommendations** (`11e7710d`: "Premtoni më qartë afatet dhe opsionet urgjente").
- Zana Store has one active courier method: external fee, **no ETA, no zones**.
- The recommendation is consistent with that: there is no configured promise, so stating one is a real action.
- But it was grounded only on a discovery (3 of 46 customers) and waiting customers. The `fulfillment` reader, which
  would have shown that no delivery time is configured, was not read.
- **Sufficiently grounded as a direction, not as a specific promise.**

Deferred as instructed: cosmetic citation duplication (`[2] … [2]. [2]`) and presentation refinements (the
kept-message repetition, P2-2).

### 10.5 Smallest safe corrections (proposed, not implemented)

1. **The narrative may not show less than it replaces** (`finish`, deterministic, language-neutral).
   - **Rule:** keep the message as the answer, with the surface under it as for `message_kept`, when the message is
     longer than the narrative's whole text form (prose and data lines, `narrativeReply`).
   - **Effect here:** 3,998 > 699, so the message would have been shown.
   - **Why it is a sound bound:** it uses an existing measure and no arbitrary ratio. A replacement must not be
     shorter than what it replaces.
   - **Cost:** more kept-message screens (P2-2 duplication).
   - **Needs approval;** measure afterwards with `replaced:` and `message_kept`.
2. **Read before planning** (prompt, one clause in the existing search guidance). A plan or recommendations rests on
   the readers for what it recommends (discoveries, waiting work, experience, configuration), not only on metrics.
   Searches stay within `MAX_SEARCHES` = 3. Real-model compliance is unverified.
3. **Settle the 3,998 question before changing limits.**
   - **Check:** read the container log for `abef5e5c` (the `repairs` and `modelCalls` fields).
   - **If the provider cuts at `maxLength`:** the `message_too_long` repair never runs for long answers, and they are
     cut silently. That would affect every long answer, not only plans. The fix would be in how the bound is stated to
     the model, which is a separate decision.
   - **Do not raise 3,998 or 12,000.**
4. **Per-business interest coverage** (analytics). Report `products.*` as not recorded, or coverage none, for a
   business whose customer agent commits no turns. This would reuse the existing reply mode and capability signals,
   with no new table, and needs design approval because it touches the analytics RPC.
5. **Distinct supporters across findings** (discovery reader). Offer the union count of the offered findings'
   `customers`: a deterministic fact from existing columns, which removes the reason to sum.
6. **Metric keys in owner text:** the S3 sentence could say "name the metric by its label". This is a prompt wording
   change; fold it into item 2.

### 10.6 Existing intelligence to reuse

All of this already exists, with no new join:
- `discovery` (findings, support, quotes, recommendations);
- `follow_up` (waiting customers, stalled orders);
- `experience` and `lesson` (past actions and outcomes);
- `action_outcome` (a step's measured outcome);
- `fulfillment` (configured delivery: here, no ETA);
- `analytics` `orders.count` / `items.units` (measurable outcomes).

The successful turns at 19:02–19:04 used exactly these.

### 10.7 Are more model calls, reader budget or architecture needed?

**No, on this evidence.**
- **Reader budget:** the plan used 1 of 3 searches, so the budget was not the constraint.
- **Model calls:** an extra call would not have fixed a thin narrative replacing a long message, which is decided
  deterministically in `finish`.
- **Architecture:** the corrections above stay within existing contracts: one presentation rule, prompt wording, and
  two reader or analytics refinements.

**Open, depending on 10.5 item 3:** if the provider truncates at `maxLength`, the 3,998 bound may be too tight for a
seven-day plan with per-action evidence, priority and measurement. That would be a limits decision, which the brief
reserves for evidence.

## 11. Analytical correctness and narrative preservation (branch `fix/assistant-analytical-correctness`)

Based on main `f0b418dc`, which includes the earlier merge `efda4c50`. §10 (the live evaluation) is carried over as
`0a355fa2`. Local only.

### 11.1 Commits

| Commit | Item |
|---|---|
| `0a355fa2` | §10: live evaluation report (cherry-picked) |
| `17fbda52` | **P1.1**: a composed narrative never shows less than the message it replaces |
| `c8b62e8d` | **P1.3**: discovery counts customers across findings once |
| `d0964109` | **P1.2 + P2**: plans read what their actions rest on; metrics named by label |
| `3835c149` | Test: pin the clock in the F-C fixture (a flake already on main, found here) |
| *(this doc + design doc)* | report; P1.4 design (`business-assistant-product-interest-coverage-design.md`) |

### 11.2 Confirmed corrections (deterministic, server-side)

**P1.1: narrative preservation.**

*Invariant:* Generative UI enriches the answer and never silently discards it.

*Where:* `finish`, after the citation guard, which is unchanged and runs first.

*Rule:*
- **Comparison:** the message as plain text (markers resolved, `replySummary`) against the narrative's **whole text
  form** (prose, headings, data lines and the partial-data notice, `narrativeTextLength`).
- **If the message is longer:** it stays the answer, whole, and the surface is shown under it. This is the existing
  `message_kept` path: same storage (`blockReply`: message + appendix ≤ 12,000), same history, copy and recovery text,
  and the same next-turn context.
- **No truncation, no new limit.** 3,998 and 12,000 are unchanged. No model call.

*Telemetry:* `composed` with `message_longer:<message>:<narrative>`. This is mutually exclusive with `replaced:` and
`message_kept:`, at most 44 characters, and stored as written.

*What the rule is, and is not:*
- It is a **protective length heuristic**, not semantic equivalence.
- A longer message may only repeat itself, in which case the cost is screen duplication (P2-2). A shorter message can
  still hold content the narrative omits, as with P2-1 below the bound.
- It counts the narrative's data lines, so a concise narrative over data still replaces a slightly longer message.

*Tests (`generative-ui.integration.test.ts`):*
- **3998 → 351 reproduced:** the message is kept whole, the caption equals the message, and the event is
  `message_longer:3998:N`.
- **Concise presentation** replaces a short message (`replaced:N:351`).
- **Data lines counted:** a 360-character message is replaced by 351 characters of prose plus table lines.
- **Order:** the citation guard runs first.

*F-C production shape:* one source read, a 3,998-character plan, a thin narrative. The plan stays whole, with two
model calls (no extra one).

**P1.3: distinct customers.**
- The discovery reader adds `customersAcrossFindings {distinct, findings, sumOfSupport, basis}` when two or more
  findings are listed.
- The count comes from each finding's latest-reading evidence identities: the same evidence `support.customers` counts.
- It is computed on the server (`loadFindings`, an optional out-parameter). Identities never reach the model, and the
  findings route is unchanged.
- **No count** when any listed finding's evidence may not name every supporter: a quote without a customer, or evidence
  at its 40-entry cap.
- The discovery contract says support counts are never added.
- **Tests:** the production overlap (3, 4, 3 → 7, sum 10); an unknown list; a single finding; a status-filtered subset.

### 11.3 Prompt changes (P1.2, P2): real-model compliance unverified

Three existing sentences were rewritten, with no new section:
1. **"Choose the one reader that answers"** now adds that a plan or recommendations also reads what its actions rest
   on: what customers say, the work waiting, what worked before, and the configuration an action changes or promises.
   It reads only what the objective needs, within `searchesLeft`.
2. **The outcome sentence** now says:
   - a recommended action is a **proposal** resting on its cited evidence;
   - its outcome names a metric **this business records**; an unavailable, off or unrecorded metric measures nothing;
   - a delivery time, price or availability is promised only as the configuration or records read support it,
     otherwise "settle it first".
3. **"Name steps, counts and verdicts … never with their codes"** now also covers metrics and statuses, by the
   server's **labels**.

The analytics catalog now carries each metric's existing localized `label`. Before, the model had only keys, which is
why `orders.count` reached the owner.

**Budgets unchanged:** `MAX_SEARCHES` 3, planning attempts, output limits.

**Measured static size** (serialized, all modules, all switches on):

| Part | Before (main) | After | Change |
|---|---:|---:|---:|
| Main prompt | 47,382 | 47,867 | **+485** |
| Reader catalog (discovery contract, P1.3) | 13,010 | 13,136 | **+126** |
| Reader catalog (metric labels, P2) | 13,136 | 13,769 | **+633** |
| Presentation guide | 2,553 | 2,553 | 0 |
| **Total** | | | **+1,244 (~2 %)** |

**F-C extended:**
- **The complete deliverable:** seven days, each with a priority, a resolved reference, and an outcome named by label
  (`planGaps`, `rawMetricKeys`: test-only format checks). The production narrative fails both.
- **The guidance and labels reach the planner,** and the budget is unchanged.
- **These are scripted-model tests.** They prove what the server sends, keeps and stores. They do **not** prove the real
  model selects sources by objective, declines unsupported promises, or names metrics by label. That needs the
  post-deploy measurement (`assistant.reader` per planning request, `message_longer` / `replaced`) and the human rubric.

### 11.4 P1.4: product-interest coverage per business

Design only: `business-assistant-product-interest-coverage-design.md`.

**Confirmed in production (counts only):**
- **No collection where the agent never replied:** 22 businesses received customer messages and recorded no interest,
  because their agent never replied in the period.
- **The current setting misstates history:** both businesses with events have auto-reply **off today**.
- **No history of the setting is stored.**

**Proposed:**
- Derive coverage per business and period from committed agent turns: outbound `messages.source='agent'` against
  inbound.
- This distinguishes the six states (observed zero, no observation, partial, unknown, disabled, too little observed)
  and covers setting changes and pauses without a history.
- **Needs one `assistant_analytics` migration:** approval required.

### 11.5 Remaining hypotheses and limitations

**Provider truncation at 3,998: unresolved.**
- No application-log access is configured on this machine: no Coolify CLI, SSH host or token.
- The container's `[assistant.planning]` line for `abef5e5c` (`repairs`, `modelCalls`) remains the deciding evidence.
- P1.1 makes the outcome safe either way: the message is shown whole. It cannot tell whether those 3,998 characters were
  a cut plan.

**Length guard limits.**
- A message shorter than its narrative's text form can still carry content the narrative omits (P2-1 residual).
- Measure `message_longer` against `replaced`.
- More kept-message screens mean more P2-2 duplication. Removing the surface's prose on that path was **not** done:
  editing the component tree can drop the whole data view, so it was not safe within this change.

**Delivery promises.** The guidance asks for configuration or record support. The fulfillment reader shows Zana Store
has no configured delivery time. Whether the real model now reads it before recommending a promise is unverified.

**F-C flake (fixed).** The number check grounds any digit run in the input, including the clock. It is kept as a gate
for invented large numbers only (review P2-6).

**Unchanged and deferred:** cosmetic citation duplication, P2-2 presentation refinement, P2-3 localization of server
notices, P2-4 citation counts on the kept path.

### 11.6 Verification

| Check | Result |
|---|---|
| Full `vitest run` | **618 files passed, 19 skipped; 4,936 passed**, 165 skipped, 16 todo. A clean run after the clock pin; F-C then passed 5 of 5 in isolation |
| Snapshots | `plan-request.characterization` input hashes, updated twice, **hash lines only** (verified by diff) |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors, 17 warnings (none in changed files) |
| `depcruise --ignore-known` | 1 known worktree artifact (`transcription.ts → openai`, symlinked `node_modules`) |
| `module-pairs` | known baseline `lib/integrations <-> lib/products` |
| `next build` | passes |
| Language heuristics | The new runtime code compares lengths and identities only. The fixture helpers check fixture formats and are test-only. |

### 11.7 Independent review focus

1. **P1.1 rule:** the plain-length comparison (`replySummary` against `narrativeTextLength`), its order after the
   citation guard, and the `message_longer` reason.
2. **P1.3:** the identity source (latest-reading evidence), the "unknown" conditions, that no identifier leaves the
   server, and the `loadFindings` signature change (the route is unaffected).
3. **Prompt wording:** read the three rewritten sentences for overlap. +485 prompt and +759 catalog characters.
4. **P1.4 design:** the signal (agent outbound messages), the pause question, and the threshold decision.
5. **Before deploy:** mark a metric boundary for `assistant.presentation` (new `message_longer`) and for
   `assistant.timing` (static prompt change). Save the container log first.

### 11.8 After the independent review (`3ce3364a`)

**Narrative comparison: prose only.**
- The review reproduced a remaining gap: a 1,900-character plan was replaced by 48 characters of prose over a 60-row
  table (`replaced:1900:48`), because the table's lines counted toward the narrative.
- `finish` now compares the message with the narrative's **prose** (plain, citations resolved). Data lines, headings
  and the notice are not counted.
- Regression tests: `message_longer:1900:48` and `message_longer:3998:351`.
- The citation guard and the storage limits are unchanged. It is still a length heuristic, not semantic equivalence.

**Customers across findings.**
- The aggregate is `stale` when any counted finding was not seen by the latest run.
- It carries `notSeenAgain` and `readingsSpan`.
- Its basis says it is not a count for any one period.

**P1.4: stays a separate design task.**
- Neither of these is positive evidence that observation completed:
  - a completed queue entry (`workflow_inbound_queue` `sent` / `suspended`);
  - the absence of a `customer.product_interest failed` event, which is pruned after 90 days.
- No migration.

**`abef5e5c` container log: lost.**
- The request ran at 18:01:57 UTC. Later deploys replaced the container.
- The 3,998 question remains open.

## 12. Production baseline: Zana Store, 16 December 23:25–23:30 UTC (00:25–00:30 Europe/Tirane, 17 December)

**Source.**
- Container log (`[assistant.planning]`, `[assistant.timing]`), saved before any restart to
  `agjenti-untracked-backup-20261216/runtime-log-20261217-zana-eval.log`, outside the repo.
- `capability_events`, `assistant_messages`, `assistant_plan_snapshots`: read-only.
- Deployed `fd1d81fa`, `ASSISTANT_STREAM=on`, model `gpt-5.6-luna`.
- Eight manual turns in one conversation, plus one turn a minute earlier (`f0f22491`, another conversation, the same
  seven-day plan question).

### 12.1 Per turn

| Request | Question | Outcome | Total s | Model s | Calls | Reads | Input | Cached | Output | Reasoning | Presentation |
|---|---|---|---:|---:|---:|---|---:|---:|---:|---:|---|
| `f0f22491` | Seven-day plan (separate conversation) | answer, 2,302 characters | 29.5 | 27.6 | 3 | analytics | 71,731 | 9,554 | 2,618 | 1,312 | rejected `unreachable:intro` |
| `d0cb7aa9` | This month | answer | 16.5 | 14.0 | 4 | analytics ×3 | 96,341 | 9,554 | 1,233 | 554 | composed |
| `296fb9b2` | Compare months | answer | 16.2 | 14.1 | 3 | analytics ×2 | 72,873 | 9,554 | 1,410 | 820 | `message_kept:2` |
| `1b411e67` | Three obstacles | answer | 17.2 | 14.8 | 3 | discovery, follow_up | 76,010 | 9,554 | 1,589 | 752 | declined |
| `606458fd` | **Seven-day plan** | **`automation_plan`**: agent-capability plan, fixed 121-character message | **43.0** | 32.7 | 4 | discovery, follow_up, action_outcome | 106,786 | 29,250 | 3,601 | 1,455 | none (finish not run) |
| `da25e156` | Questions vs products | answer | 12.3 | 10.4 | 3 | analytics ×2 | 76,095 | 19,108 | 1,034 | 445 | `message_kept:2` |
| `1e1ce4b5` | What we learned | answer | 19.1 | 17.0 | 4 | discovery, action_outcome (empty), experience | 105,041 | 29,246 | 1,708 | 833 | declined |
| `09766660` | One hour today | answer | 25.3 | 23.0 | 4 | follow_up, understanding (+1 repeat refused) | 107,039 | 29,238 | 2,213 | 1,401 | declined |
| `8ac089f9` | Two actions "from the plan" | answer | 15.3 | 13.3 | 3 | follow_up, order_detail | 84,696 | 19,396 | 1,225 | 718 | declined |

### 12.2 Aggregates (the eight turns, `d0cb7aa9` … `8ac089f9`)

**Latency.**
- Total per turn: median about 16.9 s, range 12.3–25.3 s; 43.0 s for the misrouted plan.
- The planner model is 85–90 % of every turn.
- The conversation-relation step adds 1.2–1.65 s per follow-up turn.
- The title adds 1.5–1.7 s on the first turn of a conversation.
- `606458fd` has 8.2 s it cannot account for (`otherMs`), together with `workflow_semantic_review_failed invalid_response`.
- Readers take 0.15–0.6 s, persistence 27–73 ms, billing 5–10 ms.

**Tokens.**

| | Total | Per turn | Note |
|---|---:|---:|---|
| Input | 724,881 | ≈ 90.6 K | |
| Cached input | 154,900 | | 21.4 % of input. The cached prefix is 9.5 K on a new conversation, ≈ 19–29 K later in it. |
| Output | 14,013 | | |
| Reasoning | 6,978 | | Within output |
| Planner calls | 28 | 3–4 | Plus 1 relation call per follow-up, 2 titles and 1 failed workflow review |

**Streaming.**
- 9 of 9 `stream: completed`, 0 disconnects, 0 failures.
- The durable `begin` took 17–41 ms. The phases before it put `begun` about 0.1–0.2 s after the request; this is
  inferred from the phase order, with no emission timestamp.
- Browser receipt is not measured server-side.

**Billing and persistence.**
- Each request has exactly one stored assistant reply, marked `charged`.
- The monthly counter is 392, against 96 charged plus 294 legacy replies this month. 2 units are unexplained by that
  query.

**Narrative and Generative UI.**
- No `replaced:` and no `message_longer:` in these turns: no narrative replaced a message.
- 3 composed views (2 `message_kept:2`), 4 declined, 1 rejected (`f0f22491`).

### 12.3 Defects found (fixed on `fix/assistant-routing-correctness`, §13)

1. **The seven-day plan was routed to `automation_plan`.** The model's message and its three reads were replaced by a
   fixed sentence and an agent-capability plan.
2. **"10 customers across discoveries" from the experience reader.** It sums each finding's supporters; the distinct
   count is 7.
3. **The planner gets `now` in UTC.** The narrative said "16 December" where the analytics (business-local) said 1–17
   December.
4. **The follow-up "from the plan above" repeated the one-hour answer** while attributing it to the plan, which held
   none of those actions.

Deferred: duplicated quotations (the model writes the words and the quote marker); latency of the relation step and
the failed workflow review.

## 13. Four correctness fixes (branch `fix/assistant-routing-correctness`, local, not deployed)

### 13.1 P1.1: advice versus configuration of the customer agent

**Root cause.**
- `plani-i-veprimeve.md` defined `automation_plan` as "read-only advice or planning about what the customer-facing agent
  should do".
- A sales plan whose actions include answering and following up with customers fits that wording, so the model chose it.
- On that path (`planAutomation`) the server replaces the model's message with a fixed sentence and never runs `finish`.
  The three reads and every citation were dropped.
- The fixed sentence is deliberate: an existing test refuses model text such as "everything was activated" on this path.

**Change (instructions only, no new call, no new action).** The action-plan part now names four kinds of request,
decided by who would act and what was asked, never by words such as plan, prepare, improve or sales:

| Kind of request | Action |
|---|---|
| Advice, a plan or recommendations for the business | answer (`clarify`) resting on the evidence read |
| Business changes for approval | `operation` / `operation_plan` (unchanged) |
| Configuring the customer agent | `configuration_apply`, or `automation_plan` only for planning the agent's own conversation behaviour |
| Running an existing action | `operation` |

An unclear case is asked about.

**Not done, by design.**
- There is no server-side conversion of an `automation_plan` into an answer. The server cannot tell the two apart
  without interpreting the request (AGENTS.md).
- A conversion would also turn an explicit agent request into advice.
- When the model still misroutes, the plan stays read-only and claims nothing. The evidence of that turn is still not
  shown.

**Fixtures** (`analytical-completeness.fixtures.integration.test.ts`, "advice, configuration and ambiguity stay apart"):
- The exact production request and its English version, answered as advice after two reads: plan kept, sources
  resolved, no action plan, no write.
- The production misroute: read-only, no activation claim, no ticket.
- Explicit agent-behaviour requests in Albanian and English: still an action plan, nothing saved.
- An ambiguous request: a question with choices.
- The instructions carry the boundary.

### 13.2 P1.2: one count of customers behind findings

**Verified in production (read-only).**
- `business_attention_findings.customers` is cumulative over a finding's readings.
- The writer builds it from every supporting quote before the evidence is cut to 40, so it is complete for
  identified customers.
- A quote whose window line has no customer is stored as one `null` entry, so an anonymous group counts as one
  "customer". All 3 findings at Zana have one: lists of 3, 4 and 3 hold 7 identified customers and 3 nulls.
- The experience reader summed the lengths (10) and labelled the sum a verified fact.
- The panel's "3 of 46" also counted the null.

**Change.** `customer-count.ts` is used by the findings panel, the discovery reader and the experience (Mësimet and its
reader):
- each identified customer counts once;
- an unidentified supporter is never another person, since they may be an identified customer on another channel;
- with one, or with a list at its cap, the count is a lower bound (`exact: false`, "të paktën");
- support counts are never added.

**Labels.**
- The experience reader's findings fact is now `ai_interpretation`, not `verified`, with its basis.
- The experience counts name a lower bound `customers_at_least`.
- The discovery aggregate is offered again at Zana, as a lower bound (7, `exact: false`).
- Identities never leave the server.

**Effect.**
- At Zana, the experience count becomes "at least 7"; the panel shows "të paktën 2/3/2".
- The experience hash changes, so the next weekly reflection for affected businesses is not skipped: one reflection
  call each, within its existing budget.

### 13.3 P2.1: the business's own clock

**Root cause.**
- The planner received `now` as a UTC instant.
- Its `timezone` came from the booking calendar, or a fixed Tirana default when bookings were off.
- The canonical zone is `businesses.timezone`: `not null`, default `Europe/Tirane`, read by analytics, the briefing and
  Home.

**Change.**
- `now` is `businessClock(...)` from `analytics/periods.ts` (Temporal): `{ local, date, weekday, timezone, offset, utc }`
  from `businesses.timezone`. That zone is already read with the turn's display row: no new query.
- It falls back to the planning zone, then to UTC, and the clock always names its zone.
- `timezone` stays the booking zone.
- Analytics periods are unchanged.

**Tests.**
- The production instant: 23:26:12Z gives 17 December 00:26, matching the resolver's "today".
- New York, Tokyo, and Kolkata at its half-hour midnight.
- Both daylight-saving changes of 2026 in Tirana.
- An unknown zone throws, so the caller falls back.
- Planner input for a Tirana business and for a New York one.

### 13.4 P2.2: a reference to an earlier plan

**Root cause (deterministic).**
- A retained plan snapshot kept its request and action plan, but took each later reply as its `message`.
- On the last production turn `recoveredPlan` paired the seven-day request with the one-hour advice. The model then
  attributed that advice to "the plan".

**Change.**
- `nextPlanSnapshot` (persistence-model.ts, extracted from persistence.ts): a retained plan keeps its own message.
- A reply with plan content of its own (action plan, preview, configuration, proposed draft) stores its own.
- The display is unaffected: the panel shows a snapshot's message only after a saved change.
- One instruction: take an earlier plan from that turn, say when it does not contain what is asked, and never attribute
  other recommendations to it.

**Regression.** The exact production sequence through the snapshot functions:
1. agent plan;
2. two unrelated answers and the one-hour advice;
3. `modelPlanContext` carries the plan's request and message, never the advice.

### 13.5 Size and calls

**Instructions.** 47,865 → 49,052 characters (+1,187, +2.5 %, about +300 tokens).
- They are static, so they stay in the cached prefix after the first turn.
- The prefix changes once at deploy.

**Per-turn input.** `now` grows by about 120 characters; the discovery contract by about 70.

**Calls.** No new model call, reader or migration. Duplicated quotations and latency are deferred, as is P1.4.

**What is proven.** The fixtures use a scripted model: they prove the server's handling of each choice and what the
planner is told, not that the real model now answers the seven-day request as advice. That needs a live run.

### 13.6 Final review corrections (same branch)

**Discovery support card.**
- **Before:** a distribution drawn by subtraction, mixing a lower bound, a denominator that counts unidentified
  writers as one, and quotes against.
- **Now:** a single count of supporters, "të paktën" in its label when a lower bound, with the window's customers and
  the contradicting quotes in the note, each in its own unit.
- `support.contradicting` reaches the model as `contradictingQuotes`.

**The model's recovered plan carries no message.**
- As committed in `a7967864`, a kept plan's frozen message could keep an old question alive beyond the history. In
  production `c35b5080` that question sat beside a blocked configuration.
- The model now reads only a stored plan's request and work, which also neutralizes the three snapshots stored before
  the fix, with no rewrite.

**Recorded, not fixed.**
- Research item `conversation-memory-advisory-plan-continuity.md`.
- The "që shkruan" denominator may undercount unidentified writers.

**Final sizes.** Instructions 49,052 characters; reader contracts 17,745. Details:
`assistant-routing-correctness-review-handoff.md`.
