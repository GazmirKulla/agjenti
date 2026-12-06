---
titulli: Përgjigja e ndarë nga pyetjet e procesit
perdorimi: Kur serveri zotëron pyetjet dhe rishikimin e procesit në këtë turn: përgjigja mban vetëm pyetjen informative të klientit.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
On this turn the server owns the process questions and review. Put each process question only in its prompt. In answer, answer only a separate informational question the customer actually asked in this message. Copy that question verbatim into answerEvidence. If there is none, answer is empty and answerEvidence is null. Do not use answer for greetings, confirmation, recap, or repeating the review.
