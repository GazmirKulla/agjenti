# Agent Core P1: live evaluation (ready, not run)

Verifies the branch `feat/agent-core-model-facing` with the real model before it is merged into `main`.
Deterministic tests prove the server's behaviour; only this run measures the model.

**Run (paid, needs approval):**
```
AGJENTI_LIVE_EVAL=1 EVAL_BUDGET_USD=0.6 EVAL_LEDGER=docs/aib/evaluations/2026-12-12-barriera-orders/runs/p1-ledger.json \
  npx vitest run -c docs/aib/evaluations/2026-12-12-barriera-orders/harness/vitest.config.ts \
  docs/aib/evaluations/2026-12-12-barriera-orders/harness/p1.live.test.ts
```
`EVAL_ONLY=B4-1,B4-3` runs a subset. Results: `runs/p1/<case>.json` (every turn with reading, reply before/after the
server's checks, events, cost) and `runs/p1/summary.json` (metrics and acceptance).

**Dataset** (`p1-dataset.ts`): 17 scripted cases, 3 languages (sq, en, it), human gold labels:
B1 several requests in one message (6), B2 stock for a quantity (2), B4 conditional agreement vs question next to an
agreement (6), B5 change after the order (3). Estimated cost ≈ $0.3 (≈ 40 turns; ledger of the 50 realistic: $1.16).

**Acceptance** (`p1-score.ts`, 06 §2): gold_ask_recall ≥ 0.9 · gold_ask_coverage ≥ 0.9 · condition_respected = 1 ·
unsupported_claim_rate = 0 · stock_correct = 1 (and the count never in the reply). Then the 50 realistic conversations
with traces (`realistic.live.test.ts`, ≈ $1.2–1.5) compared with the baseline run (06 §4), before merging.

**Not covered here:** other business types (B7), pass^k variance (run k=3 with `EVAL_ONLY` on the critical cases),
the owner answering (P2-7).
