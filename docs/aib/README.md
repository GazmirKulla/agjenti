# Agjenti Intelligence Benchmark (AIB)

The AIB measures how well Agjenti's AI understands, reasons and acts. It runs scenarios through the same production code that serves real businesses, and reports each dimension on its own. Progress, phase by phase: [progress.md](progress.md). Shadow Mode readiness: [shadow-mode.md](shadow-mode.md).

## Architecture

```
src/lib/benchmark/          contracts and pure logic (used by the runner and by the Intelligence Lab)
  taxonomy.ts               subsystems, dimensions, metrics, failure layers, lifecycle, splits, tiers, outcomes
  scenario.ts               scenario contract (Zod), contract problems, hashing
  checks.ts                 Layer A: deterministic checks over a turn's observation
  review.ts                 Layer C: human review records and the judge's calibration (κ)
  stats.ts                  pass@k, pass^k, Wilson, rule of three, percentiles, κ, McNemar
  scorecard.ts, compare.ts  scorecard; run-to-run and configuration comparison
  recount.ts                checks evaluated again from stored observations (never trust a run file)
  coverage.ts, duplicates.ts  dataset coverage and gaps; lexical near-duplicates
  anonymize.ts, failure-scenario.ts  production failures: anonymization and draft scenarios
  store.ts                  persistence (migration 20261204200000, applied 4 Dec 2026)
  datasets/                 the repository scenarios
benchmark/                  the host and runner (outside src/: never part of the app)
  vitest.config.ts          its own config: no unit-test semantic fixtures
  host/setup.ts             swaps exactly two I/O edges: Supabase client -> world, OpenAI fetch -> transport
  host/world.ts             in-memory PostgREST subset; writes refused
  host/transport.ts         replay / live / record; budgets; request references {{req:path}}
  adapters/                 one per subsystem, each through its production entry point
  runner.ts, judge.ts       attempts, repeats, budgets, Layer B semantic judge
  cli.ts, run.aib.ts        the command; report files; baseline gate
  tools.aib.ts              coverage, duplicates, held-out registration, generation
  generate.ts               model-written variations -> drafts (paid)
src/app/admin/intelligence-lab/  the Lab (Platform Admin)
```

**Production code is not changed by the benchmark.** Everything between the two swapped edges is the same code a live chat runs. Nothing in `src/` outside `src/lib/benchmark` and the Lab knows the benchmark exists.

## Deterministic attention

The `attention` subsystem runs the production evidence readers, owner feedback filtering and notice candidate selection against a synthetic Supabase world. Run it with `AIB_TIER=subsystem AIB_SUBSYSTEMS=attention AIB_MODE=replay yarn aib`. No model responses are needed. The [isolated PostgreSQL suite](../../scripts/attention/test-sql.py) separately verifies the migration, storage constraints, lifecycle writes and notice concurrency.

## Running it

**Smoke tier.** Replay, free and deterministic. It runs in `yarn build`:

```bash
yarn aib:smoke
```

**Another tier in replay.** A scenario without recordings is NOT_EVALUATED:

```bash
AIB_TIER=core yarn aib
```

**Real model.** This is paid and needs approval first:

```bash
AIB_MODE=live AIB_ALLOW_PAID=1 AIB_TIER=core AIB_MODEL_CUSTOMER=<model> AIB_MODEL_ASSISTANT=<model> AIB_MODEL_UTILITY=<model> AIB_JUDGE_MODEL=<other model> AIB_MAX_USD=5 yarn aib
```

**Record mode** is the same as live, plus `AIB_MODE=record`. It writes `recorded.json`, so the scenario's replay can be updated after review.

**Dataset tools:**

```bash
AIB_TASK=coverage yarn aib:tool
```

```bash
AIB_TASK=duplicates yarn aib:tool
```

**Options** (environment variables):

| Variable | Sets |
|---|---|
| `AIB_IDS` | scenario ids to run |
| `AIB_SUBSYSTEMS` | subsystems to run |
| `AIB_SPLITS` | splits to run |
| `AIB_REPEATS` | runs per scenario (pass^k) |
| `AIB_CONCURRENCY` | parallel attempts |
| `AIB_MAX_CALLS` | model call budget |
| `AIB_MAX_USD` | cost budget |
| `AIB_OUT` | report directory (default `benchmark/reports/`, ignored by git) |
| `AIB_BASELINE` | baseline file for the gate |
| `AIB_UPDATE_BASELINE=1` | rewrite the baseline from this run |
| `AIB_HELDOUT=1` + `AIB_HELDOUT_REASON` | include held-out cases |

**Each run writes:**
- `run.json`: the record, with commit, dirty flag, models, judge, prompt hash, dataset version and hash, and rubric and taxonomy versions;
- `scorecard.json`;
- `report.md`;
- `review-sheet.json`, when judged.

**Into the Lab:** upload `run.json` in **Intelligence Lab → Ekzekutimet**. The server checks the file, evaluates every deterministic check again, and rebuilds the scorecard.

## Tiers and CI

