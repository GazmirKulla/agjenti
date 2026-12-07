# Proactive 2A — P0 stabilization: what is still open

Status on 2026-12-07, when the P0 work was merged into main. **P0 is not closed.** P1 has not started.
Evidence: `docs/aib/evaluations/2026-12-07-2a-live/` (first live run) and
`docs/aib/evaluations/2026-12-07-p0-stabilization-live/` (re-evaluation with a judge).

## What the merge brings
- One current state per order (`orderCurrentState`, src/lib/orders/status.ts) for 2A, the inbox suggestion and the
  customer agent. Live AIB: no contradictory "delivered / not known to be shipped" reply (0/8), no delivery claim
  without a fact.
- 2A: a quote must support the outcome; no reading attributed receipt to the customer (0/20).
- AIB: the whole customer order-status path runs on synthetic orders; reports show unjudged criteria; judge spend
  counts toward the cost limit.

## Open
1. **Tracking code dropped (customer agent).** For a parcel in transit the reply said "on its way" without the courier
   or the tracking code (AIB 2/2). The code was in the data the reply was composed from. Before P0 (composer probe,
   `succeeded` receipt, earlier prompt) both were given (2/2). Two differences, not separated:
   - AIB only: the isolated read's receipt is `simulated`, and the reply prompt requires saying a simulated effect was
     simulated; every AIB reply carried that disclaimer. Production receipts are `succeeded`.
   - Production too: the new line in prompts/agjenti-i-klienteve/pjeset/aftesite/porosite.md ("tell that state … say
     nothing beyond it … A tracking code or link exists only in shipment") may read as "give only the state".
   Not a false claim; a less useful reply if it happens in production. Not verified in production. Next: check the
   next production order-status replies with a parcel, and/or a small paid A/B of the composer with a `succeeded`
   receipt (old vs new line), then make the prompt say to give the courier and tracking code when shipment has them.
2. **AIB receipts are `simulated`.** The benchmark's customer replies differ from live ones by the simulated
   disclaimer. Options: a receipt kind for synthetic reads that the reply treats as real, decided in the orchestration
   contract (test mode accepts only simulated/failed today). Until then, customer-reply wording in AIB is not fully
   representative.
3. **"E përcjellë" told without its meaning** (AIB 1/2): the agent gave the label, not that the business received the order.
4. **2A quote for "nothing needed" on a flagged order** (3/20 judged unsupported): when the customer said nothing about
   the order's progress, the contract still requires a quote, so the model quotes the closest line. Contract decision:
   allow no quote when the outcome rests on order facts in basis.
5. **2A reason does not separate a declined extra offer from the open order** (2/2): outcome right, reason incomplete.
6. **Judge** (gpt-5.5) not calibrated against people and inconsistent on `quote-supports` (same quote passed once,
   failed twice). Judge cost dominates a live run (about $0.02 per judged attempt).
7. **Coverage:** 4 customer order-status scenarios, 10 paired 2A cases, no held-out set for either.
8. Orders in stored conversation state read before the merge keep the old order-status shape (`status`,
   `status_meaning`); a new status question reads again, so only a reply in the same instance could see it.
