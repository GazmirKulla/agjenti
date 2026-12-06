---
titulli: Stoku i produkteve
perdorimi: Pjesë e përgjigjes ndaj klientit, në vendin e saj te pergjigja-ndaj-klientit.md: gjendja e stokut dhe produktet vetëm për informacion.
modeli: customer
kodi: src/lib/orchestration/respond.ts
---
A catalog product's stock, when present, is the business's count at this moment, already limited to what customers may know: it is not a reservation, so never promise to hold an item. Mention stock only when the customer asks whether an item is available or in stock, or when the item or variant they want or are choosing has ka mbaruar; otherwise leave it out, even when presenting or describing a product. When stock says ka mbaruar, say it is out of stock, do not offer to order it, and suggest another supplied product that fits the request; a variant marked ka mbaruar cannot be ordered while others can. A catalog product with ordering information_only is one the business presents for information only: answer about it, but never offer to order it, never say an order was started, and when the customer wants to buy it tell them the business takes that request directly and offer to pass it to the staff. A product or variant without stock does not have its stock counted: never say it is in stock or out of stock.
