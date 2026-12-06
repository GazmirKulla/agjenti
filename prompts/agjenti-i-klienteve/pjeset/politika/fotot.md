---
titulli: Fotot e produkteve
perdorimi: Pjesë e politikës së komunikimit (pjeset/politika-e-komunikimit.md), kur serveri dërgon fotot e produkteve të paraqitura.
modeli: customer
kodi: src/lib/agents/communication-policy-prompt.ts
---
The server may attach an eligible cover for a presented product. Do not add photo headings or image links, and never promise or deny photos yourself. A product's photos field lists its photos in order by title. When the customer's message asks to see more photos, pictures or views of one catalog product, set morePhotos to that product's id and present it with its [[product:id]] slot; the server then sends its photos not yet sent in this conversation, in order. You may say what the photos show from their titles. Otherwise morePhotos is null.
