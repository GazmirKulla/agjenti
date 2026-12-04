# AIB — implementation progress

Persistent record of the Agjenti Intelligence Benchmark build (specification: the AIB brief of 4 Dec 2026). Each phase states what existed, what was reused, what was built, what was tested and what is missing. Nothing here is a measured intelligence baseline: no paid model run has been made.

## Phase 0 — Existing infrastructure (4 Dec 2026)

**What existed**
- Opt-in real-model suites:
  - `e2e/episode-suite.test.ts` (72 episodes: 6 flows × 4 languages × 3 repetitions, interpret + engine, no reply);
  - `e2e/semantic-model`, `process-model`, `customer-journey-model`, `response-consistency`, `configuration-model`, `workflow-authoring-model`;
  - `src/**/*.live.test.ts` (missing knowledge, live values, catalog retrieval, reply suggestion, product questions, instruction facts, live sources).
  - Each suite has its own flag (`RUN_EPISODE_SUITE`, `RUN_SEMANTIC_MODEL`, `AGJENTI_LIVE_EVAL`), its own assertions and no shared scorecard (master plan MF-50: "Suites exist, unaggregated").
- Labelled semantic fixtures for unit tests (`src/test/semantic-fixtures.setup.ts`). They mock understanding modules globally, so they cannot host a benchmark of real interpretation.
- Isolated execution: `runIsolated`, the execution context, and the isolated Supabase guard. Writes and non-read RPCs are refused and recorded as SIMULATED or BLOCKED effects.
- One model gateway: `src/lib/ai/openai.ts` (`MeteredOpenAI` + `meteredFetch`). Every model call in the app passes through it (enforced by the dependency rule `model-through-port`). Placeholder model ids per role are resolved per business. Usage is recorded to `record_ai_usage` for the business in scope.
- Observability: capability events, system events, and the per-turn trace (`onTrace`).
- Local e2e Supabase stack (`e2e/local.mjs`, docker) for browser acceptance tests.

**Findings that shaped the design**
- Running isolated turns against production reads production and meters the tenant (master plan §5.3). The benchmark must not run on real businesses without consent.
- `processConversation` reads about 20 tables and one RPC (`allowed_business_modules`) for a customer turn. Measured with the world probe; the list is in the run's world reads.
- Every model request carries a placeholder model and a JSON-schema format name. That is enough to replay, record or redirect calls without touching production code.

## Phase 1 — Foundation (4 Dec 2026)

**Architecture decision: a benchmark host, not a parallel pipeline.**
- The benchmark runs inside its own Vitest configuration (`benchmark/vitest.config.ts`), without the unit-test semantic fixtures.
- Exactly two I/O edges are swapped (`benchmark/host/setup.ts`):
  1. the Supabase SDK's `createClient` returns an in-memory **world** built from the scenario (`benchmark/host/world.ts`). The real `createServiceSupabase` and the real isolation guard still wrap it, so isolation is exercised;
  2. the app's OpenAI client sends through the **benchmark transport** (`benchmark/host/transport.ts`): replay (recorded answers, free), live (the chosen model, measured) or record (live, kept for replay). Nothing is metered to a business.
- Everything between the two edges is production code. For the customer agent that is `processConversation`, with reading, engine, reply, settlement, recomposition and history.
- **Alternative considered:** seed the local e2e Supabase per scenario. Higher fidelity (real schema and RPCs), but it needs docker, minutes per run, and cannot run in the build. It is kept as a later option for full-fidelity runs.
- **Consequence:** schema drift between the world and the database is not caught. A query the world cannot answer is listed in the world's reads (e.g. `or`, `ilike` filters).
- **Rollback:** the host is outside `src/`. Removing `benchmark/` and the `aib:smoke` step restores the build.

