# 05. Arkitektura e synuar

Qëllimi: të hiqen kufizimet e provuara te 02–04 pa humbur atë që funksionon. Asnjë alternativë nuk optimizohet për
Barriera-n; të gjitha duhet të vlejnë për çdo lloj biznesi (§6).

## 1. Çfarë ruhet patjetër

Këto pjesë janë të provuara si të sakta dhe s'ka evidencë për t'i ndryshuar:
- Ndarja **lexim i strukturuar → tranzicion determinist → përgjigje**. Modeli s'autorizon kurrë efekte.
- Validimi në server: citatet, identitetet, versionet, skadimi i pritjeve, digest-i i fakteve, idempotenca.
- Slot-et e çmimeve, produkteve, vlerave live dhe numrit të porosisë.
- Cikli i njohurisë që mungon (`knowledge_requests`, rifillimi), politikat e pronarit si cilësime.
- Rregulli i AGENTS.md: asnjë interpretim gjuhësor në kod.

## 2. Tre alternativa

| | Alt 1 — Inkrementale+ (e rekomanduar) | Alt 2 — Rifaktorim i bërthamës | Alt 3 — Agjent me mjete (loop) |
|---|---|---|---|
| Ndryshimi | Zgjerim i kontratave ekzistuese: `asks` nga leximi, politika e pritjes te serveri, slot-e efekti, projeksioni i fushave, lexime deterministe | Një "planifikues përgjigjeje" i vetëm: leximi + plani i përgjigjes në një thirrje; përgjigjja vetëm verbalizon | Modeli thërret mjete (lexo stok, kërko njohuri, nis porosi) në cikël; serveri validon çdo thirrje |
| Thirrje LLM/turn | 2 (si sot) | 2 (lexim+plan, verbalizim) ose 1 | 2–6, e ndryshueshme |
| Latenca | ≈ si sot (+ fusha të reja në output) | ≈ si sot | +40–200% [I] |
| Tokena | ≈ si sot; −3k me listën e vendeve të kufizuar | +10–20% te thirrja e parë (njohuritë hyjnë te leximi) | shumë më tepër, të paparashikueshëm |
| Përfitimi | mbyll RC1–RC9 (≈80% e dështimeve të atribueshme) [I] | mbyll të njëjtat + heq leximin e dyfishtë të mesazhit | fleksibilitet maksimal për lexime |
| Rreziku i regresionit | i ulët–mesatar, i ndarë në hapa | i lartë: prek çdo prompt dhe kontratë | i lartë: siguria varet nga mjetet |
| Pajtueshmëria | e plotë (fusha opsionale) | kërkon migrim të kontratave dhe snapshot-eve të testeve | kërkon ridizenjim të `run-turn` |
| Mirëmbajtja | më e mirë se sot (më pak rregulla prompt-i) | shumë më e mirë në afat të gjatë | më e vështirë për t'u testuar |
| Kthimi prapa | flag për çdo hap | flag i vetëm, i madh | i vështirë |

