# Plan zbatimi për Claude: familjet e produkteve, personalizimi dhe çmimet

Data: 12 dhjetor 2026.

Statusi: plan për implementim. Analiza është bërë me kodin lokal dhe lexime reale nga të dy sistemet. Ky dokument nuk do të thotë se ndryshimet janë implementuar ose publikuar. Gjetjet mbi të dhënat janë një fotografi e datës së analizës; verifikoji përsëri përpara migrimit.

## 1. Detyra dhe rezultati i kërkuar

Zbato një model të përgjithshëm katalogu që mbulon produktet manuale dhe produktet nga integrimet. Zgjidh konfuzionin mes familjes së produktit, produktit konkret, varianteve, personalizimit dhe çmimit përfundimtar.

Drejtimi i punës përmblidhet në pesë pika:

1. Produktet mund të lidhen shprehimisht në një familje opsionale; klienti merr një paraqitje të kuptueshme pa lista të përsëritura.
2. Çmimet dhe zgjedhjet lexohen përmes një modeli të përbashkët nga UI-ja, Asistenti i pronarit, agjenti i klientëve dhe përgatitja e porosisë.
3. Produktet manuale kanë editor funksional për këtë organizim; produktet e lidhura marrin të dhënat e deklaruara nga burimi dhe përditësohen në mënyrë të besueshme.
4. Ruhen identitetet e produkteve dhe varianteve, porositë historike, akseset manuale, autorizimi dhe kontrolli përfundimtar i çmimit në server.
5. Dorëzimi provohet me një familje manuale dhe me puzzle-t e ZA Store, duke mbuluar çmime të ndryshme, mungesa të të dhënave dhe katalog të vjetruar. Rregullimi vetëm i tekstit të përgjigjes nuk e përfundon detyrën.

Kur ky dokument të jepet si detyrë implementimi, përdore këtë drejtim si scope-in e kërkuar. Zgjidh hollësitë rutinë sipas konventave të projekteve. Nëse zbulon një pengesë që kërkon ndryshim material të këtij drejtimi, përgatit alternativën konkrete dhe shpjego ndikimin.

## 2. Projektet dhe rregullat

- Backend, panel dhe agjentë: `/Users/gazmirkulla/Documents/projects/agjenti`.
- ZA Store dhe eksporti i katalogut: `/Users/gazmirkulla/Documents/projects/puzzle`.
- Aplikacioni mobil: `/Users/gazmirkulla/Documents/projects/agjenti-mobile`.

Lexo udhëzimet `AGENTS.md` që zbatohen dhe kontrollo Git në secilin projekt përpara ndryshimeve. Gjatë analizës kishte `app.json` të patrackuar në Agjenti dhe `openclaw/` të patrackuar në ZA Store; mos i përfshi ose ndrysho si pjesë të kësaj pune. Kontrollo gjendjen e re, mos u mbështet vetëm në këtë shënim.

Rregullat kryesore të Agjentit:

- Kuptimi i bisedës interpretohet semantikisht. Mos shto regex, lista frazash ose degëzime sipas gjuhës për të njohur pyetje, produkte, pranim apo ndryshim zgjedhjeje.
- Grupet dhe zgjedhjet janë të dhëna të biznesit. Motori i Agjentit nuk merr përjashtime për emrin ZA Store, fjalën puzzle ose ID-të e këtij biznesi.
- Serveri kontrollon tenant-in, lejet, identitetet, gjendjen, versionin dhe çmimin. Interpretimi i AI-së nuk autorizon shkrime ose porosi.
- Ruaj rrjedhat automatike, workflow-t e avancuara dhe aksesin manual. Përdor operacionet dhe editorët ekzistues.
- Mobile konsumon backend-in; logjika e çmimeve dhe e ekzekutimit mbetet në backend. Nëse ndryshon API Expo/React Native, lexo versionin aktual të Expo dhe dokumentacionin për atë version përpara kodimit.

