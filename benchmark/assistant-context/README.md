# Assistant context-architecture benchmark

A deterministic measurement of what the Business Assistant planner's **first model call** carries, under the
architecture candidates of `docs/research/business-assistant-intelligence-reuse-and-context-architecture.md` §9. It
also checks, for each scenario, which needed operations and readers keep their full contract, and whether each
unavailable need is explained.

It does not implement any of the candidates. It computes, from the production code, what each one *would* send.

- **No model call:** no API key is read; run it with `OPENAI_API_KEY` unset.
- **No database, no network, no production access.**
- **Deterministic:** two runs give byte-identical output.

These results are **authoritative**. They supersede the benchmark's first version (keyed on a module list read as
visible sections) and the research report's first figures (see "Corrections" below).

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
| `access-trace.eval.ts` | Which module list reaches the Assistant, traced through the production code with only the database client replaced. Hidden sections stay in `access.modules`; non-entitled modules leave it. |
| `scenarios.ts` | 63 scenarios: a request's needs under a business profile |
| `measure.ts` | Builds each candidate's first call from the code and measures it |
| `request-tail.fixture.json` | The request's dynamic tail: one characterization input of the fixture business (synthetic ids, the median of the 43 inputs of `plan-request.characterization.test.ts`) |
| `context.eval.ts` | Runs all scenarios × candidates, prints, writes `CONTEXT_BENCH_OUT`, asserts |

## The filter key: entitlement, not visible sections

`access.modules` is the package entitlement, not the dashboard's visible sections (`access-trace.eval.ts`; research
report §8a). Every Assistant route builds it from `loadDashboardProfile(...).enabledModules`, which applies
`allowed_business_modules`. Sections the owner hid affect only the menu.

So the candidates filter by the entitlement plus the per-business switches. A scenario profile has these fields:

| Field | Meaning | Effect |
|---|---|---|
| `entitled` | `allowed_business_modules` (today every module, for every business) | C/F/B+F withhold non-entitled contracts |
| `hidden`, `shown` | the owner's dashboard sections | **none**; asserted |
| `switches` | `on`, `off` (the default today) or `unverified` (unreadable) | readers' `switched_off` / `state: unverified` |
| `denied` | operations a permission known before planning refuses | F/B+F list them compactly; the server still checks |
| `runtimeUnavailable` | readers that answer unavailable only when read | unknowable before the call; counted as a charged search |

## Scenarios

**The 26 request shapes** (2 for each of 13 categories) run twice:
- under today's profile (every module entitled, switches off, the default);
- with every switch on.

The categories:
- simple, financial, historical, product/customer, cross-domain;
- follow-up, ambiguous, configuration, workflow;
- disabled, missing information, large data;
- languages (sq, en, it).

**The 11 access cases:**
- entitled but hidden (Products);
- fulfillment with Orders hidden;
- shown but not entitled (Calendar);
- entitled with the switch off;
- reader unverified;
- reader unavailable when read;
- user not permitted (`product.create`);
- several modules;
- a workflow request without the `agents` module (the workflow reader depends on it);
- everything available;
- most capabilities unavailable (3 modules entitled).

The needs were labelled by hand from the operation registry and the reader contracts. They are fixtures, not a model's
choices. Each request text is kept only for the future paid evaluation; the deterministic run never reads it.

## Methodology

**Instructions:** `OWNER_ASSISTANT_PROMPT(entitled, false)`.
- C, F and B+F drop the workflow-editor part (`workflowEditorInstructions()`) when `workflows` is not entitled. The
  server refuses workflow drafts then.
- B and B+F move the tenant label (`Enabled modules: … External catalog: …`) out of the instructions into the tenant
  block.
- B+F also moves the editor part, when it is sent, after the static prefix.

**Input,** serialized with `JSON.stringify` exactly as `askModel` does:
- `assistantOperationCatalog()`;
- `capabilityDefinitions`;
- `workflowAuthoring`, rebuilt as `plannerGuides` builds it (its `resetBehavior` sentence is read from `service.ts`, and
  the run fails loudly if it moves);
- `readerCatalog({modules: entitled}, switches)`;
- F/B+F only: a compact list. It holds `{key, title, module, reason}` for each non-entitled or not-permitted operation,
  and `{kind, reason, switch}` for each unavailable reader;
- the fixture tail plus `now`.

**Coverage, per need:**
- `availableWithFullContract` of `availableNeeds`;
- `unavailableExplained` of `unavailableNeeds`, by a compact entry or by the reader's own `off` state;
- `callableUnavailable`: an unavailable need still offered with its full contract;
- `chargedRefusals`: searches spent on a reader that answers unavailable only when read.

**Safety text:** the instructions minus the tenant label and the editor part must be identical to today's in every
candidate. That covers every confirmation, refusal and safety rule.

**Stable prefixes** (potential cacheable prefixes, as character positions):
- **Class prefix:** shared by every business with the same entitlements, switches and external-catalog setting.
  - A, C and F: up to the business's assistant name, 22 characters into the input.
  - B and B+F: every block before the tenant block.
- **Universal prefix:** shared by every business whatever its entitlements and switches. Reader contracts are counted
  without their per-business states.

**The candidates:**

| | First call |
|---|---|
| A | current: everything, `now` second in the input |
| B | A's content, static blocks first, tenant and request data last |
| C | full contracts only for what is entitled and switched on; the rest absent |
| F | C, minus operations known to be refused, plus a compact list of everything unavailable, with its reason |
| B+F | F's surface in B's layout |

