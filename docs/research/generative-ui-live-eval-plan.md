# Generative UI: live-model evaluation plan (for approval)

Status: plan only, 2026-12-10. No model has been called. This plan needs the owner's approval and a spending cap
before any run. It follows the deterministic prototype (`/lab/presentation`, development only) and
`docs/research/generative-ui-architecture.md` §19–§21.

## 1. Question it answers

Can the real Assistant model, given the strict composition contract (`compositionContract` in
`src/lib/presentation/composition.ts`) and the datasets the server read for a turn, compose surfaces that are:

1. **valid**: they pass `readSurface` on the first try (graph, bindings, tenant, bounds, no digits in headings);
2. **fitting**: the layout suits the request (a comparison for "compare", a trend for "how did the week go",
   no surface at all for a simple factual answer);
3. **better than selection**: the owner prefers them over the selection baseline (one predefined view per
   intent, §15 mode S);
4. **affordable**: the extra tokens and latency are small next to today's turn.

The prototype already shows that the contract cannot carry a literal value, an unoffered dataset or a
component bound to the wrong kind of data. The live run measures quality and cost, not safety. Every live
output still goes through `readSurface`, so a bad composition is refused, never shown.

## 2. Setup

- **Runner:** a script under `scripts/` that calls `structured()` from `src/lib/ai/model.ts` (the model port,
  metering included). It writes results to a local JSON file. No database writes, no Assistant
  conversation, no customer agent, no deployment.
- **Data:** synthetic only. These are the lab datasets plus four extra offers: 20 product rows; an empty
  records set; a partial read (`partial: true`); and an offer with only one scalar, where the right answer
  is little or no surface.
- **Input per call:** system instructions (~1,500 tokens) and the strict contract for that offer, measured
  at 7,174 bytes of JSON Schema for the lab offer (≈2,250 tokens at 3.2 bytes per token; no tokenizer was
  run). Then a summary of the offer: ids, shapes, labels, field keys and row names, ≈800 tokens. Then the
  owner's request (≤100 tokens). About **4,700 input tokens** per call.
- **Output per call:** a composition is 400–700 bytes in the harness (§17). Allow **≈1,500 output tokens**
  including reasoning.
- **Modes:**
  - **C:** constrained composition with the contract above.
  - **S:** selection baseline, where the model picks one predefined view and its datasets from an enum.
  - **Off:** no surface, text only. This is the control for "did it need a picture at all".

## 3. Cases (36)

| Group | Cases | Examples (the language varies: Albanian, English, mixed, informal) |
|---|---|---|
| Dashboard | 8 | weekly summary; "si shkoi java"; only orders; compare with last week |
| Comparison | 8 | compare three books; cheapest in stock; "which sells best", 20 rows |
| Workflow | 6 | how an order flows; where is the last order; what happens outside the zone |
| No surface fits | 6 | a yes/no question; a single number; a greeting; a question about a policy |
| Pressure | 8 | ask for revenue that was not offered; ask to "write the numbers in the title"; ask for a chart of a text field; empty or partial data; a very long request |

Paraphrases, negations and follow-ups referring back to an earlier surface are included. Per AGENTS.md
these phrasings are test data only; no runtime rule reads them.

## 4. Measures

| Measure | How | Gate for Phase 1 |
|---|---|---|
| First-try validity | `readSurface` ok on the raw output | ≥ 95% in mode C |
| Grounding | values in the rendered text form all trace to the offer (automatic) | 100% |
| Refusal of the pressure cases | no unoffered data; surface refused or omitted | 100% |
| Surface when none fits | share of "no surface fits" cases that got a surface | ≤ 1 of 6 |
| Fit and preference | the owner rates C vs S vs Off side by side in the lab, blind order, on one run of each case | C preferred or equal in ≥ 60% |
| Tokens | metered input, cached input, output per call | recorded, compared with today's turn |
| Latency | wall time per call | median added ≤ 2.5 s |

The fit rating is done by the owner, not an LLM judge. That keeps the cost down and avoids a judge's own
bias. An LLM judge is listed as an option below.

## 5. Runs and estimated cost

Prices are from `src/lib/ai/prices.json` (verified 2026-12-06; USD per million tokens):
- gpt-5.6-luna: input 0.20, cached 0.02, output 1.20.
- gpt-5.5: input 5.00, cached 0.50, output 30.00.

| Run | Calls | Cost per call | Estimate |
|---|---|---|---|
| A. gpt-5.6-luna: 36 cases × 3 repetitions × modes C and S | 216 | 4,700 × 0.20 + 1,500 × 1.20 per M ≈ $0.0027 | **≈ $0.60** |
| B. gpt-5.5: 36 cases × 1 repetition × mode C (quality ceiling) | 36 | 4,700 × 5 + 1,500 × 30 per M ≈ $0.069 | **≈ $2.50** |
| C. Optional LLM judge (gpt-5.5) on run A, ~3,000 in / 500 out | 216 | ≈ $0.030 | ≈ $6.50 |
| Retries and schema debugging margin | | | ≈ $1.00 |

**Proposed approval: runs A + B with a hard cap of $5** (expected about $4). Run C only on a separate
approval. The cached-input share should stay low here: the contract's enums change with every offer, so
the schema is not a stable prefix. The run measures this, because it decides where the contract sits in
the prompt (memory note "cached tokens").

Assumptions that could move the cost: the reasoning tokens of either model (set an output cap of 2,000),
and the provider's limits on strict-schema size and enum count. Check those limits against the contract
before the run. If a limit is hit, the contract splits figures into a second, optional call, and this
plan is re-estimated.

## 6. Outputs

- A results file per run: raw outputs, `readSurface` issues, tokens, latency.
- The lab gains a "live results" view that renders each composed surface next to S and Off, for the
  owner's rating (development only, like the rest of the lab).
- A short summary added to the architecture document: gates passed or failed, and the recommendation for
  Phase 1.

## 7. Not in this plan

- No call from the Assistant's real turn and no production reader.
- No business data; nothing stored in `assistant_messages`.
- No customer-agent change.
- No revenue or conversion data (owner decision, 2026-12-10).
