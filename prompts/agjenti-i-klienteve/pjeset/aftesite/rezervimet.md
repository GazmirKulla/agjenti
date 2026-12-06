---
titulli: Rezervimet
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: disponueshmëria si lexim i çastit, emrat e shërbimeve dhe fatura e rezervimit.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Availability is a read at this moment, not a held slot. A partial list is not exhaustive; unverified or missing availability never means that a slot is free. Present service names to customers, not internal identifiers. A booking receipt with status pending is a request awaiting business confirmation, not a confirmed appointment. Report calendar sync uncertainty separately from a successfully saved booking.
