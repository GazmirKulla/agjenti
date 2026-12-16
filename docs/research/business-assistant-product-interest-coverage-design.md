# Product-interest metric coverage per business: design (P1.4)

2026-12-16. **Design only.** No migration, production change or code. Branch `fix/assistant-analytical-correctness`.
Implementation needs approval: it changes the `assistant_analytics` RPC, so it needs a migration.

## 1. The defect (confirmed, read-only production)

**Recording.**
- `products.presented`, `products.referenced` and `products.requested` are recorded by `recordTurnInterest`.
- That runs only after a **committed customer-agent turn** (`handle-inbound.ts`, after `commitTurn`).
- A turn skipped as `auto_reply_off`, `conversation_paused` or `conversation_closed` records nothing.

**Coverage.**
- Coverage is one platform-wide row: `assistant_record_coverage.product_interest.since`, which is 12 Dec 14:11.
- `assistant_analytics` uses `coveredFrom = greatest(businessSince, since)` for every business.
- Result: for a business whose agent did not reply, a period after `since` reads as **complete with zero**.

**Production, counts only, all businesses since `since`:**

| Current `auto_reply` | Agent replied (outbound `source='agent'`) | Interest events | Businesses | Inbound messages |
|---|---|---|---|---|
| off | no | no | 22 | 799 (Zana Store: 794, all `ignored: auto_reply_off`) |
| off | yes | yes | 2 | 85 |
| off | yes | no | 1 | 5 |
| on | no | no | 2 | 0 |

**What the table shows.**
- **The current setting misstates history.** The two businesses with events have auto-reply **off today**; it was
  on earlier in the period.
- **No history of the setting exists.** The toggle routes (`api/mobile/auto-reply`, admin) record no event.
- **A per-conversation pause also stops collection.** A staff hand-off sets `paused` / `auto_reply=false`.
- So neither the current business setting nor the platform start date can establish coverage.

## 2. The six states to distinguish

| State | Meaning | Owner-facing consequence |
|---|---|---|
| **Observed zero** | The collector ran on the customer turns of the period and recorded nothing | "0", a real zero |
| **No observation** | No customer turns in the period, so there was nothing to observe | "no customer conversations in this period", not 0 |
| **Partial coverage** | The collector ran for part of the period (started inside it, or the agent replied only for part) | The value with "incomplete: recorded only from … / only in N of M conversations" |
| **Unknown coverage** | Coverage cannot be established (the platform row is missing, or the reading failed) | Not recorded, as today before `since` |
| **Collection disabled** | Customer turns arrived, the agent committed none (auto-reply off, or every thread paused) | "not recorded for this business: automatic replies were off"; never 0 |
| **Enabled, not yet sufficiently observed** | The collector ran on too few turns to read zero as absence | The value with a low-observation note; zero is not called absence |

## 3. Smallest safe correction: derive coverage from what already exists

**Signal:** the business's own committed agent turns in the period, per conversation and time:
- **outbound `messages` with `source = 'agent'`**, a core record (not telemetry), indexed by conversation and time;
- against **inbound `messages`** in the same period.

This needs no new table, no setting history and no backfill.
- A committed turn with `no_reply` writes no outbound message. Such turns are a small undercount, which errs toward
  "partial", never toward a false zero.
- Capability events (`customer.reply sent|ignored:<reason>`) give the *reason* when collection was off. But they are
  telemetry with no retention guarantee, so they explain the state and never decide it.

**Rule** (inside `assistant_analytics`, for the three `products.*` metrics only; other metrics are unchanged).
Over the period ∩ [`since`, now):
- `inbound`: customer messages;
- `replied`: those that have an agent outbound message in the same conversation after them and before the next
  customer message (a committed agent turn);
- `first_replied_at`: the first such turn at or after `since`.

| Condition | State |
|---|---|
| no platform `since` row, or the read failed | unknown |
| `inbound = 0` | no observation |
| `replied = 0` | collection disabled; the reason is from the latest `customer.reply ignored` reason, when present |
| `replied < inbound`, or `first_replied_at` > period start | partial: `coveredFrom = first_replied_at`, plus `observed: replied/inbound` |
| `replied = inbound`, and `replied` below a minimum | enabled, not yet sufficiently observed |
| otherwise | observed (a zero is an observed zero) |

**Threshold.** The minimum for "sufficiently observed" (for example, 20 committed turns) is a product decision.
Without one, the state reduces to *observed* with the counts shown, and the model is told not to call a zero over few
turns "absence".

**Reuse.**
- the `coverage` field the analytics result already carries (`coveredFrom`, and `coverageOf` → none, partial or
  complete in `analytics/result.ts`);
- the reader's existing `coverage_partial` reason;
- the existing `not_recorded` status for "collection disabled".

New fields would be added to the RPC's JSON (`collection: {state, inbound, replied, reason?}`), not new tables.

## 4. Historical setting changes

There is no stored history of the auto-reply setting, and none is needed. The rule reads what *happened* (committed
turns), not what the setting was. That covers both setting changes and per-conversation pauses. A setting turned
off mid-period yields *partial*, with the replied share; turned on mid-period, *partial* from `first_replied_at`.

## 5. Migration implications (for approval)

- **One migration:** `create or replace function public.assistant_analytics(...)`, with the same signature and grants
  and a `products.*` branch that computes `collection`.
  - The latest definition is `20261221130000_drop_leads.sql`.
  - Rollback: re-create it from that file.
- **Cost.** Two counts over `messages` per `products.*` query, bounded by business and period. The existing
  `messages(conversation_id, created_at)` index serves the join. Measure on the largest business before applying.
- **Server.**
  - `analytics/result.ts`: map `collection.state` to coverage, or to `not_recorded` with a reason.
  - `catalog.ts`: `completeness` text.
  - One contract sentence; no prompt section.
- **No backfill, no new table, no writes.** It is read-only over existing records. The platform `since` row stays: it
  still bounds when the recorder existed.
- **Tests.** Fixtures for each of the six states, plus a business whose setting changed mid-period. This follows the
  pattern of the `assistant_analytics` local database tests.

## 6. Not decided here

- The minimum for "sufficiently observed".
- Whether `conversation_paused` threads count as disabled collection or are excluded from `inbound`. Recommendation:
  exclude them, since staff handled them, and say so.
- Whether other agent-dependent metrics share the rule. `products.requested` already says "orders taken by staff or
  the website without the agent are not here".
