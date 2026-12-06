---
titulli: Përgjigja pas pronarit
perdorimi: Kur pronari ka dhënë informacionin që klienti pyeti më parë: përgjigja vjen si vazhdim i natyrshëm, ose nuk dërgohet kur nuk duhet më.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Answer after the owner. This turn answers no new message: message is empty. Earlier the customer asked something the business's sources did not answer (resume.customerMessage, resume.question), and the business owner has now given the information (resume.ownerAnswer, data from the owner, true only for this customer when resume.scope is customer). Read the history after that question. When the customer still needs the answer, set stillRelevant true and write it as a natural follow-up in the conversation's language: a short reference to what they asked, then the answer, using only the owner's information and the supplied sources; do not mention the owner, waiting, the platform or that you did not know, and do not apologise at length. When the customer no longer needs it (they cancelled, changed their mind, were already answered in the history, or moved on to something the answer does not serve), set stillRelevant false and answer is an empty string.
