# Assistant context-architecture benchmark

A deterministic measurement of what the Business Assistant planner's **first model call** carries, under the
architecture candidates of `docs/research/business-assistant-intelligence-reuse-and-context-architecture.md` §9. Also:
whether each scenario's needed operations and readers are present, and whether they stay discoverable.

It does not implement any of the candidates. It computes, from the production code, what each one *would* send.

- **No model call:** no API key is read; run it with `OPENAI_API_KEY` unset.
- **No database, no network, no production access.**
- **Deterministic:** two runs give identical rows.

## Command

```sh
npx vitest run --config benchmark/assistant-context/vitest.config.ts
# every row as JSON as well:
CONTEXT_BENCH_OUT=/path/to/context.json npx vitest run --config benchmark/assistant-context/vitest.config.ts
```

The run prints the summary as JSON and asserts the structural results (below). It is not part of `npm test`: the main
config only includes `src/**/*.test.ts`.

## Files

| File | What |
|---|---|
| `scenarios.ts` | 26 design scenarios, 2 for each of 13 categories: modules on, switches on/off, the operations and readers each needs |
| `measure.ts` | Builds each candidate's first call from the code and measures it |
| `request-tail.fixture.json` | The request's dynamic tail: one characterization input of the fixture business (synthetic ids, the median of the 43 inputs of `plan-request.characterization.test.ts`) |
| `context.eval.ts` | Runs all scenarios × candidates, prints, writes `CONTEXT_BENCH_OUT`, asserts |

## Scenarios

The 13 categories, 2 scenarios each (full list in `scenarios.ts`):
- simple; financial; historical; product/customer; cross-domain;
- follow-up; ambiguous; configuration; workflow;
- disabled (the analytics switch off; the products module off while the owner asks for `product.edit`);
- missing information; large data;
- languages (sq, en, it).

The needs were labelled by hand from the operation registry and the reader contracts. They are fixtures, not a model's
choices. Each request text is kept only for the future paid evaluation; the deterministic run never reads it.

## Methodology

For each scenario and candidate the run measures four things.

- **Instructions:** `OWNER_ASSISTANT_PROMPT(modules, false)`. C and F drop the workflow-editor part
  (`workflowEditorInstructions()`) when the workflows module is off; the server refuses workflow drafts then.
- **Input**, serialized with `JSON.stringify` exactly as `askModel` does:
  - `assistantOperationCatalog()` (in full, filtered, or compact `{key, title, module}`);
  - `capabilityDefinitions`;
  - `workflowAuthoring`, rebuilt as `plannerGuides` builds it (its `resetBehavior` sentence is read from `service.ts`,
    and the run fails loudly if it moves);
  - `readerCatalog(modules, switches)` (in full, available only, or compact `{kind, off}`);
  - the fixture tail plus `now`.
- **Coverage:**
  - `fullOperations` / `fullReaders`: every needed operation or reader has its full contract in the first call.
  - `discoverable`: every need is at least listed (in full or compact).
  - `extraSteps` (D only): each needed contract that is available but not in the first call costs one more planner
    attempt, which is a model call.
- **Stable prefix:**
  - A: the instructions up to `Enabled modules:` (the first tenant text).
  - B: that, plus every static block moved before any tenant or request data. Reader contracts are counted without
    their per-business states.

The candidates:

| | First call |
|---|---|
| A | current: everything, `now` second in the input |
| B | A's content, static blocks first, tenant and request data last |
| C | full contracts only for modules and switches that are on; the rest absent |
| D | compact lists only; contracts on demand |
| F | C plus a compact list of what is unavailable, with its reason |

E (adaptive expansion) uses the existing repair loop and is not measured separately: its first call is F's.

The response schema (`proposalModelSchema`, first-attempt actions) is reported as `parts.schemaFirstAttempt`. It is the
same for every candidate, so it is not in `chars`.

## Expected results (code at the benchmark's commit)

