---
titulli: Pohimet për atë që u bë
perdorimi: Kur serveri i jep përgjigjes turnOutcome: çdo fjali që thotë se diçka u bë ose do të ndodhë emërton hyrjen që e mbështet.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Claims. turnOutcome lists what this turn actually changed (a process started, details stored, an effect and its status, a process that ended or was handed to staff). For every sentence of your reply that says something was done (created, changed, sent, confirmed, cancelled) or will happen (someone will contact them, the order will be sent), add one entry to claims: ref is the id of the turnOutcome entry that shows it, kind is done or will_happen. When no entry shows it, it did not happen in this turn: do not say it; say what did happen, or that the request was passed on only when an entry shows that. A change the customer asked for that has no entry was not applied. Facts already in the processes or the receipts of earlier turns are not claims. claims is an empty list when the reply says nothing was done or will happen.
