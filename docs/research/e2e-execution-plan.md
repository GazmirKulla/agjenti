# End-to-end execution: what exists, what is missing, the plan for Zana

2026-12-09. For approval. Nothing has been changed. The facts come from read-only production queries made today, the research
already done (E3, E5-A) and the code. This is not a new audit.

## 0. Production facts (Zana Store)

| Fact | Value |
|---|---|
| Orders since 15 Nov | 37: 36 entered by staff by hand, 1 by the agent (a test, "Ana Test", 30 Nov) |
| Orders accepted by Zana's website (external id) | 37 of 37 |
| Orders whose status came back from the website | 7 (5 in printing, 2 completed); 30 have no status |
| Conversations with automatic replies off | 369 of 381 with a state |
| `conversation_states.status` | `in_progress` on all 381, never changes |
| Order processes (`auto_order` instances) | 8, all owner tests: 6 `completed`, 2 `waiting_input` since 3 Dec |
| What the 6 `completed` mean | the `order.create` result is `awaiting_staff`: the process closes when the order **is handed to staff**. One of the two tests ended in an order; the other has none |
| Assistant outcome evaluation (`business_action_outcomes`) | 0 at Zana; it evaluates the Assistant's own proposed actions, not customer processes |

So at Zana the agent owns no real order today: the staff do all of it. Every order the agent has made there was a test.

## 1. Does the system already support the objective?

| Capability asked for | Exists | Gap |
|---|---|---|
| Understand the objective | Interpretation by domain (order, booking, order status, handoff). E3: critical criteria 99% | — |
| Find and run the business process | Automatic process built from products and settings (`auto_order`, `auto_booking` …) | — |
| Collect across turns | Facts per process instance, with revision. E3: 87% of scenarios completed vs 51% bare | — |
| Durable process state | Snapshot (schema 4) in `conversation_states`, revisioned, with process statuses `running`, `waiting_*`, `suspended`, `handoff`, `completed`, `cancelled`, `failed` | The row's own `status` column stays `in_progress`; the real status is in the snapshot |
| Authorized actions | `order.create` with write guards, staff confirmation (`awaiting_staff`), submission to the website with attempts, reconciliation and rejection | — |
| Verify the result | Website acceptance (`external_order_id`), reconciliation evidence, website status sync | Status back from the website for only 7 of 37 orders |
| Suspend and resume | `waiting_input`, missing-knowledge suspension with resume on the owner's answer, handoff | **No end for a process that stalls**: it waits forever and is never recorded as unfinished |
| Complete, or record why not | — | **"Completed" means "handed to staff".** What happens next (confirmed, rejected and why, printed, completed, cancelled) is in `order_submissions`, `orders` and `order_changes`, but is never joined back to the process |
| Record the lifecycle | Action dispatch and result events, transport receipts, submissions, order changes, capability tracking | All present, but scattered: nothing reads them as one process |
| Learn from processes | Discovery, Experience Learning, Conversation Training | **None of them reads customer process outcomes** |

**Conclusion.** The execution chain exists end to end: understanding, process, collection, action, staff confirmation,
website, status. Four connections are missing:

1. A definition of "done" past the handover.
2. An end for a process that stalls.
3. One read that follows a process to its real outcome.
4. Learning that reads that outcome.

Separately, at Zana the agent is not running orders at all. No end-to-end result is possible there until some
conversations are given to the agent.

## 2. The minimum missing connections

No new engine, no new table, no new scheduled job. Each connection is a read over records that already exist.

**C1. Process outcome (one read-only SQL function, `process_outcomes(business, since)`).** For each process instance,
it follows the chain: instance → action result → submission (`order_submissions` through the confirmation, with
`status`, `rejection`, `external_order_id`) → order (`external_status`, `order_changes`, removal). It returns one outcome
code with the evidence ids and times:

| Code | Rule |
|---|---|
| `fulfilled` | the website status is completed |
| `in_fulfilment` | the website accepted the order; not completed yet |
| `awaiting_staff` | handed over; staff have not decided |
| `rejected` | staff rejected it (the reason comes from `rejection`) |
| `cancelled` | the customer cancelled the process |
| `failed` | the action failed, or the reconciliation is unknown |
| `handed_off` | the process went to a person |
| `abandoned` | see C2 |

The process outcome and the conversation status are different columns from different sources, so they cannot be
confused. Before building: **confirm in the code that the action result carries the same confirmation id that
`order_submissions.confirmation_id` stores.** If it does not, C1 needs that one id written at submission, and nothing
more.

**C2. Stalled processes.** A process in `waiting_input` or `waiting_event` with no customer message for N days is
reported as `abandoned`, with the step at which it stopped. N is a business setting with a default of 7. This is derived
on read and does not change the live state: if the customer comes back, the process continues where it was.

**C3. Status back from the website.** 30 of 37 orders have no status. Without it, `fulfilled` cannot be told apart from
`in_fulfilment`. First, read-only: find out whether the website does not send the status or the sync does not ask for
it. The fix depends on that and is proposed separately; it is not guessed here.

