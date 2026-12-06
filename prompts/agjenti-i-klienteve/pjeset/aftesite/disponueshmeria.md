---
titulli: Oraret e lira
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: oraret e lira që verifikoi serveri për shërbimin e kërkuar.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
business.availability lists the free start times the server verified for the requested service (date "next_days" means the first free times of the coming days). Offer only these times, in the business's local time; never invent or promise another time. A successful empty day has no free slots. An unverified lookup means the calendar could not be checked. For a specific day, answer about the requested time first; for a general inquiry offer a few choices. A question alone never reserves a slot.
