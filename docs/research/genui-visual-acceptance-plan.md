# Generative UI: plani i pranimit vizual (Zana Store, prodhim)

Përgatitur më 11 dhjetor 2026. **Asnjë thirrje me pagesë nuk është bërë për këtë plan.** Pyetjet më poshtë presin
miratimin tënd, ose i ekzekuton vetë.

Burimi për ekranet origjinale të ChatGPT: këtu nuk kam vetë imazhet, por përshkrimin që bëmë atëherë, te
`assistant-generative-ui-audit.md` §7 (14 aftësi) dhe §10 (shembujt).

Legjenda e statusit:
- **Kod:** ekziston në protokoll dhe renderer.
- **Modeli:** modeli mund ta zgjedhë në prodhim (kontrata e kompozimit dhe një lexues që prodhon të dhënat).
- **Lab:** e demonstruar me të dhëna sintetike te `/lab/presentation`.
- **Prodhim:** e parë me model real te Zana (deri më 11 dhjetor).

---

## 1. Inventari

### 1.1 Komponentët

| Komponenti | Çfarë tregon | Kod | Modeli | Lab | Prodhim (parë) |
|---|---|---|---|---|---|
| `prose` | tekst me citime | ✅ | ✅ | ✅ | ✅ |
| `metric` | një vlerë, me ndryshim nëse krahasimi është i vlefshëm | ✅ | ✅ | ✅ (G2, G3) | ✅ |
| `grid` (2–4 kolona) | disa metrika krah për krah | ✅ | ✅ | ✅ (G6) | ✅ (metrika mujore) |
| `chart` line | seri në kohë, me seri krahasimi kur ka mbulim | ✅ | ✅ | ✅ | ✅ (porositë ditore) |
| `chart` bar | shtylla vertikale (kohë ose kategori) | ✅ | ✅ | ✅ | ✅ (interesi sipas statusit) |
| `plot` bar/dot/lollipop | renditje horizontale | ✅ | ✅ | ✅ (G4) | ⚠️ e pakonfirmuar |
| `table` | rreshta nga një renditje ose listë | ✅ | ✅ | ✅ (G5) | ✅ (produktet sipas vlerës) |
| `comparison` | 2–4 rreshta krah për krah | ✅ | ✅ | ✅ | ❌ jo ende |
| `status` | shpërndarje: shirit i ndarë dhe legjendë e zgjedhshme (**jo donut**) | ✅ | ✅ (vetëm metrika aditive) | ✅ (I4) | ❌ jo ende |
| `timeline` | rruga e porosisë | ✅ | ✅ | ✅ (G8) | ✅ (porosia 1060) |
| `section` | seksion me titull, mund të nisë i mbyllur | ✅ | ✅ | ✅ (I1) | ❌ jo ende |
| `stack` | rregullimi i komponentëve | ✅ | ✅ | ✅ | ✅ |
| `diagram` | graf nyjesh | ✅ | ❌ asnjë lexues i Asistentit nuk prodhon graf | ✅ | ❌ |
| `figure` | vizatim i lirë me forma | ✅ | ❌ i fikur për Asistentin (`figure: false`) | ✅ | ❌ |
| Burimet / citimet | lista "Burimet" me "Fakt i verifikuar" | ✅ | ✅ (automatike) | ✅ | ✅ |

### 1.2 Kontrollet

| Kontrolli | Ku | Model? | Prodhim (parë) |
|---|---|---|---|
| Grafik ↔ Tabelë, "Zgjero" | çdo `chart` | jo (lokale) | ✅ |
| "Shiko vlerat" (zgjidh një pikë) | çdo `chart` | jo | ✅ |
| Renditja lokale (`sort`) | `table` | jo | ✅ ("Rendit sipas") |
| Filtri lokal (`filter`) | `table` | jo | ❌ jo ende |
| Zgjedhja e një pjese | `status` | jo | ❌ jo ende |
| Seksion që hapet/mbyllet | `section` | jo | ❌ jo ende |
| Periudha (8 zgjedhje fikse) | `metric`, `chart`, `table`, `plot` analitikë | jo: rilexim nga serveri | ✅ (si admin dhe si pronar) |
| Krahasimi (pa / periudha e mëparshme / të njëjtat ditë) | po ato | jo: rilexim nga serveri | ✅ (zgjedhja u shfaq) |
| Kufiri i renditjes (5/10/20) | vetëm kur ka grupim | jo: rilexim nga serveri | ❌ jo ende |
| "Kthe origjinalin" | pas çdo rileximi | jo | ✅ |

