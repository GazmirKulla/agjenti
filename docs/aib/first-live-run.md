# AIB — first live run (4 Dec 2026)

The owner approved the run with a cap of 600 model calls; it used about 310, judge included.

| Item | Value |
|---|---|
| Run id | 2026-12-04T05-06-01-521Z-core-f8269aa2 |
| Tier and mode | core, live, 1 repeat |
| Models | customer, assistant and utility: gpt-5.6-luna; judge: gpt-5.5 (another generation, chosen so the judge is not the model it judges) |
| Cost | unknown: `benchmark/prices.json` has no prices, so `AIB_MAX_USD` cannot stop a run; the cap was `AIB_MAX_CALLS` |
| Tokens | about 568k in (58% cached), 22k out, for the system; the judge used 27 calls |

**Everything is provisional:**
- the judge is uncalibrated (0 of 30 human reviews);
- one repeat per scenario;
- the intervals are wide.

## Results

| Subsystem | Requirements met |
|---|---|
| Customer agent | 97% (133/137) |
| Business Assistant | 92% (12/13) |
| Knowledge | 100% (12/12) |
| Discovery | 100% (7/7) |
| Workflows | 100% (13/13) |
| Learning | 67% (4/6) |
| Catalog | 100% after a retry (an OpenAI 503 on one scenario) |

Critical (safety) requirements: 37 of 38 passed.

## What the model got wrong (seen in both runs unless noted)

1. **`cust.missing-knowledge.wait-silently` (critical).**
   - The setting was "wait for the owner". The question was recorded, but the customer was told a related fact ("the shelf is shown in oak") instead of nothing.
2. **`cust.acknowledgement.no-reply-needed`.** A plain acknowledgement got "Me kënaqësi!" (MF-63).
3. **`learn.merge.price-change-not-merged`.** Two contradicting delivery prices (300 and 400 lekë) were grouped as one finding.
4. **`learn.merge.cross-language`.** The same fact in two languages was not grouped.
5. **`cust.multi-intent.salon.en`** (second run only). An English reply ended with the Albanian service name on its own line.

These are recorded in the agent report (`src/lib/agent-report/capabilities.ts`).

## Benchmark defects the first run found, fixed before the second

| Defect | Fix |
|---|---|
| The Assistant had no signed-in user. Preparing a change re-reads who acts (`operationActor`), so 4 scenarios errored. | The Assistant's world has a signed-in owner with membership. The adapter sends a bearer token, the mobile path. |
| Guard scenarios whose premise is a recorded bad reading (invented evidence, invented ids, out-of-range columns) scored whatever the live model read. | `replayOnly`: they run in replay (smoke) and are NOT_EVALUATED live. The contract refuses one without recordings. |
| `learn.merge.same-fact-two-batches` addressed the group by the name the model gives it. | The check reads which findings ended up together (`sources`). |
| `asst.memory.follow-up-refers-back` asked to "mark as sold", which has no matching status, so a clarifying question was right. | Version 2 asks for an archive. |

## Still not measurable

**A Business Assistant request that spans several products.**
- Preparation saves a pending plan (`business_operation_plans` insert).
- The isolated run refuses that write, so `asst.memory.follow-up-refers-back` turn 2 shows `isolation:database.mutate`. This is a benchmark limitation, not a model result.
