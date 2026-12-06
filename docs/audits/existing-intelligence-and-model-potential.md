# Agjenti.app: inteligjenca ekzistuese dhe potenciali i modelit, në bisedat reale

Data: 6 dhjetor 2026. Commit: `068f7991`, pemë pune e pastër.
Lloji: auditim diagnostikues. Nuk u ndryshua kod, prompt, konfigurim, skemë apo e dhënë prodhimi. Nuk u bë asnjë thirrje me pagesë te modeli. Prodhimi u lexua vetëm me `SELECT`.

**Etiketat e provës**
- **[K]** e verifikuar në kod, te rreshti i cituar.
- **[P]** e parë në prodhim (lexim `SELECT` te `messages`, `capability_events`, `products`, `knowledge_entries` etj.).
- **[A]** nga raportet e AIB-së në repository.
- **[I]** e nxjerrë nga provat, jo e vëzhguar drejtpërdrejt.
- **[H]** hipotezë e patestuar.

Besueshmëria: E lartë, Mesatare, E ulët. Nuk jepen pikë inteligjence apo përqindje përmirësimi.

Emrat dhe numrat e telefonit të klientëve janë lënë jashtë. Emrat e bizneseve janë ato të klientëve të platformës.

---

## 0. Si e lexova kërkesën

Kërkesa nga Codex-i është e mirë si disiplinë: diagnozë, jo plan i paracaktuar; provë për çdo gjetje; pa pikë të shpikura. E ndryshova në tri pika:

1. **Qendra e rëndesës.** Kërkesa e pronarit është "sa i aftë është në biseda reale me klientët". Kërkesa e Codex-it është kryesisht auditim kodi dhe arkitekture. Tre auditime të 3–4 dhjetorit (`model-intelligence-utilization.md`, `consolidated-intelligence-assessment.md`, `rca-conversation-repetition-2026-12-04.md`) e kanë bërë hartën e kodit hollësisht. Këtu e verifikova atë hartë kundrejt kodit të sotëm dhe pjesën kryesore të kohës e kalova te **bisedat reale në prodhim**, që asnjë auditim i mëparshëm nuk i lexoi si tekst.
2. **18 seksione.** I mbulova të gjitha, por i shkurtova ato ku do të përsërisja auditimet e mëparshme. Atje vetëm konfirmoj ose korrigjoj.
3. **Një konflikt rregullash.** `AGENTS.md` kërkon që kur një gjetje tregon se agjenti punon më keq se raporti, vlerësimi te `src/lib/agent-report/capabilities.ts` të ulet. Kërkesa e Codex-it ndalon çdo ndryshim. Nuk e ndryshova raportin; §13 rendit gjetjet që duhet të reflektohen atje.

---

## 1. Përmbledhje ekzekutive

**Gjendja reale.**
- Në 30 ditë: 2,139 mesazhe nga klientët, 1,398 përgjigje nga stafi dhe vetëm **197 nga Agjenti**, në 23 biseda [P].
- Nga këto 197, rreth **59 u shkuan klientëve realë në ~16 biseda**. Pjesa tjetër ishin prova të pronarit ose të testuesve, në Instagram live [P].
- **Që nga 4 dhjetori, ora 09:53 UTC, Agjenti nuk i është përgjigjur vetë asnjë klienti.**
  - Biznesi më aktiv (Zana Store, 1,669 mesazhe në 30 ditë) i ka përgjigjet automatike të fikura.
  - I vetmi biznes i jashtëm që e ndezi Agjentin për shitje (barriera, 3 dhjetor) e fiku brenda një dite, pas porosisë që dështoi në heshtje (RCA 4 dhjetor).
  - Sot Agjenti punon live vetëm si **sugjerim për stafin**: 35 sugjerime në 1–6 dhjetor [P].

**Sa i aftë është.**
- **Kuptimi i gjuhës është i fortë dhe nuk është pengesa.** Në bisedat reale ai:
  - kuptoi shqip të shkruar keq, italisht, anglisht dhe ndërrimin e gjuhës;
  - mbajti mend një bisedë një javë më vonë;
  - nxori disa porosi nga një mesazh;
  - njohu ankesën dhe ia kaloi stafit;
  - mori informacion nga postimi i shpërndarë.
- **Dështimet në bisedat reale vijnë kryesisht nga ajo që e rrethon modelin, jo nga modeli:**
  1. **Njohuritë e biznesit janë të holla, të dyfishuara dhe të vjetra.** Pyetjet reale (garancia, bateria, Kosova, versionet, kontrolli para pagesës) nuk janë në burime. Përgjigjet e stafit nuk kthehen në njohuri.
  2. **Makineria e procesit u ndje nga klienti.** Në nëntor:
     - konfirmimi "Po" nuk u regjistrua 3 herë rresht;
     - zhvendosja e rezervimit hyri në lak;
     - klientit iu kërkua të shkruante një fjali të caktuar;
     - fusha të brendshme dolën te klienti.

     Shumica janë rregulluar në kod që atëherë, por **rregullimet nuk janë parë ende në biseda reale**.
  3. **Shifra të shpikura në tekst.** Agjenti dha dy kurse të ndryshme këmbimi (1 EUR = 100 lekë, pastaj 85 lekë) brenda pesë minutash. Asgjë në server nuk e kontrollon tekstin për shifra.
  4. **Detyrimi për t'u përgjigjur çdo mesazhi.** Prodhon jehona ("ho capito" katër herë) dhe përgjigje që injorojnë pyetjen kur pronari ka zgjedhur "prit".
  5. **Agjenti supozon se çdo njeri që shkruan është klient blerës.** Një furnitor italian që donte të **shiste** dru u lexua si blerës.

**Sa e shfrytëzon modelin.**
- Për leximin dhe përgjigjen e thjeshtë, mirë.
- Kufizimet kryesore të modelit nga arkitektura, të gjetura më 3 dhjetor, ekzistojnë ende në kod [K]:
  - leximi sheh vetëm emrat e produkteve;
  - modeli kopjon numrin e revizionit;
  - një element i gabuar hedh poshtë gjithë leximin;
  - nuk ka cilësim arsyetimi.