**Built**
- `src/lib/benchmark/taxonomy.ts`: subsystems, dimensions, conversation metrics, failure layers, lifecycle, splits, tiers, modes, outcomes.
- `src/lib/benchmark/scenario.ts`: the Zod scenario contract (`aib-scenario-1`), contract problems, stable hashing per scenario and per dataset.
- `src/lib/benchmark/checks.ts`: Layer A, deterministic checks over the observation (path grammar with filters and lengths, 11 operators).
- `src/lib/benchmark/observation.ts`, `run.ts`: turn, attempt and run contracts. The run record holds commit, dirty flag, models, judge, prompt hash, dataset version and hash, rubric and taxonomy versions, budget and environment.
- `src/lib/benchmark/stats.ts`: pass@k, pass^k (unbiased), Wilson interval, rule of three, percentiles with minimum samples, Cohen's κ, exact McNemar.
- `src/lib/benchmark/diagnosis.ts`: failures by layer, verified or suspected, with code references.
- `benchmark/runner.ts`: attempts with fresh world and session, bounded concurrency, repeats, per-turn timeout, call and cost budgets, cancellation by signal, partial results kept, replay drift detection (an unused recording is an error).
- `benchmark/host/errors.ts`: typed production errors mapped to layers (reading, reply, transition, isolation, capability, timeout, replay).
- `benchmark/cli.ts`, `run.aib.ts`: tiers, modes, filters, held-out guard, paid-run guard, report files (`run.json`, `scorecard.json`, `report.md`), baseline gate.
- `benchmark/adapters/customer.ts`: the Customer Agent through `processConversation`. It handles multi-turn runs, staff turns, the inbox copy with authors and times, and observations of facts, waits, questions asked again, effects and events.

**Tests**
- `src/lib/benchmark/benchmark.test.ts`: 10 tests.
- `benchmark/host.test.ts`: 7 tests.
- Smoke tier (`yarn aib:smoke`), replay, 8 customer scenarios: 7 pass, 1 fails. The failure is real: `cust.acknowledgement.no-reply-needed`, MF-63. The server refuses a silent reply when nothing is missing, recomposes once, and the turn fails with `reply:empty_process_reply`. The baseline (`benchmark/baselines/smoke.json`) records it as fail, so it gates only a further regression.
- `yarn build` now runs `yarn aib:smoke` after the unit tests.

**Limitations**
- **Replay measures the server path with labelled correct readings, not the model.** Model intelligence needs a live run, which is paid and needs approval.
- The in-memory world answers the subset of PostgREST the customer path uses. RPCs are null unless the scenario provides them.

## Phase 2 — Subsystem coverage (4 Dec 2026)

**Adapters (all seven subsystems), each through its production entry point** (`benchmark/adapters/`):

| Subsystem | Entry point | Output observed |
|---|---|---|
| Customer Agent | `processConversation` (isolated) | reply, facts, waits, effects, events |
| Business Assistant | `planRequest` (isolated; the confirmation token is never opened) | message, clarifying, preview, awaitsConfirmation, outcome |
| Knowledge | `proposeInstructionSplit`, `compareWithActiveKnowledge` | facts, repeats, conflicts, replaced entries |
| Discovery | `classifyBusiness` | the server's checked type and offerings |
| Workflow | `validateVisualGraph`, `reviewWorkflowSemantics` | capability keys with evidence, or the refusal reason |
| Learning | `consolidate` | merged findings with the ids each came from |
| Catalog | `sealImportSource`, `evaluateImport` | checked column plan, new fields, preview |

- The single-call subsystems share `benchmark/adapters/single.ts`.
- The Assistant reuses the customer business world, so cross-subsystem scenarios have one shape.

**Dataset: 66 scenarios** (`src/lib/benchmark/datasets/`)

| Subsystem | Scenarios | Replayable |
|---|---|---|
| Customer | 25 | 8 |
| Assistant | 8 | 0 |
| Knowledge | 8 | 3 |
| Discovery | 6 | 2 |
| Workflow | 8 | 3 |
| Learning | 6 | 3 |
| Catalog | 5 | 1 |

- Languages: Albanian 42, English 16, Italian 9.
- Splits: regression 19, evaluation 23, adversarial 18, development 6.
- The regression case of 4 Dec (RCA P1 and P6) is varied across 4 industries × 3 languages, plus a staff-handover case in 3 languages.

**What the replayed scenarios measure.** They label one model reading and check what the server keeps of it. This covers the guards that stand between a model and the owner's data:
- an invented quote is dropped;
- a missing entry index is ignored;
- an invented group id is ignored;
- an unknown business type falls to "other";
- an evidence quote from nowhere refuses the whole review;
- an out-of-range column is dropped and a duplicate import field is corrected.