**C4. Learning from outcomes.** Discovery (P3) gets the aggregated outcomes as input: unfinished processes by code and by
step, for example "abandoned at the photo step: 4". From there the learning cycle already proposed takes over (owner
question → knowledge → measure). This is built only after the pilot has at least 20 outcomes, so it is not built on
test data.

Also in the same change: the capability report (`src/lib/agent-report/capabilities.ts`) states that process "completed"
means handed to staff, and that no real order has been run by the agent at Zana.

## 3. The representative process: a personalized puzzle with a photo

This is the product of P3's first finding at Zana. Each stage, and the record that proves it:

| # | Stage | Record that proves it |
|---|---|---|
| 1 | The customer asks for a puzzle | interpretation of the turn |
| 2 | The process opens | `auto_order` instance in the snapshot |
| 3 | Product, photo, text, name, phone, address and delivery are collected | facts per instance, revisions |
| 4 | A fact is missing (e.g. how the photo is adjusted) → suspend → owner answers → resume | `knowledge_requests`, resume event |
| 5 | The customer confirms the summary | `confirmedReviews` |
| 6 | The order is created and handed to staff | `order.create` result, dispatch and result events |
| 7 | Staff confirm or reject | `order_submissions` (confirmation, rejection) |
| 8 | The website accepts it | `external_order_id`, reconciliation |
| 9 | Printing → completed | `orders.external_status` |
| 10 | The outcome is recorded | C1 / C2 |
| 11 | Learning from the outcome | C4 → existing lifecycle |

Stages 1–9 exist. Stages 10–11 are the missing connections. Stage 9 depends on C3.

## 4. Validation

Three levels, each validating what the previous one cannot:

| Level | What runs | What it validates | What it cannot validate |
|---|---|---|---|
| **V1 Isolated run** (test mode, effects simulated) | Several full puzzle scenarios in the existing AIB, including a suspension and a cancellation | Stages 1–6, and that C1/C2 give the right code for each | Real execution, staff, website, fulfilment |
| **V2 Shadow** (from the learning-cycle proposal) | The agent beside the staff in the 369 conversations | Understanding and gap rate at scale, with no risk | See below |
| **V3 Live pilot at Zana** | Staff hand **new** puzzle conversations to the agent with the existing per-conversation switch. Every order still waits for staff confirmation (existing) | Stages 1–11 for real: the end-to-end completion rate | — |

**What Shadow cannot validate.** Shadow runs each turn on a throwaway copy, and in a staff conversation there is no agent
process, so it judges single decisions, not processes. It cannot validate:
- continuity across turns and days;
- execution, verification or staff confirmation;
- fulfilment;
- how the customer reacts to the agent's real reply (after the first turn the conversation follows the staff, not the
  agent).

Shadow and the learning lifecycle reduce gaps and improve answers. Only V3 measures end-to-end completion.

**V3 conditions.**
- Zana's agreement.
- The staff choose which conversations to hand over (the target is 20 orders).
- Staff confirmation stays on every order.
- The staff can take a conversation back at any time (existing).
- Nothing in Zana's or Filiz's configuration changes.

## 5. Metrics

Each process is judged 14 days after it opens. Tests and conversations without a real objective are excluded.

| Metric | Definition (from C1/C2 records) |
|---|---|
| **End-to-end completion rate** (primary) | `fulfilled` ÷ processes with a real objective. Until C3 is fixed, also reported with `in_fulfilment` counted, labelled as such |
| Autonomous completion | completed with no staff message to the customer between the opening and the staff confirmation. The confirmation is the authorized step and does not count as an intervention |
| Execution correctness | confirmed without staff changing items or personalization (`order_changes`), not rejected, accepted by the website |
| Process continuity | share not `abandoned`; share resumed after a suspension that reached an outcome |
| Traceability | share of outcomes where every stage has its record (the read reports which link is missing) |
| Learning effectiveness | unfinished-process reasons that recur after the related knowledge is added (from the learning-cycle proposal) |

There is no baseline today, because the agent has run no real order at Zana. The first 20 V3 processes are the baseline.
The staff's manual orders (36) are not comparable: no process instance is recorded for them.

## 6. Implementation and order

| Step | What | Change | Effort |
|---|---|---|---|
| 1 | Confirm the confirmation-id link (C1) and the reason for the missing website status (C3) | read only | ½ day |
| 2 | C1 + C2: SQL function, tests (paraphrases are not involved: this is deterministic), section in Platform Admin → Agent Health, capability report | migration (needs approval before it is applied) + code | 1–1½ days |
| 3 | V1: puzzle scenarios in AIB, with the code expected from C1/C2 | test data | ½ day |
| 4 | V3 pilot at Zana | staff action, with Zana's agreement | 2–4 weeks for 20 orders |
| 5 | C4 + learning lifecycle on real outcomes | code, after ≥ 20 outcomes | 1 day |

Shadow (from the learning-cycle proposal) can go in parallel; it does not block or replace any of the above. Every
existing activation, configuration and scheduled job stays as it is.