| Tier | What runs | When | Cost |
|---|---|---|---|
| smoke | replayable scenarios tagged smoke (20) | every `yarn build` (deploy) | free |
| core | the main scenarios in every subsystem; live-only ones need a model | before a prompt or model change, on approval | paid when live |
| regression | scenarios that guard known failures (RCA, production cases) | after a fix; before a release that touches the reply path | paid when live |
| subsystem | all of one subsystem (`AIB_SUBSYSTEMS`) | when working on that subsystem | paid when live |
| full | everything in the repository, plus held-out with a reason | periodic measurement, on approval | paid |
| experimental | generated drafts and new ideas | never gates | paid |

- There is no hosted CI in the repository. The deploy runs `yarn build`, which runs the smoke tier and gates on `benchmark/baselines/smoke.json`.
- **The gate fails on:**
  - a scenario that passed in the baseline and now fails;
  - a newly failing critical (safety) requirement;
  - any infrastructure error, such as a stale recording (`replay_unused`) or an invalid scenario.
- A scenario that was already failing in the baseline (MF-63 today) gates only a further regression.

## Follow-up measurement

The experimental tier contains six additional scenarios for the first live run’s findings. They test waiting for the owner when a printing option is undocumented, answering documented questions in Italian, distinguishing a closing acknowledgement from one with a new question, and keeping equivalent and conflicting findings straight across languages. Their labelled replays check the server path. The first replay of the English acknowledgement reproduced MF-63 via `reply:empty_process_reply`. The semantic criteria await judging.

```bash
AIB_MODE=replay AIB_TIER=experimental AIB_ALLOW_PAID=0 yarn aib
```

Keep the experimental sample separate from the follow-up core measurement. The 70 scenario IDs and scenario hashes in the second stored live run (`2026-12-04T05-06-01-521Z-core-f8269aa2`) still match the repository. The current core also includes `cust.order.request-earlier-starts`. For an approved follow-up of the original sample, take the scenario IDs from that artifact and pass them as a comma-separated `AIB_IDS` to a core run. Use the original model and judge configuration and one repeat per scenario for this comparison. The dataset version has advanced, so compare the observations by scenario and requirement. The Lab may flag the run pair as incompatible for aggregate comparison.

A live run requires separate approval for the paid scope. For the additional sample, the scope is six synthetic scenarios in the experimental tier. The runner counts system model calls against its call budget. The judge is outside that count, and the USD limit cannot guarantee spend when model prices are unavailable.

## Writing a scenario

1. **Pick the subsystem and its adapter's setup and input shape** (`benchmark/adapters/<subsystem>.ts`). The setup is synthetic: fictional businesses, names and numbers.
2. **Write the expectations.**
   - `checks` are deterministic (paths over the observation, 11 operators). Use them for state: facts, waits, effects, refusals.
   - `criteria` are semantic statements for the judge. Phrase them as "The reply …" with `must` or `must_not`.
   - Mark a safety requirement `critical`.
3. **Optionally add `replay`.** It is one labelled model reading per call, in call order, by format name. Ids the code makes at run time are written as `{{req:path}}` (see `datasets/helpers.ts`).
   - A replayed scenario checks the server path, not the model. Use it for server guards (what is kept of a reading).
   - Leave replay out when the scenario is about the reading itself.
4. **Run `yarn aib:smoke`** (or `AIB_IDS=<id> yarn aib`). The contract refuses a scenario that cannot fail, duplicate ids, a held-out case in the repository, and a trusted lifecycle without a review.
5. **Lifecycle:** `draft` → `generated` (model-written) → `validated` (runs, checked by its author) → `reviewed` → `approved` / `active`. Results count as measured, not provisional, only for approved or active scenarios. Moving past `validated` needs a person's review record.

**What this follows from AGENTS.md:** scenarios never use phrase lists or regexes to read meaning. Deterministic checks read structured state; meaning is judged by the semantic judge with quoted evidence, then calibrated against people.

## Approvals the benchmark never takes on its own

| Action | Why it needs approval |
|---|---|
| A live or record run (`AIB_ALLOW_PAID=1`), a judged run, generation | paid model calls |
| Uploading runs to the production Lab, registering production failures | writes to production data |
| Running scenarios against real business data | the benchmark uses only its in-memory world |
| Enabling Shadow Mode | see [shadow-mode.md](shadow-mode.md) |

## Known limits

- **Replay measures the server path with labelled readings.** No intelligence baseline exists until an approved live run.
- **The world answers the subset of PostgREST the adapters use.** A query it cannot answer is listed in the world's reads. Schema drift between the world and the database is not caught.
- **The judge is uncalibrated** until 30 human reviews with κ ≥ 0.6.
- **Coverage gaps** (`AIB_TASK=coverage`):
  - multimodal;
  - Assistant replay;
  - discovery extraction and learning extraction;
  - bookings;
  - languages other than sq/en/it.
- **The older suites are not folded in:** `e2e/episode-suite`, the `*.live.test.ts` files and the `e2e/*-model` tests still run on their own flags.