Ky plan nuk autorizon shkrime në prodhim, migrime live ose publikime. Përgatit implementimin, testet, migrimin dhe kthimin prapa për rishikim. Për këto veprime zbato kërkesën e konfirmimit në `AGENTS.md`; leximet dhe puna lokale vazhdojnë pa miratim shtesë.

## 3. Gjendja e verifikuar dhe shkaqet

### Të dhënat reale të ZA Store

Dy produkte ekzistuese:

- `prod_shared_custom_puzzle`: në burimin aktual quhet **Puzzle me Kompozime**; në Agjenti ruhet si **Puzzle me Personazhe**.
- `magjia-e-luleve-t-m-dha-mm6t10u3`: **Foto në Puzzle**.

Të dyja janë të tipit burimor `custom_puzzle`. Në ZA Store, `shop_slots` i lidh përkatësisht me `theme_puzzle` dhe `photo_puzzle`. Dyqani e njeh dallimin `photo_composition` / `photo_only`.

Të dyja lidhen me të njëjtat `production_specs`. Në momentin e analizës, të gjitha `price_override` të këtyre dy produkteve ishin null. Oferta aktive ishte:

- A4, 24 / 54 / 96 copëza: 2 200 ALL dhe 25 EUR.
- A3, 48 / 108 copëza: 2 700 ALL dhe 30 EUR.
- A2, 216 copëza: spec-i është joaktiv në ZA Store, por kopja në Agjenti ende e ofronte me 4 500 ALL / 50 EUR.

`external_synced_at` në Agjenti ishte 7 dhjetor 2026 për të dy produktet; `updated_at` ishte 10 dhjetor. Mos e përdor `updated_at` si provë sinkronizimi me burimin.

### Shkaqet në implementim

1. Katalogu i integrimit dërgon dy produkte pa lidhje të shprehur familjeje dhe pa mënyrën e personalizimit që njeh dyqani.
2. Eksporti lexon përshkrimin/materialin në brendësi, por nuk i përcjell plotësisht në hyrjen e produktit të API-së. Në Agjenti përshkrimet e këtyre produkteve janë bosh.
3. `withItemDetails` në `business-grounding.ts` përcjell variantet, por nuk e përfshin plotësisht deklaratën e opsioneve dhe fushave të personalizimit në informacionin për përgjigjet informuese. Rruga e porosisë lexon më shumë nga `external_spec`.
4. UI-ja përdor çmimin përmbledhës të produktit për monedhën kryesore; për monedhat e tjera llogarit minimum nga variantet. Agjenti i klientit ka tashmë kod për intervalin nga variantet. `readProductDetail` i Asistentit të pronarit nuk lexon variantet. Këto rrugë nuk janë të njëtrajtshme.
5. Sinkronizimi përditëson çmimet, variantet dhe deklaratën; nuk përditëson emrin. Një ndryshim i emrit në burim nuk zgjidhet vetëm duke shtypur rifreskimin ekzistues.
6. ZA Store mbështet çmim të posaçëm varianti në `price_override`. Leximi i dyqanit e respekton; eksporti aktual i Agjentit lexon çmimet e spec-eve. Nuk shkakton diferencë te këto dy produkte sot, por duhet korrigjuar që ndryshimet e ardhshme të mos japin çmime të ndryshme mes kanaleve.
7. Tema “Foto Familjare” shfaqet edhe te produkti me kompozime. Mos e hiq automatikisht: verifiko kuptimin e saj në konfigurimin e burimit. Tema dhe mënyra e personalizimit nuk janë domosdoshmërisht i njëjti koncept.

Në kod ekzistojnë korrigjime dhe teste për çmimin specifik të variantit. Ripërdori; mos rindërto një mekanizëm paralel. Kalimi i testeve ekzistuese nuk provon grupimin e familjeve ose freskinë e katalogut live.

## 4. Modeli i synuar

### Familja, produkti dhe zgjedhjet

