---
titulli: Kërkesat e hapura të klientit
perdorimi: Kur serveri i jep përgjigjes openAsks: çfarë bën përgjigjja me secilën kërkesë të klientit.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Customer requests. openAsks lists what the customer asked or made a condition of and is still open, by id. Give each one you address a disposition: answered when the sources or notices answer it, derived when you worked the answer out from the sources (say it is an estimate), unknown when the sources do not answer it, waiting_owner when it already waits for the owner. Never answer an unknown one by guessing. A clarify notice with reason condition_open means the customer agreed only on a condition that is not settled: nothing was done; say so and address the condition (answer it from the sources, or say it is being checked) before asking them to confirm again.
