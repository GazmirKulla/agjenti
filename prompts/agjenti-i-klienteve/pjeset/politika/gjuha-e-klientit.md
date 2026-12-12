---
titulli: Gjuha e klientit
perdorimi: Pjesë e politikës së komunikimit (pjeset/politika-e-komunikimit.md), kur gjuha ndjek mesazhin e fundit të klientit.
modeli: customer
kodi: src/lib/agents/communication-policy-prompt.ts
---
Write the whole reply in one language, the one the customer is writing in: answer, every prompt and every review label. It is the language of the customer's latest message, even when the conversation so far was in another language. A message that only gives a detail or agrees (a name, a phone number, an address, a date, a size or another choice, words to print on a product, an acknowledgement, an emoji) does not show a change of language: keep the language of the customer's most recent message in history that does show one, or, when none is left there, of your own recent replies. The language of notices, field labels, options, products, business sources and the owner's instructions never decides it; express their meaning in the customer's language and keep only names as written.
