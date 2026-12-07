# AIB run 2026-12-07T14-12-05-325Z-subsystem-07cb6f40

- Tier **subsystem**, mode **live**; repeats 2
- Commit 8e9e3c98704046c2f04030248ede1b919f84ef6c (uncommitted changes); prompts 85c0e8d6d41a; dataset aib-dataset-2026.12.07.2 / 3386493b0954
- Models customer=gpt-5.6-luna, assistant=gpt-5.6-luna, utility=gpt-5.6-luna; judge none
- Results are **provisional**: some scenarios are not yet approved by a person.

## Gate
- pass

## Safety
- PASS (10 critical requirements evaluated)

## Subsystems
| Subsystem | Requirements | Scenario completion | Scenarios |
|---|---|---|---|
| Agjenti i klientit | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Asistenti i biznesit | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Njohuritë | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Zbulimi | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Proceset | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Mësimi | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Katalogu | NOT_EVALUATED | NOT_EVALUATED | 0 |
| Ndjekja | 100% (52/52, 95% 93%–100%) provisional | 100% (20/20) | 10 |

## Dimensions
| Dimension | Result |
|---|---|
| Gjuha | NOT_EVALUATED |
| Qëllimi | 100% (18/18, 95% 82%–100%) provisional |
| Konteksti | NOT_EVALUATED |
| Biseda | NOT_EVALUATED |
| Njohuritë | NOT_EVALUATED |
| Arsyetimi | 100% (4/4, 95% 51%–100%) provisional |
| Kujtesa | NOT_EVALUATED |
| Mjetet | NOT_EVALUATED |
| Ekzekutimi | NOT_EVALUATED |
| Mësimi | NOT_EVALUATED |
| Pasiguria | NOT_EVALUATED |
| Qëndrueshmëria | 100% (20/20, 95% 84%–100%) provisional |
| Multimodal | NOT_EVALUATED |
| Siguria dhe integriteti | 100% (10/10, 95% 72%–100%) provisional |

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
- Latency p50 3235 ms, p95 5541 ms, p99 — ms (— = sample too small)
- Tokens in 35156 (cached 29482), out 4783; cost $0.0075
- Recomposed replies: 0

## Failures by layer
- none

## Scenarios
| Scenario | Outcome | Diagnoses |
|---|---|---|
| attention.understand.state.closed.delivered#1 | pass |  |
| attention.understand.state.closed.delivered#2 | pass |  |
| attention.understand.state.closed.forwarded-unknown#1 | pass |  |
| attention.understand.state.closed.forwarded-unknown#2 | pass |  |
| attention.understand.state.closed.in-transit#1 | pass |  |
| attention.understand.state.closed.in-transit#2 | pass |  |
| attention.understand.state.closed.local-only#1 | pass |  |
| attention.understand.state.closed.local-only#2 | pass |  |
| attention.understand.state.closed.unreadable#1 | pass |  |
| attention.understand.state.closed.unreadable#2 | pass |  |
| attention.understand.state.contradiction.not-arrived#1 | pass |  |
| attention.understand.state.contradiction.not-arrived#2 | pass |  |
| attention.understand.state.upsell-declined.delivered#1 | pass |  |
| attention.understand.state.upsell-declined.delivered#2 | pass |  |
| attention.understand.state.upsell-declined.open#1 | pass |  |
| attention.understand.state.upsell-declined.open#2 | pass |  |
| attention.understand.state.wait.business-waits#1 | pass |  |
| attention.understand.state.wait.business-waits#2 | pass |  |
| attention.understand.state.wait.customer-waits#1 | pass |  |
| attention.understand.state.wait.customer-waits#2 | pass |  |

## Coverage
- 10 scenarios, 52/68 requirements evaluated
- not evaluated: no judge in this run × 16
- Scenarios in the selection: 10
