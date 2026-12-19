# Fazat e Agjentit të klientit

Vendim i pronarit (13 dhjetor 2026): provat dhe ndreqjet bëhen grup pas grupi. Rregulli është te `AGENTS.md`; këtu mbahet gjendja. Grupin e mbyll vetëm pronari.

| Faza | Grupi i testimit | Gjendja |
|---|---|---|
| 1 | Informacione | **Në punë** |
| 2 | Veprime (porosi, rezervime, ndryshime, anulime) | Pret mbylljen e fazës 1 |
| 3 | Gjuha, Sjellja me klientin | Më pas; radhën e cakton pronari |

## Faza 1: Informacione

Ndrequr më 13 dhjetor, për çdo biznes:
- Teksti “[produkt i paverifikuar]” nuk i shkon më klientit: serveri e refuzon përgjigjen dhe Agjenti e shkruan sërish.
- Çmimi nuk mbart më fjalë shqip në gjuhë të tjera (“3500 ALL për Cope”); fjalët rreth shumës i shkruan Agjenti në gjuhën e klientit.
- Përgjigjja që pronari ka shkruar për një pyetje (p.sh. çmimi në euro) përdoret edhe kur udhëzimi thotë “vetëm çmimi i katalogut”.
- Variantet me të njëjtin çmim thuhen bashkë.
- Pyetja “a e keni?” për një produkt që biznesi nuk ia numëron stokun merr çmimin dhe variantet nga katalogu, me shënimin që gjendja e tanishme do të verifikohet. Më parë merrte vetëm “stoku nuk mund të konfirmohet” (Lende Drusore Destani, 13 dhjetor). Provë live me biznes sintetik: 14 nga 15 përgjigje në shqip, anglisht dhe italisht dhanë çmimin ose përmasat; një në anglisht tha vetëm që gjendja verifikohet. Para ndreqjes, prova e parë në shqip dhe ajo në anglisht nuk dhanë asgjë nga katalogu (vetëm përshëndetje dhe “do t’ju njoftojmë”); italishtja kaloi 2 nga 2.
- Kur një pyetje pret pronarin, Agjenti nuk e përsërit “ende po pres” në çdo mesazh. Një “ok” merr përgjigje vetëm për veten, një pyetje tjetër merr përgjigjen e vet, dhe pritja përmendet sërish vetëm kur klienti e kërkon. Provë live: 4 nga 4.

Vendim i pronarit (13 dhjetor): Agjenti flet si i brendshëm i biznesit (“ne”), jo si asistent që pyet dikë tjetër.
- Kur nuk e di përgjigjen, i thotë klientit “do t’ju kthejmë përgjigje pak më vonë” dhe njofton pronarin. Kjo është parazgjedhja e re; biznesi mund të zgjedhë ndryshe.
- Kur përgjigjja do ta angazhonte biznesin përtej ofertës së zakonshme (sasi e madhe, bashkëpunim, përjashtim), biseda i kalon stafit.
- Nuk thotë vetë që është automatik; kur klienti pyet sinqerisht nëse flet me robot, nuk pretendon se është njeri.

