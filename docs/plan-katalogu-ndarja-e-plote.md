# Katalogët: ndarja e gjithë dokumentit në copa (për vlerësim më vonë)

**Statusi:** e shtyrë. Sot nuk ka biznese me katalogë të mëdhenj. Rishikohet kur një biznes ngarkon një katalog me dhjetëra ose qindra faqe, ose kur mbulimi i një katalogu tregon që është indeksuar vetëm një pjesë.

**Data:** 28 nëntor 2026. Pikat 1–5 të kërkimit kontekstual janë live (commit `b667fdd`, migrimi `20261128120000_contextual_catalog_retrieval.sql`).

## Si funksionon sot
- Gjatë analizës, modeli lexon dokumentin dhe **zgjedh vetë** pjesët më të rëndësishme: 1–40 seksione, secili deri në 3.000 karaktere ([indexing.ts](../src/lib/catalogs/indexing.ts), `validateIndex` te [model.ts](../src/lib/catalogs/model.ts), kufiri 40 te `finish_catalog_index`).
- Burimet tekst kufizohen në 100.000 karaktere. Përgjigjja e modelit ka kufi prej 20.000 token-ash.
- Për burimet tekst, çdo seksion verifikohet me tekstin origjinal. **Për PDF-të nuk verifikohet**, sepse seksionin e shkruan modeli dhe kërkon kontroll njerëzor.
- Çdo seksioni i shtohet një kontekst i shkurtër, dhe kërkimi është i kombinuar (kuptim + fjalë) me renditje nga modeli. Këto janë pikat 1–5.

## Çfarë sjell ndarja e plotë
1. **Mbulim i plotë.** Çdo faqe bëhet e kërkueshme. Sot, një katalog me 200 faqe dhe 300 produkte mbulohet me maksimumi 40 seksione, dhe pjesa tjetër nuk gjendet kurrë.
2. **Tekst i verifikueshëm edhe te PDF-të.** Copat dalin nga teksti i nxjerrë nga dokumenti, jo nga modeli. Kështu zhduket rreziku që modeli të ndryshojë një numër ose çmim.
3. **Rezultat i qëndrueshëm.** I njëjti dokument jep gjithmonë të njëjtat copa. Në provën sintetike, i njëjti katalog u nda herë në 3, herë në 8 e herë në 14 seksione.
4. **Dokumentet e mëdha nuk dështojnë.** Nuk ka më kufi 100.000 karakteresh dhe nuk ka më "Analiza nuk përfundoi" për shkak të madhësisë.

## Kostoja dhe puna
- **Nxjerrja e tekstit nga PDF-ja.** PDF-të e skanuara duan OCR. Tabelat (çmime, specifikime) duhet të ruajnë strukturën.
- **Ndarja.** Copa me madhësi të caktuar (p.sh. ~800 token me mbivendosje), të ndara sipas titujve ku ka.
- **Konteksti për copë.** Gjenerohet me një model të lirë, me dokumentin në cache (metoda e Anthropic: rreth 1 dollar për çdo milion token dokumenti).
- **Databaza.** Duhet hequr kufiri prej 40 seksionesh dhe ai prej 540 rreshtash te `search_catalog_sections`. Me shumë copa, duhet edhe indeks vektorial (pgvector), sepse ngjashmëria sot llogaritet rresht për rresht në SQL.
- **Rishikimi nga pronari.** Sot pronari shqyrton seksionet para aktivizimit. Me qindra copa, ky ekran duhet ridizajnuar (p.sh. shqyrtim i mbulimit dhe i mostrave, jo i çdo cope).
- **Migrimi.** Katalogët ekzistues mbeten me seksionet e vjetra derisa të ri-analizohen. Gjatë kalimit nuk duhen dy burime të së vërtetës.

## Kur ia vlen
- Ka katalogë me më shumë se rreth 40 tema (produkte × aspekte), ose me dhjetëra faqe.
- Shënimet e mbulimit (`catalogs.coverage`) tregojnë që indeksi është selektiv ose i shkurtuar.
- Klientët pyesin për produkte që janë në PDF, por agjenti thotë "nuk e di" ose ia kalon bisedën stafit.

## Hapi i parë kur të rishikohet
1. Matet gjendja reale: madhësia e katalogëve, numri i seksioneve, shënimet e mbulimit dhe sa pyetje për katalogë përfundojnë te stafi.
2. Zgjerohet vlerësimi [retrieval.live.test.ts](../src/lib/catalogs/retrieval.live.test.ts) me një katalog të madh (100+ produkte). Krahasohet mbulimi dhe saktësia: seksionet e zgjedhura nga modeli kundrejt ndarjes së plotë.
3. Vendoset sipas rezultatit.
