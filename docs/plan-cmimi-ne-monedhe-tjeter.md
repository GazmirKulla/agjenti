# Plan: çmimi në monedhë tjetër për çdo biznes

Data: 13 dhjetor 2026. Statusi: **plan, pa implementim**. Pronari e la për më vonë; nis vetëm me kërkesën e tij.

19 dhjetor: me kërkesën e pronarit u bë vetëm slot-i me monedhë për çmimin e vetë biznesit (hapi 3, pa kursin); shih `fazat-e-agjentit.md`.

Faza: 1, Informacione (`fazat-e-agjentit.md`).

## Problemi
Klienti pyet “sa kushton në euro?” dhe Agjenti herë e jep, herë jo.
- Te barriera çmimi “38 euro” është vetëm tekst te njohuritë; produkti ka 3500 ALL. Provë me modelin real: 4 nga 4 kur pyetet vetëm, 12 nga 16 kur pyetet bashkë me diçka tjetër.
- Te Zana Store klientët kanë pyetur për euron në 25 biseda; stafi jep çmim të vetin (2200 ALL ose 25 €), jo këmbim.
- Te Lende Drusore Destani stafi e kthen vetë në euro (“rreth 850 euro”).

## Shkaku
1. Pronari nuk ka ku ta shkruajë çmimin e dytë. `products.other_prices` dhe `product_variants.other_prices` ekzistojnë, por i mbush vetëm faqja e lidhur (`sync_linked_product`). Më 13 dhjetor asnjë produkt nuk kishte vlerë aty.
2. Slot-i `[[price:id]]` shkruan vetëm çmimin kryesor, ndërsa `katalogu.md` i thotë modelit të mos shkruajë vetë çmime.
3. `booking_services` nuk ka fare çmim në monedhë tjetër.
4. Nuk ka kurs të biznesit që serveri ta përdorë për llogaritje.

## Zgjidhja e propozuar

| Biznesi ka | Agjenti thotë |
|---|---|
| Çmim të vetin në euro | “38 €”: i saktë, edhe për porosi |
| Vetëm kurs të vendosur nga pronari | shumën e përafërt dhe çmimin e katalogut |
| Asnjërën | që çmimi është vetëm në monedhën e katalogut (p.sh. lekë), dhe biseda i kalon stafit |

Çmimi i vetë pronarit ka gjithmonë përparësi ndaj kursit. Shumën e shkruan serveri, kurrë modeli.

### 1. Çmimi i dytë te produkti, varianti dhe shërbimi
- Forma e produktit (`product-fields.tsx`, `parse.ts`, `commands.ts`): fushë opsionale për monedhat e tjera, vetëm për çmim të caktuar. Te produktet e lidhura nuk ndryshohet, sepse vjen nga faqja.
- Variantet (`variant-editor.tsx`, `variants.ts`): i njëjti çmim për çdo variant. `product_price_in` nuk ia jep çmimin e produktit në euro një varianti që ka çmim të vetin në lekë.
- Forma pa këto fusha (Asistenti, importi) ruan vlerat ekzistuese.
- Shërbimet (`services/model.ts`, `workspace.tsx`): kolonë e re `other_prices`.

### 2. Kursi i biznesit
- Cilësim te “Çfarë bën Agjenti”: p.sh. 1 € = 95 ALL, opsional. Ruhet te `businesses.agent_behavior` përmes `behavior.set`, që të ketë versione si cilësimet e tjera.
- Pa kurs, nuk llogaritet asgjë.

### 3. Përgjigjja e Agjentit
- Slot çmimi me kod monedhe, për produktin dhe për variantin (`entity-bridge.ts`, `catalog-presentation.ts`). Serveri zgjedh: çmimi i vet, përndryshe kursi, përndryshe slot i paverifikuar.
- Shuma me kurs shënohet si e përafërt në një mënyrë që nuk varet nga gjuha (p.sh. “≈”).
- Modeli duhet të dijë cilat monedha janë të mundshme për çdo artikull, që të mos përdorë slot pa vlerë.
- Monedhën e kërkuar e kupton modeli në kontekst; pa lista fjalësh.

### 4. Databaza (kërkon miratimin e pronarit para ekzekutimit)
- `booking_services.other_prices` me kontrollin `valid_other_prices`.
- `save_product_variants`: ruan `other_prices` vetëm kur vjen në kërkesë.
- `businesses_agent_behavior_check` dhe `apply_agent_configuration_change`: pranojnë kurset.
- Migrimi ekzekutohet para publikimit të kodit.

## Kufizimet
- Shuma me kurs është vetëm informacion; porosia mbetet në monedhën e produktit. Porosi në euro bëhet vetëm me çmim të vetin në euro për produktin, variantin dhe shtesat e zgjedhura (rregulli ekzistues).
- Kursi nuk përditësohet vetë; e mban pronari.
- Kur ndryshon çmimi kryesor, çmimi i dytë nuk ndryshon vetë. Forma duhet ta bëjë të dukshme.
- Çmimi “nga” dhe “nga–deri” nuk ka sot çmim të dytë të vetin; për to vlen vetëm kursi.
- Tarifa e dërgesës në monedhë tjetër ka cilësimin e vet te Porositë dhe nuk mbulohet nga kursi.
- Çmimet në euro që janë sot si tekst te njohuritë (p.sh. barriera) pronari i vendos një herë te produkti.

## Vendimet e pronarit (13 dhjetor)
- Ndërtohen të dyja: çmimi i dytë te produkti (opsional) dhe kursi i biznesit (opsional).
- Kur nuk është vendosur asnjëra, Agjenti thotë se ka çmim vetëm në lekë (monedhën e katalogut) dhe ia lë bisedën stafit. Ky rast ka rregull të vetin; nuk ndjek “ju kthejmë përgjigje më vonë”.

## Për t'u mbajtur parasysh
- Kalimi te stafi e ndal Agjentin në atë bisedë derisa stafi ta rifillojë. Kur klienti pyet edhe diçka tjetër në të njëjtin mesazh, përgjigjja jepet para kalimit.
- Kur biznesi nuk ka kutinë e bisedave aktive, kalimi te stafi nuk është i mundur: atëherë vlen “ju kthejmë përgjigje më vonë”.
- Rrumbullakimi i shumës me kurs nuk është caktuar nga pronari. Propozim: në euro të plotë; nën 10 € me një shifër pas presjes.

## Kriteret e pranimit
- Çmimi në euro jepet saktë kur pyetet vetëm dhe kur pyetet bashkë me diçka tjetër, në shqip, anglisht dhe italisht, për produkt, variant dhe shërbim.
- Shuma me kurs shënohet gjithmonë si e përafërt dhe jepet bashkë me çmimin e katalogut.
- Pa çmim dhe pa kurs, Agjenti nuk jep shumë në euro: jep çmimin e katalogut, thotë se është vetëm në atë monedhë dhe ia kalon bisedën stafit.
- Sjellja nuk ndryshon për bizneset që nuk plotësojnë asgjë.
- Porositë ekzistuese dhe produktet nga faqja e lidhur nuk preken.
- Përditësohen `agent-report/capabilities.ts` dhe `fazat-e-agjentit.md`.