**Rekomandimi: Alt 1**, me dy elemente të Alt 2 të vendosura që në fillim që ta lejojnë më vonë:
(a) `asks` prodhohet nga leximi dhe **i kalohet përgjigjes** (përgjigjja s'e rilexon mesazhin vetëm), dhe
(b) leximet deterministe (stok, data) llogariten nga serveri para përgjigjes. Alt 3 s'justifikohet nga evidenca:
problemet e vërejtura s'kërkojnë eksplorim të lirë, kërkojnë kontrata më të gjera.

Arsyeja kryesore: 02 tregon se ≈ 3/4 e dështimeve vijnë nga **kontratat dhe politikat**, jo nga ndarja e thirrjeve.
Alt 2 do t'i zgjidhte po ato me kosto dhe rrezik më të madh. Nëse pas Alt 1 matja (06) tregon se dyfishimi i
leximit mbetet shkak i rëndësishëm, Alt 2 bëhet hapi tjetër.

## 3. Alt 1 në detaje

### 3.1 Regjistri i kërkesave të klientit (`asks`)

- **Burimi:** thirrja ekzistuese e leximit kthen `asks: [{ id, kind: "info" | "condition" | "staff" | "change_after_effect", text, evidence, refersTo? }]`.
  `refersTo` lidh një kusht me pritjen/procesin (p.sh. pranimi i kushtëzuar nga pagesa me kartë). Asnjë thirrje e re.
- **Serveri:** validon citatet (me `quotes()` të palosur), identitetet e `refersTo`, dhe e ruan në `Snapshot.asks`
  me status `open | answered | waiting_owner | declined | handed_off`.
- **Përgjigjja:** merr `asks` dhe kthen `dispositions: [{ askId, kind: "answered" | "derived" | "unknown" | "waiting_owner", evidenceSource? }]`.
- **Kontrolli i mbulimit (deterministik):** çdo `ask` i hapur i këtij turni ka dispozitë; ndryshe → një rilexim
  (si `perpjekja-e-dyte`) dhe pastaj ngjarje ndjekjeje `ask_uncovered` (kodi, pa tekst).
- **Kushtet:** një `approve` me `ask` të hapur `condition` që i referohet të njëjtës pritje s'ekzekutohet; serveri
  kthen njoftim `clarify` me arsye `condition_open`. Kur pronari përgjigjet, rifillimi e paraqet sërish përmbledhjen.
- **Pronari:** çdo `ask` `unknown` krijon/lidh një `knowledge_request` (jo vetëm një), me deduplikim semantik nga
  thirrja ekzistuese e zgjedhjes.

### 3.1a Cikli i jetës së `asks` (rishikimi 13.12)

| Faza | Rregulli | Kush vendos |
|---|---|---|
| Krijimi | Vetëm nga leximi ekzistues. Çdo `ask` ka citat të palosur me `quotes()`, `kind`, dhe opsionalisht `refersTo` (wait/instance/offer/knowledge_request). Serveri jep `id` (`ask_<turn>_<n>`), jo modeli. Citat i pavlefshëm → `ask` hidhet me ngjarje `ask_refused:invalid_evidence`; **komandat e tjera të leximit nuk refuzohen** për këtë. | semantike + validim determinist |
| Referencat | `refersTo` validohet kundrejt gjendjes aktuale: wait i paraqitur dhe i paskaduar, instance e hapur, request i ofruar. Referencë e pavlefshme → `refersTo: null` (ask mbetet, s'lidhet me autorizimin). | deterministe |
| Deduplikimi | Leximi merr `openAsks` (id + pyetja e shkurtër) dhe mund të kthejë `sameAs: <id>` për një pyetje të përsëritur; serveri pranon vetëm id ekzistuese të hapura. Pa `sameAs` → ask i ri (dublimi s'fshihet me tekst). | semantike + validim i id |
| Zgjidhja | Vetëm nga dispozita e përgjigjes (`answered`/`derived`) e pranuar nga serveri, ose nga përgjigjja e pronarit (`knowledge_request` i përgjigjur → `resolved_by_owner`), ose nga efekti/kalimi i lidhur. | deterministe mbi rezultate të strukturuara |
| Zëvendësimi | Leximi mund të kthejë `supersedes: <id>` (klienti ndryshoi pyetjen/kushtin); serveri e mbyll të vjetrin `superseded` dhe e lidh me të riun. | semantike + validim i id |
| Anulimi | `withdrawn` vetëm me citat nga klienti dhe id ekzistuese; anulimi i procesit të lidhur (`refersTo`) i mbyll ask-et e tij `cancelled`. Pyetja sqaruese **nuk** anulon asgjë. | semantike / deterministe |
| Skadimi | Ask i lidhur me wait skadon me wait-in. Ask pa referencë skadon kur dritarja e kërkesës (`requestMessages`, 24 h) mbyllet ose kur kërkesa e klientit mbyllet (`closed`). `waiting_owner` mban dritaren e `knowledge_requests`. | deterministe |
| Ruajtja | `Snapshot.asks` (opsional, i lexuar si `[]` nga snapshot-et e vjetra), brenda revizionit të të njëjtit checkpoint; pa tabelë të re. | deterministe |
| Kufiri i rritjes | Maks. 12 të hapura + 20 të mbyllura (FIFO); të mbyllurat mbajnë vetëm `id, kind, status, closedAt` (pa tekst). Ask i 13-të i hapur → më i vjetri pa referencë mbyllet `expired` me ngjarje `ask_evicted`. | deterministe |

### 3.1b Autorizimi i kushtëzuar kur modeli s'e njeh kushtin

Prania e `asks` **nuk** garanton që çdo kusht u gjet. Asnjë mekanizëm determinist s'mund ta zbulojë kushtin pa
interpretuar gjuhën (e ndaluar). Prandaj siguria nuk mbështetet te `asks`:
1. **Kontrata e mbyllur:** çdo `approve` mbart fushën e detyrueshme `conditions: []`. Modeli duhet të pohojë
   shprehimisht "pa kushte"; mungesa e fushës = lexim i refuzuar (jo pranim).
2. **Bllokimi:** `approve` me `condition` të hapur që i referohet të njëjtit wait s'ekzekutohet (`clarify:condition_open`).
3. **Kontrolli pas përgjigjes (determinist):** nëse në të njëjtin turn me `approve` përgjigjja shënon një ask të atij
   mesazhi si `unknown`/`waiting_owner`, porosia shënohet `approved_with_open_question` për pronarin (ngjarje + flamur
   në rekord), pa e bllokuar — ndryshim sjelljeje vetëm pas cilësimit të biznesit, default joaktiv.
4. **Kufizimi i dëmit:** efektet kryesore mbeten të kthyeshme nga pronari (porosi në status fillestar); ndryshimi pas
   efektit → kalim te stafi, siç është sot.
5. **Verifikimi:** recall-i i kushteve matet vetëm live (B4 me negativë dhe parafrazime), jo me teste deterministe.

### 3.2 Politika e pritjes si gjendje serveri

- `behavior.missingKnowledge ∈ { wait, acknowledge, handoff }` + `isDefault`. *Rishikuar:* asnjë parazgjedhje nuk
  ndryshon pa miratim; `wait` mbetet heshtje për pyetjen që mungon.
- Serveri vendos **nëse** ka mesazh: `wait` dhe asnjë ask tjetër i përgjigjshëm → heshtje (zgjedhja e pronarit
  respektohet); `acknowledge` → përgjigjja thotë "po e pyes"; `handoff` → kalim. Modeli vendos vetëm **si** thuhet.
- Hiqen K1/K2 (03 §4). `prit.md` merr nga serveri `chosenByOwner: boolean`.
- Kufi i konfigurueshëm: pas N pyetjesh pa përgjigje në pritje → sinjal (jo heshtje) edhe me `wait`, ose kalim, sipas
  cilësimit. Kjo zëvendëson zinxhirin heshtje → refuzime → kalim (RC9).
- `empty_process_reply` (RC11) s'mund të ndodhë më: serveri s'kërkon heshtje kur ka njoftim procesi.

### 3.3 Slot-e efekti dhe kontroll pas kompozimit

- Përgjigjja s'shkruan efekte; shkruan `[[effect:<receiptId>]]` dhe serveri e zëvendëson me tekst nga receipt-i
  (sukses, simulim, dështim, kalim te stafi).
- *Rishikuar 13.12:* **pa thirrje shtesë.** Kontrolli bëhet determinist (07 P0-5): serveri i jep përgjigjes
  `turnOutcome` (çfarë ndryshoi realisht në këtë turn) dhe përgjigjja deklaron `claims[]` me referencë te ai; serveri
  refuzon pohimet pa mbështetje. Kufizim: pohimi i padeklaruar s'zbulohet deterministikisht; matet live (B5). Një
  thirrje kontrolli me model kërkon miratim të veçantë dhe s'është në plan.

### 3.4 Projeksioni i fushave dhe leximet deterministe

- Leximi sheh vetëm fushat që klienti mund t'i shkruajë; fushat `source: server` vijnë si vlera vetëm-për-lexim
  (P0-4). Kjo heq `server_value` nga rrënja.
- Lexime të llogaritura nga serveri para përgjigjes, kur leximi i kërkon me `asks.refersTo`:
  - `stock_sufficient(productId, n)` → po/jo pa zbuluar numrin kur `display: availability`;
  - `delivery_window(methodId, today)` → data më e hershme/më e vonë nga eta e konfiguruar.
  Këto janë lexime të drejtuara nga modeli **pa** cikël mjetesh: leximi i kërkon, serveri i llogarit, përgjigjja i
  merr.

### 3.5 Thjeshtimi i prompt-eve

- `njohuria-qe-mungon*` bëhet një pjesë e vetme e drejtuar nga politika e serverit.
- Rregullat `clarify` ngarkohen sipas arsyes së pranishme.
- Lista e vendeve kufizohet në kandidatët që përputhen me tekstin (përputhje formati/normalizimi, jo interpretim
  kuptimi) ose zëvendësohet me kërkim pas leximit.

## 4. AS-IS

```mermaid
flowchart LR
  M[Mesazhi] --> R1[LLM: leximi<br/>pa njohuri]
  R1 --> V{Validimi atomik}
  V -- refuzim --> N0[njoftim clarify pa instanceId]
  V -- ok --> T[transitionCustomer]
  T --> N[njoftime]
  N --> R2[LLM: përgjigjja<br/>rilexon mesazhin<br/>njohuri + K1/K2]
  R2 --> G{answerEvidence<br/>includes i saktë}
  G -- s'përputhet --> D[përgjigjja hidhet<br/>pa gjurmë]
  G --> KG[settleKnowledgeGap<br/>1 unanswered]
  KG -- wait --> S[heshtje]
  KG --> O[mesazh]
  S -.N herë.-> H[kalim te stafi]
```

## 5. TO-BE (Alt 1)

```mermaid
flowchart LR
  M[Mesazhi] --> R1[LLM: leximi<br/>komanda + asks]
  R1 --> V{Validimi<br/>citat i palosur}
  V --> T[transitionCustomer<br/>+ asks në Snapshot<br/>+ kushtet bllokojnë approve]
  T --> L[Lexime deterministe<br/>stok N, dritarja e dorëzimit]
  T --> P[Politika e pritjes<br/>wait/ack/handoff + isDefault]
  L --> R2[LLM: përgjigjja<br/>dispozitë për çdo ask<br/>slot-e efekti]
  P --> R2
  R2 --> C{Mbulimi i asks<br/>+ slot-et e efekteve}
  C -- mungon --> R2b[rilexim i vetëm]
  C --> O[mesazh ose heshtje e zgjedhur]
  C --> KR[knowledge_requests<br/>një për çdo ask unknown]
```

## 6. Përgjithësimi për lloje të tjera biznesi

| Lloji | Çfarë përdor nga Alt 1 | Rreziku specifik |
|---|---|---|
| E-commerce (porosi të brendshme ≈95%) | asks, stok N, dritarja e dorëzimit, slot-e efekti | si Barriera |
| E-commerce me website | slot-e efekti nga receipt-et e website-it; `feeComputedByWebsite` | statusi vjen nga burim i jashtëm |
| Shërbime / rezervime / klinika | asks `condition` ("nëse ka orar pas 17"), lexim disponueshmërie | kushtet e orarit; të dhëna të ndjeshme (klinika) s'hyjnë te asks pa nevojë |
| Restorante | asks të shumta në një mesazh (alergji, orar, dërgesë) | pyetje sigurie (alergji) duhet `unknown`, kurrë `derived` |
| Hotele / makina me qira | kushtet e çmimit/datës, ndryshime pas rezervimit (`change_after_effect`) | ndryshimet pas efektit → staf |
| Workflow i publikuar nga pronari | asks kalojnë në të njëjtin runtime; `semanticConditions` mbeten | asnjë nyje e re; politika e pritjes vlen njësoj |
| Vetëm njohuri (pa procese) | asks + politika e pritjes = gjithë vlera | heshtja si parazgjedhje është më e dëmshme këtu |

Asnjë nga këto s'kërkon kod specifik për llojin: klasa "e derivuar" lejohet/ndalohet nga një cilësim i biznesit
(p.sh. pyetjet e sigurisë së ushqimit kurrë "derived") dhe jo nga motori.

## 7. Migrimi dhe kthimi

- Çdo hap pas flag-u në `agent_behavior` ose në cilësimet e platformës; fushat e reja të kontratave opsionale me
  parazgjedhje boshe → snapshot-et ekzistuese mbeten të vlefshme.
- Rendi: P0 (s'ndryshon kontratat e modelit përveç projeksionit) → P1-1 asks (kontrata e re) → P1-2/P1-5.
- Kthimi: fikja e flag-ut kthen sjelljen e sotme; `Snapshot.asks` injorohet nga kodi i vjetër.
