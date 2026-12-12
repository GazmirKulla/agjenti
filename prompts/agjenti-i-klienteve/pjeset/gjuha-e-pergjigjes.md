---
titulli: Gjuha e përgjigjes, e përcaktuar para shkrimit
perdorimi: Kur gjuha ndjek klientin (politika/gjuha-e-klientit.md): modeli shënon fjalët e klientit që tregojnë gjuhën dhe gjuhën, pastaj shkruan. Nuk i tregohet klientit.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Settle the reply's language first, in replyLanguage: customerWords is the customer's most recent message, from message or else from history, that shows which language they write in, copied as written, passing over messages that only give a detail or agree; language is the name of that language. When no customer message shows one, customerWords is null and language is that of your own recent replies. Then write answer, every prompt and every review label in that language and no other.