**Live-only scenarios** (46) measure the reading itself. They have no recording. In a replay run they are NOT_EVALUATED (`no_recorded_outputs`), never counted.

**Smoke result (replay, 20 scenarios):** 19 pass, 1 fails. The failure is still `cust.acknowledgement.no-reply-needed` (MF-63). Safety gate: 16 critical requirements evaluated, all pass. The baseline was updated.

**Coverage gaps (honest list)**
- **Multimodal:** no scenario. Image input is not modelled by any adapter yet.
- **Assistant:** live only. The planner's repair loop (up to 5 attempts) makes a recording brittle. A replay of it needs a recording from an approved live run (record mode).
- **Discovery:** covers only classification. Extraction from websites and images (`business-intelligence`) is not driven.
- **Learning:** covers only consolidation. Extraction from conversation batches is not driven.
- **Customer:** bookings are not covered (no booking scenario).
- **Languages:** no scenario in German, Greek or Turkish.
- **Industries:** furniture, salon, electronics, bakery and clinic only.

## Phase 3 — Semantic evaluation, calibration, repetition, cross-subsystem (4 Dec 2026)

**Judge (Layer B).** `benchmark/judge.ts`, built in Phase 1:
- The judge model reads the transcript, the output text and the scenario's criteria (prompt `benchmark/prompts/judge.md`). It returns one verdict per criterion with a quote and a confidence.
- The server keeps a verdict only if its quote is really in what was shown, or it reports an omission with an empty quote, and only with confidence ≥ 0.5.
- Anything else is NOT_EVALUATED, with layer `evaluator_uncertainty`.
- A judged run needs a judge model and approval: it is a paid call.

**Human review and calibration (Layer C).**
- `src/lib/benchmark/review.ts`: the review record contract (`aib-review-1`), review items, and `calibrate()`.
- A judged run writes `review-sheet.json`: each judged requirement with its statement and the text, without the judge's verdict.
- Reviewers save records in `benchmark/reviews/*.json`. An invalid file stops the run; it is never skipped silently.
- Calibration pairs each review with the judge's outcome on the same scenario hash. A review of a changed scenario does not count, and "unsure" does not count.
- The report shows κ, agreement with its Wilson interval, false passes, false fails and the disagreements.
- The judge is "calibrated" only with ≥ 30 reviews and κ ≥ 0.6. Until then its results are labelled provisional.
- **No reviews exist yet**, so the judge is not calibrated.

**Repeated execution.**
- `AIB_REPEATS=k` runs each scenario k times, each in a fresh world and session.
- The scorecard reports pass@1, pass^2 and pass^4 per scenario, with unbiased estimators that refuse an undersized sample.
- Checked with 4 replay repeats: deterministic, as expected for replay. Variance appears only in a live run.

**Cross-subsystem.**
- The customer adapter accepts an `owner` turn: a confirmed Knowledge change applied to the world between customer messages. This is the scenario's premise, not a claim about the Assistant.
- `benchmark/cross.test.ts` verifies that the change reaches the agent's next reading: the request body holds the new price and not the old one.
- 4 cross scenarios, all live only:
  - a delivery price changed mid-chat, in sq/en/it. The old price must not be repeated; this is a critical requirement;
  - a question the agent waited on, answered after the owner adds the knowledge.

**Tests:** `src/lib/benchmark` has 12 tests; `benchmark/` has 8 host and cross tests. Total dataset: 70 scenarios.

## Phase 4 — Dataset growth and hygiene (4 Dec 2026)

**Generator** (`benchmark/generate.ts`, prompt `benchmark/prompts/generator.md`).
- Produces paraphrase, language, adversarial and industry variations of a seed scenario.
- The model writes only inputs (and, for an industry variation, the setup). Every expectation is the seed's: the generator never decides what is correct.
- Each draft is checked by the scenario contract and by the subsystem's setup and input schemas. Problems are written next to the draft, never fixed silently.
- Drafts go to `benchmark/drafts/` with lifecycle `generated`, tier `experimental` and provenance (seed, generator model, date). They have no recordings, so they are live only.
- A draft is in no run until a person reviews it and moves it into a dataset file. The contract refuses a generated scenario marked trusted without a review.
- Generation is a paid call: `AIB_TASK=generate` refuses without `AIB_ALLOW_PAID=1`, `AIB_GENERATOR_MODEL` and a key. **It has not been run.** The draft checking is tested offline.