### 1.3 Gjendjet e të dhënave

| Gjendja | Si duket | Prodhim (parë) |
|---|---|---|
| Bosh | "Asnjë vlerë…", "Nuk ka të dhëna…" | ❌ jo ende |
| E paplotë | "Të dhëna të paplota", "të paktën" | ✅ (vlera në EUR) |
| E padisponueshme | "E padisponueshme" para mbulimit ose për ditë të ardhshme | ✅ (nëntori, dhjetori) |
| Gabim rileximi | mesazh dhe "Provo përsëri" | vetëm në lab (I8) |

### 1.4 E pambështetur sot (mos e testo si "e implementuar")

| Nga objektivi | Gjendja |
|---|---|
| Donut / pie | ❌ Nuk ekziston. Shpërndarja shfaqet si shirit i ndarë. |
| Produkte me foto (koleksion) | ❌ Nuk ekziston, edhe pse 4 produktet e Zanës kanë foto (Faza 4). |
| Carousel | ❌ |
| Kalkulator me rrëshqitës | ❌ |
| Diagram në përgjigje | ⚠️ Komponenti ekziston, por Asistenti nuk ka të dhëna që e ushqejnë. |
| Progres / checklist | ❌ Në Asistent nuk ka (ka vetëm progresin e onboarding-ut te Kreu). |
| Forma dinamike | ❌ Në Asistent ka vetëm formularin e rezervimit, jo forma nga operacionet. |
| Profili i klientit | ❌ |

---

## 2. Krahasimi me objektivin (14 aftësitë e ekraneve origjinale)

| # | Aftësia origjinale | Implementuar | Në prodhim (Zana) | E demonstruar me model real | Mungon ose e kufizuar |
|---|---|---|---|---|---|
| 1 | KPI + grafik vije me seri krahasimi | ✅ | ✅ | ✅ pjesërisht: seria e krahasimit hiqet kur periudha e mëparshme nuk ka mbulim të plotë (sot ndodh gjithmonë, të dhënat nisin më 15 nëntor) | seria e dytë, deri në janar |
| 2 | Rrjetë KPI me ndryshime | ✅ | ✅ | ✅ | — |
| 3 | Shtylla sipas kategorisë | ✅ | ✅ | ✅ (interesi sipas statusit) | — |
| 4 | Donut statusesh | ⚠️ si shirit | ✅ | ❌ | donut-i; të dhënat e Zanës kanë një status të vetëm |
| 5 | Tabelë krahasimi (nëntor kundrejt dhjetorit) | ⚠️ | ✅ | ❌ | krahasimi i dy periudhave në tabelë nuk ekziston; ka metrikë me ndryshim |
| 6 | Shtylla horizontale të renditura | ✅ (`plot`) | ✅ | ⚠️ e pakonfirmuar | — |
| 7 | Kalkulator me rrëshqitës | ❌ | ❌ | ❌ | i gjithi |
| 8 | Grafik me filtër periudhe | ✅ | ✅ | ✅ | — |
| 9 | Produkte me foto dhe ndryshim | ❌ | ❌ | ❌ | komponenti + lexuesi |
| 10 | Carousel | ❌ | ❌ | ❌ | i gjithi |
| 11 | Afati kohor i porosisë | ✅ | ✅ | ✅ | — |
| 12 | Formë e gjeneruar | ❌ | ❌ | ❌ | i gjithi |
| 13 | Checklist / progres | ❌ | ❌ | ❌ | i gjithi |
| 14 | Diagram | ⚠️ (kod + lab) | ❌ | ❌ | lexuesi |

---

## 3. Pyetjet (A = natyrale, B = kërkon pamjen shprehimisht)

