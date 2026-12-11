# Assistant Interactive Generative UI, Phase 3: first milestone (2026-12-11, branch only)

Branch `feat/assistant-interactive-ui`, worktree `.claude/worktrees/assistant-interactive-ui`, base `45160c10`. Not merged,
not deployed, no migration, no production switch changed, no paid model call.

## 1. Phase 2 visual fixes
- **Chart axis labels:**
  - As many labels as fit their width, always the first and the last.
  - A label before the last one gives way when closer than a full step.
  - Labels are anchored at an edge only when they would be cut.
  - On phones, fewer and larger labels. This is the shared `DataChart`, so it also applies to Raportet.
- **Tables:** they say "10 nga 28" from the dataset's own total. Before, the count of rows picked read as the whole.
- **Rankings:** full labels on hover.

## 2. Presentation guidance
- **Composition:** chosen by the shape of the data read (series, ranking/records, parts, several totals, path), not by
  the wording; one number stays a sentence. No keyword routing, no extra call.
- **Controls guidance:** sent only while interactions are on. Controls are optional and few.

## 3. Interaction model (presentation protocol, presentation-owned)

| Control | Where | Reads again? |
|---|---|---|
| `section.collapsed` | section with a heading | no |
| `table.sort`, `table.filter` | records table | no; the filter says it covers only the rows read ("Filtron vetëm 5 rreshtat që u lexuan, jo të gjitha 8") |
| distribution parts | every status | no; choosing a part shows its share |
| chart/table | every chart (shared `DataChart`) | no |
| `adjust: period / compare / limit` | metric, chart, table, plot bound to an analytics dataset | yes, read only |

The model chooses the controls through the strict contract (nullable fields). A composition written without them is
filled as absent.

### 3.1 Server-backed reads
- **Recording the query:** the turn records each analytics dataset's checked query (`ReaderTurn.queries`).
- **Signing:** while `ASSISTANT_INTERACTIONS=on`, `composeReply` signs the queries of the datasets a chosen control
  reads again. The signature is an HMAC over the business, the dataset id and the exact arguments
  (`interaction-descriptor.ts`), stored as `surface.queries`. A model can neither write nor see it.
- **The route:** `POST /api/business-assistant/interaction?slug=` takes `{ dataset, query, change }`. It checks, in order:
  1. same-origin;
  2. the interactions switch;
  3. session;
  4. membership of the slug's business;
  5. the signature (business, dataset and arguments);
  6. `assistant_surfaces`.

  After that it applies only catalog changes (`interaction-change.ts`), checks the analytics contract
  (`readerArgs`), and reads through `runReader("analytics")` (module, switch and authorization as the Assistant).
  No model, no SQL of its own, no write.
- **Client:** the client keeps the change locally, in the panel only. It shows loading, empty, error with "Provo
  përsëri", and "Pamje e ndryshuar këtu; përgjigjja e ruajtur nuk ndryshon · Kthe origjinalin". A newer change always
  wins over a late answer (`latestOnly`).

### 3.2 Continuity and history
- **History and storage:** the stored reply, its text (history, copy, other channels) and later Assistant context stay
  the original answer. The descriptor is never in the text form.
- **Reload:** a reload shows the original. A changed view is not stored and never rewrites history.
- **Follow-up requests** ("as a table", "the previous month"): the model still reads again in the turn (data from
  earlier turns is offered only after a fresh read). Reusing stored datasets for presentation-only follow-ups is not
  in this milestone, because it would need the server to revalidate old datasets as current.

## 4. Shared contracts (coordination)

| File | Change | For the analytics session |
|---|---|---|
| `presentation/protocol.ts` `Dataset`, `Provenance` | **unchanged** | none |
| `presentation/protocol.ts` `Component`, `Surface` | optional `collapsed`, `sort`, `filter`, `adjust`; `queries` | none |
| `business-assistant/readers.ts` | `ReaderTurn.queries`; `runReader` passes its checked args to `collectDatasets` | none: the analytics reader is unchanged |
| `business-assistant/reader-datasets.ts` | records the query of analytics datasets | none |
| `analytics/catalog.ts` | read only (PERIODS, COMPARES, MAX_DAYS, MAX_LIMIT) | changes are re-checked by the analytics contract, so the semantics stay the analytics session's |

## 5. Switches
- **Off unless `ASSISTANT_INTERACTIONS=on`:** no descriptor is signed, no controls guidance is given, and the route
  answers 404.
- **When on:** also requires `assistant_surfaces` (and the analytics switch, through the reader).
- **Local controls:** they need no server; they appear only where the model chose them.

## 6. Validation
- **New tests:**
  - signature binding;
  - applying changes;
  - the route: valid read, cross-tenant, edited and moved queries, no session, removed membership, other origin,
    switches off, out-of-catalog changes, contract refusal, module-off status;
  - stale-answer gate;
  - composition: queries kept only for adjusted datasets, adjust dropped without a query, validator refusals,
    forged queries ignored;
  - renderer: collapsed section, sort/filter with note, controls only with a query, stored text without
    descriptors, older surfaces unchanged;
  - planner path, on and off.
- **Lab:** `/lab/presentation`, cases I1–I8, through the production renderer with a labelled synthetic adapter.

## 7. Limitations
- **Not yet supported:** changing the grouping (it changes the dataset's shape); a custom date range; and selecting
  a chart series (the shared chart's legend is not interactive).
- **The period selector** offers fixed choices.
- **Not done:** a real-model evaluation of control choice, and a production check.