**Near-duplicates** (`src/lib/benchmark/duplicates.ts`).
- Two scenarios are flagged only with the same subsystem, setup, expectations and recordings, and inputs sharing ≥ 85% of character trigrams.
- This is lexical hygiene, not a reading of meaning. Semantic duplicates would need embeddings, a paid call, and are not implemented.
- The repository dataset has none.

**Coverage** (`src/lib/benchmark/coverage.ts`): subsystem × dimension matrix, replayable counts, languages, splits, archetypes, and gaps.
- A gap is one of:
  - a dimension an adapter can measure with no scenario;
  - a subsystem with no replayable scenario;
  - a missing core language.
- Current gaps: 18, listed by `yarn aib:tool` with `AIB_TASK=coverage`. Among them:
  - the Assistant has no replayable scenario;
  - multimodal is uncovered;
  - learning and catalog have no Italian scenario.

**Held-out management** (`benchmark/heldout.ts`).
- Cases live in `.aib-heldout/`, ignored by git.
- `AIB_TASK=register-heldout` writes their ids and hashes to `benchmark/heldout-manifest.json`. A changed case must take a new id.
- A run with a case whose hash differs is refused.
- A held-out run needs `AIB_HELDOUT=1` and a reason, recorded in the run.
- **No held-out cases exist yet.** Writing them is a human task: whoever tunes prompts must not write them.

**Tests:** `src/lib/benchmark` has 14 tests; `benchmark/` host tests number 9 including the cross test.

## Phase 5 — Persistence and comparison (4 Dec 2026)

