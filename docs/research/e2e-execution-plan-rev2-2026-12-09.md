# End-to-end execution: what exists, what is missing, the plan

2026-12-09. **Revision 2**, for approval. Nothing has been changed: no code, migration, deployment, paid evaluation or
production write. The facts come from read-only production queries made today and from the code.

**What changed since revision 1.**
- The owner rejected Zana Store as the reference for order outcomes. Zana sends its orders to its own website through a
  prompt-configured integration, so its missing website statuses say nothing about other businesses.
- Agjenti serves two kinds of business:
  - **native**: about 95% of the expected customers; orders and their progress live only in Agjenti;
  - **integrated**: the business connects its website.
- Hybrids are normal. One business may accept orders in Agjenti, prepare them on its website, deliver them through a
  courier and take payment through another provider.
- Step 1 is therefore rewritten around the native order lifecycle (§2–§3), studied as separate dimensions.
- §0, §1, C2 and C4 are kept. C1 now reads the dimensions. C3 ("why Zana's website sends no status") is withdrawn as
  a blocker.

## 0. Production facts

**All businesses, orders (today):**

| Fact | Value |
|---|---|
| `orders` | 50: Zana 44 `submitted` (44 with a website id, 8 with a website status), Filiz 3 `confirmed`, barriera 3 `confirmed` |
| Entered by staff by hand (`payload.source = manual`) | 46 |
| `order_submissions` | 47: 44 `accepted` (website), 3 `local_only` (native) |
| `process_order_reviews` (agent orders waiting for staff) | 2 |
| `order_changes` (edits) | 36 |
| `order_shipments` | 3, all Express 24 (2 `created`, 1 `uncertain`) |
| `order_shipment_events` | 24. Labels seen: U krijua, Anuluar, Në Shpërndarje, Dorëzuar, Arketuar, Në Magazinë, Problematike, Në Pritje |
| Orders with a payment, fulfilment or delivery choice stored | 0 |

**Zana Store (from revision 1, still true):**
- automatic replies are off in 369 of 381 conversations;
- the agent has made no real order, only owner tests;
- `conversation_states.status` stays `in_progress`; the real process status is in the snapshot.

## 1. Does the system already support the objective?

Unchanged from revision 1, except one row: **"Verify the result"**. Website acceptance and reconciliation exist. Order
progress after acceptance is **missing for native businesses**: there is no place to record it (§2).

The four missing connections still stand:
1. a definition of "done" past the handover;
2. an end for a stalled process;
3. one read that follows a process to its real outcome;
4. learning from that outcome.

Connection 3 now depends on §2–§3.

## 2. The order today, by dimension (read-only investigation)

### 2.1 What exists

| Dimension | What exists in the database and code | Native business | Integrated business |
|---|---|---|---|
| **Order** (created, confirmed, accepted, cancelled) | `orders.status`: `draft`, `confirmed`, `submitted`, `failed`, `pending_reconciliation`. An agent order needs staff confirmation (`process_order_reviews`). Staff orders are created already confirmed. Edits go through `order_changes` (`pending`, `accepted`, `rejected`, `uncertain`; one open per order). | Created and confirmed: **yes**. Accepted: implicit, staff create or confirm it. **Cancelled: missing.** The only way out is a hard delete (`removeOrder`, owner only, for tests or mistakes), which also removes the history. | Accepted or refused by the website: **yes**. Cancelled on the website: seen only as "removed there" (`external_removed_at`). |
| **Fulfilment** (preparing, ready, fulfilled) | `orders.external_status` with its label and time. This is the website's own status key (≤ 40 characters), latest value only, never older than the stored one. | **Missing**: nothing to record. | **Partial**: the status key is the website's own, with no declared meaning, and its history is not kept. |
| **Delivery** (shipped, in transit, delivered, failed, returned) | `order_shipments` (one per order: `order_shipments_order_id_key`) with `carrier_status_id`, label and time. `order_shipment_events` keeps every courier notice, with its source (`webhook`, `refresh`, `create`). | **Exists only with a courier account.** Own-van delivery or pickup: missing. | Shipped by the website, never from Agjenti. |
| **Payment** (unpaid, paid, refunded) | `orders.payment` holds the chosen method (`cash_on_delivery`, `bank_transfer`, `pok`, `pay_on_pickup`). It is never a payment state, and it is empty in all 50 orders. The courier's "Arketuar" (cash collected) appears only as a courier label. | **Missing.** | **Missing.** |
| **External execution and reconciliation** (submission, acceptance, rejection, uncertainty) | `order_submissions` (`local_only`, `accepted`, `rejected`, `pending_reconciliation`, with `confirmation_id`, `attempt_id`, `rejection`, `reconciliation_evidence`, `executor_kind`). `order_shipments.state` (`sending`, `created`, `failed`, `uncertain`). | `local_only`: **yes**. | **Yes, complete.** |

