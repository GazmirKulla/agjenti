# 2026-12-07 — live evaluation of 2A paired cases and the customer order-status reply

Kept as it was produced. Nothing here is recounted or edited; a later evaluation goes in its own folder.

## What was run

| Arm | Code | Dataset | What it measured |
|---|---|---|---|
| 2A baseline | 63f05b65 (pre-P0), with `harness/baseline-arm-dataset.ts.txt` | the 10 paired cases in the pre-P0 input shape (old status labels, no `item.order`, no order refs) | `runs/baseline/` |
| 2A P0 | 8e9e3c98 (P0, before the stabilization) | `aib-dataset-2026.12.07.2`, `attention.understand.state.*` | `runs/p0/` |
| Customer probe, old | 63f05b65 `ownOrders` + `composeProcessReply` | `harness/order-status.probe.aib.ts.txt`, `PROBE_ARM=old` | `customer-probe/customer-old.json` |
| Customer probe, new | 8e9e3c98 | same probe, `PROBE_ARM=new` | `customer-probe/customer-new.json` |

- Model `gpt-5.6-luna` for every role, 2 repeats, concurrency 1, no judge. Synthetic data only.
- Spend: 2A runs as in each `report.md`; probe $0.0033 (old) + $0.0031 (new); about $0.021 in total.
- `summary.txt` lists every attempt: outcome, action, basis, the checks that failed, tokens, latency, cost, reason and quote.

## What it found, and what the reports do not show

- 2A: wrong "nothing needed" for an open order went from 6 attempts to 0; claims of delivery without a fact went from 10/20 to 1/20.
- Both reports say "100%" or near it for what was checked, with `judge none`: the criteria that would catch a wrong
  reason were never judged. One P0 reading said the customer "had confirmed receipt" from words that only agreed to buy
  (`state.closed.delivered#2`); readings often quoted the address line. The checks passed them.
- Customer probe: the delivered case answered "delivered" and, in the same reply, "no tracking information to confirm
  it was shipped" (2/2). The probe called the reply composer directly; the order-status step itself did not run.

## Reproducing

The 2A arms (paid; needs approval):

```bash
# P0 arm, from a checkout of the code under test
AIB_TIER=subsystem AIB_SUBSYSTEMS=attention AIB_MODE=live AIB_ALLOW_PAID=1 AIB_IDS=<the 10 attention.understand.state.* ids> \
  AIB_REPEATS=2 AIB_CONCURRENCY=1 AIB_MAX_CALLS=24 AIB_MAX_USD=0.25 \
  AIB_MODEL_CUSTOMER=gpt-5.6-luna AIB_MODEL_ASSISTANT=gpt-5.6-luna AIB_MODEL_UTILITY=gpt-5.6-luna AIB_OUT=<dir> yarn -s aib
```

For the baseline arm, a detached worktree at 63f05b65 with
`harness/baseline-arm-dataset.ts.txt` copied to `src/lib/benchmark/datasets/attention-understand.ts`, then the same command.

The customer probe is superseded: `cust.order-status.*` (src/lib/benchmark/datasets/customer-order-status.ts) runs
the whole path, from the reading through the order-status step's read of synthetic orders to the reply. It is kept
here only to show how the 2026-12-07 numbers were produced: copy it to `benchmark/` as `order-status.probe.aib.ts`
and run with `PROBE_ARM`, `PROBE_MAX_USD`, `PROBE_REPEATS` and `PROBE_OUT`, or `PROBE_DRY=1` to run it without a model.
