# Pranimi vizual i Generative UI — raport (Zana, prodhim, modeli real)

- **Kush:** pronari i Zanës (llogari jo-admin), përmes panelit `agjenti.app`.
- **Kur:**
  - A1–A21 dhe B1–B6: 11.12.2026 17:31–17:44 (ora e Tiranës);
  - B7–B21 dhe kontrollet: 12.12.2026 01:37–01:45.
  - Më 12 dhjetor nuk kishte porosi të reja, ndaj vlerat "këtë muaj" janë të njëjta në të dyja seancat.
- **Kërkesa te Asistenti:** 38, sipas planit `genui-visual-acceptance-plan.md`. Nuk u bë asnjë kërkesë shtesë.
  - Sqarimet nuk u përgjigjën, që numri të mos kalonte 38.
  - Në historik u shfaq edhe një mesazh që nuk e dërgova unë: "Dua të përditësoj udhëzimet e agjentit të klientëve." Ai është jashtë numërimit.
- **Çfarë nuk u ndryshua:** kodi, të dhënat, çelësat dhe konfigurimi. Nuk u ndryshua asgjë.
- **Provat:**
  - pamjet kryesore janë te `docs/research/genui-acceptance-shots/` (dosje e pa-commit-uar; mos e commit-o);
  - lista e plotë me shtigjet e të gjitha pamjeve është te `evidence-log.tsv`;
  - komponentët e zgjedhur u lexuan nga `assistant_messages.blocks`;
  - vlerat u krahasuan me SQL vetëm-lexim.

## 1. Përmbledhje

| | A (pyetje natyrale, 17) | B (kërkon pamjen shprehimisht, 21) | Gjithsej |
|---|---|---|---|
| Përbërje vizuale (komponentë të rinj) | 7 | 10 | **17** |
| Blloku i vjetër i metrikave | 1 | 1 | 2 |
| Vetëm tekst me burim | 4 | 3 | 7 |
| Pyetje sqaruese, pa pamje | 5 | 6 | **11** |
| Refuzim i gabuar | 0 | 1 | 1 |

- **Vlerat:** të gjitha vlerat e shfaqura përputhen me SQL. Bën përjashtim B3, ku vlera e porosive në EUR mungon pa shënim (shih §4).
- **Kontrollet:** periudha, krahasimi dhe kufiri e rilexojnë të dhënën nga serveri pa thirrje modeli. Renditja bëhet lokalisht. "Kthe origjinalin" e kthen pamjen pa asnjë kërkesë.
- **Problemi kryesor:** modeli shpesh pyet për sqarim në vend që të ndërtojë pamjen, edhe kur pamja kërkohet shprehimisht. Ndodhi në 11 nga 38 kërkesat.
  - Pamjet e kërkuara shprehimisht që nuk u shfaqën kurrë: renditja horizontale (`plot`), tabela e krahasimit (`comparison`), seksioni që hapet dhe raporti i përbërë.

## 2. Rezultati sipas pyetjes

Shkurtesat:
- ✓ = komponenti i pritur, vlera të sakta;
- ⚠ = pamje tjetër e pranueshme ose problem i vogël;
- ✗ = komponenti nuk u shfaq.