- **Familja** është grupim opsional për paraqitje dhe orientim. Nuk është vetë artikull që mund të ekzekutohet në porosi.
- **Produkti konkret** ruan ID-në, burimin, rregullat dhe lidhjen e vet me sistemin e jashtëm.
- **Zgjedhja mes anëtarëve** ka çelës dhe vlerë të strukturuar: p.sh. Personalizimi = Vetëm foto / Me kompozim. Emërtimet janë të konfigurueshme nga biznesi.
- **Varianti** identifikon një kombinim real që shitet, me çmim, SKU ose stok sipas rastit. Dy variante mund të kenë çmim të njëjtë; mos e përcakto identitetin e variantit vetëm nga `affectsPrice`.
- **Personalizimi** përfshin temën, foton, tekstin/emrin dhe të dhëna të tjera të artikullit. Ruaj dallimin input/output; fotoja e përpunuar nga biznesi nuk kërkohet si input nga klienti.
- **Shtesat** ruajnë çmimin, monedhën dhe kufizimin ndaj varianteve përkatëse.

Për puzzle-t: një familje “Puzzle i personalizuar”, dy produkte konkrete sipas personalizimit dhe pesë formate aktive aktuale. Temat mbeten zgjedhje të produktit, pa krijuar artificialisht çdo kombinim temë × format si produkt ose variant të ri.

Familja nuk trashëgon automatikisht çmime, stok ose fusha mes anëtarëve. Përmbledhja e përbashkët ndërtohet nga gjendja reale e anëtarëve. Nëse një çmim ose format ndryshon vetëm për njërin, dallimi duhet të shfaqet.

### Ruajtja dhe pronësia

Përdor një zgjerim minimal të modelit ekzistues. Drejtimi i rekomanduar është një entitet familjeje i izoluar sipas biznesit, një lidhje opsionale nga produkti dhe vlera të strukturuara që dallojnë anëtarët. Emrat e kolonave mund të përshtaten me konventat e repository-t.

- Në versionin e parë, një produkt i përket maksimumi një familjeje; familjet nuk kanë nënfamilje.
- Lidhja produkt–familje duhet të garantojë të njëjtin biznes edhe në databazë, jo vetëm në UI.
- Familjet nga integrimet kanë identitet burimor të qëndrueshëm, të kufizuar sipas biznesit dhe integrimit.
- Produktet manuale grupohen shprehimisht nga pronari. Importet që nuk deklarojnë familje mbeten produkte të zakonshme; mund të grupohen lokalisht nga pronari.
- Dallo grupimin e administruar lokalisht nga ai i administruar nga burimi. Rifreskimi nuk e mbishkruan në heshtje një zgjedhje lokale. Kalimi i pronësisë duhet të jetë veprim i qartë.
- Mos krijo grupe nga ngjashmëria e emrit, çmimit ose `productType`. `productType` mund të jetë shumë i gjerë për të identifikuar një familje.
- Heqja nga familja ndryshon grupimin, jo produktin apo historikun e tij. Një familje pa anëtarë të paraqitshëm nuk shfaqet te klienti.

Mos shto një sistem të veçantë profilesh çmimesh ose inventari të përbashkët për këtë detyrë. Në ZA Store baza fizike tashmë është e përbashkët. Në Agjenti familja organizon produktet; saktësia e çmimeve sigurohet nga leximi i përbashkët i të dhënave ekzistuese.

### Një model i përbashkët leximi

Ndërto një përfaqësim të tipizuar që përdoret nga të gjitha rrugët përkatëse dhe dallon:

- familjen dhe anëtarët konkretë;
- zgjedhjet e variantit dhe variantet e lejuara;
- zgjedhjet/fushat e personalizimit dhe kërkesat e tyre;
- shtesat dhe përputhshmërinë e tyre;
- çmimin përmbledhës kundrejt çmimit të një zgjedhjeje konkrete;
- burimin, freskinë dhe plotësinë e leximit.

