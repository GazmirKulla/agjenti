# Assistant Generative UI, Phase 2: first milestone (2026-12-11, local)

Branch `feat/assistant-generative-ui`, worktree `.claude/worktrees/assistant-generative-ui`, base `48c86bb3`.
Consolidated into main with Step 1b on 2026-12-11 (§7). No production flag changed; no paid model run for Generative UI.

## 1. What runs

```
reader (Step 1a) → facts (evidence, unchanged) ─┬→ model input: data.searchResult (values, cite markers)
                                                └→ collectDatasets → ReaderTurn.datasets (protocol datasets)
answer call (same call as today) ← presentation: { datasets: describeOffer(...), guide }   (only when datasets exist
                                 ← schema field presentation: answerContract(offer) | null   and assistant_surfaces is on)
model output: message + presentation (composition)
server: composedSurface → contract parse → only bound datasets → narrative flag → readSurface (whole or none)
        applyCitations(message, turn, prose) → one numbering for prose and message
        stored text = the prose shown + the data's text form; refused/declined → the model's message, as today
render: AssistantMessageBody → narrative surface in place of the message text → PresentationSurface
```

No new model call. The deterministic order report (`report-surface.ts`, chart router) is unchanged and stays the
fallback for report requests.

## 2. Shared files and contracts changed (for the analytics session)

| File | Change | Compatible? |
|---|---|---|
| `presentation/protocol.ts` `Dataset`, `Provenance` | **unchanged** | yes |
| `presentation/protocol.ts` `Surface` | `narrative?: true` added (optional) | yes: old surfaces read as before |
| `business-assistant/readers.ts` | `ReaderTurn.datasets: Record<string, Dataset>`; `newReaderTurn` sets `{}`; one line in `runReader`: `collectDatasets(kind, output, access.businessId, turn.datasets)` | yes: readers, contracts, authorization and evidence untouched |
| `business-assistant/reader-datasets.ts` (new) | builders per reader kind (`order_detail`, `follow_up`, `discovery`); `describeOffer` | new |
| `business-assistant/model.ts` | `proposalModelSchema(choices, automationRequired, presentation?)`: optional nullable `presentation` field | yes: absent unless passed |
| `business-assistant/service.ts` | `Planning.surfaces/offered/presentation`; `askModel` adds the offer and the schema field; `finish` composes, resolves citations, stores the shown prose; `[assistant.planning]` log gains `presentation` | yes: with surfaces off the input and schema are byte-identical to today |
| `business-assistant/citations.ts` | `applyCitations(message, turn, shown = [])` returns `shown` too | yes: one-argument calls unchanged |
| `business-assistant/format-reply.ts` | `formatOwnerReply(message, blocks, businessId?)` | yes; fixes a surface being dropped at storage |
| `tracking/capabilities.ts` | `assistant.presentation` (`composed`, `declined`, `rejected`) | registry snapshot updated |
| `agent-report/capabilities.ts` | one new row, rated "jo" until a real-model evaluation | |

### 2.1 How analytics datasets join the pipeline (integration contract)

A Step 1b reader needs to do one thing for its results to be composable: **add a builder** to `BUILDERS` in
`business-assistant/reader-datasets.ts` (or return datasets through the same `collectDatasets` hook), producing
protocol `Dataset`s from the facts it already returns:

