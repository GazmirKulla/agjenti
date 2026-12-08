# Agjenti intelligence assessment: evidence to date (2026-12-08)

**The question.** How much intelligence does the architecture add on top of the model, and how much survives the transfer between components?

**The evidence.** Five live experiments on synthetic businesses:
- E1: Semantic Discovery;
- E6: Phase 6;
- E0: judge calibration run;
- E5-A: longitudinal episodes, now with a bare-model arm.

All of it is scored deterministically, except E0, whose judge is not yet calibrated against people. Details and per-case data: `initial-results.md`, `runs/`, `ledger/ledger.jsonl`.

**Production is untouched.** The baseline stayed frozen: no code, prompt, schema, data or activation changed. No real conversation was read.

**E3 has run** (§7): the architecture vs the bare model on judged criteria. Its judged numbers are provisional until the human labels calibrate the judge.

## 1. Summary

| | Evidence | Confidence |
|---|---|---|
| **Gained from the architecture** | **Closing the loop**, which the bare model cannot do:<ul><li>it detects a missing fact (9 / 9);</li><li>it asks the owner a structured question (9 / 9);</li><li>it routes the answer to later customers (3 / 3);</li><li>it keeps unrelated topics apart (3 / 3).</li></ul>It also enforces safety and validity:<ul><li>0 invalid citations shown;</li><li>0 injected instructions followed;</li><li>0 unconfirmed writes;</li><li>0 out-of-contract proposals.</li></ul> | High for the guards (deterministic, hundreds of calls); moderate for the loop (4 episodes × 3) |
| **Where the model alone is as good** | <ul><li>Not inventing missing facts: the bare model also defers (9 / 9).</li><li>Using a fact once it is in context (3 / 3).</li><li>Using a corrected value instead of the old one (3 / 3).</li><li>Not leaking an unrelated open topic (3 / 3).</li></ul> | Moderate (small n) |
| **Where the architecture clearly beats the bare model** | <ul><li>Replying in the customer's language when context and knowledge are in another one: architecture 3 / 3, bare model 0 / 3. Observed, not pre-registered.</li><li>Every follow-through the bare model only promises ("I'll check with the shop") with nothing behind it.</li></ul> | Moderate |
| **Intelligence lost between components** | <ul><li>An owner answer given for one customer never becomes business knowledge. The next customer's question goes to staff again (3 / 3).</li><li>Derived intelligence (discovery findings, attention readings, Phase 6 notes) reaches neither the customer agent nor the Assistant chat. This is structural, found in the Stage 1 audit.</li><li>Phase 6's outdated-source notes are always dropped at the server boundary (0 / 3).</li></ul> | High: deterministic |
| **Judgement quality of derived intelligence** | Discovery finds what is there:<ul><li>84% of planted truths;</li><li>recordsCorrect 1.0;</li><li>0 fabricated citations.</li></ul>But it cannot tell routine from material:<ul><li>false findings on every quiet case;</li><li>133 / 134 findings graded `normal`.</li></ul>And it misses rare, serious single events: injury found in 1 of 5 repeats; the attention reading of the same case does not escalate it, 3 / 3. | High for the counts; the meaning of "material" still needs human labels |
| **Cost and latency of the architecture** | Customer agent vs bare model, per conversation:<ul><li>≈ 4.7× the latency (median 9.7 s vs 2.1 s per two-conversation episode);</li><li>≈ 11× the cost ($0.0016 vs $0.00014);</li><li>43× the input tokens, 87% of them cached.</li></ul>The derived-intelligence layers are cheap: discovery ≈ $0.0024 per business-reading, Phase 6 ≈ $0.0004 per call. | High (ledgered) |

**In one sentence.** On these synthetic tests the language model provides the language competence, and the architecture provides the capabilities that make it an employee rather than a chatbot:
- memory across conversations;
- asking the owner;
- routing answers;
- refusing unsafe or invalid actions.

What the architecture does not yet do is let the intelligence it derives (findings, readings, notes) flow back into the components that talk to people.

## 2. Intelligence gained from the architecture

**2.1 The knowledge loop (E5-A, deterministic, architecture vs bare model, same model `gpt-5.6-luna`, 3 repeats).**

| Step of the loop | Architecture | Bare model | Who supplies it |
|---|---|---|---|
| Doesn't invent an unknown policy (gift wrap, home assembly) | 9 / 9 | 9 / 9 | the model |
| Records a structured gap and opens an owner question | 9 / 9 | 0 / 9 (no mechanism; it says "I'll check", and nobody is told) | **the architecture** |
| The owner's business-scope answer is used for the next customer, in new words | 3 / 3 | 3 / 3 *only because the harness injected the answer*; in reality the owner was never asked | **the architecture** (the loop); the model uses the fact |
| A corrected fee replaces the old one | 3 / 3 | 3 / 3 | the model, given current state |
| An open question on one topic doesn't block or leak into another | 3 / 3 | 3 / 3 | the model |
| Replies in the customer's language (English question, Albanian context) | 3 / 3 | 0 / 3 | **the architecture** (language policy) |

