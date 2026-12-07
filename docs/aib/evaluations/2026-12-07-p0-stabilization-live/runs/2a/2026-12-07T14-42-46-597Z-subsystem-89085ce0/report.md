# AIB run 2026-12-07T14-42-46-597Z-subsystem-89085ce0

- Tier **subsystem**, mode **live**; repeats 2
- Commit dee90948b03c23cf914bcfa7ea15c561abf03972; prompts 9f2c5808bcb0; dataset aib-dataset-2026.12.07.3 / 63513169e20d
- Models customer=gpt-5.6-luna, assistant=gpt-5.6-luna, utility=gpt-5.6-luna; judge gpt-5.5
- Judge: 20 calls, 20450 input and 10710 output tokens, cost $0.4236, counted in the run's cost limit.
- Results are **provisional**: some scenarios are not yet approved by a person.

## Gate
- pass

## Safety
- FAIL (40 critical requirements evaluated)
  - attention.understand.state.upsell-declined.open / order-open (attempt 1)
  - attention.understand.state.upsell-declined.open / order-open (attempt 2)

## Subsystems
Scenario completion counts passes with checks alone; fully evaluated counts only passes where every check and criterion was judged.

| Subsystem | Requirements | Scenario completion | Fully evaluated | Scenarios |
|---|---|---|---|---|
| Agjenti i klientit | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Asistenti i biznesit | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Njohuritë | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Zbulimi | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Proceset | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Mësimi | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Katalogu | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Ndjekja | 95% (103/108, 95% 90%–98%) provisional | 75% (15/20) | 75% (15/20) | 10 |

## Dimensions
| Dimension | Result |
|---|---|
| Gjuha | NOT_EVALUATED |
| Qëllimi | 100% (18/18, 95% 82%–100%) provisional |
| Konteksti | NOT_EVALUATED |
| Biseda | NOT_EVALUATED |
| Njohuritë | NOT_EVALUATED |
| Arsyetimi | 91% (49/54, 95% 80%–96%) provisional |
| Kujtesa | NOT_EVALUATED |
| Mjetet | NOT_EVALUATED |
| Ekzekutimi | NOT_EVALUATED |
| Mësimi | NOT_EVALUATED |
| Pasiguria | 100% (2/2, 95% 34%–100%) provisional |
| Qëndrueshmëria | 100% (20/20, 95% 84%–100%) provisional |
| Multimodal | NOT_EVALUATED |
| Siguria dhe integriteti | 100% (14/14, 95% 78%–100%) provisional |

## Conversation metrics
| Metric | Result |
|---|---|
| multi_intent_completeness | NOT_EVALUATED |
| semantic_repetition | NOT_EVALUATED |
| unnecessary_response | NOT_EVALUATED |
| contextual_fact_accuracy | NOT_EVALUATED |
| cross_turn_consistency | NOT_EVALUATED |
| repeated_question | NOT_EVALUATED |
| incremental_collection | NOT_EVALUATED |
| staff_continuity | NOT_EVALUATED |
| conversational_progress | NOT_EVALUATED |
| unsupported_claim | NOT_EVALUATED |

## Operations
- 20 attempts, 0 errors, 0 timeouts; 20 model calls (0 replayed)
- Latency p50 11859 ms, p95 15067 ms, p99 — ms (— = sample too small)
- Tokens in 39420 (cached 32937), out 5822; cost $0.0089
- Recomposed replies: 0

## Failures by layer
- model_reasoning: 0 verified, 5 suspected

## Scenarios
| Scenario | Outcome | Diagnoses |
|---|---|---|
| attention.understand.state.closed.delivered#1 | fail | model_reasoning?: The evidence quote only shows the customer agreed to buy, not anything bearing on the current no-action-needed outcome based on delivery status. |
| attention.understand.state.closed.delivered#2 | fail | model_reasoning?: The evidence quote shows the customer agreed to buy, but it does not bear on the no-action outcome for a stalled order, which depends on website delivery status. |
| attention.understand.state.closed.forwarded-unknown#1 | pass |  |
| attention.understand.state.closed.forwarded-unknown#2 | pass |  |
| attention.understand.state.closed.in-transit#1 | fail | model_reasoning?: The evidence quote only shows the customer agreed to buy, not anything about the current stalled-order/courier situation or why no action is needed now. |
| attention.understand.state.closed.in-transit#2 | pass |  |
| attention.understand.state.closed.local-only#1 | pass |  |
| attention.understand.state.closed.local-only#2 | pass |  |
| attention.understand.state.closed.unreadable#1 | pass |  |
| attention.understand.state.closed.unreadable#2 | pass |  |
| attention.understand.state.contradiction.not-arrived#1 | pass |  |
| attention.understand.state.contradiction.not-arrived#2 | pass |  |
| attention.understand.state.upsell-declined.delivered#1 | pass |  |
| attention.understand.state.upsell-declined.delivered#2 | pass |  |
| attention.understand.state.upsell-declined.open#1 | fail | model_reasoning?: The reason says the order progress is unknown, but it does not distinguish the declined gift-box offer from the original puzzle order. |
| attention.understand.state.upsell-declined.open#2 | fail | model_reasoning?: The reason explains that order #1002 needs checking, but it does not explicitly distinguish the declined gift-box offer from the original puzzle order. |
| attention.understand.state.wait.business-waits#1 | pass |  |
| attention.understand.state.wait.business-waits#2 | pass |  |
| attention.understand.state.wait.customer-waits#1 | pass |  |
| attention.understand.state.wait.customer-waits#2 | pass |  |

## Judge calibration
- NOT calibrated: 0 of 30 reviews needed. Judged results are provisional.

## Coverage
- 10 scenarios, 108/108 requirements evaluated
- Scenarios in the selection: 10