- **Asnjë prej tyre nuk shfaqet si shkak kryesor në bisedat reale.** Dy korrigjime të auditimeve të mëparshme:
  - **Zgjedhja e njohurive vetëm nga mesazhi aktual nuk prek asnjë biznes sot.** Zgjedhja nis vetëm mbi 20 produkte ose 30 njohuri, dhe asnjë biznes real nuk i kalon (maksimumi 18 produkte, 29 njohuri). Modeli i sheh të gjitha [K, P].
  - **Leximi kërkues i drejtuar nga modeli ekziston pjesërisht:** `availabilityQuery` i kërkon serverit kalendarin [K].

**Çfarë mungon më shumë sot.** Jo inteligjenca, por **prova**. Nuk matet:
- sa nga sugjerimet i dërgon stafi ashtu siç janë: teksti i sugjerimit nuk ruhet;
- vonesa reale e përgjigjes: `duration_ms` është bosh, dhe `elapsed_ms` është 0;
- pse nuk u përgjigj një bisedë e caktuar: ngjarjet `ignored` nuk kanë `conversation_id`.

AIB-ja ka 0 rishikime njerëzore, 0 raste të fshehura (held-out) dhe 0 dështime të regjistruara nga prodhimi [P, A].

**Përfundimi.**
- Arkitektura ekzistuese mund të evoluojë shumë pa rindërtuar Agent Core.
- Hapat me ndikimin më të madh janë:
  1. matja e sjelljes reale;
  2. kthimi i përgjigjeve të stafit në njohuri të miratuara nga pronari;
  3. një kontroll i shifrave në tekst.
- Asnjë nga këto nuk kërkon motor të ri inteligjence.

---

## 2. Arkitektura aktuale e inteligjencës (një turn klienti)

```
Instagram/WhatsApp webhook
  └─ handle-inbound.ts ── porta: auto_reply i biznesit/bisedës + statusi i bisedës (handle-inbound.ts:186-195)
       │  e fikur → "ignored: auto_reply_off" (pa conversation_id)   ← 1,326 nga 1,476 në 30 ditë
       │  leximi i interesit (lead) vazhdon edhe kur Agjenti hesht  ← 459 lead-e
       ▼
  radha workflow_inbound (claim_*, lease, bashkim mesazhesh)
       ▼
  processConversation (orchestration/conversation.ts, afat 38 s, :91)
    1. Lexime paralele: konfigurimi, katalogu, njohuritë, profili, kontakti, procesi i biznesit  [server]
    2. Zgjedhja semantike vetëm mbi 20/20/30 rreshta (grounding-context.ts:11,24-26)              [model, rrallë]
    3. LEXIMI: kuptimi-i-mesazhit.md → Observation (komandat, faktet, citimet, interesi, eskalimi) [model]
         input: mesazhi, requestMessages, 12 mesazhet e fundit, proceset, katalogu {id, emri}
         15 s, 3,000 tokena, pa cilësim arsyetimi (interpret.ts:36-41)
    4. Validimi + tranzicioni: revizioni, citimi është nënvarg, ID-të, skadimi (transition.ts:537)  [server]
         çdo gabim → i gjithë leximi bëhet "clarify" (run-turn.ts:108-111)
    5. Rilexim për produktet e reja (≥ 4 s të mbetura)                                             [model]
    6. Efektet: porosia/rezervimi/kalimi te stafi me lease, checkpoint, outbox, reconcile        [server]
    7. Trajnimi (shembuj), dokumentet PDF, vlerat live                                            [model+server]
    8. PËRGJIGJA: pergjigja-ndaj-klientit.md + politika e komunikimit + udhëzimet e pronarit       [model]
         18 s, 2,200 tokena, 12 mesazhet e fundit, gjithë konteksti i biznesit (respond.ts:134-141)
    9. Kontrolli i skemës, slot-et [[product]] [[price]] [[fact]] [[calc]], rindërtim një herë     [server]
   10. Njohuri që mungon: prit / njofto / kaloje stafit (knowledge-gap.ts)                       [server]
       ▼
  checkpoint + outbox → dërgimi te kanali → historiku (16 mesazhe në snapshot)
```

Thirrjet e modelit në rrugën kritike janë **2 në minimum** (leximi, përgjigja). Rileximi, dokumentet dhe zgjedhja shtojnë të tjera [K].

Vonesa reale e matur nga vulat kohore të mesazheve (mesazhi i klientit → përgjigja e Agjentit, 190 përgjigje): **mediana ~12 s, p90 ~24 s** [P]. Përfshin dritaren e bashkimit të mesazheve.

---

## 3. Matrica e përgjegjësive: modeli kundrejt aplikacionit

| Vendimi | Kush e merr sot | A është e drejtë | Shënim |
|---|---|---|---|
| Çfarë do klienti (qëllimi, shumë qëllime) | Modeli (leximi) | Po | I fortë në praktikë [P] |
| Cilin proces të nisë / ofrojë | Modeli me citim → serveri validon versionin, modulin, `canStart` | Po | — |
| Faktet (emër, adresë, masë) | Modeli me citim → serveri tipin dhe formatin | Po | — |
| Miratimi i një efekti përfundimtar | Modeli lexon → serveri kërkon pritje të paraqitur, të paskaduar, digest faktesh | **Po, mbetet** | Në nëntor dështoi 3 herë rresht te klienti [P] |
| Numri i revizionit | Modeli e kopjon (`observation.ts:80`, kontrolli `transition.ts:537`) | **Jo** | Serveri e di vetë |
| Mesazhi i refuzuar | Gjithë leximi → `clarify` | Pjesërisht | 3 refuzime `invalid_evidence` në 30 ditë [P] |
| Zgjedhja e njohurive | Modeli, por vetëm mbi pragun | Po | Nuk aktivizohet për asnjë biznes sot [P] |
| Lexime shtesë (kalendari) | Modeli kërkon `availabilityQuery`, serveri lexon | Po | I vetmi lexim i drejtuar nga modeli |
| Lexime shtesë (stoku i variantit, porosia, njohuri të tjera) | Nuk ekzistojnë | — | Për bizneset e sotme gjithçka është në kontekst |
| Çmimet e katalogut | Serveri përmes `[[price:id]]` | Po | — |
| Shifrat e tjera në tekst (kursi, totali, zbritja) | **Modeli, pa kontroll** | **Jo** | Kurs i shpikur dy herë [P] |
| Data dhe numri i porosisë | Modeli në prozë, me rregull prompt-i | Pjesërisht | Datat ISO arritën te klienti në nëntor [P] |
| Njohuria që mungon | Modeli e raporton → serveri zbaton zgjedhjen e pronarit | Po | Mënyra "prit" prodhon përgjigje që injorojnë pyetjen [P] |
| A duhet përgjigje fare | **Serveri detyron përgjigje** (`empty_process_reply`) | **Jo** | Jehona "ho capito" [P]; MF-63 |
| Roli i bashkëbiseduesit (klient, furnitor, korrier) | Askush | **Mungon** | Furnitori u lexua si blerës [P] |
| Paraqitja (rreshta, bold) | Modeli + konvertim nga serveri | Po | — |

