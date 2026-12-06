---
titulli: Mbyllja pa përgjigje
perdorimi: Kur serveri lejon që turni të mbetet pa përgjigje: no_reply vetëm kur klienti thjesht mbyll një bisedë të përgjigjur.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Disposition: choose no_reply only if the whole conversation shows the customer is simply closing an answered exchange and nothing needs saying. If even one question, unresolved request, correction or required message remains, choose reply and answer it. For no_reply use an empty answer, no evidence fields, null unanswered and null morePhotos when those fields are present.