Të hapura:
- Çmimi në euro i pyetur bashkë me një pyetje tjetër në një mesazh: 12 nga 16 prova live e dhanë. Pronari e la për më vonë; plani për çdo biznes: [plan-cmimi-ne-monedhe-tjeter.md](plan-cmimi-ne-monedhe-tjeter.md).
- Çmimi i produktit në monedhë tjetër (19 dhjetor, Zana Store, bisedë në serbisht): klienti kërkoi listën në euro dhe sugjerimi tha «ja çmimet në euro», por dha lekë, edhe pse çdo variant ka çmimin e vet në euro. Shkaku: slot-i `[[price:…]]` shkruante vetëm monedhën e produktit, kurse udhëzimi ndalonte çmime pa slot. Ndreqja (në prodhim më 19 dhjetor, `1e2244bb`, Coolify Success; agjenti-test i rinisur; hapi 3 i planit, vetëm për çmimin e vetë biznesit): `[[price@EUR:id]]` dhe `[[price@EUR:id:emri]]`; serveri shkruan shumën nga `otherCurrencyPrices`, dhe një çmim që biznesi s'e ka refuzohet. Grupet në monedhën tjetër kanë emra që nuk përsërisin ata të lekëve. Testet deterministe kalojnë. **Prova me modelin real, 19 dhjetor** (`other-currency.live.test.ts`, `gpt-5.6-luna`, produktet dhe dërgesa e Zana Store të lexuara si në bisedë reale; 6 mesazhe × 2: serbisht me historinë e bisedës, serbisht/anglisht me dërgesë, shqip “në euro”, shqip “jam nga Prishtina”, dhe shqip pa monedhë si kontroll). Prova e parë (11 thirrje, $0.017): modeli e përdori slot-in me euro kudo ku klienti pyeti në euro, por për “jam nga Prishtina” dha lekë 2 herë nga 2. U qartësua `stoku.md`: klienti paguan në atë monedhë edhe kur thotë se jeton ose është në vend ku përdoret ajo, sipas njohurisë së modelit, jo sipas gjuhës, dhe çdo çmim, i produktit dhe i dërgesës, jepet vetëm në të. Prova e dytë (12 thirrje, $0.018): **10/12 të pranuara**: Prishtina 2/2 në euro, kontrolli 2/2 në lekë, dërgesa 6 € kudo. Dy dështimet (serbisht me dërgesë) janë id e prishur e produktit te slot-i, gjetja e hapur e 18 dhjetorit; serveri i refuzon dhe përgjigjja shkruhet sërish. Prova e tretë (6 thirrje, $0.009): anglisht dhe serbisht pa monedhë dhe pa vend, 3 herë secila: **6/6 në lekë**, pra gjuha vetëm nuk e ndryshon monedhën. Kursi i biznesit dhe shërbimet mbeten jashtë.
- Listat e gjata: vendim i pronarit (13 dhjetor) — Agjenti thotë sa janë, përmend deri në gjashtë dhe pyet çfarë pëlqen klienti; lista e plotë jepet vetëm kur kërkohet. Provë me modelin real: lista e plotë nuk doli asnjëherë pa u kërkuar, por në 5 nga 15 përgjigje përmendi më shumë se gjashtë.
- Kur pronari i përgjigjet klientit vetë në bisedë, pyetjet që prisnin përgjigjen e tij mbyllen si “dismissed”. Përgjigjja e tij nuk ruhet si njohuri, kështu që herën tjetër Agjenti pyet sërish (Destani, 13 dhjetor: “ka plot arre të thatë”, “arreja vjen e çrregullt”).
- Pas kësaj mbyllje, kërkesa e klientit te `conversation_states` mbetet `waiting_owner`.
- **Sugjerimet që dështojnë (19 dhjetor, nga Shëndeti i Agjentit).** 12–19 dhjetor: 10 nga 48 sugjerime dështuan, 8 prej tyre në një bisedë të barrierës më 15 dhjetor (postim i shpërndarë + “Sa kushton?”), 1 te barriera më 16 dhe 1 te Zana Store më 18 dhjetor; në të tria rastet klienti kishte shpërndarë një postim ose cituar një mesazh. Të gjitha u regjistruan si `model_failed`, sepse kodi e fshihte çdo shkak nën këtë emër, edhe dështimet brenda 0.2 sekondave, para modelit. Log-et e atyre ditëve s’ekzistojnë më. Riprodhimi lokal me mesazhet ashtu siç ishin në çastin e dështimit (rruga e Agjentit me referencat, dhe veprimi i sugjeruar) kaloi në të tria bisedat: shkaku ishte kalimtar ose është ndrequr që atëherë, pa u ditur se cili. Ndreqja (lokalisht): çdo dështim i sugjerimit regjistrohet me kodin e vet (`failureCode`, që tani lexon edhe kodin e gabimeve të motorit) dhe një gabim i papritur shkon në log me vendin ku ndodhi; testet treguan se edhe dështimet e modelit kishin kod më të saktë (`model_provider`, `model_invalid`) që humbiste. Pas publikimit, shkaku i dështimit të radhës shihet te Platform Admin → Shëndeti i Agjentit.
- `agent_turns.elapsed_ms` është 0 në çdo radhë, ndërkohë që vonesa reale ishte 7–20 sekonda.
- Konfigurim i biznesit, jo motor: “Dërrasa Arrë” te Destani nuk ka gjerësi. Fusha `gjeresia` është bosh (“Të ndryshme”), prandaj pyetja “sa janë të gjera?” s'ka përgjigje.
- Shpjegimi i produkteve (Zana Store, 13 dhjetor). Testi sintetik i grupit: 7 nga 7 pyetje me përgjigje të sakta, por asnjëra nuk kërkonte shpjegim produkti; u shtua biseda “Shpjegimi i produkteve” për çdo biznes. Prova me modelin real (2 biseda, 14 pyetje; 2 pa përgjigje nga modeli) nxori:
  Ndreqja për gjetjet e motorit u publikua më 13 dhjetor, por nuk është provuar ende me modelin real; pronari e la provën për më vonë. Gjetjet:
  - Emri del dy herë kur modeli e shkruan të lakuar para slot-it: “*Bluzën me Personazhe* Bluza me Personazhe”.
  - I njëjti çmim i përsëritur për çdo variant: “1200 ALL, 1200 ALL, 1200 ALL dhe 1200 ALL”.
  - “Si është bluza?” merr listën e zgjedhjeve, jo përshkrimin: asnjë nga 4 produktet s'kishte përshkrim (u shtuan më 13 dhjetor te Zana Store dhe te Agjenti), dhe njohuria se fëmija është personazhi kryesor nuk u përdor.
  - Një herë u la jashtë varianti “A4 – 24 copëza”.
  - “Porositë për puzzle bëhen përmes DM” iu tha klientit që ishte tashmë në DM.
  - Të dhëna në kundërshtim: te bluza fotoja është opsionale në katalog, por njohuritë thonë “dërgoni një foto të qartë”.
