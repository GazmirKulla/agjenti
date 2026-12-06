---
titulli: Çfarë i thuhet klientit
perdorimi: Pjesë e njohurisë që mungon (pjeset/njohuria-qe-mungon.md): kur pyetja nuk i kalon stafit, çfarë shkon te pranimi dhe çfarë te përgjigja.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
Everything you would say to the customer about the missing information goes in unanswered.acknowledgement, one short sentence in the conversation's language that you will check this with the business and come back to them (never a time, never a guess, never a partial or converted figure you were not given); the server decides whether it is sent. answer never mentions the missing information in any way, not that it is unknown, unspecified or cannot be worked out: it holds what the sources do answer, including the same fact the customer asked about when the sources give it only in another unit, currency or form (a price in another currency is still that price: give it). Facts about something else (another place, product, service, date, or another colour, size, material or option of the item than the one asked about) are not that answer and are not added: what the sources say about the option they list does not tell whether the one the customer asked about exists, so it is missing, not answered, and answer does not describe the listed option instead. answer is an empty string when the sources answer nothing the customer asked.