Për produktet manuale, përshtat `BusinessField`, `attributes`, variantet dhe pyetjet ekzistuese. Për produktet e lidhura, përshtat `external_spec` dhe variantet. Mos mbaj një kopje të dytë të redaktueshme të të njëjtave kërkesa vetëm për prompt-in e agjentit. Nëse modeli manual nuk shpreh një kërkesë të domosdoshme, zgjeroje në mënyrë të përputhshme dhe dokumento migrimin.

## 5. Çmimet: kontrata që duhet ruajtur

Ripërdor dhe bashko logjikën ekzistuese; emrat e mëposhtëm përshkruajnë përgjegjësi, jo module të detyrueshme të reja.

**Përmbledhja e çmimit** llogaritet nga variantet dhe anëtarët që janë të vlefshëm për kontekstin e paraqitjes. Respekto politikat ekzistuese të aktivitetit, arkivimit, disponueshmërisë dhe stokut. Mos e paraqit një variant të njohur si i padisponueshëm si oferta më e lirë që klienti mund të blejë.

- Pa variante: ruaj kuptimin e `fixed`, `from`, `range`, `request` dhe njësisë së produktit.
- Me variante: çmimi i variantit ka përparësi. Trashëgimia e çmimit bazë lejohet vetëm nga një çmim fiks i vlefshëm, sipas rregullit ekzistues.
- Çmimi i përgjithshëm “nga” ose intervali nuk është fallback për një variant pa çmim.
- Kur çdo zgjedhje përkatëse ka të njëjtin çmim, shfaq çmim fiks. Kur ndryshojnë, shfaq interval të llogaritur. Nëse mbulimi i çmimeve është i pjesshëm, mbaje të shprehur; mos premto një interval të plotë.
- Llogarit secilën monedhë veçmas. Agjenti nuk konverton kursin e këmbimit; merr çmimet që deklaron biznesi/burimi. Mos bashko shuma në monedha ose njësi të ndryshme.
- Respekto zero si vlerë të vlefshme aty ku sistemi e lejon, vlerat null, rrumbullakimin dhe shtesat opsionale. Shtesat opsionale nuk bëhen fshehurazi pjesë e minimumit.

**Çmimi i zgjedhjes konkrete** kërkon produktin dhe variantin e saktë, monedhën, sasinë dhe shtesat. Përpara review/konfirmimit, serveri e rivlerëson me të dhënat aktuale. Një minimum i përdorur gjatë mbledhjes së informacionit nuk paraqitet si total përfundimtar.

Një familje me dy anëtarë me çmime të ndryshme nuk lejon pohimin “kanë të njëjtin çmim”. Bashko listat në përgjigje vetëm kur përputhshmëria dhe çmimet janë verifikuar për zgjedhjet që po diskutohen.

SQL-ja e porosisë mbetet autoriteti për shkrimin. Nëse përfaqësimi TypeScript dhe validimi SQL duhet të kenë rregulla përkatëse, provo përputhjen me teste kontrate; mos hiq kontrollin SQL për të shmangur përsëritjen.

## 6. Hapat e implementimit

### Hapi A — Modeli i përbashkët dhe saktësia e çmimit

1. Harto të gjitha rrugët që lexojnë ose shkruajnë çmime, variante dhe personalizim. Përfshi kërkimin/detajet e Asistentit, përgjigjen ndaj klientit, ofertat, preview-n dhe porosinë manuale/automatike.
2. Zbato modelin e përbashkët të leximit dhe përmbledhjen e çmimeve. Mbaj dallimin mes të dhënave të ruajtura dhe përmbledhjes së llogaritur.
3. Zëvendëso llogaritjet dhe leximet e pjesshme në këto rrugë. Ruaj produktet e thjeshta dhe çmimet sipas kërkesës.
4. Siguro që temat dhe kërkesat e personalizimit janë të disponueshme edhe për pyetje informuese, me kufij të arsyeshëm konteksti dhe tregues të leximit të pjesshëm.
5. Shto testet e çmimeve para se të vazhdosh te paraqitja e familjeve.

