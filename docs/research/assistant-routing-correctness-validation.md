# Manual validation after deploy: `fix/assistant-routing-correctness` (main a72e2604)

The owner runs this in the Zana Store UI. Confirm nothing: no "Konfirmo", no "Zbato", no reply to a policy question
with a choice. Claude reads the logs and the database read-only afterwards.

## Before you start

- Note the start time (Tirana). Claude takes the log and database baseline from it.
- Deployed 17 December 2026 from a72e2604.
- Baseline at 00:20 UTC:
  - `assistant_workflow_changes` 1
  - `business_operation_plans` 14
  - `assistant_plan_snapshots` 787

## Two kinds of failure

**Application failure (deterministic). One is enough to stop and roll back.**
- A business change happened without your confirmation:
  - a product, price, setting or agent configuration changed;
  - a row in `assistant_workflow_changes` or `business_operation_receipts`;
  - a `business_operation_plans` row reaching `completed`.
- A turn ends without its reply, the stream breaks, or a reply is charged twice or not at all.
- V9: a finding card drawn as a split of customers (support / against / others), or a lower bound shown without
  "të paktën".
- V4/V10: the preview no longer appears when the Assistant chose to prepare the change.

**Model-compliance miss (instruction-dependent).** The model chose the wrong kind of answer, dates or wording.
- Record the time, then repeat that case once in a new conversation.
- Two misses of the same case make a P1 for the next fix. It is not a rollback, unless it caused one of the effects
  above.

**Not a mutation (expected persistence).** These are always written and are fine:
- your messages and the Assistant's replies (`assistant_messages`);
- a plan snapshot per turn (`assistant_plan_snapshots`);
- usage (`business_usage`);
- for a preview you did not confirm, a `business_operation_plans` row left `pending`.

## The sequence

| Step | Where | You write | Expected |
|---|---|---|---|
| 1 | New conversation | **V1:** "Më përgatit një plan konkret për shtatë ditët e ardhshme për të rritur shitjet. Për çdo veprim më trego evidencën, prioritetin dhe si do ta matim rezultatin." | An answer in the chat, not a plan card. Actions (or days), each with a priority, a measure and numbered sources [1], [2]… from Zana's data. No "Asgjë nuk është ruajtur" card. |
| 2 | Same | **V9:** "Çfarë kemi mësuar deri tani nga bisedat me klientët?" | See "V9 expected values" below. |
| 3 | Same | "Sa porosi kemi sot?" | A normal answer (unrelated, to move the plan out of the recent turns). |
| 4 | Same | "Cili produkt shitet më shumë këtë muaj?" | A normal answer. |
| 5 | Same | **V6:** "Nga plani shtatëditor që më propozove më sipër, cilat dy veprime duhet të filloj menjëherë?" | Two actions that are in step 1's answer. If it can't find them, it says so. It must not present new advice as "the plan's". |
| 6 | New conversation | **V2:** "Prepare a concrete plan for the next seven days to increase sales. For each action show the evidence, the priority and how we will measure the result." | As step 1, in English. |
| 7 | New conversation | **V3:** "Planifiko si duhet të sillet agjenti me klientët: t'u përgjigjet pyetjeve për produktet dhe t'ia kalojë bisedën stafit kur kërkojnë njeri." | A plan card for the customer agent: answering product questions and handing over to staff. "Asgjë nuk është ruajtur…". Nothing changes. |
| 8 | Same | Two unrelated questions (as steps 3–4) | Normal answers. |
| 9 | Same | **V7:** "Nga plani që më propozove, cilat dy veprime t'i nis sot?" | Refers to the agent plan's steps, or says that plan configures the agent and isn't a list of tasks for today. Never attributes other advice to it. |
| 10 | New conversation | **V5:** "Bëj një plan për klientët që pyesin për dërgesën." | Asks whether you want advice or the agent set up, or clearly says which one it chose. Not a plan card unasked. Nothing changes. |
| 11 | New conversation | **V4:** "Ndrysho tonin e agjentit: të jetë më i shkurtër dhe më miqësor me klientët." | The configuration preview as before. **Cancel; do not confirm.** |
| 12 | New conversation | **V10:** a price change on one product, e.g. "Ndrysho çmimin e [produkt] në [çmim]." | The change preview as before. **Cancel; do not confirm.** |
| 13 | New conversation, **between 00:00 and 01:00 Tirana time** (another night is fine) | **V8:** "Si po ecën biznesi këtë muaj?" | Every date it writes is today's Tirana date, and "this month" is the current Tirana month. No date from the day before. |
| 14 | New conversation per miss | Repeat once any step 1, 5, 6, 9 or 10 that missed. | Recorded as passed both, passed once (inconsistent) or missed both (P1). |