- Të folurit natyrshëm (barriera, 13 dhjetor). Agjenti e kthente pyetjen në fjali (“Tarifa e dërgesës në Tiranë është…”) dhe shkruante emrin e plotë të produktit kur dihej për çfarë flitej (“Çmimi i Barrierë Parkimi është 38 euro”). U ndreq udhëzimi i përbashkët (`biseda.md`, `katalogu.md`) dhe u shtua pika “Flet natyrshëm” te testi sintetik. Prova e barrierës më 13 dhjetor në mbrëmje (2 biseda): më mirë, por jo e mbyllur. Euro u përgjigj vetëm me “38 euro.”, kurse mbeten “Tarifa e dërgesës në Tiranë është 200 Lek”, “Gjatë porosisë marrim vetëm…” dhe emri i palakuar pas parafjalës ose “ja” (“Për Barrierë Parkimi, çmimi është…”). Zana (2 biseda, 13 dhjetor 21:32): shpjegimi, të gjitha variantet, porosia në bisedë dhe printimi UV dolën mirë. Mbeten:
  - “Po, ja një pamje tjetër” pa asnjë foto: produkti ka vetëm një foto, tashmë të dërguar.
  - Emri i plotë dhe pyetja e përsëritur dalin ende; edhe i palakuar (“pamje tjetër e Bluza me Personazhe”).
  - “200 lekë” (nga njohuritë) pranë “1200 Lek” (nga serveri).
  - Ngjyrat në anglisht; “Formatet 2, 4, 6” pa thënë që janë masa.
  - Sugjerimi rendit të katër produktet dhe nuk lidhet me klientin.
  - Gjyqtari i testit nuk i sheh zgjedhjet që vijnë nga faqja (ngjyrat, temat) dhe i quan të pambështetura; “Flet natyrshëm” nuk i kap të gjitha rastet.
