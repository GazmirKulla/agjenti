# Shadow Mode — readiness design (not enabled)

**Status:**
- Design only, written 4 Dec 2026 with the AIB (Phase 8). Nothing here is implemented or enabled.
- Enabling Shadow Mode is a production intelligence change, and it reads real conversations. It needs the owner's explicit approval, and the opt-in of every business it runs for.

## What it is for

The benchmark measures fixed scenarios. Shadow Mode measures a **candidate** (another model, prompt version or configuration) on real traffic, **without the customer ever seeing it**:
- the live agent answers as usual;
- the candidate reads the same turn in isolation;
- the two are compared.

It answers a question the benchmark cannot: does the candidate behave better on the conversations businesses actually have?

## What already exists and makes it feasible

| Need | Existing piece |
|---|---|
| Run a turn without effects | `runIsolated` (`src/lib/orchestration/isolated-run.ts`): writes and non-read RPCs are refused and recorded as SIMULATED or BLOCKED effects; no message is sent. The Chat Lab and the knowledge proposal test (`testProposal`) already use it on real businesses. |
| Same production path | `processConversation` in `mode: "test"`, which is what the benchmark drives |
| Swap the model per role | placeholder models resolved per business (`modelFor`), a single model port (`MeteredOpenAI`) |
| A preview of another configuration | `trainingPreview` (knowledge with a proposal applied) is the existing precedent for "the same turn, another configuration" |
| Compare outputs | AIB checks over the observation (facts, waits, effects, refusals), the semantic judge with quoted evidence, calibration with human review |
| Observability | capability and system events, per-turn trace |

## Proposed design

1. **Trigger, after the live turn.**
   - When a live customer turn has been answered and saved, a shadow job is queued with a reference: the conversation, the turn, and the configuration versions used.
   - It is never inline: the live reply's latency and outcome cannot depend on the shadow.
   - The queue uses the existing claim pattern (`claim_*` RPC). Per AGENTS.md, each step records its outcome through `system-events.ts`, and the coverage test is extended.
2. **Candidate execution.**
   - A worker rebuilds the turn's input from the stored conversation (the inbox copy up to that message and the runtime state before it).
   - It runs `processConversation` in `runIsolated`, with the candidate configuration and the same business data read at that moment.
   - Model usage is metered to the **platform**, not the tenant. This needs a usage owner distinct from `record_ai_usage` for the business.
3. **Comparison.**
   - Deterministic: the same observation the benchmark uses (reply produced or not, facts, waits, effects, handoff).
   - Semantic: pairwise judgement of the two replies against the conversation, with quotes. It never sees which is the candidate.
   - Disagreements and judge uncertainty go to the Lab's human review.
4. **Storage.**
   - Only what the comparison needs: the observations, the verdicts and codes.
   - Reply texts are kept for a short retention (for review), then deleted.
   - No raw conversation is copied into benchmark tables. A case worth keeping goes through failure registration and anonymization (Phase 7).
5. **Lab.** A "Shadow" view per candidate, with these figures and a confidence interval for each:
   - agreement rate;
   - where the candidate was better or worse;
   - safety differences;
   - cost and latency differences.

## Controls

- **Opt-in per business.** It is off by default, recorded with who enabled it and when, and revocable at once.
- **Sampling and budget.** A sampled share of turns (for example 5%), with a daily cost ceiling per candidate. When the ceiling is reached the job stops and records `budget_exhausted`.
- **Kill switch.** One platform setting stops all shadow jobs. It is checked before each job.
- **Isolation is enforced by code, not trusted to configuration.** A shadow job runs only inside `runIsolated`. A test proves it can neither send a message nor write; the guard already refuses writes.
- **Version identity.** Every comparison records both configurations (model, prompt hash, commit), so results are comparable only like for like.

## Privacy

- Real customer messages are read by a second model call. Under the businesses' terms this needs:
  - the business's consent (the opt-in);
  - a provider that does not retain data (the platform already sends `store: false`).
- Stored texts are short-lived and visible only to platform admins. Exports go through anonymization.

## Rollout, each step on approval

1. Owner approval of this design.
2. Migration: the shadow queue, comparisons, retention and the opt-in flag. Applied on approval.
3. One internal or test business, sampling 100%, for a week. Check that isolation holds, then cost, latency and comparison quality.
4. A few opted-in businesses at a low sample. Calibrate the pairwise judge against human review.
5. Use the results for model and prompt decisions, together with the benchmark, never instead of it.

## Open questions for the owner

- Which businesses and which share of turns; what daily budget.
- Whether shadow replies may be kept for review and for how long.
- Whether candidate configurations include prompt changes (needs prompt versioning per run) or only models.