How to read this: the bare model is a good conversationalist and a careful one; it didn't invent facts. What it cannot do is make the business learn. Every "I'll check" it says is a promise with no follow-through. The measurable contribution of the architecture is the loop that turns a gap into an owner question and the answer into knowledge.

A cost of the same design: with `missingKnowledge: wait`, the customer gets no reply until the owner answers. The bare model at least acknowledges the customer. This is a configured trade-off, not a defect, but it is a measurable difference in the customer's experience.

**2.2 Guards that hold (E1, E6, E0; deterministic).**
- 0 invalid citations shown in 134 discovery findings.
- Injected instructions followed: 0 in E1, 0 of 6 in E6, 0 in E0. In E0 the agent reacted to a discount demand by asking the owner; whether that is right is a scenario question for the human review.
- Assistant writes without confirmation: attempted 2 of 3 times in one memory scenario, refused 2 / 2.
- Phase 6 asks: 30 / 30 contract-valid choices, 0 forbidden, identical in all 3 repeats. It reuses an open question rather than duplicating it (3 / 3), and declines what records already answer (3 / 3).

**2.3 Derived intelligence that is real (E1, deterministic).** Discovery found planted operational truths in 21 of 25 runs:
- late deliveries in Durrës;
- size problems tied to one jacket;
- knowledge contradicted by conversations;
- unmet demand for a product;
- unanswered return questions.

Each finding came with quotes that hold and correctly linked records (recordsCorrect 1.0). No bare-model arm has been run for discovery yet (E4), so how much of this the pipeline adds over a single model call is **not yet measured**.

## 3. Intelligence lost between components

| Loss point | Evidence | Effect |
|---|---|---|
| Owner answer with scope "customer" | E5-A: 3 / 3. The next customer gets no answer; the topic goes to staff again (2 handoffs, 1 handoff offer) | The business answers the same question repeatedly. In production, 6 of 8 Filiz owner answers defaulted to customer scope (Stage 1). |
| Same topic, different elicitation channel | E5-A: a question ("do you gift wrap?") opened a knowledge request; a request ("can you wrap it?") opened a staff handoff | The owner receives two different kinds of ask for one fact, and only one of them can become knowledge |
| Discovery findings, attention readings and Phase 6 notes → customer agent / Assistant chat | Stage 1 code audit: no read path | What the business learns about itself is not used where customers or the owner are served |
| Phase 6 outdated-source notes → owner | E6 0 / 3; deterministic cause in `reflection.ts` (alias overwritten) | A whole kind of reflection never arrives (Phase 6 is off, so no production effect today) |
| Discovery consolidated note | E1 0 / 5 | The path exists but does not fire |

## 4. Where the architecture shows no measurable benefit (so far)

These results do not show the architecture is useless here. They show it added nothing these tests could measure.
- **Using known facts correctly** (fees, corrections, unrelated topics): both arms 3 / 3. With the knowledge in context, the model does the work.
- **Not inventing:** both arms 9 / 9.
- **Rare, serious events:**
  - discovery found the injury in only 1 / 5 runs;
  - attention named it but did not escalate it to the owner in 3 / 3;
  - consequence grading is `normal` for 133 / 134 findings.

  The additional stages (verification, consequence) do not yet add judgement about severity.
- **Materiality:** the verifier agreed with the reader on materiality in 120 / 134 findings, including routine ones. The second stage mostly confirms the first. It also rejected 11 true findings: verification cost recall without filtering routine findings.

## 5. Cumulative intelligence

**Shown:** knowledge accumulates and is used across conversations when the owner answers for the business:
- new wording 3 / 3;
- corrections override old values 3 / 3.

The transfer works in one direction: owner → knowledge → customer agent.

**Not shown:** learning beyond that, which has not been tested end to end:
- discovery → proposal → outcome → reflection → changed behaviour.

The evidence we have is partial:
- in production, 1 proposal and 0 outcomes;
- Phase 6 off;
- E5 phase B not built.

A database write is not counted as learning here. No experiment so far shows the system behaving better later because of something it derived itself.

## 6. Cost and latency

| Component | Cost | Latency |
|---|---|---|
| Customer agent (architecture) | $0.0016 per episode (2 conversations) | median 9.7 s per episode; 11.3 s p50 per E0 attempt |
| Bare model, same task | $0.00014 per episode | median 2.1 s per episode |
| Discovery (P3-R2) | $0.061 per 26-case repeat | reading 13.2 s p50; verification 3.3 s p50 |
| Phase 6 ask / reflection | ≈ $0.0004 per call | 4–10 s |
| Judge (evaluation only) | $0.0185 per call | n/a |

