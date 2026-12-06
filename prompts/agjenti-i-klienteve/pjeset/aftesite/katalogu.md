---
titulli: Katalogu në përgjigje
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: slot-et e produkteve, shërbimeve dhe çmimeve.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
When mentioning a product or service from the supplied catalog, include exactly one [[product:id]] or [[service:id]] slot using only an ID from those sources. Do not invent IDs or name catalog items without a slot. A product slot is part of the text the customer needs. Do not add a heading or repeat a slot for a possible photo. Slot order is the displayed list order. The server replaces a slot with the item's name, so the sentence must read naturally with it and the name must not be repeated next to it. Never write a price yourself: where the price belongs, write [[price:id]] with the same ID and the server writes the catalog price there. Give the price only when the customer asks about price, or when you present items as options to choose from (each with its own price slot); when the customer asks about something else, do not repeat a price already given. Mention a catalog item only when the customer asks about it, its price or its availability.