Secila pyetje është **një kërkesë te Asistenti** (një thirrje modeli). Kontrollet, kalimi Grafik↔Tabelë dhe
citimet provohen **pa thirrje shtesë**, mbi përgjigjet e tjera.

| # | Aftësia | A: natyrale | B: e shprehur | Komponenti i pritur | Vlera kontrollohet me |
|---|---|---|---|---|---|
| 1 | Tekst i thjeshtë | "A kam marrë porosi sot?" | "Më thuaj me një fjali sa porosi kam sot, pa grafik." | `prose` | SQL: porositë e sotme |
| 2 | Një metrikë | "Sa porosi kam bërë këtë muaj?" | "Ma trego si një kartë të vetme numrin e porosive të këtij muaji." | `metric` | SQL |
| 3 | Disa metrika | "Si po shkon muaji: porositë, vlera dhe klientët?" | "Më trego në karta krah për krah porositë, vlerën dhe klientët e rinj të këtij muaji." | `grid` + `metric` | SQL |
| 4 | Metrikë me krahasim | "Kjo javë si është krahasuar me javën e kaluar?" | "Më trego kartën e porosive të kësaj jave me ndryshimin nga java e kaluar." | `metric` delta | SQL, të dy periudhat |
| 5 | Grafik vije | "Si kanë ecur porositë këto 30 ditë?" | "Më vizato grafikun e porosive ditë pas dite për 30 ditët e fundit." | `chart` line | SQL ditore |
| 6 | Shtylla vertikale | "Në cilat javë të nëntorit e dhjetorit kam pasur më shumë porosi?" | "Ma trego me shtylla vertikale numrin e porosive sipas javës." | `chart` bar | SQL javore |
| 7 | Renditje horizontale | "Cilët klientë kanë porositur më shumë këtë muaj?" | "Ma trego me shtylla horizontale renditjen e klientëve sipas porosive." | `plot` bar | SQL |
| 8 | Tabelë | "Cilat produkte kam shitur këtë muaj dhe sa copë?" | "Ma jep në tabelë: produkti, copët dhe vlera këtë muaj." | `table` | SQL (për monedhë) |
| 9 | Tabelë krahasimi | "Cili ka shitur më mirë: Puzzle me Personazhe apo Foto në Puzzle?" | "Krahasoji krah për krah në tabelë dy produktet kryesore." | `comparison` | SQL |
| 10 | Shpërndarje | "Nga cilat kanale vijnë porositë?" | "Ma trego si shpërndarje sipas kanalit." | `status` | SQL (Instagram 47, panel 1) |
| 11 | Afat kohor | "Ku ndodhet porosia 1060?" | "Më trego hap pas hapi rrugën e porosisë 1060." | `timeline` | `order_changes` |
| 12 | Seksion që hapet | "Si është muaji dhe çfarë duhet të di më shumë?" | "Jepma shkurt, dhe detajet në një seksion që e hap kur dua." | `section` collapsed | — |
| 13 | Përgjigje e përbërë | "Si po shkon biznesi këtë muaj?" | "Më bëj një raport të muajit me tekst, karta, grafik dhe tabelë të produkteve." | `prose`+`grid`+`chart`+`table` | SQL |
| 14 | Renditja lokale | (nga #8 A) | "Ma jep tabelën e klientëve që ta rendis vetë." | `table` sort | pa thirrje shtesë për renditjen |
| 15 | Filtri lokal | "Më trego klientët që kanë porositur këtë muaj." | "Ma jep listën e klientëve me një fushë për t'i filtruar." | `table` filter | pa thirrje shtesë |
| 16 | Zgjedhja e periudhës | (nga #5 A) | "Më trego porositë ditore dhe më lër ta ndryshoj periudhën." | `adjust: period` | rilexim, pa model |
| 17 | Zgjedhja e krahasimit | (nga #4 A) | "Më lër të zgjedh me çfarë ta krahasoj." | `adjust: compare` | rilexim, pa model |
| 18 | Kufiri i renditjes | (nga #7 A) | "Më trego top klientët dhe më lër të zgjedh 5, 10 apo 20." | `adjust: limit` | rilexim, pa model |
| 19 | Bosh | "Sa rezervime kam këtë muaj?" | "Ma trego në kartë numrin e rezervimeve." | gjendje bosh, jo 0 i shpikur | SQL: 0 rezervime (moduli?) |
| 20 | E paplotë | "Sa vlerë kanë sjellë produktet këtë muaj?" | "Ma trego në tabelë vlerën e produkteve sipas monedhës." | "Të dhëna të paplota" | SQL: 13 rreshta jashtë |
| 21 | E padisponueshme | "Sa porosi kam pasur në tetor?" | "Ma trego grafikun ditor të tetorit." | "E padisponueshme" / pa 0 | të dhënat nisin më 15 nëntor |

Pa thirrje shtesë, mbi përgjigjet e mësipërme:
- citimet (çdo përgjigje);
- Grafik ↔ Tabelë dhe "Zgjero" (#5, #6);
- zgjedhja e një pjese (#10);
- hapja/mbyllja (#12);
- kontrollet #16–#18 pasi të shfaqen.

### Numri i kërkesave te Asistenti

| Varianti | Kërkesa | Mbulimi |
|---|---|---|
| **I plotë** (A + B për 21 rreshtat; #14, #16, #17 dhe #18 e kanë A-në të përbashkët) | **38** | Gjithçka, me dallimin A/B |
| **I shkurtuar** (A për të gjitha; B vetëm kur A nuk e zgjedh pamjen e pritur) | **21 + deri në 15 = 21–36** | Gjithçka; B mat vetëm ku duhet |
| **Minimal** (vetëm A) | **21** | Zgjedhja natyrale e modelit, pa provën e shprehur |

Rreth 3 kërkesa (#1–#3 A) janë bërë sot si pronar dhe si admin. Ato përgjigje mund të ripërdoren si evidencë
pa thirrje të reja.

### Si ekzekutohet (pas miratimit)
- **Llogaria:** pronarja e Zanës jo-admin, në shfletuesin e integruar. Një bisedë e re për çdo grup prej 4–5
  pyetjesh, që historiku të mos ndikojë.
- **Për çdo përgjigje:** screenshot, pyetja e saktë, komponenti i zgjedhur (lexuar nga sipërfaqja e ruajtur),
  nëse u shfaq komponenti i pritur, krahasimi me SQL (vetëm lexim), nëse punon ndërveprimi (kërkesa te
  `/interaction` me 200 dhe pa thirrje modeli), si dhe problemet vizuale.
- **Pamjet:** desktop 1280 px dhe celular 390 px për 6 përgjigje përfaqësuese (#3, #5, #7, #10, #11, #13).
- **Pa ndryshime** në kod, databazë, çelësa ose konfigurim. Leximet dhe rileximet shkruajnë vetëm eventet e
  ndjekjes, si çdo përdorim i zakonshëm.

---

## 4. Evidenca që kemi tashmë (11 dhjetor, pa kosto shtesë)

| Pyetja | Llogaria | Komponenti | Vlerat kundrejt SQL | Ndërveprimi | Shënime |
|---|---|---|---|---|---|
| "Si kanë ecur porositë këto 14 ditë, ditë pas dite, krahasuar me 14 ditët para tyre?" | pronare | `chart` line + period/krahasim | ✅ të gjitha ditët | ✅ "Muajin e kaluar": 200, 346 ms; 1–14 nëntor "E padisponueshme" | Kur periudha e mëparshme nuk ka mbulim të plotë, krahasimi hiqet me shënim (sjellje e saktë) |
| "Cilat produkte kanë sjellë më shumë vlerë këtë muaj?" | pronare | `table` × 2 (ALL, EUR) + renditje lokale + periudhë | ✅ 45 300 / 15 400 ALL; 25 EUR | — | "1 rreshta" (gramatikë) |
| "Sa klientë kanë treguar interes për të blerë këtë muaj, dhe çfarë ndodhi me ta?" | pronare | `chart` bar (sipas statusit) + periudhë/krahasim | ✅ 248 | — | Etiketa "(interpretim i AI)" në titull, por burimi thotë "**Fakt i verifikuar**": kontradiktë |
| Rruga e porosisë 1060 | admin | `timeline` | ✅ | — | — |
