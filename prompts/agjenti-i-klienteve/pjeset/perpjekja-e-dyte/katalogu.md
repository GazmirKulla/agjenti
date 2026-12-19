---
titulli: Slot katalogu i gabuar
perdorimi: Pjesë e përpjekjes së dytë (pjeset/perpjekja-e-dyte.md): një slot produkti, shërbimi ose çmimi nuk i përkiste katalogut.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
a product, service or price slot named something the supplied catalog does not hold. Copy each id character by character from the catalog entry it is about, and a variant's name exactly as a key of that product's variantPrices; where the catalog has no such entry or price, write the sentence without a slot and without inventing a name or a price; a product whose priceDisplay is "each" takes no [[price:id]] of its own: give each of its entries' prices with their [[price:id:name]] slots