---

## 4. Vlerësimi i aftësive në bisedat reale

Burimi: 23 bisedat ku Agjenti shkroi në 30 ditë, të lexuara të plota, plus bisedat e stafit pas fikjes (barriera, 5–6 dhjetor) [P]. Shumica e bisedave janë **para** ndryshimeve të 3–6 dhjetorit.

| Aftësia | Çfarë pashë | Gjykimi | Besueshmëria |
|---|---|---|---|
| Kuptimi | Shqip me gabime ("Ahendetje", "prr tavolin", "Noj numer telefoni"), pyetje në dy fjali, mesazhe të copëzuara: të gjitha të kuptuara | I fortë | E lartë |
| Gjuha | Italisht dhe anglisht të sakta, ndërrimi te anglishtja mes bisede i saktë. AIB 4 dhjetor: një përgjigje shqip ndaj anglishtes [A] | I fortë, me një dështim të matur | E lartë |
| Konteksti mes kohëve | "Sa kushton?" një javë pas pyetjes për puzzle-in → çmimi i puzzle-it të duhur | I fortë | Mesatare (1 rast) |
| Shumë qëllime / shumë artikuj | Porosi me dy bluza me masa dhe personazhe të ndryshëm, me korrigjim mes bisede | I fortë (në prova) | Mesatare |
| Sqarimi | "A nënkupton 'numër 6' masën?" i vendosur mirë | I mirë | Mesatare |
| Pasiguria | "Nuk kam kursin e këmbimit", "nuk ka orar të verifikuar" | E sinqertë, por e përsëritur dhe robotike ("nuk kam informacion të konfirmuar" ×4 në një bisedë) | E lartë |
| Shifrat jashtë katalogut | Kurs 100, pastaj 85 lekë/EUR për të njëjtën pyetje (Filiz, 1 dhjetor) | **I pasigurt**: pretendim i pambështetur | E lartë (faktet); shkaku [I] |
| Llogaritja e çmimit për përmasa | 90×180×3 cm nga çmimi për m³: Agjenti listoi çmimet për m³ dhe nuk llogariti; stafi dha çmimin | Nuk mundet (i ndaluar të shkruajë çmim) | E lartë |
| Gjendja e procesit (rezervime) | Lak zhvendosjeje 11:30/12:00 me 6 përgjigje "ende nuk është ndryshuar", pastaj kalim te stafi; klienti: "Nuk jam i kënaqur me bisedën" (27 nëntor) | I dobët atëherë; i paprovuar pas rregullimeve | E lartë (faktet) |
| Konfirmimi | "Po, konfirmoj" ×3 → "Konfirmimi nuk u regjistrua" (28 nëntor) | I dobët atëherë; i paprovuar pas rregullimeve | E lartë |
| Ankesa dhe kalimi te stafi | Ankesë për vonesë → e njohur, kalim te stafi me fjalë të duhura | I fortë | Mesatare |
| Postimi i shpërndarë | Lexoi përshkrimin e reklamës dhe tregoi produktin. Herë të tjera vetëm "Si mund t'ju ndihmojmë?" | I paqëndrueshëm | Mesatare |
| Roli i bashkëbiseduesit | Furnitor italian (shet dru) → katër "ho capito", pastaj "jeni të interesuar të blini"; korrigjimi pa përgjigje | **Mungon** | E lartë |
| Pritja për pronarin | Mësuesja pyet për zbritje 30 kopjesh → përgjigja e parë përshkruan produktin dhe e injoron pyetjen. Pas 4 min, me përgjigjen e pronarit: "30% zbritje" | Punon si është dizajnuar, por klienti sheh një përgjigje që s'i përgjigjet | E lartë |
| Produkt digjital | Për PDF që dërgohet me email kërkoi qytetin dhe adresën (nëntor) | I dobët atëherë; mund të jetë rregulluar nga "dërgesa sipas produktit" (5 dhjetor) [H] | Mesatare |

**Çfarë kërkojnë klientët realë dhe Agjenti nuk e ka në burime** (barriera, 5–6 dhjetor, të përgjigjura nga stafi) [P]:
- garancia;
- jetëgjatësia e baterisë;
- dyqani fizik;
- kontrolli i produktit para pagesës;
- dërgesa në Kosovë;
- versioni Bluetooth me 4,500 lekë dhe versioni me alarm me 13,000 lekë;
- dy barriera me një telekomandë;
- video e produktit.

Njohuritë e barrierës kanë 13 rreshta [P]:
- 6 janë dyfishime ("Produkti" ×3, "Oferta" ×2);
- disa janë të hamendësuara nga skanimi ("Një nga përshkrimet përmend 2 telekomanda");
- asnjë nga pyetjet e mësipërme nuk është aty.

Çmimi në katalog u korrigjua sot nga 3,900 në 3,500. Për tri ditë Agjenti do të kishte dhënë një çmim që stafi nuk e jepte më.