### 2.2 Findings

1. **`orderCurrentState` resolves dimensions by time.** It takes the website status or the courier status, whichever
   is newer, and falls back to `orders.status` otherwise. A website "printing" recorded after a courier "Dorëzuar"
   would show the order as printing. This is the defect the owner described. Its readers:
   - the customer agent's order-status answer (`own-orders.ts`);
   - every owner reading (`orderFacts` → 2A, 2B, Phase 3–4);
   - the inbox.
2. **No source status has a declared meaning.**
   - Website statuses are the website's own keys.
   - Courier statuses are numeric ids, with labels.
   - Readers get the label and must not interpret it (AGENTS.md).
   - So no code can tell "delivered" from "in transit" today.
3. **History is kept only for the courier.** The website status keeps only its latest value, and `orders.status` keeps
   no history. A process outcome and learning need the sequence, not just the last value.
4. **One shipment per order.** A return parcel, a second parcel or a re-shipment cannot be recorded.
5. **Cancellation is a delete.** A cancelled order loses its items, changes and history. The stock rules
   (`sync_order_stock`) and the lead rule (`win_lead_on_purchase`) depend on `orders.status`, so any cancellation
   design must keep them right.
6. **The process-to-order link already exists.** The `order.create` action id is `order_submissions.confirmation_id`
   (`orchestration/order.ts`, `reconcile`), and `order_submissions.order_id` points to the order. Revision 1's "confirm
   the confirmation-id link" is answered: **yes, no write needed**. Staff orders (46 of 50) have no process instance,
   as expected.
7. **The stalled-order detector reads only `orders.status` and `orders.updated_at`** (`attention-detectors.ts`): an
   order is stalled after 48 h in `confirmed` or `submitted`. Website and courier statuses do not change
   `orders.updated_at` (there is no trigger), so an order that moves along at the courier can still be flagged.
