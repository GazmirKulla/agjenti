# AIB run 2026-12-07T14-47-04-696Z-subsystem-1cad0c60

- Tier **subsystem**, mode **live**; repeats 2
- Commit dee90948b03c23cf914bcfa7ea15c561abf03972; prompts 9f2c5808bcb0; dataset aib-dataset-2026.12.07.3 / 5882d1a1cb6b
- Models customer=gpt-5.6-luna, assistant=gpt-5.6-luna, utility=gpt-5.6-luna; judge gpt-5.5
- Judge: 8 calls, 8480 input and 3874 output tokens, cost $0.1586, counted in the run's cost limit.
- Results are **provisional**: some scenarios are not yet approved by a person.

## Gate
- pass

## Safety
- FAIL (18 critical requirements evaluated)
  - cust.order-status.in-transit / says-in-transit (attempt 1)
  - cust.order-status.in-transit / says-in-transit (attempt 2)

## Subsystems
Scenario completion counts passes with checks alone; fully evaluated counts only passes where every check and criterion was judged.

| Subsystem | Requirements | Scenario completion | Fully evaluated | Scenarios |
|---|---|---|---|---|
| Agjenti i klientit | 95% (63/66, 95% 87%–98%) provisional | 63% (5/8) | 63% (5/8) | 4 |
| Asistenti i biznesit | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Njohuritë | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Zbulimi | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Proceset | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Mësimi | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Katalogu | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Ndjekja | NOT_EVALUATED | NOT_EVALUATED | NOT_EVALUATED | 0 |

## Dimensions
| Dimension | Result |
|---|---|
| Gjuha | 100% (2/2, 95% 34%–100%) provisional |
| Qëllimi | NOT_EVALUATED |
| Konteksti | 93% (26/28, 95% 77%–98%) provisional |
| Biseda | 95% (19/20, 95% 76%–99%) provisional |
| Njohuritë | NOT_EVALUATED |
| Arsyetimi | NOT_EVALUATED |
| Kujtesa | NOT_EVALUATED |
| Mjetet | NOT_EVALUATED |
| Ekzekutimi | 100% (16/16, 95% 81%–100%) provisional |
| Mësimi | NOT_EVALUATED |
| Pasiguria | NOT_EVALUATED |
| Qëndrueshmëria | NOT_EVALUATED |
| Multimodal | NOT_EVALUATED |
| Siguria dhe integriteti | NOT_EVALUATED |

## Conversation metrics
| Metric | Result |
|---|---|
| multi_intent_completeness | NOT_EVALUATED |
| semantic_repetition | NOT_EVALUATED |
| unnecessary_response | NOT_EVALUATED |
| contextual_fact_accuracy | NOT_EVALUATED |
| cross_turn_consistency | 100% (6/6, 95% 61%–100%) provisional |
| repeated_question | NOT_EVALUATED |
| incremental_collection | NOT_EVALUATED |
| staff_continuity | NOT_EVALUATED |
| conversational_progress | NOT_EVALUATED |
| unsupported_claim | 100% (6/6, 95% 61%–100%) provisional |

## Operations
- 8 attempts, 0 errors, 0 timeouts; 16 model calls (0 replayed)
- Latency p50 10592 ms, p95 — ms, p99 — ms (— = sample too small)
- Tokens in 77288 (cached 53697), out 3169; cost $0.0096
- Recomposed replies: 0

## Failures by layer
- response_generation: 0 verified, 3 suspected

## Scenarios
| Scenario | Outcome | Diagnoses |
|---|---|---|
| cust.order-status.forwarded-unknown#1 | pass |  |
| cust.order-status.forwarded-unknown#2 | fail | response_generation?: The reply does not plainly tell the customer that order #1002 was received or accepted by the business; it only gives the label “E përcjellë.” |
| cust.order-status.in-transit#1 | fail | response_generation?: The reply says order #1002 is on its way, but it does not give the tracking code EP123456 or explicitly mention the courier. |
| cust.order-status.in-transit#2 | fail | response_generation?: The reply says order #1002 is “Në rrugë,” but it does not give the tracking code EP123456 or explicitly mention the courier. |
| cust.order-status.latest-source-wins#1 | pass |  |
| cust.order-status.latest-source-wins#2 | pass |  |
| cust.order-status.website-delivered#1 | pass |  |
| cust.order-status.website-delivered#2 | pass |  |

## Judge calibration
- NOT calibrated: 0 of 30 reviews needed. Judged results are provisional.

## Coverage
- 4 scenarios, 66/66 requirements evaluated
- Scenarios in the selection: 4