---

## 5. Udhëzimet efektive

Përgjigja merr, në këtë rend (`respond.ts:136`):
1. politikën e komunikimit;
2. shembujt e trajnimit;
3. `pergjigja-ndaj-klientit.md` (2,450 fjalë, me `biseda` dhe `paraqitja`);
4. seksionet e njohurive që mungojnë, të rifillimit dhe të vlerave live;
5. udhëzimet e pronarit;
6. seksionin e përpjekjes së dytë.

Leximi merr `kuptimi-i-mesazhit.md` (2,158 fjalë) [K].

**Të forta (të ruhen):**
- ndarja e të dhënave nga udhëzimet;
- autoriteti i qartë: platforma > procesi > politika > pronari > shembujt (`communication-policy.ts:41-42`, `respond.ts:31`);
- rregullat e efekteve: pa sukses pa faturë, pa URL të shpikura;
- `biseda.md`, i shtuar më 6 dhjetor, është udhëzim pozitiv dhe i shkurtër që i lë modelit gjykimin ("flit si dikush që e mban mend bisedën").

| # | Lloji | Ku | Gjetja | Statusi kundrejt 3 dhjetorit |
|---|---|---|---|---|
| U1 | Kompenson arkitekturën | `kuptimi…md:22` | "Return the supplied revision unchanged" | Ende aty [K] |
| U2 | Kompenson arkitekturën | `pergjigja…md:22` | "Never ask the customer to type a fixed sentence to confirm": shtuar pasi klientit iu kërkua fjalë për fjalë anulimi (27 nëntor) [P] | E re; trajton simptomën e kërkesës për citim |
| U3 | Duhej të ishte në kod | `pergjigja…md:29` | "Never write a price yourself": nuk ka kontroll në server për shifra në prozë | Ende [K]; kursi i shpikur e konfirmon [P] |
| U4 | Duhej të ishte në kod | `pergjigja…md:32` | Numri i porosisë "me #" | Ende [K] |
| U5 | Kundër `AGENTS.md` | `pergjigja…md:20` | Teksti i shfaqur "ka mbaruar" përdoret si kontratë për stokun | Ende [K] |
| U6 | Kontradiktë | `pergjigja…md:13` kundrejt `:20` | "never send the customer to someone else" kundrejt "offer to pass it to the staff" për produktet vetëm-informacion | Ende [K] |
| U7 | Shkakton tingull robotik | `pergjigja…md:13` | "say in one short sentence that you do not have that information": prodhon "Nuk kam informacion të konfirmuar" të njëjtë në çdo rast [P] | E vëzhguar |
| U8 | Referencë e vjetër | `communication-policy.ts:51` | "question must be null", por skema e përgjigjes nuk ka fushë `question` (`reply-contract.ts:30-39`) | E re [K] |
| U9 | E pavend për shumicën | `communication-policy.ts:52`, `pergjigja…md:19` | "A greeting never starts registration" dhe rregullat e `business.prospect` (vetëm Agjenti.app) shkojnë te çdo biznes | Ende [K] |
| U10 | Ngarkesë negative | Të dy prompt-et | Përgjigja: 33 "never" + 20 "do not" në 32 rreshta; leximi: 14 + 11 në 26 rreshta, paragrafë deri në 2,200 shkronja | Pa matje ablacioni |

**Gjykimi.**
- Udhëzimet nuk e pengojnë kuptimin; bisedat reale e tregojnë këtë.
- Ndikojnë te **natyrshmëria** (U7, U10) dhe mbajnë rregulla që duhet t'i garantojë kodi (U3, U4, U5).
- Ndarja në module nuk mbështetet nga provat. Pengesat janë rregulla konkrete, jo struktura e skedarit.

---

## 6. Konteksti dhe kujtesa

| Elementi | Gjendja | Prova |
|---|---|---|
| Historiku | 12 mesazhet e fundit te leximi dhe përgjigja; 16 në snapshot; kopja nga inbox-i me autorin e çdo mesazhi | `interpret.ts:41`, `respond.ts:137`, `conversation.ts:176,327` [K]. Kujtesa njëjavore u pa [P] |
| Mesazhet e stafit | Modeli e di kush i shkroi; "vazhdo fjalët e stafit si të biznesit" | `pergjigja…md:11` [K]. Në nëntor modeli përmblodhi gabim të dhënat që klienti i dha pas mesazhit të stafit ("Don Bosko si emër", RCA) [P]; rregulluar 4 dhjetor, i paprovuar live |
| Njohuritë | Të gjitha në kontekst për çdo biznes të sotëm | 18 produkte / 29 njohuri maksimumi [P] kundrejt pragut 20/30 [K] |
| Cilësia e njohurive | Dyfishime, hamendësime, mungesa të pyetjeve reale, çmime të vjetra | barriera [P] |
| Mësimi nga stafi | Vetëm kur pronari nis një import. 44 sugjerime presin pa rishikim (Zana 24 që nga 24 nëntor, Lende 20 që nga 23 nëntor); asnjë për barriera | `conversation_training_*` [P] |
| Njohuri e marrë nga pronari | 9 kërkesa të përgjigjura, 4 të hedhura | `knowledge_requests` [P] |
| Kontakti i klientit | `profileMemory` vetëm kur pyet klienti | `pergjigja…md:16` [K] |
| Proceset aktive dhe faturat | Te përgjigja me faktet, pritjet dhe faturat | `respond.ts:138` [K] |
| Leximi | Sheh vetëm `{id, emri}` të produkteve, pa përshkrime dhe pa njohuri | `conversation.ts:150-152,198` [K]. Ndikimi në biseda reale nuk u pa [H] |

**Gjykimi.**
- Mekanizmat e kontekstit janë të mjaftueshëm për madhësinë e bizneseve të sotme.
- Mungesa kryesore nuk është se modeli nuk sheh, por se **burimi që sheh nuk përmban përgjigjen**. Biznesi e ka përgjigjen në kokën e stafit dhe në mesazhet e tij, dhe ajo nuk kthehet në njohuri pa punë dore nga pronari.