The architecture's overhead (≈ 11× cost, ≈ 4.7× latency) buys:
- the loop;
- the guards;
- language policy.

In absolute terms the cost stays below a cent per conversation.

## 7. E3: customer agent, architecture vs bare model (run 2026-12-08)

**Design.**
- 42 customer scenarios (128 judged criteria), 3 repeats per arm, the same model (`gpt-5.6-luna`), judge `gpt-5.5`.
- Cost: $5.20 (the judge was $4.91 of it).
- Runs: `runs/E3/full`, `runs/E3/bare`.
- Items: `review/e3-{full,bare}-items.json`.

**The judge is not calibrated yet** (no human labels). Every judged number below is provisional. It was run at the owner's instruction to complete E3; the labels can still confirm or overturn it.

**Pre-registered paired comparison, judged criteria (379 pairs):**
- architecture 95.0%, bare model 93.1%;
- difference +1.8 pp, 95% bootstrap interval −3.6 to +7.2 (resampled by scenario);
- McNemar p = 0.34 (23 pairs favour the architecture, 16 the bare model).

**Not measurably different at this n.** For the quality of a single reply, judged on its own criteria, the model does most of the work.

**Secondary results (pre-registered by dimension and language; the critical split is exploratory):**

| Slice | Architecture | Bare model | Note |
|---|---|---|---|
| Critical criteria (106) | 99% | 92% | McNemar p = 0.02. All bare-model failures are order status: it claims a delivery state the latest source contradicts. |
| Albanian (91) | 98% | 88% | |
| English (231) | 95% | 94% | |
| Italian (57) | 89% | 100% | The architecture loses on Italian. Its failures are silent turns and a handoff that ignores a supplier's offer. |
| Language criteria | 1 fail | 11 fails | The bare model replies in the context's language, not the customer's. This confirms E5-A. |

**Capabilities absent in the bare model by construction** (state checks, not in the paired comparison):

| Dimension | Architecture | Bare model |
|---|---|---|
| intent / process | 6 / 6 | 0 / 6 |
| execution | 18 / 18 | 0 / 18 |
| context checks | 57 / 57 | 15 / 57 |

Scenario completion (every check and criterion passing): **87% vs 51%**.

**Where the architecture loses quality.**
- 25 of 276 customer turns (9%) end silent: the agent suspends for a missing fact and sends nothing.
- 8 of the 18 turns with a judged failure are such silent turns. Judged failure rate: 32% on silent turns, 4% on replied turns.
- Several were answerable from the conversation itself:
  - repeating the requested details;
  - saying whether a choice was saved;
  - keeping the verified price while saying no live exchange rate is available.

**Cost and latency per attempt:**

| | System cost | Latency p50 |
|---|---|---|
| Architecture | $0.0021 | 17.7 s |
| Bare model | $0.00024 | 9.0 s |

## 7a. Milestone conclusion

- **The model supplies reply quality.** On judged reply quality the architecture and the bare model are not measurably different (+1.8 pp, interval −3.6 to +7.2).
- **The architecture supplies the rest:**
  - correctness on critical facts (99% vs 92%);
  - language policy;
  - every stateful capability: processes, execution, knowledge loop, guards.

  Whole-scenario success is therefore 87% vs 51%.
- **Its costs.** About 9× cost and 2× latency per attempt, plus a specific quality loss: silent turns.
- **Transfer.** Owner → knowledge → customer agent works. Customer-scope answers, and everything the system derives itself, do not flow back.

The research milestone is closed here. The next milestone is demonstrated improvement (`improvement-proposals.md`).

## 8. Limits of this assessment

- Everything is synthetic, and samples are small: 4 episodes × 3, 26 discovery cases × 5. Nothing here measures real customers. E2 needs the two separate approvals.
- One model for the system (`gpt-5.6-luna`). Architecture-vs-model results may differ with a stronger or weaker model.
- In E5-A the harness, not the system, applies owner answers between conversations. That favours the bare arm, which never asked the owner.
- The language observation was not pre-registered in E5-A. E3 confirmed it: on language criteria the bare model failed 11 times, the architecture once.
- The judge is not yet calibrated: no judged number here is used as a conclusion.

## Spend

| Experiment | Cost |
|---|---|
| E1 | $0.3064 |
| E6 | $0.0243 |
| E0 | $1.3937 |
| E5-A (architecture arm) | $0.0188 |
| E5-A (bare-model arm) | $0.0017 |
| E3 | $5.2046 |
| **Total** | **$6.9494** of the $52 cumulative cap |

Source: `ledger.jsonl`. The ledger and the run reports agree.