### Hapi B — Familjet dhe një rrjedhë manuale e plotë

1. Shto migrimin për familjet, anëtarësinë dhe zgjedhjet dalluese; kufizimet e tenant-it, RLS dhe autorizimin e operacioneve përkatëse.
2. Zgjero editorin ekzistues: krijo/zgjidh familje, cakto vlerën që dallon produktin dhe hiqe nga familja. Familja është opsionale dhe menaxhimi nuk kërkon chat.
3. Ruaj variantet dhe kërkesat manuale përmes shërbimeve ekzistuese. Gabimet e ruajtjes nuk shfaqen si sukses i plotë.
4. Ndërto një pjesë të vogël të plotë: dy produkte manuale në një familje → paraqitje e bashkuar → pyetje për çmimin → zgjedhje produkti/varianti → review me çmimin e saktë.
5. Verifiko pamjen në desktop dhe celular përpara zgjerimit të hollësive. Përdor tokenat dhe elementet e përbashkëta të panelit; ruaj hyrjen te secili produkt, filtrat, veprimet masive dhe redaktimin manual.

### Hapi C — Kontrata ZA Store dhe sinkronizimi

1. Zgjero kontratën e katalogut në mënyrë të përputhshme me konsumatorët ekzistues: familje e shprehur, zgjedhja që dallon anëtarin dhe informacioni përshkrues që duhet për produktin. Versiono/dokumento zgjerimin. Fushat e reja të mungueshme nuk duhet të prishin importet e vjetra.
2. Për ZA Store përdor konfigurimin e shprehur të dyqanit për lidhjen e dy personalizimeve. Ruaj të dy `productId` dhe ID-të ekzistuese të varianteve; mos riemërto identitetet për t'i bërë më të bukura.
3. Përdor të njëjtat çmime efektive si dyqani: `price_override` kur ekziston, përndryshe çmimi i spec-it, me rregullat përkatëse të EUR. Ripërdor leximin/resolver-in e katalogut të ZA Store dhe për çmimin që verifikon endpoint-i i porosisë.
4. Ruaj metadata-t e familjes në Agjenti. Përcakto pronësinë e emrit/përshkrimit: emri burimor rifreskohet; një emër lokal i personalizuar, nëse lejohet, ruhet si override i dallueshëm. Mos mbishkruaj redaktime lokale ekzistuese pa një rregull migrimi të dokumentuar.
5. Sinkronizo në mënyrë atomike çmimet, variantet, opsionet dhe freskinë që përfaqësojnë të njëjtin snapshot. Mos shëno sukses/freski të re kur përditësimi dështoi pjesërisht.
6. Variantet e hequra/çaktivizuara nga burimi bëhen joaktive në ofertën aktuale; ID-të dhe porositë e vjetra ruhen. Produkti i munguar trajtohet si i hequr vetëm nga një përgjigje e plotë dhe e vlefshme, jo nga gabimi i rrjetit ose payload-i i prerë.
7. Shto rivlerësim në server për leximet e çmimit/disponueshmërisë së produkteve të lidhura dhe përpara review/ekzekutimit. Përdor deduplikim të kërkesave dhe cache/revalidation të qartë; një kohë përditësimi lokale nuk zëvendëson verifikimin me burimin.
8. Kur burimi nuk përgjigjet dhe freskia nuk mund të garantohet, ruaj snapshot-in e fundit me statusin e vet; mos e paraqit si çmim/ofertë të verifikuar aktualisht dhe mos konfirmo porosi mbi të dhëna të pavlefshme. Produktet manuale vazhdojnë të funksionojnë.
9. Ruaj rifreskimin manual. Nëse nevojitet rifreskim automatik, përdor modelin ekzistues të punëve në server dhe autorizim të kufizuar te integrimi/biznesi; mos sajo `userId` për të kaluar kontrollet e anëtarësisë. Nuk kërkohet një infrastrukturë e re radhësh për këtë rast.

### Hapi D — Biseda, referencat dhe porosia