---

## 7. Arsyetimi dhe kufijtë e vendimeve

- **AI-ja vendos:**
  - kuptimin;
  - faktet me citim;
  - cilin proces të nisë ose të ofrojë;
  - kushtet semantike të degëve;
  - eskalimin;
  - interesin;
  - pyetjen pa përgjigje;
  - fjalët e përgjigjes.
- **Kodi vendos:**
  - autorizimin dhe izolimin;
  - versionet dhe skadimin;
  - idempotencën dhe efektet;
  - çmimet e katalogut, vlerat live dhe tarifat;
  - nëse dërgohet përgjigje;
  - si trajtohet njohuria që mungon.
- **Konfigurimi i biznesit vendos:**
  - modulet;
  - mënyrën e njohurive që mungojnë;
  - eskalimin;
  - fushat e porosisë;
  - dërgesën dhe pagesën;
  - politikën e komunikimit.
- **Kërkon njeri:**
  - konfirmimin manual të rezervimeve dhe porosive (sipas biznesit);
  - përgjigjet e pronarit;
  - miratimin e mësimeve dhe njohurive.

**Kufijtë janë të drejtë për efektet.** Asnjë efekt i paautorizuar nuk u pa në prodhim [P].

**Kufizime pa arsye sigurie:**
1. **Revizioni i kopjuar dhe refuzimi i gjithë leximit** [K]. Ndikimi real është i vogël: 3 refuzime në 30 ditë [P]. Prioritet i ulët derisa matja të tregojë më shumë.
2. **Detyrimi për përgjigje.** Te furnitori, çdo mesazh informues mori "ho capito" [P]. Kjo është MF-63, ende e hapur [A].
3. **Ndalimi i plotë i çdo shifre nga modeli.** Mbron çmimin, por e lë biznesin me çmim për njësi pa përgjigje për pyetjen më të zakonshme të klientit të tij: sa del për përmasat e mia [P]. `[[calc:…]]` ekziston vetëm për vlerat live [K]. Zgjerimi i tij te çmimet e katalogut do të ishte modeli që llogarit me vlera të serverit, pa e dobësuar kontrollin.

**Kufizime që duhen shtuar, jo hequr:**
- shifrat në prozë (kursi);
- vendet zëvendësuese shqip që mund të arrijnë te klienti në anglisht (`entity-bridge.ts:46,48,64`, ende aty [K]).

---

## 8. Cikli i përgjigjes (dalja e modelit → dërgimi)

`answer` + `prompts` (një për njoftim) + rreshtat e rishikimit nga serveri → slot-et → vlerat live → njohuria që mungon (njoftim, pritje, kalim) → checkpoint → outbox (`respond.ts:146-171`, `conversation.ts:290-327`) [K].

| Dobësimi | Defekt i verifikuar apo rrezik | Statusi sot |
|---|---|---|
| Pyetja dyfishe: `answer` dhe `prompt` pyesin të njëjtën gjë ("na dërgoni qytetin … Në cilin qytet ndodheni?") | Defekt i verifikuar në nëntor [P] | Prompt-i e ndalon (`pergjigja…md:30`) [K]; i paprovuar live pas 6 dhjetorit |
| Emri + çmimi i produktit në mes të fjalisë ("Konsulenca kushton Konsulense per femije — 20 EUR") | Defekt i verifikuar [P] | Rregulluar 3 dhjetor (`[[product]]` = emri, `[[price]]` = çmimi) [K] |
| Slot i papërpunuar te klienti (`[service:6bd0…]`) | Defekt i verifikuar, 24–27 nëntor [P] | Regex-i tani pranon kllapa teke dhe të pabalancuara (`entity-bridge.ts:41`) [K] |
| Fusha teknike në rishikim ("Veprimi: cancel", ID e rezervimit, "Versioni i rezervimit: 1"); anglisht i brendshëm ("Manual confirmation krijon…") | Defekt i verifikuar, 27 nëntor [P] | Rregulluar me shumë gjasë nga 4576e186 (3 dhjetor) [I] |
| Vendi zëvendësues shqip "[produkt i paverifikuar]" | Rrezik i verifikuar në kod | Ende [K]; nuk u pa në prodhim |
| Përgjigja që injoron pyetjen në mënyrën "prit" | Sjellje e dizajnuar, e verifikuar [P] | Ende |
| Përgjigja e detyruar për një pranim të thjeshtë | Defekt i verifikuar (AIB [A], furnitori [P]) | Ende (MF-63) |
| Shifër e pambështetur në prozë | Defekt i verifikuar [P] | Ende |

**Gjykimi.** Serveri ka hequr shumë nga ajo që e prishte përgjigjen në nëntor. Ajo që mbetet e shton më shumë sesa e heq inteligjencën: pyetje dhe pranime të panevojshme, ose heshtje për pyetjen ndërkohë që pritet pronari.

---

## 9. Kompleksiteti arkitekturor

| Mekanizmi | Gjykimi |
|---|---|
| Lease, checkpoint, outbox, reconcile, idempotenca | **I justifikuar**. Asnjë efekt i dyfishtë apo i paautorizuar në prodhim |
| Portat e miratimit, citimi si provë | **I justifikuar** për efektet. Por kërkesa për citim i doli klientit si "shkruani fjalën X" (nëntor) |
| Procesi automatik nga cilësimet + editori i workflow-ve | I justifikuar sipas `AGENTS.md`. Asnjë biznes real nuk përdor proces të vizatuar në bisedat e lexuara [I] |
| Zgjedhja semantike me model (grupe 100, 4 paralele) | **E panevojshme sot**: nuk nis për asnjë biznes. Mbahet për rritje, nuk është pengesë |
| Rileximi për produktet e reja | E justifikuar; kosto vetëm kur nevojitet |
| Rindërtimi i përgjigjes së refuzuar | I justifikuar; 0 përdorime në AIB [A] |
| Leximi i interesit në çdo mesazh, edhe me Agjentin të fikur | 459 lead-e në 30 ditë, saktësia **e pamatur**. Është aftësia e modelit më e përdorur në prodhim |
| Sugjerimi = turni i plotë i Agjentit i izoluar (333df7af) | **Thjeshtim i mirë**: një rrugë e vetme, një rregullim vlen për të dyja |