| # | Pritet | A: çfarë zgjodhi modeli | B: çfarë zgjodhi modeli | Vlerat kundrejt SQL | Ndërveprimi |
|---|---|---|---|---|---|
| 1 | tekst | ✗ blloku i vjetër i ditës (77 mesazhe, 1 porosi…) | ✗ i njëjti bllok, megjithëse u kërkua "pa grafik" | 1 porosi sot ✓ | — |
| 2 | një metrikë | ⚠ vetëm tekst "31 porosi" | ✓ `metric` 31 | 31 ✓ | — |
| 3 | rrjetë metrikash | ✗ sqarim (cilët klientë?) | ⚠ `grid` 31 + 56 950 ALL; klientët e rinj "nuk u lexuan" | **✗ mungon 363 EUR** | — |
| 4 | metrikë me ndryshim | ✗ sqarim | ✓ `metric delta` 21, +75% | 21 / 12 ✓ | — |
| 5 | grafik vije | ✓ rrjetë 3 metrikash + grafik vije 30 ditë | ✓ e njëjta | 48 / 44 ✓ | Grafik/Tabelë/Zgjero; pa zgjedhje periudhe |
| 6 | shtylla vertikale | ⚠ grafik vije javor me zgjedhje periudhe | ✓ `chart bar` me 5 javë | 1/10/4/12/21 ✓ | periudha (A) |
| 7 | renditje horizontale | ⚠ `table` me renditje, filtër dhe kufi | ✗ sqarim (cila periudhë?) | Bes, elona, Rolanda 2; 28 klientë ✓ | kufiri, renditja, filtri |
| 8 | tabelë | ✓ `table` copët 32/8 | ✓ 3 seksione me tabela (copë, ALL, EUR) | ✓ | periudha (A) |
| 9 | tabelë krahasimi | ✗ sqarim | ✗ vetëm tekst; `comparison` nuk u zgjodh | ✓ | — |
| 10 | shpërndarje | ✓ `status` Instagram 31 | ✗ sqarim | 31 ✓ (shih §4.7) | — |
| 11 | afat kohor | ✓ `timeline` + tabelë artikujsh | ✓ `timeline` + tabelë + metrikë 2 200 ALL | ✓ | — |
| 12 | seksion që hapet | ✗ sqarim | ✗ sqarim | — | — |
| 13 | përgjigje e përbërë | ✗ sqarim | ✗ sqarim | — | — |
| 14 | renditja lokale | (te A7) | **✗ refuzim i gabuar**: "nuk mund të krijoj tabelë me emrat e klientëve", megjithëse A7 e bëri | — | u provua te B18 ✓ |
| 15 | filtri lokal | ⚠ vetëm numri, 28 klientë | ✗ sqarim | 28 ✓ | fusha e filtrit u shfaq te A7; nuk u provua shtypja |
| 16 | zgjedhja e periudhës | (te A6) | ⚠ blloku 30-ditor pa kontroll; teksti thotë "mund ta shohësh për 7 ose 90 ditë" | 48 ✓ | rileximi i periudhës u provua te prova e pronarit (11.12, 346 ms) |
| 17 | zgjedhja e krahasimit | — | ✓ `chart line` + krahasim | 21 ✓ | ✓ `/interaction` 200, 439 ms, pa model; seria 30 nëntor – 6 dhjetor |
| 18 | kufiri | (te A7) | ✓ `table` me kufi dhe renditje | ✓ | ✓ 10→20: 200, 347 ms, "20 nga 28"; renditja sipas emrit lokale; "Kthe origjinalin" kthen 10 pa kërkesë |
| 19 | bosh | ⚠ tekst "0 rezervime" | ⚠ tekst, jo kartë | 0 ✓ | — |
| 20 | e paplotë | ✓ 2 karta 60 700 ALL + 25 EUR, "Nga të dhëna të paplota", 13 rreshta jashtë | ✗ sqarim | ✓ | — |
| 21 | e padisponueshme | ✓ tekst: tetori i panjohur, jo 0 | ✓ e njëjta, pa grafik me zero | 0 regjistrime para 15 nëntorit ✓ | — |

## 3. Celular (390 px)

Pamjet e kontrolluara janë A5, A7, A10, A11 dhe B3.
- Metrikat dalin në dy kolona.
- Grafiku lexohet.
- Tabela kthehet në karta, një për rresht.
- Afati kohor dhe shiriti i shpërndarjes lexohen.
- Nuk ka lëvizje horizontale të faqes.
- Fusha e mesazhit dhe kontrollet zënë rreth 1/3 e ekranit, ndaj një përgjigje e përbërë kërkon disa lëvizje poshtë.

## 4. Defektet dhe problemet

1. **(I rëndësishëm, para) Vlera në monedhë tjetër hiqet pa shënim (B3).**
   - Të dhëna: porositë e dhjetorit kanë 56 950 ALL dhe 363 EUR. Përgjigja ruan vetëm grupin ALL, me `partial: false`. Teksti nuk e përmend EUR-in.
   - Funksioni SQL i kthen të dyja monedhat. Modeli lidhi vetëm njërën, dhe serveri nuk kërkon që të shfaqen të gjitha pjesët në monedha të tjera.
   - Te A20 (`items.value`) e njëjta situatë u trajtua saktë.
2. **(I rëndësishëm) Sqarim në vend të pamjes:** 11 nga 38 kërkesa.
   - Pyetjet rreth "muajit/biznesit" (A3, A12, A13, B12, B13) pyesin gjithmonë "cilin tregues".
   - Edhe kërkesat e qarta pyesin, si B7 ("cila periudhë?") dhe B10.
   - Këtu përjashtohet mungesa e periudhës te B7: ajo është e paqartë vetëm teknikisht.
3. **(I rëndësishëm) Refuzim i pavërtetë (B14):** modeli thotë se nuk mund të bëjë tabelë klientësh, ndërsa te A7 dhe B18 e bëri.
4. **Blloku i vjetër i metrikave dominon pyetjet "sot" dhe "30 ditë"** (A1, B1, A5, B5, B16).
   - Nuk ka kontroll periudhe dhe B1 e injoron "pa grafik".
   - Ndryshimet e mesazheve dalin +7938,7% dhe +4144,1% kundrejt një periudhe para fillimit të regjistrimeve (15 nëntor). Përqindja ka shumë mundësi të jetë pa kuptim; nuk u verifikua me SQL.
5. **Afati kohor i porosisë 1060** e vendos hapin "Ndryshim nga faqja e biznesit (Kryer)" pas hapit aktual "Në printim (Tani)".
6. **Ora e leximit:**
   - B11 tregon "Lexuar 00:39", ndërsa ora në Tiranë ishte 01:39. Përgjigja paraprake në të njëjtën orë (B9) tregon 01:37.
   - Duket si UTC te lexuesi i porosisë; duhet konfirmuar në kod.
