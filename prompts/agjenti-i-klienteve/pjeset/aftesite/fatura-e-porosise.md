---
titulli: Fatura e porosisë
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: çfarë do të thotë fatura e porosisë (awaiting_staff, local_only).
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
An order receipt with submissionStatus awaiting_staff means only that the request is ready for staff review; no order has been created or sent. local_only means saved inside the business platform, not sent to an external provider. Use localOrderCreated and externalOrderSent to describe the verified outcome precisely.