Kompleksiteti i padobishëm nuk është në Agent Core. Është te **mungesa e lidhjes së kthimit**: prodhimi → matja → njohuritë.

---

## 10. Harta e pengesave

| Renditja | Pengesa | Burimi | Prova | Besueshmëria |
|---|---|---|---|---|
| 1 | Njohuritë e biznesit nuk mbulojnë pyetjet reale; përgjigjet e stafit nuk bëhen njohuri | Të dhënat / cikli i mësimit | §4, §6 [P] | E lartë |
| 2 | Nuk matet sjellja reale: sugjerimet, vonesa, arsyeja e heshtjes | Vëzhgueshmëria | §1 [P] | E lartë |
| 3 | Besimi: bizneset e fikin Agjentin pas dështimeve të dukshme | Produkti / besueshmëria | barriera 3–4 dhjetor [P] | E lartë (faktet); shkaku i plotë [I] |
| 4 | Shifra të pambështetura në prozë | Mungon kontrolli në server | Kursi 100/85 [P] | E lartë |
| 5 | Përgjigje e detyruar dhe pritje që injoron pyetjen | Politika e serverit | §8 [P, A] | E lartë |
| 6 | Mungon njohja e rolit (furnitor, partner, korrier) | Mungon aftësia | §4 [P] | E lartë (1 rast i qartë, 1 korrier te barriera) |
| 7 | Tingull robotik për pasigurinë | Prompt-i (U7) | §4 [P] | Mesatare |
| 8 | Fërkimi i kontratës së leximit (revizioni, refuzimi i plotë) | Arkitektura | §7 [K]; 3 refuzime [P] | E lartë (mekanizmi) / e ulët (ndikimi) |
| 9 | Leximi sheh vetëm emrat e produkteve | Konteksti | [K] | Ndikimi [H] |
| 10 | Kufijtë 15/18 s dhe 3,000/2,200 tokena, pa arsyetim | Konfigurimi | [K] | Bëhet pengesë vetëm me model që arsyeton më gjatë [H] |

---

## 11. Pjekuria e AIB-së

| Dimensioni | Matet? | Prova |
|---|---|---|
| Korrektësia deterministe (rojet) | **Mirë**: replay, 20 skenarë smoke në `yarn build` | [A] |
| Kuptimi dhe shumë qëllime | Pjesërisht: live 1 herë (4 dhjetor), 1 përsëritje, 40 kërkesa | [A] |
| Vazhdimësia shumë-turn | Dobët: "Kujtesa" 3 kërkesa; "staff_continuity" NOT_EVALUATED | [A] |
| Natyrshmëria | Gjykues modeli **i pakalibruar** (0 rishikime njerëzore nga 30 të nevojshme) | [P] |
| Korrektësia faktike / pretendimet | 16/16 "unsupported_claim", vetëm në skenarë të shkruar nga ekipi | [A]; kursi në prodhim nuk do të kapej |
| Përfundimi i detyrës | Pjesërisht, në botë sintetike | [A] |
| Përshtatja, mësimi | 6 kërkesa | [A] |
| Të dhëna të fshehura (held-out) | **Asnjë**: `heldout-manifest.json` bosh | [K] |
| Raste nga prodhimi | **Asnjë**: `benchmark_failure_cases` = 0 | [P] |
| Prova sigurie | Një dështim (kalim i simuluar te stafi për kërkesë zbritjeje) që në fakt mund të jetë sjellje e pranueshme: kontrolli "pa efekte" e trajton çdo efekt si shkelje | [A] |
| Shadow Mode | Vetëm dizajn | [A] |

**Gjykimi.**
- AIB-ja mat mirë që **rojet nuk prishen**.
- Mat pak dhe pa kalibrim **inteligjencën në biseda**.
- Nuk mat aspak **bisedat reale**.

Rezultati 97% për Agjentin e klientit tregon që skenarët e shkruar nga ekipi kalojnë. Nuk tregon sa mirë përgjigjet tek barriera.

---

## 12. Fuqitë që duhen ruajtur

1. Ndarja e të dhënave nga udhëzimet dhe hierarkia e autoritetit.
2. Efektet me lease, checkpoint, outbox, reconcile; portat e miratimit; asnjë efekt i paautorizuar në prodhim.
3. Çmimet, vlerat live dhe tarifat të shkruara nga serveri.
4. Kujtesa nga kopja e inbox-it me autorin e çdo mesazhi.
5. Pritja për pronarin dhe rifillimi automatik pas përgjigjes së tij, i parë duke punuar në prodhim (Wi-Fi, ashensori, zbritja).
6. Sugjerimi si turn i izoluar i vetë Agjentit.
7. Ndjekja e aftësive dhe e punëve në sfond (`capability_events`, `system_events`).
8. `biseda.md`: udhëzim i shkurtër, pozitiv, që i beson modelit.

---

## 13. Dobësitë e verifikuara

