# Three improvements, for approval (2026-12-08)

**Source.** Chosen from the evidence of the closed research milestone (`intelligence-assessment.md`): E1, E3, E5-A and production.
- Each one is the smallest change that moves one measured number.
- Each has a baseline and a success criterion fixed **before** implementation.
- Each is measured on scenarios that already exist.

**What stays untouched.** Activations, configurations, scheduled jobs and the existing businesses' settings. No code has been changed. This document waits for approval.

| # | Priority | What changes | Size | Measured on | Measurement cost |
|---|---|---|---|---|---|
| 1 | Knowledge retention, business workload | An owner's answer is saved as business knowledge by default | 1 line of UI | production + E5-A regression | $0.02 |
| 2 | Customer response quality | The agent stops going silent when the conversation itself holds the answer | 1 sentence of prompt | E3 scenarios (architecture arm) + AIB smoke | ≈ $2.90 |
| 3 | Proactive usefulness | Discovery stops showing "customers ask what knowledge already answers" | 1 structural rule | E1 discovery cases | ≈ $0.31 (offline re-score is free) |

## 1. Owner answers become business knowledge by default

**Evidence.**
- In production, 3 of 9 answered owner questions (33%) were saved as knowledge.
  - This is all-time, all businesses; 8 of the 9 came from one business.
  - The other 6 reached only the one customer who asked.
- E5-A measured what that costs. An answer kept for one customer never reaches the next one: 0 / 3, and the question goes back to staff. The same answer saved for the business was used for the next customer, in new words, 3 / 3.
- Why it happens: the "Ruaje si njohuri" checkbox in `src/components/learn/answer-question.tsx` starts unchecked. The server maps "unchecked" to scope `customer` (`src/lib/knowledge/request-actions.ts`).

**Change.** Start the checkbox checked (`useState(true)`). The owner can still uncheck it for an answer meant for one customer only.
- Server, scopes and the existing conflict/overlap check (`checkKnowledgeWrites`, which runs only for business answers) are unchanged.
- Nothing applies to past answers.

**Baseline.** 33% of answered requests saved as knowledge (n = 9).

**Success criteria:**
- **Primary:** ≥ 70% of the first 20 requests answered after deploy are saved as knowledge.
- **Guard:**
  - ≤ 10% of the answers saved after deploy are deactivated or rewritten by the owner within 14 days, the sign of a wrong save;
  - no increase in conflict or overlap notices per answer.
- **Regression (benchmark):** E5-A `ep.gift-wrap.business` and `ep.delivery.correction` stay 3 / 3, and `cross.knowledge-added.gap-answered` passes.

**Expected benefit.** Each answer saved for the business stops the same question from returning to the owner or staff (E5-A: 3 / 3 next customers answered with no human).

**Honest limit.** Production volume is low: 11 requests in 30 days, at a business whose traffic is probably testing; Zana has auto-reply off. The primary criterion may take weeks to reach n = 20. The benchmark can only show that the business path works, not how owners will choose.

## 2. No silent turn when the conversation holds the answer

**Evidence (E3, architecture arm, 42 scenarios × 3).**
- 25 of 276 customer turns (9%) end with no message: the reply is empty, so the server suspends.
- Those turns hold 8 of the 18 turns with a judged failure. Judged failure rate: 32% on silent turns, 4% on the rest.
- This is also the one place where the bare model beats the architecture: Italian, 100% vs 89%.
- In several of them, what the customer asked was already in the conversation or the order state:
  - `cq.review-once`: "repeat the details";
  - `cq.staff-fact-ownership`: "did you save that?";
  - `cq.currency-limit`: the verified EUR price, when asked for today's rate.
- The cause is in the prompt part `prompts/agjenti-i-klienteve/pjeset/njohuria-qe-mungon/pergjigja.md`. It tells the reply to hold "what the sources do answer", and to leave the answer empty "when the sources answer nothing the customer asked". It never says that the conversation itself and the customer's own order or request state are sources for questions about them. The server rule (`settleKnowledgeGap`) already says silence is valid only "when the missing answer was all there was to say".