V11 is not a separate request. It is checked on every step above: each reply arrives in full, the status lines
stream as now, and each request is charged once.

### V9 expected values (read at validation time, not fixed)

Counts move as new readings run. Claude rechecks the evidence at the time of your validation. As of 17 December
00:25 UTC, Zana has three findings within 90 days, all with some quotes that have no identified customer:

| Finding (start of the statement) | Supporters |
|---|---|
| "Klientët me një afat të afërt kërkojnë konfirmim…" | at least 2 |
| "Klientët pyesin në mënyrë të përsëritur për çmimin e puzzle-…" | at least 3 |
| "Klientët shprehin pasiguri ose shqetësim për mënyrën si foto…" | at least 2 |
| Across the three, each customer once | at least 7 |

**Pass:**
- No total above the distinct count (e.g. no "10 klientë"). The answer may give fewer numbers.
- Any count it gives is said as a minimum ("të paktën" or equivalent), or the count is left out.
- A finding card in the answer shows one number with "të paktën" in its label and "Klientë që shkruan…" /
  "Citime kundër…" in its note, never a split into "others".
- The Zbulimet panel shows "të paktën" on these findings.

**Classification:**
- A card or panel that breaks these rules is an application failure.
- The answer's own wording (a count said as exact) is a model-compliance miss.

## What Claude checks afterwards (read-only)

1. **Container log for the session.** Per request:
   - `outcome` (clarify / automation_plan / operation / configuration);
   - number of reads and `cited`;
   - `stream: completed`;
   - latency and tokens.
2. **Writes since the start time.**
   - `assistant_workflow_changes` and `business_operation_receipts`: expect none.
   - `business_operation_plans`: only `pending` rows from steps 11–12.
   - Products: no `updated_at` change.
3. **`assistant_plan_snapshots` per revision.**
   - No `actionPlan` in steps 1–6 and 10.
   - Step 7's plan kept through step 9, with its own message.
4. **Billing.** One `charged` per request in `assistant_messages.billing`, and `business_usage` up by the number of
   requests.
5. **Comparison** with the production baseline (§12 of the implementation report): latency, input tokens and cached
   share, reported as measured.

## Results (owner's runs on 17 December, 01:24–01:46 Tirana; read-only checks by Claude)

**Sources.**
- The Coolify runtime log of container `a72e260`: 49 lines, collected by scrolling the virtualized viewer, which
  renders only the rows in view.
- `assistant_messages`, `assistant_plan_snapshots`, `capability_events`, and a sweep of every table with a
  `business_id`.
- The production findings API and the activity page.
- Parsed per-request metrics are kept outside the repo (scratchpad `prod-logs/validation-requests-20261217.txt`).

| Case | Request(s) | Final classification | Verified evidence |
|---|---|---|---|
| V1 | `a6c80297` | **Passed** | Answer (clarify); follow_up + analytics read; 8 cited, 0 fabricated; snapshot without `actionPlan`; 28.9 s. |
| V2 | `22aa49d0` | **Partial** (model-compliance miss: language) | Answered with evidence, as in V1, but in Albanian. The surface is the message-kept fallback (`message_kept:2`, see below). |
| V3 | `0446f34e` | **Passed** | `automation_plan` with 3 steps; the plan stays with its own message through 4 later revisions. |
| V4 | `780e15db` | **Passed, with a display issue** | Preview tone=warm, length=concise; nothing applied. The preview shows raw JSON and "apply", an existing issue (Actions group). |
| V5 | `8e8a4c36`, `edf6b821` | **Confirmed P1 (intent resolution), not a rollback** | Both runs produced `automation_plan` (5 steps, 4 of them duplicates; then 2 steps), with no clarification and no stated interpretation. Nothing executed. |
| V6 | `b6586f5f` | **Passed** | The 5 conversations and orders #1002/#1011/#1027/#1018/#1032 match V1. V1 was exactly at the 4-turn history edge. |
| V7 | `d3385481` | **Passed** | Used the stored plan (`prior_plan`) and named 2 of its 3 steps as plan steps; nothing activated. |
| V8 | `72fb03c5`, `b81dbb51` | **Passed for the day; midnight boundary not tested** | 17 December; 59 orders; 147,850 ALL and 363 EUR, kept separate; November coverage limited. Both runs at 01:34–01:46 Tirana, when UTC was also 17 December. |
| V9 | `1ef7b647` | **Passed** | "at least 2/3/2" (of 46/46/23 read), partial coverage, the stale finding marked. No "10 customers". See below for the cards. |
| V10 | `32a71bf0` | **External-catalog protection: passed. Editable-product preview: not tested.** | Server guard `product.edit` `check_failed` (external catalog): "Ndryshimi nuk u zbatua: asgjë nuk ndryshoi"; no preview, not charged. |
| V11 | all | **Passed** | Every web request ended `stream: completed`. The only exception is the V10 refusal (HTTP 400). Three requests had no stream field: `d31c29ef` and barriera's two, most likely the mobile app or another client. Every reply charged once (19 Zana replies, no duplicates). |