8. **Data defect.** One `order_shipment_events` row stores the courier's whole JSON answer as its label (`{"wisata":
   …}`). The parsing of one courier answer is wrong. This is a small separate fix, not part of this milestone.

### 2.3 What is genuinely missing (native first)

Everything else in §2.1 exists or is partial. Only these are missing:
- **Recording progress by hand:**
  - a cancellation that keeps the order;
  - preparation, ready and fulfilled;
  - delivery done by the business itself, or a pickup;
  - paid and refunded.
- **A declared meaning for external statuses** (courier ids, website keys), so they can count as evidence for a
  dimension without reading their text.
- **More than one shipment per order** (return, re-shipment).
- **A derived state per dimension**, in place of the latest-wins headline.

## 3. Proposal: dimensions as evidence, not a new state machine

### 3.1 Challenge first: is there a simpler mechanism?

| Option | Verdict |
|---|---|
| **A. Add values to `orders.status`** (`cancelled`, `fulfilled`, `delivered`…) | Simplest, but it puts every dimension back into one column, so a courier event and a website status would overwrite each other again. **Use it only for cancellation**, which belongs to the order dimension itself (see 3.4). |
| **B. Reuse `order_changes` for progress** | It is a request-to-change log with one open request per order, a before/after diff and website acceptance. Progress is not a change request, and the unique index would block it. **Rejected.** |
| **C. Reuse `order_shipment_events` for everything** | It is keyed to a parcel. Fulfilment and payment have no parcel. **Rejected**, except that it stays the delivery evidence. |
| **D. One append-only evidence log for what has no home today, plus a pure derivation over all sources** | One small table, no engine and no new job. The existing sources stay where they are; the log holds only what has no place today: manual progress and the website status history. **Recommended.** |

### 3.2 The model

- **Evidence**, one record per observation, from one of these sources:
  - **staff**: in Porositë;
  - **agent**: only when the customer reports it, through the existing semantic interpretation with a structured
    result, and never authoritative alone;
  - **website**;
  - **courier**: the existing `order_shipment_events`;
  - **payment provider**: later.

  Each record has a dimension, a normalized state from a closed list, the time it happened, who recorded it and a
  reference to its source. Nothing is overwritten.
- **Derivation:** a pure function in the place of `orderCurrentState`, with one result per dimension, computed by the
  rules in 3.3 and 3.5. Its result keeps today's `currentState` shape as a headline, so no reader breaks, and adds
  `dimensions` with each value's source, time and any conflict.
- **No new engine.** Writes go through the existing order operations path and its receipts; reads are pure functions
  and SQL. No new job: courier and website statuses already arrive through existing paths, which add an evidence row
  alongside what they write now.

**Normalized states** (closed lists; the UI words are configurable labels):

| Dimension | States |
|---|---|
| Order | `confirmed`, `accepted`, `cancelled` |
| Fulfilment | `preparing`, `ready`, `fulfilled` |
| Delivery | `shipped`, `in_transit`, `delivered`, `failed`, `returned` (+ `picked_up` for pickup) |
| Payment | `unpaid`, `paid`, `refunded` (+ `partially_refunded` later if needed) |

**How external statuses get a meaning, deterministically and without reading text:**
- **Courier:** a per-provider table in code, from the courier's numeric status id to a state, because the ids are the
  courier's fixed API values. An unmapped id is kept as evidence with state `unknown` and shown by its label; it never
  counts.
- **Website:** the integration contract lets a website declare a `stage` for each of its statuses (an optional field,
  in the style of contract 2.1's `fulfillment`). Undeclared statuses stay `unknown`, as today.
- **Courier "Arketuar"** (cash collected): it gives the payment state `paid` when its id is mapped as payment, so one
  courier notice can count for two dimensions without any text being read.

### 3.3 Who is authoritative, per dimension

Authority is decided per business and per order from configuration and facts, never from timestamps:

| Dimension | Authoritative source |
|---|---|
| Order | Agjenti (staff, the agent's confirmed process). The website, when the order was sent there: acceptance, refusal, removal. |
| Fulfilment | The website, if the order was accepted by a website that declares fulfilment stages; otherwise staff. |
| Delivery | The courier, when the order has a parcel; otherwise staff (own delivery, pickup). |
| Payment | The payment provider when one is connected (none today); the courier for cash on delivery; otherwise staff. |

**Manual updates and external events:**
- Staff may always record evidence.
- In a dimension with an external authority, a manual record that contradicts it does not replace it. The dimension
  shows a **conflict** with both values, until staff resolve it with a record marked as an override, with a reason.
- A later external event does not silently undo a manual override. It reopens the conflict.
- **Dimensions never overwrite each other.** A website "printing" after a courier "delivered" leaves delivery
  `delivered` and fulfilment `preparing`. That is itself a conflict worth showing, because delivered implies fulfilled.

### 3.4 Transition rules

Transitions are validated by the server when evidence is recorded by staff or the agent. External evidence is always
stored, and an impossible transition becomes a conflict instead of being refused.

- **Order:**
  - `confirmed → accepted → cancelled`, or `confirmed → cancelled`;
  - `cancelled` is final for the agent; staff can reopen it, as an override.
- **Fulfilment:**
  - `preparing → ready → fulfilled`;
  - skipping a step is allowed: a pickup can go straight to `fulfilled`;
  - going backwards only as an override.
- **Delivery:**
  - `shipped → in_transit → delivered`;
  - `failed` can go back to `in_transit` (a new attempt);
  - `delivered → returned`;
  - each parcel has its own sequence, and the order's delivery state is derived over its parcels (all delivered →
    `delivered`; any returned → `returned`, with which parcel).
- **Payment:** `unpaid → paid → refunded`.
- **Cancellation:**
  - it is the order dimension's `cancelled`, kept as an evidence state **and** as a new `orders.status = 'cancelled'`
    value;
  - the existing stock and lead rules read `orders.status`, so `sync_order_stock` releases stock for `cancelled`, and
    `win_lead_on_purchase` already ignores statuses outside its list;
  - this is the only change to `orders.status`. Hard delete stays for tests and mistakes.

### 3.5 Multiple shipments, returns and conflicting evidence

**Today:**
- one parcel per order;
- no returns;
- a conflict is settled by whichever source is newer.

**Proposed:**
- drop the unique `order_id` index on `order_shipments` (keep `request_id` and tracking uniqueness), and give each parcel
  a purpose: `delivery` or `return`;
- returns are a delivery state backed by a return parcel, or by a staff record when there is no courier;
- conflicts are shown, never auto-resolved by time.

### 3.6 The owner's interface stays one line

Porositë and the order card show **one sentence**, derived from the dimensions with a fixed order of importance: a
conflict, then cancelled, then the delivery, payment and fulfilment state.

Example: "Dorëzuar · Paguar me korrier". A dot marks a conflict or a dimension that is still open.

Staff record progress with **one "Përditëso" button**, which offers only the next valid states of the dimensions this
business manages itself. A business without a website or courier sees order, fulfilment, delivery (own) and payment.
A business with a courier does not see manual delivery steps unless it overrides.

### 3.7 Linking processes, confirmations, orders, receipts and history

The chain already exists: process instance → `order.create` action (id) → `order_submissions.confirmation_id` →
`orders.id`, with `order_changes`, `order_shipments` / `order_shipment_events`, transport receipts and capability
events beside it. The evidence log carries `order_id` and its source reference (the receipt or event id), so
`process_outcomes` (C1) needs only joins. Staff orders with no process are outcomes of the business, not of the agent,
and stay out of agent metrics.

### 3.8 Compatibility

- **Kept as they are:**
  - every `orders.status` value and its meaning;
  - `order_submissions` and its reconciliation;
  - `order_changes`;
  - the website status columns;
  - `order_shipments` and its events.
- The evidence log is **added beside** them, and the existing writers add one evidence row each:
  - `recordExternalStatus` (website);
  - the courier webhook and refresh;
  - submission and acceptance.
- **Backfill** (optional, separate approval):
  - courier events → delivery evidence;
  - the current website status → one fulfilment row;
  - `orders.status` → order evidence.
- The derivation's result keeps today's `currentState` fields, so the customer agent, 2A, 2B, Phase 3–4 and the inbox
  keep working while they move to `dimensions` one at a time.
- Business configurations and integrations need nothing. A website that declares no stages behaves as today.

## 4. The connections, revised

**C1. Process outcome** (`process_outcomes(business, since)`, read-only SQL function). It reads the existing chain
(§3.7) and the dimensions:

| Code | Rule |
|---|---|
| `fulfilled` | not cancelled or returned, and delivery is `delivered` or `picked_up`, or fulfilment is `fulfilled` when there is no delivery |
| `in_fulfilment` | accepted, not cancelled, not yet fulfilled or delivered |
| `awaiting_staff` | handed over, and staff have not decided (`process_order_reviews`) |
| `rejected` | refused by staff or the website (reason from `rejection`) |
| `cancelled` | order `cancelled`, or the customer cancelled the process |
| `returned` | delivery `returned` |
| `failed` | the action failed, or reconciliation is unknown |
| `handed_off` | the process went to a person |
| `abandoned` | C2 |
| `conflict` | a dimension in conflict: counted apart, never as success |

- **C2. Stalled processes.** Unchanged.
- **C3. Withdrawn.** Zana's website status is an integrated-business question (§9), not a blocker for the native
  lifecycle.
- **C4. Learning from outcomes.** Unchanged, and it now has reasons by dimension: "returned 3", "conflict between the
  website and the courier 2".

## 5. The representative process

A personalized puzzle at a **native** business, with no website and an optional courier. The order of the stages is
unchanged:
- stages 1–6 exist;
- stage 7 is staff confirmation;
- stages 8–9 become:
  - 8: preparing → ready (staff);
  - 9: shipped → delivered (courier or staff) and paid (courier "Arketuar" or staff).

The same process at an integrated business takes stages 8–9 from its declared website stages.

## 6. Validation

- **Deterministic, no paid calls:**
  - unit tests for the derivation and the transition rules: every dimension, conflicts, overrides, several parcels and
    returns;
  - the courier id map tested against the real labels seen in production;
  - SQL tests for the migration: stock released on cancellation, leads untouched, privileges, idempotent backfill,
    rollback.
- **Compatibility:** a snapshot of `orderFacts` and `currentState` for all 50 production orders, before and after,
  with every difference explained. Only the latest-wins cases should differ.
- **Customer agent:**
  - order-status answers in AIB with orders in several dimensions: paraphrases, more than one language, a question
    while a conflict is open;
  - the agent must say what the evidence shows, never resolve a conflict.
- **V1 / V2 / V3** as in revision 1.
  - V1 adds lifecycle scenarios: cancel, return, failed delivery.
  - **V3 is moved to a native business** that agrees. Zana remains possible for understanding and process continuity,
    not for outcomes.

## 7. Metrics

As in revision 1, with two changes:
- `conflict` and `returned` are reported apart;
- end-to-end completion no longer waits on C3.

## 8. Implementation and order

| Step | What | Change | Approval |
|---|---|---|---|
| 1 | This investigation and design | read only (done) | this document |
| 2 | Evidence log, `orders.status = 'cancelled'`, more than one parcel per order, derivation function, courier id map, writers adding evidence; customer agent and owner readings move to `dimensions` | migration + code, switch off | migration, deploy |
| 3 | Porositë: one-line state and "Përditëso" | code | deploy |
| 4 | C1 + C2 on the dimensions; Agent Health section; capability report | migration (function) + code | migration, deploy |
| 5 | V1 scenarios; compatibility snapshot | tests | — |
| 6 | V3 pilot at a native business | staff action | business agreement |
| 7 | C4 + learning on ≥ 20 real outcomes | code | deploy |

**Migration implications:**
- one new table, with RLS, privileges as for the other order tables, and service-only writes through definer
  functions;
- one new `orders.status` value, with `sync_order_stock` updated;
- one dropped unique index plus a purpose column on `order_shipments`.

**Rollback:**
- drop the table and the column;
- restore the index (possible only while no order has two parcels);
- remove the status value after moving its orders back.

Every existing activation, configuration and scheduled job stays as it is.

## 9. How the evidence serves the rest

| Consumer | What it gains |
|---|---|
| Process Outcomes | real "done" by dimension (C1) |
| Customer Agent | the order-status answer from evidence per dimension, with a conflict stated as open rather than guessed |
| Business Assistant | "which orders were returned this month", "paid but not delivered", from structured states |
| Proactive Intelligence | the stalled-order detector reads the last evidence in any dimension instead of `orders.updated_at` (§2.2, finding 7); new cases: a failed delivery, a long conflict |
| Learning | reasons by dimension and step; returns and conflicts as outcomes, not noise |

## 10. Separate observations, out of this milestone

- **The Zana integration is named in the engine:**
  - `src/lib/integrations/zana.ts` is imported by the order-status route (`changeExternalOrderStatus`, `STATUS_KEY`);
  - AGENTS.md forbids business-specific exceptions in the engine;
  - recorded, not refactored here; it belongs to the integrated-business work, with C3.
- **Courier event label holding raw JSON** (§2.2, finding 8): a small parsing fix.

## 11. Decisions for the owner

1. **Option D** (one evidence log), or a narrower start: only cancellation plus manual progress, without the website
   history.
2. **Cancellation:** keep hard delete for tests and mistakes, next to the new `cancelled`.
3. **Payment** in the first step, or after: no payment provider is connected yet.
4. **Which native business** runs V3.