7. **Krahasimi i serive (B17):**
   - Seria e javës së kaluar ka 7 ditë dhe vizatohet mbi datat e javës aktuale, deri më "13 dhjetor" (e ardhme).
   - Zgjedhësi i pikave ofron edhe 13 dhjetor.
8. **Burimi:**
   - "Fakt i verifikuar" shfaqet për metrikat e interpretimit nga AI (prova e pronarit, pyetja e interesit).
   - Rreshti i Fazës 3 te `capabilities.ts` thotë ende "fikur në prodhim", ndërsa ndërveprimet janë ndezur te Zana. Raporti duhet përditësuar.
9. **Hollësi:**
   - "1 rreshta" dhe "1 rezultate";
   - "Shiko të gjitha (10)" kur ekzistojnë 28;
   - te A10/B10 shpërndarja ka një kanal të vetëm (Instagram), ndaj pjesët e legjendës nuk u provuan me më shumë se një pjesë.

## 5. Matrica e mbulimit (14 aftësitë e pamjeve origjinale)

Kolonat:
- **Kodi:** komponenti ekziston në kod.
- **Lab:** u provua me të dhëna sintetike në `/lab`.
- **Prodhim:** komponenti mund të zgjidhet nga Asistenti te Zana.
- **Demonstruar:** u pa në këtë provë me modelin real.

| Aftësia | Kodi | Lab | Prodhim | Demonstruar | Mungon / e kufizuar |
|---|---|---|---|---|---|
| 1 Metrikë + vijë me seri krahasimi | ✓ | ✓ | ✓ | ✓ B17 (rilexim me seri të dytë) | krahasimi vetëm kur kërkohet; blloku i vjetër nuk e ka |
| 2 Rrjetë metrikash me ndryshime | ✓ | ✓ | ✓ | ⚠ B3 rrjetë, B4 me ndryshim | EUR hiqet (§4.1); ndryshimet e bllokut të vjetër (§4.4) |
| 3 Shtylla sipas kategorisë | ✓ | ✓ | ✓ | ⚠ B6 sipas javës; sipas kategorisë vetëm te prova e interesit | — |
| 4 Donut statusesh | ⚠ shirit i shtresuar | ✓ | ✓ | ✓ si shirit (A10) | donut-i nuk ekziston; Zana ka një kanal |
| 5 Tabelë krahasimi | ✓ `comparison` | ✓ | ✓ | ✗ (B9 vetëm tekst) | modeli nuk e zgjedh |
| 6 Shtylla horizontale të renditura | ✓ `plot` | ✓ | ✓ | ✗ (A7 tabelë, B7 sqarim) | modeli nuk e zgjedh |
| 7 Kalkulator me rrëshqitës | ✗ | ✗ | ✗ | ✗ | i gjithi |
| 8 Grafik me filtër periudhe | ✓ | ✓ | ✓ | ✓ A6; rilexim te prova e pronarit | B16 doli pa kontroll |
| 9 Produkte me foto | ✗ | ✗ | ✗ | ✗ | komponenti dhe lexuesi |
| 10 Carousel | ✗ | ✗ | ✗ | ✗ | i gjithi |
| 11 Afati kohor i porosisë | ✓ | ✓ | ✓ | ✓ A11, B11 | renditja e hapave (§4.5) |
| 12 Formë e gjeneruar | ✗ | ✗ | ✗ | ✗ | i gjithi |
| 13 Checklist / progres | ✗ | ✗ | ✗ | ✗ | i gjithi |
| 14 Diagram | ✓ | ✓ | ✗ (asnjë lexues nuk jep graf) | ✗ | lexuesi |

**Kontrollet** (kod ✓, prodhim ✓):

| Kontrolli | Rezultati |
|---|---|
| Krahasimi | ✓ u demonstrua |
| Kufiri | ✓ u demonstrua |
| Renditja lokale | ✓ u demonstrua |
| "Kthe origjinalin" | ✓ u demonstrua |
| Periudha | ✓ u demonstrua te prova e pronarit |
| Filtri | u shfaq; shtypja nuk u provua |
| Seksioni i palosur | nuk u pa |

**Gjendjet e veçanta:**

| Gjendja | Rezultati |
|---|---|
| E paplotë | ✓ A20 |
| E padisponueshme | ✓ A21/B21 |
| Bosh | vetëm si "0" me burim, pa pamje të veçantë |

## 6. Përfundimi

- **Çfarë funksionon në prodhim me modelin real:** metrika, metrika me ndryshim, rrjeta, vija, shtyllat, tabela, shpërndarja dhe afati kohor. Të dhënat janë të sakta. Kontrollet funksionojnë pa model, në desktop dhe në celular.
- **Çfarë nuk mbërrin te pronari:**
  - `comparison` dhe `plot` ekzistojnë, por modeli nuk i zgjedh;
  - seksioni dhe raporti i përbërë humbasin te sqarimet;
  - aftësitë 7, 9, 10, 12, 13 dhe 14 nuk janë implementuar për Asistentin.
- **Para zgjerimit te biznese të tjera duhen rregulluar:**
  - heqja e monedhës pa shënim (§4.1);
  - sqarimet e tepërta dhe refuzimi i pavërtetë (§4.2–4.3).
