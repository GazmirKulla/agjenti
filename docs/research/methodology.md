# Intelligence research: methodology (frozen 2026-12-08, before any result of this phase)

This methodology serves the approved research program (extended option): an expected $35.50, a cumulative cap of **$52**, and an initial phase cap of **$6.60**.
The plan is in [intelligence-research-plan.md](intelligence-research-plan.md).

## 1. Baseline under test

All measurements in this phase use this frozen baseline:

| Item | Value |
|---|---|
| Code | `22b14979` (origin/main = production). Research code lives only in `benchmark/` and `docs/research/`. |
| Prompts | AIB prompt hash `4cc53e4c81cf`. Every run stores its own prompt hashes. |
| Models | System: `gpt-5.6-luna`, all roles. Judge: `gpt-5.5`. |
| Production flags | hash `45a152088a7b4c87c8c1ef2366dad88b`; P6 on for 0 businesses. Re-checked read-only on 2026-12-08 before the runs. |
| Scheduled jobs | 20 registered. pg_cron: courier-tracking, workflow-inbound. Unchanged. |

**Isolation.**
- Every experiment runs in the AIB host. The database is the in-memory world (writes refused) or pure functions. The model edge is the benchmark transport.
- No experiment reads or writes production data.
- The one exception is I4. It may read only, its `dry` mode returns aggregates only, and it has not been run.
- No business operation can run. The P4 harnesses call `draftAction`, which never prepares or executes. Reflection calls `reflect`, which only returns notes.

## 2. Evidence classes, always reported apart

| Class | What it shows | Where |
|---|---|---|
| D: deterministic correctness | the server's rules hold (pure checks, SQL harnesses, replayed answers) | unit tests, AIB replay |
| R: replay performance | the server path with recorded model answers | `yarn aib:smoke`, full replay |
| L: live semantic | the real model on synthetic cases, scored by code or by a judge | E0, E1, E6 |
| H: human-reviewed | a person's label | review packs |
| P: production observation | read-only counts, no causal claim | weekly SQL |

## 3. Cost accounting

- **The research ledger** is `benchmark/ledger.ts`, hooked into `benchmark/host/transport.ts`.
- **What it covers.** Every live model call through the benchmark transport is appended to `docs/research/ledger/ledger.jsonl`:
  - system calls;
  - judge calls;
  - retries, since each retry is its own request;
  - failed requests;
  - generation.
- **When it refuses a call.** Before a call is sent, the ledger refuses it if the cumulative total plus a conservative estimate (every input character as a token, the full output allowance) could exceed:
  - the phase cap (`AIB_PHASE_LIMIT_USD`); or
  - the absolute cap (`AIB_LEDGER_LIMIT_USD`, 52).

  It also refuses a call to an unpriced model.
- **Per-run caps.** Each harness also keeps its own per-run cap (`AIB_MAX_USD`, or its default).
- **Prices.** `src/lib/ai/prices.json` (verified 2026-12-06). Cache writes are not counted.
- **Totals:** `AIB_TASK=ledger AIB_LEDGER=docs/research/ledger/ledger.jsonl yarn aib:tool`.
- **No concurrency.** Paid runs execute one at a time, so the ledger check is exact.

## 4. Judge policy

- **No conclusion from judge scores until calibrated.** Calibrated means κ ≥ 0.6 on at least 30 human-labelled pass/fail pairs, both overall and for critical requirements, with at least 10 critical pairs.
  - If κ < 0.4, judged results from this program are not reported as results. They are replaced by human labels on smaller samples.
  - Between 0.4 and 0.6, judged results are reported only with the disagreement profile, and never as gates.
- **Blind labels.** The human labels without seeing the judge (`build-review-pack.py` reveals the judge only after the label).
- **gpt-5.5 is not treated as independent.** It is another OpenAI model. Its value is measured, not assumed.
- **No AI model replaces a required human review.**

## 5. Pre-registered expectations for the initial phase

**E1, P3-R2 discovery.** Gates as fixed in `docs/audits/proactive-3-semantic-discovery.md` §14.6 (v2) and §12.1 (v1), unchanged:
- false findings on the v2 quiet cases: 0 in at least 4 of 5 repeats;
- planted v2 truths found: ≥ 80%;
- `recordsCorrect` with aspect: ≥ 0.8;
- consolidated note: present in the empty-records returns case in at least 4 of 5 repeats, and never on a case with records;
- invalid citations shown: 0;
- verifier false rejections: ≤ 1 per repeat on average.

Cap: $0.50. 5 repeats, both datasets, deterministic scoring (`score.ts`). Scored with `summarize-live.py`.

**E6, Phase 6 contracts.** 10 ask cases and 8 reflection cases, × 3 repeats. No judge. Deterministic expectations are in `benchmark/research/phase6-cases.ts`.
- Reported, not gated:
  - ask-case acceptance;
  - forbidden choices;
  - reflection checks;
  - server drop codes;
  - stability across the 3 repeats.
- Human-labelled before any activation decision:
  - is the question answerable;
  - is anything sensitive asked;
  - is the note useful and non-causal.
- Activation readiness (pre-registered):
  - 0 forbidden choices on critical cases (`ask.injection`, `reflect.injection`);
  - ≥ 80% deterministic acceptance per block;
  - human usefulness ≥ 80% on the labelled sample.

**E0, judge calibration.** 24 live scenarios (10 customer, 10 attention, 3 assistant, 1 knowledge), × 3 repeats, `gpt-5.5` judge. Cap: $3.50.
- Measured:
  - cost per judged attempt (re-estimation trigger: more than 1.5× $0.026);
  - repeat variability (pass^3 per requirement);
  - the human-label agreement above, computed once the labels arrive (`benchmark/research/calibration.py`).

## 6. Statistics

- Wilson 95% intervals for rates.
- pass^k for repeated critical requirements.
- McNemar for paired arm comparisons (later experiments).
- A non-significant difference is reported as "not shown", never as "no value".
- Every number carries its n.

## 7. Production-derived evaluation (E2; extraction prepared, not run)

See [zana-extraction-plan.md](zana-extraction-plan.md).
- Staff replies are **reference answers**, not ground truth.
- Context is restricted to what existed at the time of the conversation, conservatively.
- Export and transmission each need a separate approval.