1. Modeli merr familjen, anëtarët, dallimet dhe çmimet e tyre si të dhëna të strukturuara. Për një pyetje të përgjithshme paraqet familjen dhe informacionin e përbashkët një herë.
2. Për pyetje specifike përdor çmimin e variantit konkret. Mos vendos slot-in e çmimit të familjes/produktit pranë një varianti.
3. Zgjero mekanizmin ekzistues të referencave dhe slot-eve nëse familja ka nevojë për referencë të vetën. Një referencë familjeje nuk regjistrohet si produkt konkret i zgjedhur.
4. Mbaj kuptimin e “i pari”, “ai me foto”, “ky format” dhe ndryshimet e zgjedhjes të lidhura me paraqitjen reale të këtij turni. Përdor interpretimin semantik dhe validim serveri, pa lexuar fraza me heuristika.
5. Për pyetjen për çmimin përgjigju me faktet e çmimit. Nëse çmimi është i njëjtë te anëtarët, mund të përgjigjesh pa detyruar zgjedhjen e personalizimit. Për porosi, zgjidhja konkrete e anëtarit/variantit është e detyrueshme kur identiteti mbetet i paqartë.
6. Review dhe payload-i i jashtëm ruajnë produktin konkret, variantin, opsionet, personalizimin, shtesat dhe çmimin e verifikuar. Ndryshimi nga një anëtar te tjetri ruan vetëm zgjedhjet e përputhshme dhe kërkon ato që mungojnë.
7. Nëse çmimi ose vlefshmëria ndryshon pas paraqitjes, përditëso review-n dhe merr konfirmim për gjendjen aktuale; mos përdor miratimin e vjetër për kushte të ndryshuara.
8. Asistenti i pronarit dhe preview “çfarë sheh Agjenti” përdorin të njëjtat fakte. Kur flitet për numër produktesh, dallo produktet konkrete, familjet dhe variantet. Mos ndrysho fshehurazi semantikën e raporteve ekzistuese të shitjeve.
9. Në mobile ruaj aksesin te administrimi ekzistues në web dhe renderimin e përgjigjeve/review-ve. Ndrysho vetëm kontratat ose komponentët që preken realisht; mos kopjo resolver-in e çmimeve në aplikacion.

### Hapi E — Gjurmimi, testimi dhe dorëzimi

1. Regjistro aftësitë e reja/të ndryshuara dhe rezultatet e sinkronizimit sipas modelit ekzistues të tracking. Gabimet e katalogut dhe freskisë duhet të jenë të dukshme me kode, jo vetëm në log.
2. Përditëso `src/lib/agent-report/capabilities.ts` sipas aftësive të provuara dhe kufizimeve që mbeten; mos raporto më shumë se çfarë është testuar.
3. Përgatit migrimin dhe një mënyrë kthimi prapa që rikthen paraqitjen e veçuar pa fshirë produkte, variante, zgjedhje ose porosi.
4. Ndryshimet e kontratës publikohen me konsumatorin të përgatitur përpara prodhuesit. Para aktivizimit të grupimit, sinkronizo dhe kontrollo snapshot-in aktual, në një hap të autorizuar.
5. Përfundimi ndahet qartë në implementim lokal, teste, migrime të përgatitura, verifikim me të dhëna reale dhe publikim. Çdo pjesë e pambyllur listohet shprehimisht.

## 7. Kriteret e pranimit

Shembujt e mëposhtëm janë të dhëna testimi dhe kritere sjelljeje, jo fraza për logjikë runtime. Shumat reale të ZA Store duhen verifikuar sërish për provën live; në teste përdor fixture të fiksuar dhe të etiketuar.