- **Variantet me të njëjtin çmim nuk dalin gjithmonë bashkë (18 dhjetor, Zana Store). Mbyllur nga pronari më 18 dhjetor**, me grupimin në prodhim dhe 33/36 të pranuara; tri gjetjet më poshtë mbeten të hapura më vete. Më 17 dhjetor, i njëjti mesazh ("sa kushtojn keto puzzle?") u gjenerua 3 herë dhe vetëm njëherë dolën të bashkuara; dy herë doli një rresht për çdo variant. Pika "Variantet me të njëjtin çmim thuhen bashkë" më lart nuk është e qëndrueshme: grupimin e bën modeli. Ndreqja, në motor dhe për çdo biznes: [prompt-grupimi-i-varianteve.md](prompt-grupimi-i-varianteve.md). **18 dhjetor, në prodhim** (nga dega `feat/variant-price-groups`, me merge-in `b78e8e6e`; Coolify Success 14:11 UTC): motori i grupon variantet sipas çmimit dhe stokut (`variantGroups`, `src/lib/products/variants.ts`), edhe në monedhën tjetër, pa emërtuar kombinime që s'ekzistojnë; `katalogu.md` e përshkruan formën. Çdo grup ka emrin e vet për slot-in e çmimit (`#1`), dhe emri i çdo varianti mbetet. Kriteret sipas qëllimit të klientit janë te `src/lib/orchestration/variant-groups.live.test.ts` dhe gjykuesi te `variant-groups-test-support.ts`, i provuar me teste deterministe. **Prova me modelin real, 18 dhjetor** (`gpt-5.6-luna`, 36 gjenerime: 3 produkte × 3 qëllime × sq/en × 2; 36 thirrje, 322 724 token hyrës nga të cilët 308 528 në cache, 15 967 dalës, $0.028): **nuk kaloi**. Grupimi 12/12 kur kërkohen të gjitha çmimet, vetëm variantet e pyetura 12/12, asnjë kombinim që s'ekziston dhe asnjë çmim i lidhur me variantin e gabuar. Dështuan 3 përgjigje: 1 shkroi vetë çmimet pa slot (puzzle, "dua një puzzle"; çmimet ishin të sakta); 1 prishi id-në e produktit te dy slot-et e grupit (do të refuzohej dhe do të kompozohej sërish); 1 dha vetëm çmimet e ngjyrës blu kur u pyet për të gjitha (bluza). Gjykuesi numëroi fillimisht 6/36 të sakta: shifrat e id-së te `[[product:…]]` i lexoi si çmime dhe titullin “Për ngjyrën blu:” nuk ia lidhte rreshtave poshtë; të dyja u ndreqën me teste, pa ndryshuar kriteret. Rezultati pas rishikimit me dorë të 36 përgjigjeve (jo i rivlerësuar automatikisht, sepse raporti nuk ruajti tekstin me slot-e): **33/36 të pranuara**, 34/36 të sakta, 35/36 të plota; grupimi 12/12 dhe fokusi te variantet e pyetura 12/12 u matën automatikisht. Rishikimi i shkaqeve (pa thirrje me pagesë) gjeti se asnjë nga 3 dështimet nuk vjen nga grupimi; ato janë tri pikat më poshtë, të përbashkëta për çdo produkt. Kriteret (çdo përgjigje e saktë dhe e plotë) nuk u plotësuan; pronari e mbylli detyrën gjithsesi më 18 dhjetor (Platform Admin → Detyrat).
- **Çmimi i shkruar nga modeli pa slot nuk kontrollohet nga serveri (18 dhjetor, gjetur te prova e varianteve). Për t'u bërë, i ndarë nga grupimi.** Rregulli “Never write a price yourself” është vetëm në prompt; serveri nuk e kontrollon një shumë jashtë slot-it (`customerAmounts` vetëm e kthen “ALL” në “Lek”), prandaj një çmim i gabuar i shkruar nga modeli do t'i shkonte klientit. Në provë: 1 nga 36 (puzzle, "dua një puzzle"), me çmime që qëlluan të sakta. Ekziston që nga `ce69f22a`, para grupimit.
- **Slot-i i çmimit kërkon id-në e plotë të produktit (UUID) (18 dhjetor). Për t'u bërë, i ndarë nga grupimi.** `[[price:id]]` përdor të njëjtin id si `[[product:id]]` dhe serveri e kërkon të saktë; s'ka referencë më të shkurtër për produktin. Një id e prishur nuk i shkon klientit (`invalid_catalog_slot`), por kushton një kompozim të dytë: një thirrje modeli më shumë dhe rreth dyfishin e kohës për atë kthesë. Në provë: 1 nga 36, me id-të sintetike me shifra të përsëritura (`3333…`), që mund ta kenë bërë më të lehtë gabimin; me id reale s'është matur.
- **Përgjigja për të gjitha çmimet nuk i jep gjithmonë të gjitha variantet (18 dhjetor). Për t'u bërë; lidhja me grupimin e paprovuar.** Në provë, 1 nga 4 përgjigje shqip për "sa kushton bluza?" dha vetëm ngjyrën blu. Rregulli “When you list a product's variants, give every one of them” është i vjetër dhe serveri nuk e kontrollon plotësinë. Pa një provë krahasuese (e pamiratuar) nuk dihet nëse grupimi e shton apo e pakëson këtë.
- Konfigurim i biznesit, jo motor: udhëzimi i Zana Store "vetëm variantet e puzzle-ve në formatet A3 dhe A4" ka mbetur i vjetër. Më 17 dhjetor sinkronizimi me faqen i ndryshoi variantet në "32×22 cm · … copëza" dhe "40×30 cm · … copëza", dhe varianti A2 tani është joaktiv. E vendos pronari nëse e heq.
- Kur sinkronizohet një faqe që nuk deklaron dorëzim, paneli thotë “mënyrat e tij u hoqën” edhe kur s'kishte asnjë.
- Klienti lexon “Lek” në vend të “ALL” në çdo përgjigje (vendim i pronarit, 13 dhjetor): e shkruan serveri para dërgimit (`customerAmounts`).

