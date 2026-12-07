# 2026-12-07 — live re-evaluation after the P0 stabilization

Code dee90948 (local, not pushed). Model gpt-5.6-luna for every role, judge gpt-5.5, 2 repeats, concurrency 1,
synthetic data only, no retries. Kept as produced; the earlier evaluation is in `../2026-12-07-2a-live/`, unchanged.

| Run | Scenarios | Cap | Agent cost | Judge cost | Total |
|---|---|---|---|---|---|
| `runs/2a/` | the 10 `attention.understand.state.*` paired cases | $0.45 | $0.0089 | $0.4236 | $0.4325 |
| `runs/customer/` | the 4 `cust.order-status.*` cases (whole path: reading, status step, `ownOrders`, reply) | $0.40 | $0.0096 | $0.1586 | $0.1682 |
| | | | | | **$0.6007** |

## 2A
- Outcome checks: 20/20 (earlier evaluation: baseline 9/20, P0 20/20). Wrong "nothing needed" for an open order: 0.
- `quote-misattributed` (critical): 0/20 failures. No reading said the customer confirmed receipt (the P0 run had one).
- `quote-supports`: 3/20 failures, all "nothing needed" for a delivered or in-transit order quoting "Ok, atë po marr".
  The conversation has no customer line that shows the order's progress; the contract still requires a quote for that
  outcome, so the model quotes the closest line. The reading rests correctly on the order (basis `order:o1002`). One
  in-transit attempt with the same quote passed: the judge is not consistent here.
- `order-open` (critical): 2/2 failures in `upsell-declined.open`: the outcome is right (check the order), but the
  reason does not separate the declined extra offer from the order. Same finding as before.

## Customer order status
- The order-status step read the customer's own order through the production reader in 8/8 attempts, with the
  expected current state (agjenti / courier / business website, latest source winning).
- `no-contradiction` (critical): 0/8 failures. "Delivered" was told without doubting the shipping (earlier probe: 2/2 contradicted).
- No delivery claim for the forwarded-only order (2/2); no "still in transit" when the website's later status is delivered (2/2).
- `says-in-transit`: 2/2 failures. The reply said the order is on its way but gave neither the courier nor the tracking
  code EP123456. The earlier composer probe gave both (2/2). Cause not established (see below).
- `says-known`: 1/2 failures: the reply gave the label "E përcjellë" without saying what it means.
- Every reply also said the check "was simulated, no real action occurred". The receipt of an isolated read is
  `simulated`, and the reply prompt requires saying so (right for Chat Lab). The benchmark path therefore still differs
  from a live chat in this one respect, and it may be why the tracking code was dropped; not verified.
