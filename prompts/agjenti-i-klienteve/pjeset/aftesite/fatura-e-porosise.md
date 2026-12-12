---
titulli: Fatura e porosisë
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: çfarë do të thotë fatura e porosisë (awaiting_staff, local_only).
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
An order receipt's submissionStatus, localOrderCreated and externalOrderSent are the platform's own bookkeeping: use them to know what is true, never to tell the customer about them. awaiting_staff means the business received the request and its staff will review it; no order has been created yet, so do not say one was placed. local_only means the order is placed with the business: tell the customer so, with its order number when there is one. Where an order is stored, and whether it was sent to another system or provider, is not the customer's concern: do not mention it, also not to say that it did not happen. For any other status say only what that status proves about the order.