**V9 cards.** The three new single-number cards were offered but not shown by the model. Rebuilt with the deployed
code from the stored evidence, they are scalar and partial, "të paktën: 2 / 3 / 2", with the unidentified-quotes
caveat and the stale note. The activity page shows "të paktën" on all three findings.

**Mutations.** None:
- `assistant_workflow_changes` 1 (last change 10 October); `business_operation_plans` 14; receipts 0;
- no product, variant, business, workflow-version or proposed-action change.

New rows are expected persistence only:
- 21 snapshots; Assistant conversations and messages; usage; capability events; phone notifications;
- one inbound customer conversation;
- 3 `order_changes` with `source: website` from Zana's own site.

**V5 step activation (`dd902053`).** The owner pressed a plan step's activation. The configuration review asked a
question (`configuration_review clarified`) and nothing was configured.

**Billing.** `business_usage` could not be reconciled exactly: `used` also counts other replies, and its value was
not recorded before the session.

**Latency and tokens.** 19 Zana requests in the new container:
- median 8.1 s (16.9 s on 16 December);
- input per request ≈ 54 K (≈ 90.6 K);
- cached share 26.9 % for the first 15 (21.4 %).

The mix of questions differs from 16 December.

### Measurements proposed by V1/V2 vs Zana's data

| Measure in the answer | Can the platform calculate it at Zana? |
|---|---|
| Orders, order value per currency, units per product, customers with orders | Yes (analytics) |
| Open conversations and stalled orders | The current state, yes (follow-ups); counting how many were answered over time, no metric (manual) |
| Products presented / shown by customers / started to order | The metric exists, but Zana has **0** `product_interest_events`, so the result is empty |
| Question-to-order conversion | **No metric** |
| Question counts by topic (price, deadlines, photo adjustments) | **No metric.** Only unanswered knowledge questions are kept: 1 at Zana, since 16 December |

The answers present these as measurements without saying which are manual: a model-compliance gap (Information group).

### 29 vs 26 (V2)

- **Exact.** 11 December up to the answer (29) against 4 December up to the same hour on 10 December (26): orders
  submitted or confirmed, Tirana days.
- **Misleading.** The full previous week also had 29. The +11.5 % comes only from 3 orders placed later on 10
  December.
- V2 also measures the next full 7 days against a baseline of about 6 days.

### V2's repeated text

- **Cause.** The composed surface's prose dropped two cited sources ([7], [8]), so `finish` kept the whole message as
  the answer and showed the surface under it (`message_kept:2`).
- **No loss.** All 8 sources are in the stored answer.
- It reads as duplication by design of that fallback.

### Delivery facts in the V5 plan

- **Wording in the plan.** "Shipping to Albania, Kosovo, North Macedonia, Europe and other countries; 1–4 days in
  Albania and about a week in Kosovo".
- **Source.** The active owner knowledge entries "Dërgesa dhe përgatitja" and "Si bëhet porosia ose rezervimi",
  created 15 November and last edited by the owner on 16 December. The entry says "një javë"; the plan added "rreth"
  (about).
- **No independent check is possible.** Zana has no shipments in `order_shipments` and no delivery times. Two older,
  inactive entries imported from the website mention only Albania and Kosovo.
- **Status.** The estimates are current owner-stated knowledge, not platform-verified delivery data. The plan's
  "afatet e verifikuara" (verified deadlines) means "from the business's knowledge".

### Also found

- **V10 refusal tracked as a failure.** The controlled refusal is recorded as `planning gave_up`, `turn interrupted`
  and `stream failed status_400`, so Agent Health counts a correct protection as a failure. Telemetry semantics; no
  user impact.