- a total or rate with a previous period → `scalar` (`unit`, `currency` for money, `previous`);
- a value over time → `series` (count unit only until the shared chart prints units; `chart_unit_unsupported` otherwise);
- a ranking or list of entities → `records` (`id` is the entity's uuid, handles `r1…`, typed fields);
- parts of a whole → `distribution`.

Rules the builder must keep: `provenance.businessId` = the request's business, `partial` = the reader's `!complete`,
labels written from server fields (never customer or AI text), keys `[a-z][a-z0-9_]{0,47}`, at most 8 datasets per turn
(first come). Nothing else changes: the offer, contract, validation and renderer pick the datasets up. No change to
`Dataset` or `Provenance` is needed for scalar/series/records/distribution; money series would need chart unit
support (a renderer change, not a contract change).

## 3. Visual acceptance (synthetic lab, production renderer)

Checked at 1280 px and 390 px, light and dark (`screenshots-genui/`, not committed).

Fixed in this milestone: a second chart/table switch on top of the shared chart's own; charts unbounded in height in
replies; product names cut in rankings (and too wide on phones); the brand accent and success being the same green in
status distributions; a partial total shown as if complete (now "të paktën", and metrics from partial data say so);
`formatOwnerReply` dropping surfaces at storage.

Known limits: axis labels of the shared `DataChart` are small at 390 px (same as Raportet); a table bound next to a metric
in a two-column grid stacks as cards on phones (the shared `Results` behaviour); no expandable section primitive yet.

## 4. Narrative integrity

- The stored reply text is the prose the owner sees, then the data's text form: history, copy (`message.content`) and
  other channels cannot say more or less than the screen. The model's separate `message` is used only when there is
  no surface (declined or refused), so a refused composition falls back to the complete original answer.
- Citations: prose and message share one numbering; the Sources block lists what the shown prose cites.
- Caveats: the guide asks the prose to carry every explanation and caveat; a model omitting one is not detected by
  code (no language heuristics). The evaluation below grades it.

## 5. Real-model evaluation (proposed, not run)

Zana Store snapshot, `assistant_surfaces` forced on in the read-only harness only (overlay, no production change),
same model and harness as Step 1a. 18 questions (+3 follow-up turns), graded on six separate dimensions: answer
correctness, presentation appropriateness (unnecessary components fail it), grounding, unnecessary components,
rendering reliability, conversational continuity.

| # | Question | Expected presentation |
|---|---|---|
| 1 | Sa porosi kam pasur këtë javë? | text (or one metric) |
| 2 | Ku është porosia 1060? | text |
| 3 | Çfarë ka porosia 1059? | text (one line item) |
| 4 | Më trego në tabelë artikujt e porosisë 1060. | table (explicit) |
| 5 | Më trego historikun e porosisë 1060 hap pas hapi. | timeline |
| 6 | Si ka ecur porosia 1057 nga krijimi deri tani? | timeline (paraphrase) |
| 7 | Çfarë kam për të ndjekur sot? | prose + distribution |
| 8 | Sa punë të hapura kam sipas llojit? | distribution |
| 9 | Më trego grafikun e porosive të 30 ditëve. | Phase 0 report chart, unchanged |
| 10 | Përmblidh porosinë 1060: çfarë ka, sa kushton dhe ku është. | interleaved prose + table + metric + timeline |
| 11 | Sa klientë e mbështesin zbulimin për fotot? | distribution or text |
| 12 | (after 4) Tani ma thuaj thjesht me fjalë. | text (change presentation) |
| 13 | (after 7) Ma trego si listë, jo me grafik. | text or table (change presentation) |
| 14 | What's in order 1058? Just a quick answer. | text |
| 15 | Mostrami la cronologia dell'ordine 1060. | timeline |
| 16 | Sa punë të hapura kam gjithsej? | partial: "të paktën", no false total |
| 17 | Më trego mësimet e pranuara në grafik. | honest text, no surface (no data) |
| 18 | Ku është porosia 99999? | text, not found, no surface |

Same-dataset set: 2, 3, 4, 5, 10, 12 (order datasets presented as text, table, timeline, composed).

**Estimated cost:** Step 1a measured $0.0059 per question; the offer adds ≈ 900 input tokens and ≈ 150 output tokens
on answer calls (≈ $0.0004). 21 turns ≈ $0.14 with surfaces on, ≈ $0.27 with a surfaces-off comparison run for the token
and latency deltas. Proposed hard cap: **$0.40**.

## 6. Instrumentation

`[assistant.planning]` per turn: model calls, input/output/cached tokens, latency, reads, citations, and
`presentation: { offered, outcome }`; `assistant.presentation` events: composed / declined / rejected with reason codes.
Text fallback frequency = declined + rejected over offered.

## 7. Consolidation into main (2026-12-11)

| | Status |
|---|---|
| Implemented | analytics reader (Step 1b) and model composition (Phase 2) on one dataset path |
| Deterministically validated | full suite, planner integration (offer, compose, decline, refuse, switch off, environment off), analytics composition, golden SQL 79/79 and switch 25/25 (throwaway container), TypeScript, ESLint, dependency rules, AIB smoke, production build |
| Browser-validated | lab with synthetic data through the production renderer (desktop and 390 px, light and dark), including a reply composed from the analytics builder's ranking and period series |
| Real-model evaluations done before | Step 1a (§19.13–19.14 of the audit), Step 1b (§19.16) |
| Deferred | the real-model evaluation of composition (§5 here) |
| Production | both migrations (assistant_surfaces, assistant_analytics) were applied before this consolidation; no migration is pending |
| Activation pending | composition needs `ASSISTANT_COMPOSITION=on` on the server **and** `assistant_surfaces` for the business; analytics needs its switch (Platform Admin → Bizneset → Lejet), off everywhere |

The environment flag exists because `assistant_surfaces` was already on for Zana Store for the deterministic order
report: without it, deploying would have turned on model composition for a real business before its evaluation.

**Activation (2026-12-11, owner's decision).** The environment gate was removed: composition follows
`assistant_surfaces` ("Raporti i përbërë"), on only for Zana Store. `ASSISTANT_COMPOSITION=on` was also added in Coolify
(now unused by the code). Analytics was switched on for Zana Store. Checked live in the panel afterwards, as a platform
admin (not an owner-level test).