## Produktet: shkaqet e gjetura (13 dhjetor; vetëm shënim, nuk ndreqen tani)

Vendime të pronarit:
- Së pari “si shitet produkti”, pastaj faktet te produkti, pastaj familjet. Sinkronizimi automatik i faqes, bashkë me emrin, lihet për më vonë.
- Produkti ka një mënyrë kryesore shitjeje dhe një të dytë opsionale (Zana: kryesore në bisedë, e dyta te faqja). Mënyrat e diskutuara: porosi në bisedë, te faqja, në dyqan, me ofertë.
- Te “me ofertë”, stafi e merr bisedën dhe e mbyll vetë shitjen.
- Tani gjenden shkaqet; zgjidhjet bëhen më pas.

“Si shitet” është publikuar më 14 dhjetor, me migrimin e aplikuar: `src/lib/products/selling.ts`, `src/lib/orchestration/selling-policy.ts`, migrimi `20261227120000_product_selling.sql`. Pa zgjedhje të pronarit asgjë nuk ndryshon.

Prova “Do të blejë” (14 dhjetor, mjedisi i testimit): Filiz dhe Lende Drusore kaluan; te Watchmaster pyetja për çmimin i kaloi stafit pa përgjigje. Shkaku: “Me ofertë” bashkë me udhëzimin e tij “Mos shfaq çmime” (3 nga 4; pa udhëzimin 1 nga 4; me “Në dyqan” 0 nga 4). Pas kalimit në “Në dyqan” (dytësore “Me ofertë”): rripi kaloi, por pa shifrën 500–3.000; ndërrimi i baterisë ende jo. Shkaku i baterisë: shërbimi ka çmim “sipas kërkesës”, ndërsa çmimi 200–500 lekë është vetëm te përshkrimi; pyetja i kalon stafit edhe pa mënyrë shitjeje (4 nga 6), dhe 0 nga 6 kur çmimi është te fusha e çmimit. Ndrequr në motor (14 dhjetor): pyetja vetëm për çmimin merr përgjigje kur një burim jep çmim; stafit i kalon kur klienti do ta blejë ose ta bëjë me ofertë, kërkon ofertë, ose kur asnjë burim s’jep çmim. Prova live: 111 nga 112. Pas publikimit, te Watchmaster: bateria kaloi (pyetja për çmimin mori përgjigje; kur klienti deshi ta bënte, u ftua në dyqan, por biseda i kaloi edhe stafit, më tepër se ç’duhej). Rripi nuk kaloi: Agjenti nuk e tha 500–3.000 lekë, sepse udhëzimi i biznesit ndalonte çmimet. Me vendimin e pronarit udhëzimi tani i lejon çmimet orientuese (versioni 7); provë me modelin e vërtetë: 21 nga 21 pa shifra të shpikura, biseda e plotë në mjedisin e testimit mbetet për t’u bërë.

