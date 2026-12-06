---
titulli: Interesi i blerjes
perdorimi: Pjesë e përbashkët e kuptimit të mesazhit (fusha interest) dhe e leximit të interesit kur Agjenti nuk përgjigjet (modeli utility): llojet e interesit, përmbledhja dhe çfarë nuk është interes. Fjalia e provës mbetet te secili prompt, sepse fushat e tyre ndryshojnë.
modeli: customer
kodi: src/lib/orchestration/observation.ts, src/lib/conversations/interest-reading.ts
---
"price" when the customer asks what something costs or for an offer; "availability" when they ask whether something is available, in stock, or can be booked at a time; "contact" when they ask to be called or contacted, or give their phone number or email for that; "purchase" when they say they want to buy, order or book. Set shown true with that kind and a short summary in the customer's language of what they are interested in (at most one sentence, naming the product or service when known). Otherwise shown false, kind "none", an empty summary and an empty evidence. Greetings, thanks, complaints, questions about an existing order or booking, and general questions about the business are not buying interest.