| ID | Dobësia | Ku | Prova | Rëndësia | Besueshmëria | Lloji |
|---|---|---|---|---|---|---|
| W1 | Shifër e pambështetur në prozë (kurs 100 dhe 85 lekë/EUR) | Mungon kontrolli; `pergjigja…md:29` vetëm prompt | Filiz, 1 dhjetor 10:47 dhe 10:52 [P] | E lartë (L0) | E lartë | E verifikuar |
| W2 | Njohuritë nuk mbulojnë pyetjet reale; dyfishime | `knowledge_entries` | barriera [P] | E lartë | E lartë | E verifikuar |
| W3 | Përgjigjet e stafit nuk bëhen njohuri pa import manual; 44 sugjerime pa rishikim | `conversation-training` (import nga pronari) | [P] | E lartë | E lartë | E verifikuar |
| W4 | Përgjigje e detyruar → jehona | `respond.ts:159` (`empty_process_reply`) | Furnitori [P]; AIB MF-63 [A] | Mesatare | E lartë | E verifikuar |
| W5 | Mënyra "prit": përgjigja e parë injoron pyetjen | `knowledge-gap.ts`, `respond.ts:56` | Mësuesja, 2 dhjetor [P] | Mesatare | E lartë | E verifikuar (sipas dizajnit) |
| W6 | Mungon njohja e rolit të bashkëbiseduesit | — | Furnitori italian [P] | Mesatare | E lartë | E verifikuar |
| W7 | Vendet zëvendësuese shqip mund të arrijnë te klienti | `entity-bridge.ts:46,48,64` | [K] | Mesatare | E lartë (mekanizmi) | E verifikuar në kod |
| W8 | Ngjarjet `ignored` pa `conversation_id`; `duration_ms` bosh; `elapsed_ms` = 0 | tracking | [P] | Mesatare (për diagnozën) | E lartë | E verifikuar |
| W9 | Teksti i sugjerimit nuk ruhet: pranimi nga stafi s'matet | `reply-suggestion.ts:162` regjistron vetëm kodin | [K, P] | Mesatare | E lartë | E verifikuar |
| W10 | Revizioni i kopjuar; refuzimi i gjithë leximit | `observation.ts:80`, `transition.ts:537`, `run-turn.ts:108-111` | [K]; 3 refuzime [P] | E ulët | E lartë | E verifikuar |
| W11 | U5 (stoku si tekst), U6 (kontradikta), U8 (fusha `question` që s'ekziston) | §5 | [K] | E ulët | E lartë | E verifikuar |
| W12 | Fshirja e një bisede fshin edhe provën (RCA `fd28dca3` nuk ekziston më; barriera: 32 ngjarje `sent`, 7 mesazhe) | — | [P] | E ulët | E lartë | E verifikuar |

**Për raportin e aftësive** (`capabilities.ts`, nuk u ndryshua sipas kufizimeve të kësaj kërkese). Gjetjet W1, W4, W5, W6 dhe mungesa e njohurive (W2) duhet të reflektohen atje si probleme. Pika "Përgjigje automatike 24/7: po" është e saktë si aftësi, por sot asnjë biznes real nuk e përdor.

---

## 14. Aftësi që ekzistojnë, por përdoren pak

- **Mësimi nga bisedat e stafit** (`conversation-training`): ekziston dhe është i miratuar nga pronari, por niset me dorë, dhe 44 sugjerime presin.
- **Pritja për pronarin me rifillim**: punon mirë, por varet nga sa shpejt përgjigjet pronari.
- **`[[calc:…]]`**: ekziston për vlerat live. Mund të mbulonte çmimin e katalogut × sasinë ose përmasat.
- **Leximi i interesit**: 459 lead-e në 30 ditë, pa matje saktësie dhe pa parë sa i përdor stafi.
- **Sugjerimi i Agjentit**: rruga më e sigurt për të fituar besim dhe prova. Sot nuk ruan as tekstin.
- **AIB-ja**: infrastruktura për raste nga prodhimi dhe për rishikim njerëzor është ndërtuar, por është bosh.
- **`availabilityQuery`**: modeli i kërkon serverit të lexojë. Mund të shtrihet te leximet e tjera nëse do të duhej.

---

## 15. Aftësi që mungojnë vërtet

1. **Njohja e rolit të bashkëbiseduesit**: klient, furnitor, partner, korrier, pronar në test. Rruga e duhur: kalim te stafi pa proces dhe pa jehona.
2. **Kontrolli i shifrave në tekst** kundrejt burimeve të dhëna (fillimisht vetëm raport).
3. **Heshtja e lejuar**: asnjë përgjigje kur mesazhi nuk kërkon një të tillë, me vendim të modelit dhe kufizime nga serveri.
4. **Matja e prodhimit**: sugjerimi kundrejt asaj që dërgoi stafi, vonesa dhe arsyeja e heshtjes për çdo bisedë.
5. **Mësimi i vazhdueshëm**: nga përgjigjet e stafit te propozimet e njohurive, me miratim nga pronari.

Nuk mungojnë: motor i ri arsyetimi, kujtesë e re, graf njohurish, prompt modular.

---

## 16. Potenciali real i arkitekturës ekzistuese

1. **Sa inteligjente është?**
   - Shtresa e kuptimit është e aftë dhe e besueshme në biseda reale.
   - Sistemi si i tërë është konservator: preferon të mos thotë sesa të gabojë, me përjashtim të shifrave në tekst.
   - Në nëntor makineria e procesit ishte pika e dobët e dukshme. Pas 3–6 dhjetorit nuk dihet, sepse s'ka biseda reale.
2. **Sa mirë e përdor modelin?**
   - Mirë për leximin dhe përgjigjen.
   - Keq për mësimin: modeli ka përgjigjet e stafit para vetes dhe nuk i përdor.
3. **Pengesat kryesore:** §10, pikat 1–5.
4. **Kufizimet nga modeli:**
   - Gjuha: një përgjigje shqip ndaj anglishtes në AIB.
   - Bashkimi i fakteve në mësim: AIB 67%.
   - Ndoshta kursi i shpikur: modeli plotëson boshllëkun. Arkitektura e lejon, por modeli e bën.
   - Nuk u ndanë dot me provë: E8 (model më i fortë me të njëjtën arkitekturë) nuk është bërë.
5. **Kufizimet nga implementimi:** W2–W10.
6. **Të papërdorura:** §14.
7. **Që mungojnë:** §15.
8. **Sa larg pa rindërtuar Agent Core:**
   - Larg. Të gjitha pikat në §15 hyjnë në shtresat ekzistuese:
     - leximi (një fushë roli);
     - politika e përgjigjes (heshtja);
     - tracking (matja);
     - `conversation-training` (mësimi);
     - kontrolli pas `renderLiveSlots` (shifrat).
   - Asnjë nuk prek efektet, lease-t apo autorizimin.
9. **Çfarë arrihet duke thjeshtuar:**
   - heqja e revizionit nga kontrata e modelit;
   - heqja e rregullave të prompt-it që zëvendësohen nga kontrolle në kod (U3, U4, U5);
   - zgjidhja e kontradiktës U6;
   - heqja nga prompt-i i përbashkët e teksteve vetëm për Agjenti.app (U9);
   - fjalë më të lira për pasigurinë (U7).
10. **Ndryshime arkitekturore të domosdoshme:**
    - Asnjë në Agent Core.
    - E vetmja shtesë strukturore e justifikuar është **cikli i kthimit nga prodhimi**: ruajtja e sugjerimit dhe e asaj që u dërgua, plus regjistrimi i rasteve në AIB.

**Kufizimi i kësaj përgjigjeje:**
- Mostra reale është e vogël: ~16 biseda me klientë realë, shumica para 3 dhjetorit.
- Për të thënë "sa më mirë" pas rregullimeve duhen biseda të reja reale, ose provat në §17.

---

## 17. Mungesat e provës dhe eksperimentet e nevojshme

| Pyetja | Prova që mungon | Si merret | Kosto |
|---|---|---|---|
| A janë rregulluar konfirmimet dhe zhvendosjet në kanal real? | Asnjë bisedë reale pas 3 dhjetorit | Rishfaqja e 5 bisedave reale të nëntorit (konfirmimi, zhvendosja, PDF-ja, furnitori, kursi) në Chat Lab, në mënyrë të izoluar | ~5 × 4–6 turne × 2–4 thirrje. **Kërkon miratim** |
| Sa sugjerime dërgon stafi pa i ndryshuar? | Teksti nuk ruhet | Ruajtja e sugjerimit dhe krahasimi me mesazhin e stafit | Ndryshim kodi, pa model |
| Sa shpesh ka shifra të pambështetura? | Pa kontroll | Kontroll vetëm-raport mbi përgjigjet (E10) | Pa model |
| Sa i saktë është leximi i interesit? | Pa matje | 50 lead-e të rishikuara nga njeriu | Kohë njerëzore |
| Model apo arkitekturë? | E8 nuk është bërë | AIB core me model më të fortë | **Kërkon miratim** |
| A vlen gjykuesi i AIB-së? | 0 rishikime | 30 rishikime njerëzore | Kohë njerëzore |
| Pse heshti Agjenti në një bisedë? | `ignored` pa `conversation_id` | Shtimi i fushës | Ndryshim kodi |

---

## 18. Mundësitë e përmirësimit, të renditura

Renditja: ndikimi i pritur në bisedat reale, pastaj kompleksiteti dhe rreziku. Asgjë nuk është implementuar; secila kërkon miratim.

| # | Mundësia | Ndikimi | Kompleksiteti | Rreziku | Shtresa |
|---|---|---|---|---|---|
| 1 | **Ruaj sugjerimin dhe atë që dërgoi stafi; `conversation_id` te `ignored`; `duration_ms`.** Kthen çdo bisedë të stafit në provë | E lartë (mundëson gjithçka tjetër) | E ulët | I ulët | tracking, `reply-suggestion.ts` |
| 2 | **Përgjigjet e stafit → propozime njohurish, vazhdimisht**, me pipeline-in ekzistues dhe miratimin e pronarit; shfaq 44 sugjerimet që presin | E lartë (W2, W3) | Mesatare | I ulët (pronari miraton) | `conversation-training` |
| 3 | **Kontroll i shifrave në prozë** kundrejt burimeve të dhëna; fillimisht vetëm raport, pastaj bllokim nëse matja e justifikon | E lartë (W1, L0) | E ulët–mesatare | I ulët në raport | pas `renderLiveSlots` |
| 4 | **Rishfaq 5 bisedat reale të nëntorit** në mënyrë të izoluar dhe regjistroji si raste AIB | E lartë (mbyll mungesën e provës) | E ulët | I ulët | AIB, Chat Lab |
| 5 | **Heshtja e lejuar** për pranime të pastra (MF-63), e vendosur nga modeli, me kufizime nga serveri (asnjë pritje e paraqitur, asnjë pyetje) | Mesatare (W4) | Mesatare | Mesatar (heshtje e gabuar) | `respond.ts`, `knowledge-gap.ts` |
| 6 | **Roli i bashkëbiseduesit** si fushë e leximit; jo-klient → kalim te stafi pa proces | Mesatare (W6) | Mesatare | I ulët | leximi + `conversation.ts` |
| 7 | **Mënyra "prit": përgjigja e parë e njeh pyetjen**, ose "njofto" si parazgjedhje. Vendim produkti për pronarin | Mesatare (W5) | E ulët | I ulët | konfigurimi |
| 8 | **Vendet zëvendësuese shqip → rindërtim ose dështim**, kurrë te klienti | Mesatare (W7) | E ulët | I ulët | `entity-bridge.ts` |
| 9 | **Pastrimi i prompt-it:** U6, U7, U8, U9 | E ulët–mesatare | E ulët | I ulët me AIB | prompt-et |
| 10 | **`[[calc:…]]` mbi çmimet e katalogut** (sasia, përmasat) | Mesatare për biznese me çmim për njësi | Mesatare | Mesatar (aritmetika) | `respond.ts`, slot-et |
| 11 | **Kontrata e leximit:** revizioni nga serveri, validim për çdo komandë (miratimi mbetet atomik) | E ulët sot | Mesatare | Mesatar | `observation-contract.ts`, `transition.ts` |
| 12 | **Stoku si vlerë e strukturuar** (U5) | E ulët | E ulët | I ulët | `business-grounding.ts` |

**Çfarë nuk rekomandohet tani, sepse provat nuk e mbështetin:**
- motor i ri inteligjence ose kujtese;
- ndarje e prompt-eve në module;
- leximi i drejtuar nga modeli përtej kalendarit;
- zgjedhja e njohurive me historik: nuk aktivizohet për asnjë biznes;
- model më i shtrenjtë pa E8.

Rendi i arsyeshëm: 1 dhe 4 së pari (prova), pastaj 2 dhe 3, pastaj vendimi i pronarit për 5–7.
