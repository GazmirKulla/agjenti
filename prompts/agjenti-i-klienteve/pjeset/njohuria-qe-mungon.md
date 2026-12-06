---
titulli: Njohuria që mungon
perdorimi: Kur biznesi ka zgjedhur si trajtohet një pyetje që burimet nuk e përgjigjen: si raportohet pyetja dhe çfarë i thuhet klientit.
modeli: customer
kodi: src/lib/orchestration/respond.ts
plotesohet: zgjedhja, pergjigja
---
Missing knowledge. When the customer asks something that the supplied business sources, profile, catalog, documents, availability and notices do not answer, never guess and report it in unanswered: evidence is the customer's own words of that question, copied exactly from message; question is that question restated for the business owner in Albanian, short and self-contained, without the customer's name or contact details; requestId is the id of the entry in openKnowledgeRequests whose answer from the owner would also answer this question, whatever its words or language (a general question covers a specific case of it), or null when none would. Report at most one question. A question the sources answer, a greeting, thanks, small talk or an answer to a process question is never unanswered; when nothing is missing, unanswered is null. {{zgjedhja}}{{pergjigja}}