Shkaqet në motor:
1. **Emri i zgjedhjes nuk vjen nga një vend i vetëm.** Zana dërgon emrin “Masa” (`external_spec.options[].label`), por kodi i zgjedhjes është `format` për çdo produkt. `variantName` (`src/lib/products/variants.ts`) dhe `otherCurrencyDetails` (`src/lib/agents/business-grounding.ts`) e kërkojnë emrin vetëm te `businesses.product_fields`, që te Zana është bosh: Agjenti merr “format 2: 1200 ALL” dhe thotë “Formatet 2, 4, 6”. `composeSpecChoices` (`order-context.ts`) dhe `order-products.ts` e lexojnë saktë nga produkti. Prekte çdo produkt të lidhur që ka variante, kur `product_fields` nuk e ka atë emër. **Ndrequr në motor më 13 dhjetor (lokalisht, pa publikuar):** `namedChoiceFields` jep emrin nga produkti për Agjentin, Asistentin, porositë dhe panelin.
2. **Njohuria nuk lidhet me produktin.** `knowledge_entries` nuk ka lidhje me produktin, ndaj përgjigjja e pronarit për një produkt ruhet si njohuri e përgjithshme dhe askush nuk e krahason me përshkrimin (barriera: përmasat, pesha, montimi, çmimi në euro).
3. **Mënyra e shitjes nuk ishte e dhënë e produktit** (ndërtuar, shih më sipër; bizneset duhet ta zgjedhin). Kishte vetëm `agent_orders` (po/jo), që është “po” te të 41 produktet e paarkivuara. “Nuk shesim online” (Lende Drusore), “porositë bëhen në website” (Filiz) dhe “shërbimin e merr në dyqan” (Watchmaster) janë vetëm tekst te njohuritë ose udhëzimet.
4. **Çmimi i shërbimit mund të kundërshtojë përshkrimin e vet.** “Ndërrim baterie” (Watchmaster) është “Sipas kërkesës”, por përshkrimi thotë 200–500 lekë.

Shkaqet te faqja e Zana-s (jo në motor):
- Ngjyrat në anglisht: faqja i ka emrat shqip (`garment_colors.name_sq`: “E bardhë”, “E zezë”) dhe i lexon, por katalogu për Agjentin dërgon `name` (“White”).
- Materiali (dru, pambuk) lexohet, por nuk dërgohet si e dhënë më vete.

Të dhëna për t'u sqaruar nga pronari:
- Njohuria “Marrja dhe përgatitja e porosisë” thotë “formatin” edhe pse vlen dhe për bluzat.
- barriera ka njohuri të përsëritura nga regjistrimi: tri “Produkti” dhe dy “Oferta”.
- Watchmaster ka udhëzime për Agjentin te përshkrimi i produktit (“Mos jep çmim pa verifikuar modelin”) dhe gjendjen e çmimit e të stokut si veçori.

## Kontakti i parë (kërkesë e pronarit, 14 dhjetor)

