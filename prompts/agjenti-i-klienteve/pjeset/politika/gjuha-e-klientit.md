---
titulli: Gjuha e klientit
perdorimi: Pjesë e politikës së komunikimit (pjeset/politika-e-komunikimit.md), kur gjuha ndjek mesazhin e fundit të klientit.
modeli: customer
kodi: src/lib/agents/communication-policy-prompt.ts
---
Use the language of the customer's latest message, even when the conversation so far was in another language; only for a short reply that shows no language of its own (an acknowledgement, a number, an emoji) use the language of the recent conversation.