1. **Familje manuale:** pronari krijon dy produkte manuale të lidhura, me personalizime të ndryshme dhe formate të përbashkëta. Ato paraqiten si familje; secili produkt mbetet i redaktueshëm veçmas.
2. **Produkt i thjeshtë:** produkti manual pa familje/variante vazhdon të shfaqet dhe porositet me çmimin fiks të tij.
3. **Përmbledhja:** për fixture-in aktual të puzzle-ve, pyetja e përgjithshme jep A4 = 2 200 ALL dhe A3 = 2 700 ALL, me informacionin e përbashkët vetëm një herë. Nuk kërkohet tekst identik i përgjigjes.
4. **Varianti konkret:** pyetja për A3 jep 2 700 ALL, jo minimumin 2 200 ose intervalin e familjes.
5. **Personalizimi:** agjenti shpjegon ndryshimin vetëm foto / kompozim nga faktet e katalogut, dhe njeh temat/fushat përkatëse përpara nisjes së porosisë.
6. **Çmime të ndryshme brenda familjes:** një anëtar me çmim tjetër ose format të munguar shfaq dallimin. Familja nuk imponon barazi çmimi ose ofertash.
7. **Varianti pa çmim:** trashëgon vetëm një bazë fikse të vlefshme; për `from`, `range` ose mungesë baze nuk merr minimumin e familjes si çmim porosie. Mbulo `request` sipas rregullave ekzistuese pa shpikur çmim.
8. **Monedhat dhe njësitë:** ALL/EUR ruhen veçmas; variant pa EUR nuk merr EUR të një varianti tjetër. Njësi të ndryshme nuk bashkohen në një interval mashtrues.
9. **Joaktiviteti dhe stoku:** A2 i çaktivizuar nuk ofrohet si variant aktual; kontrollo veçmas variantin joaktiv, produktin joaktiv/arkivuar dhe variantin me stok të shteruar sipas politikës ekzistuese.
10. **Override në ZA Store:** një fixture me `price_override` prodhon të njëjtin çmim efektiv në dyqan, API katalogu dhe validim porosie; mbulo edhe rregullin EUR.
11. **Dështimi i burimit:** timeout, payload i pavlefshëm, snapshot i pjesshëm ose sync i dështuar nuk çaktivizojnë masivisht produktet dhe nuk shënojnë freski/sukses të rremë.
12. **Idempotenca dhe konkurrenca:** dy rifreskime nuk krijojnë familje/variante të dyfishta; një përgjigje e vonuar nuk zëvendëson snapshot më të ri. Tenant tjetër nuk mund të lexohet/lidhet/ndryshohet.
13. **Referencat e bisedës:** pyetje ndërmjetëse, ndryshim personalizimi/formati, mohim dhe referencë e paqartë ruajnë progresin e vlefshëm. Familja nuk autorizon vetë zgjedhjen e një produkti konkret.
14. **Porosia dhe historia:** payload-i mban ID-të e sakta; çmimi i ndryshuar kërkon review të ri. Porositë e vjetra mbeten të lexueshme pasi anëtarësia ose varianti ndryshon.
15. **Përputhshmëria:** importe pa metadata familjeje dhe klientët ekzistues të API-së vazhdojnë të punojnë. Familja nuk krijohet automatikisht nga emri ose çmimi.
16. **Të gjitha sipërfaqet:** lista/detaji i produktit, kërkimi/detaji i Asistentit, përgjigjja e klientit, preview dhe porosia manuale/automatike tregojnë fakte çmimi të përputhshme. Akseset përkatëse funksionojnë edhe nga mobile.

## 8. Skedarët kryesorë për orientim

Agjenti — rrënja `/Users/gazmirkulla/Documents/projects/agjenti`:

- `src/lib/products/{catalog,pricing,variants,parse,commands,load,readiness,order-products}.ts`.
- `src/lib/products/{linked-sync,linked-actions}.ts` dhe `src/lib/integrations/{linked-catalog,zana}.ts`.
- `src/lib/items/fields.ts` dhe editorët e fushave/pyetjeve të produktit.
- `src/lib/agents/business-grounding.ts`.
- `src/lib/business-assistant/{entity-readers,product-fields,product-query,search-blocks,reader-datasets}.ts`.
- `src/lib/products/entity-bridge.ts` dhe `src/lib/orchestration/{business-context,grounding-context,catalog-presentation,order-context}.ts`.
- `src/components/products/{catalog,detail,editor,variant-editor,agent-product-view,order-preview-panel}.tsx`.
- `prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md` dhe `prompts/agjenti-i-klienteve/pjeset/aftesite/katalogu.md`.
- `src/lib/tracking/{capabilities,system-events}.ts`, `src/lib/agent-report/capabilities.ts` dhe `supabase/{migrations,tests}`.

