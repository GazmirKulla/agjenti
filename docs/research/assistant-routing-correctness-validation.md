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