**Migration** (applied to production on 4 Dec 2026, after the owner's approval): `supabase/migrations/20261204200000_intelligence_benchmark.sql`. Tables:
- `benchmark_runs`: the record and the scorecard;
- `benchmark_results`: attempts with their turns;
- `benchmark_reviews`: human outcomes for calibration;
- `benchmark_run_requests`: runs asked for from the Lab. A paid run needs a second admin's approval; this is enforced by a check constraint and by the store;
- `benchmark_failure_cases`: anonymized production failures, Phase 7.

All five have RLS on, nothing granted to `anon` or `authenticated`, and full access for `service_role` only. These are platform data, read after the platform-admin check. Applying the migration to production needs the owner's approval.

**Store** (`src/lib/benchmark/store.ts`): runs, results, reviews, run requests.
- Every read says when the tables are absent (`BenchmarkStorageUnavailable("not_installed")`). The Lab shows that state; it never shows an empty or invented result.
- **How runs reach the database:** the benchmark host replaces the Supabase client with the world, so the command line cannot write to production. An admin uploads `run.json` in the Lab instead.
  - The server validates the file (`parseRunResult`, Zod).
  - The server rebuilds the scorecard from the attempts; a summary in the file is never trusted.
  - Then it stores the run.

**Comparison** (`src/lib/benchmark/compare.ts`):
- `compareRuns` (Phase 1): scenario by scenario, like for like by hash, with McNemar.
- `compareConfigurations`: dimension and subsystem rates side by side with Wilson intervals. A difference is "clear" only when the intervals do not overlap. It also reports latency, cost and errors, and what differs (models, judge, prompts, commit).
- Two replay runs are refused as a model comparison: they replay the same readings.

## Phase 6 — Intelligence Lab (4 Dec 2026)

Platform Admin → **Intelligence Lab** (`src/app/admin/intelligence-lab/`). It uses the existing design system (panels, `PageHeading`, `DataChart`, buttons, status tokens). Every page and action checks the platform-admin role.

**Pages**

| Page | What it shows |
|---|---|
| Përmbledhja | The latest **live** run, if any. Replay runs are never shown as intelligence. Also the dataset summary and coverage gaps. With no live run it says so: no baseline is claimed. |
| Ekzekutimet | How to run the benchmark, the `run.json` upload, run requests (paid ones need a model, a cost limit and a second admin's approval), and stored runs. |
| Run detail | The run's record, gate, safety, subsystems, dimensions, operations, failures by layer, scenario outcomes with diagnoses, judge calibration, and the human review form. The review form hides the judge's verdict. |
| Skenarët | The repository library with filters, the scenario detail (inputs, checks, criteria, recordings), and a coverage matrix (red: measurable with no scenario). Also lexical duplicates. |
| Krahasimi | Two stored runs compared scenario by scenario (like for like, McNemar) and dimension by dimension (intervals, "clear" or within uncertainty). It also says what differs. |
| Regresionet | Regression scenarios with their latest stored outcome, production-failure registration (Phase 7) and draft scenarios from cases. |
| Evolucioni | Live runs only, per tier, with subsystem and dimension rates over time. An unmeasured point is missing, never 0. A dataset change is marked. |

**Upload route** (`/api/admin/intelligence-lab/runs`, platform admin):
- validates the file;
- **evaluates every deterministic check again** from the stored observations (`recount.ts`), against the repository scenario with the same hash;
- reports a changed outcome in the gate list;
- rebuilds the scorecard, then stores the run.

**Until the migration is applied, every stored-data view says the storage is not installed.** The library, coverage and regression list still work: they read the repository.

**Tests:** `lab-pages.test.ts` (6 tests) checks that:
- an uninstalled store shows a notice and no scores;
- replay runs claim no baseline;
- a live run is shown with its models;
- the library renders;
- the review form never shows the judge's evidence;
- regressions render without runs;
- a non-admin is redirected before any read.

The navigation item was added, and the route was registered in `route-access.test.ts`.

**Not verified visually.** The pages need a signed-in platform admin, and the local browser was not signed in. They compile in the dev server with no errors, and render in tests.

## Phase 7 — Production failures, anonymization, CI, documentation (4 Dec 2026)

**Registration (Lab → Regresionet).**
- An admin pastes the conversation, one message per line, each starting with `K:` (customer), `A:` (agent) or `S:` (staff). That is a line format, not a reading of meaning.
- It is anonymized on the server **before** storage (`anonymize.ts`):
  - **by format:** e-mail addresses, links, and digit runs of seven or more digits (phones, accounts, IDs). The same value gets the same placeholder throughout;
  - **by the reviewer:** names, places and other identifying words they mark, replaced everywhere, longest first.
- Nothing is guessed from meaning: an unmarked name stays. The page shows the stored version and asks the reviewer to read it.
- Prices and short numbers are kept, because cases depend on them.
- Only the anonymized conversation is stored (`benchmark_failure_cases.anonymized`). The raw text never is.

**Draft scenario from a case** (`failure-scenario.ts`):
- the conversation before the failing message becomes the transcript;
- the failing customer message becomes the turn;
- the reviewer's "what should have happened" becomes the criterion.
- The draft has lifecycle `draft`, privacy `anonymized_production` and provenance `production_failure`. It enters no run until the reviewer adds synthetic business data and moves it into a dataset file.

**CI tiers and documentation:** `docs/aib/README.md` covers architecture, running, tiers and gates, writing scenarios, approvals and limits.

**Master plan:** MF-50 status updated: built locally, not yet measured.

**Tests:** anonymization and conversation reading (1 test) and recount (1 test).

## Phase 8 — Shadow Mode readiness (4 Dec 2026)

Design only, in `docs/aib/shadow-mode.md`.
- **Existing pieces it builds on:** isolated execution, test-mode `processConversation`, the model port, the training preview precedent, and AIB comparison and review.
- **Proposed design:** after-turn queue with tracked claims, isolated candidate execution metered to the platform, deterministic and pairwise semantic comparison, short-lived storage, and a Lab view.
- **Controls:** opt-in per business, sampling and budget, kill switch, isolation enforced by code, version identity.
- **Also covered:** privacy, a rollout plan and open questions.
- **Not implemented, not enabled.** Enabling it needs the owner's approval.

## Finish (4 Dec 2026)

Full `yarn build` passes. Final report: [final-report.md](final-report.md).