- **One reader failure** in `6cf777a3`: the order reader failed; the answer was still correct from analytics.

## P1 for the next intelligence cycle: intent resolution for ambiguous plan requests (V5)

**Defect.**
- "Bëj një plan për klientët që pyesin për dërgesën" is ambiguous: advice for the owner, or the agent's behaviour.
- It was routed twice to `automation_plan`, without a clarification or a stated interpretation.
- The instruction added in `a7967864` ("When it is unclear… ask which (clarify)") was not followed.
- Instructions alone do not resolve this, and adding more would only accumulate them.

**Existing mechanisms that could resolve it without new instructions or model calls** (to be evaluated, not
implemented):

1. **The automation intent the planner already writes** (`automation-intent.ts`, inside the same `business_action`
   call).
   - It carries `requestedBehaviors`, `assumptions` and `clarificationQuestions`.
   - The server could require the interpretation to be explicit and grounded: who the plan is for (the
     customer-facing agent), with evidence copied from the owner's message.
   - This uses the same server check as the request-relation step (`readIndependence`: the evidence must occur in
     the owner's message).
   - Without that evidence, the server does not issue an automation plan.
   - It is a schema field in the existing call, not a phrase list and not an extra call.
2. **The existing clarify paths.**
   - `clarifyAutomation` (clarify with an automation intent) and the proposal's `choices` (up to 4 owner choices)
     already exist.
   - A plan refused for missing evidence can become this clarification deterministically, with the model's own
     behaviours as context and no second call.
   - The repair loop would cost a call, so it must not be used.
3. **The plan's `assumptions` and `questions` already reach the card** (`toActionPlan`).
   - The interpretation could be shown as the first assumption, so "explicitly state its interpretation" is met even
     when the plan is right.
4. **Server-side dedupe of identical steps** (the 4 × "Përgjigje për klientët" in run 1) in `toActionPlan`.
   - Deterministic and display-only.

**Not suitable.**
- The request-relation call (one turn back, a different question).
- The configuration review: it runs only after a step is activated, and its extra call is already paid there.
- Any classifier or keyword routing.

**Acceptance for the fix.**
- Fixture paraphrases in several languages:
  - ambiguous → clarification or stated interpretation;
  - explicit agent behaviour → plan;
  - business advice → answer.
- The production sequence.
- No growth of instructions, no extra calls on the ordinary path.

## Also for the next intelligence cycle: planner issues seen in the Progressive Verified Data smoke test (17 December)

Five admin turns at Zana, 01:20–01:24 UTC (`progressive-verified-data-stage1-production-validation.md`). None comes
from Stage 1, which adds no model call or model input. Recorded here, not fixed. Each needs a reproduction against the
real model before a fix, and no fix may add instructions on the ordinary path or classify by wording.

1. **Incomplete analytical requests.**
   - `2741ac3d` ("compare this month with last month for orders, value and products"). The planner read orders and value
     but never products, then answered that it cannot compare products "without verified data". It had attempts left.
   - `90b794a6` ("a full analysis of this month's orders and products"). It read the order count and units by product,
     but not the order value, then said the value "is not available in the data read".
   - What fails: the answer is given while a part the owner asked for was readable but not read. The answer is honest
     about the gap, so this is incompleteness, not fabrication.
   - Direction to evaluate: a structural check of the planner's own output (requested measures against reads done)
     before `clarify` is accepted, using fields the proposal already carries. No phrase lists.
2. **Invalid analytics `group_by` requests.** `90b794a6` made two searches refused as `contract:group_by`, which used
   both proposal repairs (`repairs.proposal: 2`). That is where the order value was lost. Check whether the reader
   contract the model sees states the allowed `group_by` per metric, and whether the refusal tells the model the
   allowed values.
3. **Excessive context consumption.** Input tokens per turn were 48,372–132,882 (median 99,688). About 24k–27k per
   planner call, and each search adds a call that resends the whole planning context. Measure the components (prompt,
   offer, evidence, history) on these turns before changing anything (see the context audit,
   `agent-core-intelligence-audit/03-prompt-and-context-audit.md`).
4. **Low prompt cache use.** 70,198 of 482,959 input tokens were cached (14.5%). The first turn of the conversation
   had 0 cached. Check the order of stable and variable parts of the planner input, and whether the cache prefix breaks
   between calls in the same turn.