Biseda e barrierës nga Instagram (postimi, “SA kushton?”, foto) nxori katër punë, të ndërtuara për çdo biznes:
- **Grumbullimi:** 5 sekonda qetësi, më së shumti 15; kontroll për mesazh të ri para dërgimit. Migrimi `20261228120000_customer_message_window.sql`.
- **Postimi i qartë** merr përgjigje pa konfirmim; konfirmimi mbetet vetëm para porosisë. Postimi i diçkaje që biznesi nuk e ka nuk merret si produkt i tij.
- **Çdo gjë lexohet para përgjigjes;** çfarë nuk lexohet i kalon stafit. Kërkon çelësat “Postimi, reklama dhe story” dhe “Leximi i fotos”.
- **“Prezantimi i parë i produktit”** te Platform Admin → Lejet, i fikur. Migrimi `20261228130000_product_intro.sql`. Nis me barrierën; krahaso bisedat para dhe pas.

Provat me modelin e vërtetë: `src/lib/orchestration/first-contact.live.test.ts`. Nuk janë provuar ende me klientë. Lidhjet e shkruara brenda tekstit nuk trajtohen ende.

## Për fazën 2: Veprime (gjetur, nuk ndreqen tani)

- **Statusi i dërgesës pas dorëzimit (19 dhjetor, barriera, me kërkesë të pronarit).** Porosia #1011 u dorëzua më 17 dhjetor (Express 24: “Dorëzuar”), por pastaj korrieri shtoi “Arketuar”, “Për Likujdim” dhe “LIKUJDUAR” (paratë e mbledhura iu shlyen biznesit). Agjenti merr vetëm statusin e fundit të korrierit, ndaj klientit i tha “porosia ka statusin LIKUJDUAR” 6 herë nga 6 (shqip dhe anglisht) dhe asnjëherë që është dorëzuar. Prova: AIB live, skenarët `cust.order-status.barrier-*` me të dhënat e #1011 dhe #1007, 9 përpjekje, 18 thirrje, $0.019; kriteret i lexova vetë (pa model gjykues). Porosia e konfirmuar pa pako (#1007): 3/3 “e konfirmuar”, pa pretenduar nisje dhe pa datë të sajuar. Shkaku është në motor, jo te barriera: gjendja aktuale merr etiketën e fundit të korrierit, edhe kur ajo i përket shlyerjes me biznesin. Drejtimi: gjendja për klientin merret nga statuset e korrierit që kanë kuptim për të (sipas kodit të statusit të korrierit, jo sipas tekstit të etiketës). Në provën e izoluar përgjigjja thoshte edhe “kontrolli u simulua” (6 nga 9); kjo vjen nga mjedisi i provës dhe nuk duhet të ndodhë në bisedë reale, por nuk është kontrolluar në prodhim.

- 14 dhjetor, provë e izoluar me produktin e barrierës: pas prezantimit, “ok dua nje” mori “Cilin produkt dëshironi të porosisni?”, edhe pse biznesi ka vetëm një produkt. Prova nuk kaloi nga e gjithë rrjedha e prodhimit.

Testi sintetik i Zana Store, 13 dhjetor: 2 nga 6 porosi u regjistruan.
- Pyetja për një zgjedhje (p.sh. personazhi) nuk tregon çfarë ka për të zgjedhur që herën e parë.
- Kur klienti ia lë zgjedhjen biznesit, Agjenti pyet përsëri. Duhet pranuar si vendim (“e zgjedh biznesi”), dhe një fjalë që nuk thotë asgjë (“modeli nr. 2”) nuk duhet pranuar.
- Kur dërgesa nuk është konfiguruar te paneli, përmbledhja tregon totalin pa dërgesën dhe nuk e thotë. Alternativa e plotë: faqja e biznesit i deklaron mënyrat e dërgesës dhe llogarit tarifën (kontrata 2.1).
- Kur klienti nuk e pohon qartë përmbledhjen, biseda mbyllet pa i thënë se porosia nuk është regjistruar ende.

## Për fazën 3: Gjuha dhe Sjellja (gjetur, nuk ndreqen tani)

13 dhjetor, Lende Drusore Destani dhe prova live sintetike:
- Klienti shkruan copa-copa (“Du”, “Ahh”, “Ok”) dhe Agjenti i përgjigjet secilës veç e veç: 10 mesazhe në 5 minuta.
- Pas një historie në shqip, një pyetje në anglisht mori përgjigje në shqip; një herë përshëndetja doli “Përshëndetje!” te një pyetje në anglisht.