| | Median chars (min–max) | Tokens (est.) | Full op contracts | Full reader contracts | Discoverable | Extra steps |
|---|---|---:|---:|---:|---:|---:|
| A | 89,091 (83,106–89,215) | 22,273 | 26/26 | 26/26 | 26/26 | 0 |
| B | 89,091 (same) | 22,273 | 26/26 | 26/26 | 26/26 | 0 |
| C | 53,165 (45,588–66,235) | 13,292 | 25/26 | 25/26 | **24/26** | 0 |
| D | 53,338 (53,220–53,379) | 13,335 | **18/26** | **11/26** | 26/26 | **23** |
| F | 56,529 (48,994–69,207) | 14,133 | 25/26 | 25/26 | 26/26 | 0 |

Other measured values:
- **Stable prefix:** A 38,082 characters; B 73,809 (≈83% of A's median first call).
- **Parts:**
  - instructions 46,288 with all modules, 46,141 with none;
  - workflow editor 12,247;
  - operations 26,617 in full, 3,436 compact (43 operations);
  - capability definitions 1,482; workflow authoring 854;
  - readers 12,720 with every switch on, 7,230 with every switch off;
  - request tail 910; first-attempt schema 1,561.

The 25/26 rows of C and F are the two disabled scenarios, where the full contract is correctly withheld. F keeps both
listed with their reason; C loses them.

**Asserted** (survives ordinary prompt edits):
- A and B have full coverage, 0 extra steps and equal size, and B's prefix is longer than A's plus the full operation
  library.
- C and F are at n−1 on full contracts; C's discoverability is n−2, F's is n.
- D's extra steps exceed n/2.
- F is under 75% of A's size, and C is smaller than F.

**Printed, not asserted:** exact characters, because any prompt or contract edit moves them.

### Difference from the research report's first figures

The research report (§7, §10, §11) was written from a scratchpad prototype of this benchmark. That prototype measured
`JSON` with Python's `json.dumps`, which adds a space after every `,` and `:`, unlike `JSON.stringify`. It also used
all modules when building the reader catalog. As a result:
- Its static input sizes ran about 3–7% high: operations 27,304 vs 26,617, readers 13,562 vs 12,720, capability
  definitions 1,529 vs 1,482.
- So did its medians: A 90,132 vs 89,091, C 56,509 vs 53,165, F 59,650 vs 56,529.
- B's stable-prefix share was put at ≈92% where this run gives ≈83%.

The coverage results and every decision in the report are unchanged. The reductions are a little larger here:
- C: −40%, against −37% in the report;
- F: −37%, against −34%.

**These numbers supersede the report's.** The workflow scenarios also now list the `agents` module, which the
`workflow` reader requires (`reader-contracts.ts:94`).

## Limitations

- **Sizes only.** No reasoning quality, wrong-action rate, repairs, latency or cost. Those need the paid evaluation
  planned in the research report §11.4 (not executed).
- **Tokens are estimates** (characters ÷ 4, the repo's `tokensOf`). No tokenizer is installed, and none was added.
- **The dynamic tail is the fixture business's** (2 products, 1 knowledge entry, no history). Real businesses add up
  to 60 records per kind and product descriptions up to the 30k product budget. A–F differ only in the static and
  surface parts, so the absolute sizes grow equally for all candidates.
- **The stable prefix is a character position.** Whether the provider caches it depends on its prefix rules and on
  where it places the response schema, which is unverified. Measure `cached_tokens` with `turn-timing.ts` (billing
  branch) before claiming savings.
- **The workflow-editor cut assumes** none of its sentences is needed for automation planning without the workflows
  module. That has to be checked before C/F is built.
- **The scenario needs are hand-labelled.** A wrong label changes coverage, not sizes. `measure.ts` refuses an
  operation or reader name that does not exist.
- **Module-scoped instruction text** (the research report's roadmap step 6) is not modelled: every candidate keeps the
  module-invariant main prompt.