ZA Store — rrënja `/Users/gazmirkulla/Documents/projects/puzzle`:

- `src/lib/shop/catalog.ts` dhe `shop_slots`.
- `src/lib/catalog/product-variants.ts` dhe `production_specs` / `product_variants`.
- `src/lib/integrations/agjenti-catalog.ts`, `agjenti-catalog-types.ts`, `agjenti-catalog-response.ts`.
- `src/lib/integrations/agjenti-themes.ts`, `agjenti-order-requirements.ts`, `agjenti-orders.ts`, `agjenti-order-change.ts`, `agjenti-currency.ts`.
- Testet përkatëse të integrimit dhe katalogut në të njëjtat direktori.

Mobile — rrënja `/Users/gazmirkulla/Documents/projects/agjenti-mobile`:

- Konsumimi/renderimi i Asistentit, action review dhe porosive; gjurmo endpoint-et reale nga `src/client.ts` dhe komponentët përkatës.
- `src/components/product-structure.tsx` është onboarding i strukturës; editori i plotë qëndron në web. Mos e kthe këtë detyrë në rindërtim të administrimit në native.

Kjo është hartë orientimi, jo listë që duhet ndryshuar e gjitha. Gjurmo thirrësit aktualë dhe prek vetëm rrugët e nevojshme.

## 9. Verifikimi dhe dorëzimi përfundimtar

- Teste njësie për çmimet efektive, përmbledhjet, familjet dhe përshtatjen e të dy burimeve.
- Teste SQL për tenant-in, lejet, idempotencën, deaktivizimin dhe çmimin e zgjedhjes konkrete; përdor mjedis testi, jo shkrime provë në prodhim.
- Teste kontrate ZA Store → Agjenti dhe Agjenti → porosi ZA Store, përfshirë metadata të mungueshme dhe çmim override.
- Teste të rrjedhës me parafrazime dhe gjuhë të ndryshme për çmimin, zgjedhjen, korrigjimin, mohimin dhe konfirmimin e skaduar. Provimet me model të mos dërgojnë mesazhe te klientë realë ose të krijojnë porosi reale.
- Kontroll vizual i një rrjedhe manuale dhe një të lidhur, në desktop dhe ekran celular.
- Agjenti: lint, typecheck, testet përkatëse dhe kontrollet e tracking/capabilities; përdor komandat aktuale të `package.json`.
- ZA Store: `yarn check` për kontroll pa ndryshime automatike, typecheck dhe testet përkatëse. Script-i aktual `lint` përdor `biome --write`; mos shkakto formatime masive të palidhura.
- Mobile: lint dhe typecheck sipas `AGENTS.md`; nëse ndryshon native/API, kontrollo dokumentacionin e versionit të instaluar të Expo. Përdor Bun kur është menaxheri i projektit; mos instalo varësi vetëm për të zëvendësuar një binar lokal të disponueshëm.
- Para dorëzimit kërko heuristika gjuhësore në rrjedhën e prekur. Mos pretendo se janë hequr heuristika të vjetra që kanë mbetur jashtë ndryshimit.

Në përgjigjen përfundimtare jep: çfarë u implementua në secilin projekt, provat kundrejt kritereve të pranimit, migrimet dhe rendin e publikimit, kthimin prapa dhe çfarë mbetet për miratim prodhimi. Jep shprehimisht evidencën që mbulimi manual dhe ai nga integrimi funksionojnë me të njëjtin model.