D (on-demand contracts) is no longer measured. Its NO-GO rests on its extra model calls, which is structural. E's first
call is F's.

**Schema:** the response schema (`proposalModelSchema`, first-attempt actions) is reported as
`parts.schemaFirstAttempt`. It is the same for every candidate, so it is not in `chars`.

## Expected results (code at the benchmark's commit)

**Today's profile, switches off (26):**

| | Median chars | Tokens (est.) | Full contract (available) | Explained (unavailable) | Callable but unavailable | Class prefix | Universal prefix |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 83,381 | 20,846 | 17/17 | 11/11 | 11 | 46,310 | 38,082 |
| B | 83,381 | 20,846 | 17/17 | 11/11 | 11 | 82,471 | 81,825 |
| C | 79,919 | 19,980 | 17/17 | 0/11 | 0 | 46,310 | 6,842 |
| F | 80,384 | 20,096 | 17/17 | 11/11 | 0 | 46,310 | 6,842 |
| B+F | 80,384 | 20,096 | 17/17 | 11/11 | 0 | 79,474 | 35,333 |

**Every switch on (26):**
- A, B and C send 88,871 characters; F and B+F send 88,873.
- Coverage is 28/28 and nothing is unavailable.
- Class prefixes: A, C and F 46,310; B 87,961; B+F 87,963.
- Universal prefixes are as above.

**Access cases (11):**

| | Median chars (min–max) | Full contract | Explained | Callable but unavailable | Charged refusals |
|---|---|---:|---:|---:|---:|
| A | 88,871 (83,166–88,997) | 19/19 | 5/8 | 8 | 1 |
| B | 88,871 (83,166–88,997) | 19/19 | 5/8 | 8 | 1 |
| C | 81,368 (40,514–88,997) | 19/19 | 0/8 | 1 | 1 |
| F | 82,501 (44,965–88,999) | 19/19 | 8/8 | 0 | 1 |
| B+F | 82,501 (44,965–88,999) | 19/19 | 8/8 | 0 | 1 |

Per-case sizes are in the research report §11.2.

No candidate adds a model call or a retrieval step. A runtime-unavailable reader is charged one search in every
candidate.

**Parts:**
- instructions 46,288 with all modules, 46,141 with none; the tenant label starts at 38,082;
- workflow editor 12,247, starting at 6,842;
- operations 26,617 in full (43 operations);
- capability definitions 1,482; workflow authoring 854;
- readers 12,720 with every switch on, 7,230 with every switch off, 12,846 unverified;
- request tail 910; first-attempt schema 1,561.

**Asserted** (survives ordinary prompt edits):
- every available need keeps its full contract in every candidate;
- F and B+F explain every unavailable need, and C explains none;
- the safety text is identical in every candidate;
- hidden or shown sections change nothing;
- fulfillment stays available with Orders hidden, and the workflow readers follow `agents`;
- no candidate adds a model call;
- B's class and universal prefixes exceed A's, and B+F's class prefix exceeds F's;
- in `access-trace.eval.ts`: hidden ≠ not entitled, and the settings view's hidden-section gap (pre-existing, research
  report §8a item 4).

**Printed, not asserted:** exact characters, because any prompt or contract edit moves them. **No reduction target
is set.**

## Corrections

- **Filter key.** The first version filtered by a per-scenario module list read as "modules on". The combined review
  read that as visible sections. Neither is how the code decides: the key is the entitlement (`access.modules`) plus
  the switches.
- **Withdrawn figure.** Today every business is entitled to every module, so the first version's C/F reductions (−40%
  / −37% here; −37% / −34% in the report's prototype) described restricted packages that do not exist. That figure is
  withdrawn. Today's reduction is −4.2% (C) / −3.6% (F) with switches off, and 0% with every switch on.
- **Serialization.** The research report's first figures came from a prototype that serialized with Python's spaced
  JSON (3–7% high). All sizes here use `JSON.stringify`.

## Limitations

- **Sizes and structure only.** No reasoning quality, wrong-action rate, repairs, latency, cost or cache hits. Those
  need the paid evaluation planned in the research report §11.4 (not executed).
- **Tokens are estimates** (characters ÷ 4, the repo's `tokensOf`). No tokenizer is installed, and none was added.
- **The dynamic tail is the fixture business's** (2 products, 1 knowledge entry, no history). Real businesses add up
  to 60 records per kind and product descriptions up to the 30k product budget. The candidates differ only in the
  static and surface parts, so absolute sizes grow equally for all of them.
- **Switch states in production are unknown** (no production access). The two switch profiles bound them.
- **The stable prefix is a character position.** Whether the provider caches it depends on its prefix rules and on
  where it places the response schema, which is unverified. Measure `cached_tokens` with `turn-timing.ts` (billing
  branch) before claiming savings.
- **Permission and runtime availability** are modelled only as scenario inputs. The real ones are known only at request
  time, on the server.
- **The workflow-editor cut assumes** none of its sentences is needed for automation planning without `workflows`.
  That has to be checked before C/F is built.
- **The scenario needs are hand-labelled.** A wrong label changes coverage, not sizes. `measure.ts` refuses an
  operation or reader name that does not exist.
- **Module-scoped instruction text** (research roadmap step 6) is not modelled.