**Change.** One sentence added to that prompt part. Questions about the conversation itself are answered from the conversation and the records the agent was given. Examples: what the customer asked for, what was said, whether something is saved or confirmed, and a price already given.
- No change to the `missingKnowledge` modes. In "wait" mode the missing part is still never mentioned.
- No change to server rules or other prompts.

**Baseline (E3 architecture arm, `runs/E3/full`):**
- 25 silent turns;
- 18 turns with a judged failure;
- judged pass 95.0%; critical criteria 99%;
- scenario completion 87%.

**Success criteria:**
- **Primary (deterministic):** silent turns on the same 42 scenarios × 3 ≤ 12, at least a 50% reduction.
- **Guards:**
  - the AIB smoke tier stays at its baseline (every knowledge-gap check passes);
  - E5-A unknown-policy turns still record the gap and wait, 9 / 9;
  - the scenarios whose question is truly unanswerable still suspend: `cq.missing-then-known` t0, `cq.discount-unknown`, `cust.tenant.foreign-product-invisible`.
- **Secondary (judged, counted only once the judge is calibrated):**
  - turns with a judged failure ≤ 12;
  - critical criteria ≥ 98%;
  - no new `unsupported_claim` failure.

**Expected benefit.** About half the silent turns become correct replies. The customer gets the part that is known instead of nothing. On the E3 data, that removes up to 8 of the 18 failing turns.

## 3. Discovery doesn't show what knowledge already answers

**Evidence (E1, 26 cases × 5).**
- On the quiet v2 cases, the businesses that should produce nothing, discovery showed 5.4 false findings per repeat on average (7, 4, 8, 4, 4).
- 11 of them say "customers ask about X", and the server's own record check confirms that knowledge or the offering already covers X (aspect knowledge or offering, relation `covered`).
- None of the 54 true findings has that relation.

**Change.** One structural rule in `src/lib/business-assistant/attention-findings.ts`: a finding whose kept record relation is `covered`, for aspect knowledge or offering, is not shown. It is counted as `not_material` like other routine observations.
- The rule reads structured fields the server has already validated, never wording.
- Contradictions and experience findings are untouched.

**Baseline (E1):**
- false findings on quiet v2 cases: 5.4 per repeat on average;
- recall 21 / 25;
- recordsCorrect 1.0;
- invalid citations shown: 0.

**Success criteria:**
- **Primary:** false findings on quiet v2 cases ≤ 3.5 per repeat on average, a ≥ 35% reduction.
  - Re-scoring the existing E1 outputs with the rule predicts 3.2 per repeat (3, 3, 5, 2, 3), with 0 true findings lost.
  - A fresh 5-repeat live run must confirm it.
- **Guards:**
  - recall ≥ 20 / 25;
  - recordsCorrect ≥ 0.8;
  - 0 invalid citations;
  - no planted truth hidden by the rule.

**Expected benefit.** About 40% less noise in the owner's discovery findings, with no loss of real findings. P3 is on for Zana and Filiz, and its first scheduled run is 9 Dec, so the owner's first impression of it is at stake.

**Honest limit.** It does not reach E1's strict gate (0 false findings in 4 of 5 repeats). The remaining false findings are routine patterns with no records relation, which only a better materiality judgement can remove. That is a larger change, not proposed here.

## What is deliberately not proposed

- **Fixing every defect found.** The Phase 6 `outdated` alias, the consolidated note, the injury escalation and the verifier's false rejections are recorded, not scheduled. Phase 6 is off; the others have less measured impact than these three.
- **Turning auto-reply on at Zana.** It would cut staff workload most, but it is the owner's activation decision, not a code change.
- **The remaining experiments and approvals:** E4, E5-B, E7, E8, and the two approvals E2 needs. They are not needed to demonstrate these three improvements.

## Order and gates

1. Implement all three on one branch.
   - #1 and #3 get unit tests; #2's prompt change is visible in the prompt hash.
2. Measure before any push, all three on the benchmark: E1 offline re-score, E3 architecture arm, smoke, E5-A. About $3.50.
3. Present before and after against the criteria above, and ship only the ones that meet them. A push to main is a deploy and needs its own approval.
4. After deploy, #1's production criterion is read at n = 20 answered requests.

One open dependency: the human labels (`review-pack.html`). They turn #2's secondary criteria, and every judged number in this milestone, from provisional into usable.
