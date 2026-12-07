# Handoff: Agent proposes order changes (WIP)

Branch: `claude/order-change-requests-wip` (not on main). Read `AGENTS.md` first. No phrase lists: the model fills structured facts and the server validates them.

## Goal (approved by the user)
1. A customer asks in the chat to change details of an order they already placed (name, phone, city, address, note), for example Fitnete, #1037 / web #558, sending a new address.
2. The Agent understands it from meaning, picks the order from the customer's own orders, collects the new values, and shows a review. After the customer confirms, it records a **request for staff**. Nothing changes on the order yet.
3. In the conversation panel, staff see "Agjenti propozon: #1037 · Adresa: … → …" with **Prano / Refuzo**. Prano goes through `amendOrder` (the same path as the order editor; Zana accepts or refuses). The Agent never tells the customer the order changed.
4. Items and quantities are not in scope (staff only).
5. Tests: paraphrases, other languages, a question in between, two orders (ask which), an order removed on the web or not changeable. Tracking and the report are updated.

## Already on main
- "Ndrysho porosinë" under each order card in the chat (`conversation-panel.tsx` uses `OrderEditor`).
- `ConversationContext.orders[]` has `removedFromWebsite` and `websiteOrderNumber` typed.

## Done on the WIP branch (does not compile yet)
- `src/lib/orchestration/order-manage-definition.ts`: fields (prefix `orderm_<digest>`), steps (resolve changeable → collect order → resolve current → collect `detail` (choices) → resolve `wants_*` → collect each wanted value → confirm review → effect `order.change_request`), and the tool policy (write, approval required). Modelled on `booking-manage-definition.ts`.
- `src/lib/orchestration/order-manage.ts`:
  - `readOwnOrderDetails`: own orders through `ownOrders` plus current delivery and note. Changeable means status confirmed, submitted or accepted, and not removed on the web.
  - `orderManageContext`: definitions limited to own changeable orders (the server sets the order when there is one), serverFacts, retireStale, withoutServerChoice, observation.
  - `orderChangeAdapter`: re-checks ownership by identity, then calls `proposeOrderChange`.
- `src/lib/orchestration/order-change-domain.ts` is registered in `domain-list.ts`.
- `observation.ts`: `customerOrders` extra.
- `src/lib/orders/change-requests.ts`: `proposeOrderChange` (idempotent by `request_key`, replaces the older open request, notifies owners via `business_attention_events`), `openChangeRequests`, `decideChangeRequest` (accept → `amendOrder` with changeId = request id; refused closes the request; unclear stays open for retry).
- `supabase/migrations/20261208140000_order_change_requests.sql`: **not applied** to production. Ask the user before applying it.

## Remaining
1. The new node kind `order_manage` (fixes the current tsc errors):
   - `src/lib/workflows/visual/types.ts`: kind union and action kinds.
   - `model.ts`: `nodeLabels`, `automaticOnlyNodeKinds`, the flow kind map (`information` or `order`), the v1 refusal and cycle lists.
   - `visual-definition.ts`: a compile case like `booking_manage` (an end step when collection-only), plus `visualNodeForStep`.
   - `capabilities/graph.ts` and `registry.ts`: an `order.change_request` entry, module `orders`, risk `external_effect`, approval `confirmation`.
   - `visual-graph.tsx` icon, `visual-editor.tsx` description, `semantic-summary.ts`, and the simulation lists.
2. `runtime/execution-context.ts`: add `"order.change"` to `ExternalActionKind`.
3. `field subject` TS errors in `order-manage-definition.ts`: add `subject: prefix` inside each mapped field object, or cast like the booking file.
4. `automatic-process.ts`:
   - Add capability `orderChanges` (ready when the `orders` module is allowed).
   - Add node `auto_order_manage` with flow `on_request` and purpose "The customer wants to change the delivery details or note of an order they already placed with this business."
   - Add `COVERING_NODE.orderChanges = "order_manage"`.
   - Add titles in `automatic-agent.tsx` and `agents/capabilities.tsx`.
5. Tracking:
   - `tracking/capabilities.ts`: `customer.order_change` (exits requested, no_order, closed, blocked, failed, handed_off, abandoned), and `processToolCapability["order.change_request"]`.
   - `process-events.ts` `effectExit`: requested.
6. Staff UI:
   - `context.ts`: read `openChangeRequests(businessId, conversationId)` into the context.
   - `conversation-panel.tsx`: list each request (current → new) with Prano and Refuzo.
   - New route `POST /api/businesses/[id]/order-change-requests/[requestId]` with `{decision}`. Use the same access as the order PATCH route, and record `system`/capability tracking.
   - Register it in `route-access.test.ts` and `manual-surfaces.ts`.
7. `context.ts` process field presentation for `orderm_*` fields, so the panel's process card reads well.
8. Report: `src/lib/agent-report/capabilities.ts`. Remove "Klienti nuk e ndryshon dot porosinë" from the problems once it works and add the new capability.
9. Tests modelled on `booking-manage.test.ts`, plus `change-requests` unit tests. Then run the full suite, eslint and tsc.
10. Apply the migration (ask the user first), check in the preview on Fitnete's conversation, then push only with the user's yes.
