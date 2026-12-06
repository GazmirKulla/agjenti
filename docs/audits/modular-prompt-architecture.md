# Agjenti.app: arkitektura e udhëzimeve dhe kalimi drejt moduleve

**Përmbledhje**
- **Statusi (6 dhjetor 2026):** fazat −1, 0 dhe 1 janë pranuar dhe janë në `origin/integration/modular-prompts`. Nuk janë bashkuar me `main`, nuk ka deploy dhe migrimi nuk është aplikuar. Provat janë te §19, validimet që mbetën dhe plani i fazës 2 te §20.
- Data: 6 dhjetor 2026. Commit: `068f7991` (`main`). Dega e krahasuar: `codex/conversational-intelligence` (`bd485b3b`).
- Lloji: vlerësim dhe dizajn kalimi. Nuk u ndryshua kod, prompt, skemë apo konfigurim prodhimi, nuk u bë commit dhe nuk u thirr modeli me pagesë.
- Prodhimi u lexua vetëm me `SELECT`. Udhëzimet efektive u ndërtuan lokalisht me funksionet e vetë kodit, pa thirrur modelin.

**Etiketat e provës**
- **[K]** kod, te rreshti i cituar.
- **[P]** prodhim, vetëm `SELECT`.
- **[M]** matje lokale e udhëzimeve të ndërtuara nga kodi.
- **[D]** dokumentim zyrtar i OpenAI ose Anthropic.
- **[I]** nxjerrje nga provat.
- **[H]** hipotezë.

**Tokenat**
- Tokenat janë **të përafërt**, shkronja / 4, sepse në repository nuk ka tokenizues.
- Përqindjet midis pjesëve janë të sakta, sepse llogariten mbi shkronjat.

---

## 0. Pajtimi me provat e mëparshme

**Përfundimi i auditimit të fundit**
- `existing-intelligence-and-model-potential.md` tha se ndarja në module nuk është e nevojshme për të zgjidhur dështimet e vëzhguara në prodhim.
- Kjo mbetet e vërtetë.
- Ky dokument e vlerëson ndarjen në module si mirëmbajtje dhe rëndësi konteksti, jo si rregullim të atyre dështimeve.

**Ndryshimet e Codex-it janë në një degë të pabashkuar.**
- Dega `codex/conversational-intelligence` (`bd485b3b`, 6 dhjetor 10:48) ka:
  - `conversational-quality-audit.md` dhe `conversational-quality-implementation.md`;
  - `no_reply`;
  - 12 raste held-out;
  - ndryshime në prompt-e dhe në `respond.ts`.
- Dega është ndërtuar mbi `46d5d4e1`. **Nuk është bashkuar me `main`** [K].

| Çështja | Në `main` dhe në prodhim | Në degën e Codex-it | Pajtimi |
|---|---|---|---|
| `no_reply` (MF-63) | Mungon: `empty_process_reply` detyron përgjigje (`respond.ts:159`) [K]. Funksioni `commit_process_silent_turn` nuk ekziston në prodhim [P] | Ekziston: `disposition: reply \| no_reply`, ofrohet vetëm në turne të qeta, me migrimin `20261206010000_process_silent_turn.sql` | Auditimi i fundit ishte i saktë për `main` dhe prodhimin. Zgjidhja ekziston, por nuk është bashkuar dhe migrimi nuk është aplikuar |
| Held-out | `heldout-manifest.json` bosh në `main` [K] | 12 hash-e në manifest. 12 skedarë në `/.aib-heldout/` të injoruar nga git, në këtë checkout [K] | Korrigjim: 12 draftet ekzistojnë lokalisht. I shkroi i njëjti agjent që po ndreqte sistemin dhe nuk i ka rishikuar njeri, kështu që **nuk janë ende held-out të pavarur**. Përmbajtjen nuk e lexova, që të mos ndikojë te ky dizajn |
| Cilësia e bisedës | `caab5560` (biseda e mbajtur mend), `333df7af` (sugjerimi = turni i Agjentit), pjesët `biseda.md` / `paraqitja.md` | `separateAnswer`, titujt e fotove jashtë tekstit, 24 skenarë të rinj | Të dyja prekin të njëjtat rreshta. **Korrigjim (zbatimi, §19):** dega nuk i fshin `pjeset/biseda.md` dhe `pjeset/paraqitja.md`. Ato mungonin në `git diff main bd485b3b` vetëm sepse dega u ndërtua para tyre; bashkimi me tre palë i ruan. Mospërputhja reale ishte dy rreshta të prompt-it (`:13` dhe `:29`), të zgjidhur në §19.1 |
| U7 te auditimi i fundit | "say in one short sentence that you do not have that information" si shkak i "Nuk kam informacion të konfirmuar" | — | **Korrigjim:** fjalia e përsëritur u pa më 22–23 nëntor, para `8bb844aa` (1 dhjetor), që shtoi seksionin e njohurive që mungojnë. Sot rregulli i `:13` vlen vetëm kur kërkesat për pronarin nuk lexohen (`knowledge-gap.ts:18-21`) [K]. U7 është kryesisht i vjetëruar |

**Kusht paraprak për çdo punë mbi prompt-et:** dega e Codex-it duhet të bashkohet ose të hidhet. Pa këtë, ndarja në module ndërtohet mbi njërin nga dy versionet dhe tjetri mbetet burim i dytë i së vërtetës.

---

## 1. Arkitektura efektive e udhëzimeve

Ka dy thirrje kryesore të modelit për çdo turn. Të dyja përdorin modelin `agjenti:customer`, që sot është `gpt-5.6-luna`, nëpërmjet Responses API me `instructions` dhe `input` JSON dhe me Structured Outputs `strict` [K].

```
LEXIMI (interpret.ts:36-42)
  instructions = kuptimi-i-mesazhit.md                                     statik, i njëjtë për të gjithë
  input (JSON) = { message, requestMessages, businessContext{instructions e pronarit si TË DHËNA, procesi,
                   katalogu {id,emri}, rezervimet, fushatat, bashkëngjitjet}, context{proceset, fushat, pritjet,
                   ofertat, semanticConditions, revizioni, …}, history[-12] }
  schema       = observationSchema (strict)

PËRGJIGJA (respond.ts:134-141)
  instructions = communicationPolicyInstructions(policy)       TS, sipas biznesit   (communication-policy.ts:43-53)
               + trainingPrompt(rules)                         TS, sipas biznesit   (training/model.ts:61-64)
               + pergjigja-ndaj-klientit.md {biseda, paraqitja} MD, statik
               + missingKnowledgeSection(mode)                 TS, sipas pronarit   (respond.ts:50-57)
               + RESUME_SECTION                                TS, kur ka rifillim  (respond.ts:47)
               + LIVE_FACTS_SECTION                            TS, kur ka vlera live (respond.ts:60)
               + ownerInstructionsSection(owner)               TS + teksti i pronarit (respond.ts:28-32)
               + retrySection(reason)                          TS, përpjekja e dytë (respond.ts:66-75)
               [+ separateAnswer, disposition                  TS, vetëm në degën e Codex-it]
  input (JSON) = { message, channel, mode, history[-12], business{njohuri, produkte, shërbime, profil, dërgesa,
                   dokumente, prospekt, fushata, vlera live, disponueshmëri, trajnim}, notices[{text, purpose,
                   review…}], processes[{facts, pending, receipts}], openKnowledgeRequests, resume }
  schema       = replyModelSchema(spec) (strict, varet nga turni)
```

**Thirrje të tjera të modelit që përdorin udhëzime të Agjentit të klientit** [K]:
- `zgjedhja-e-njohurive.md` dhe `njohja-e-produktit.md` (`understanding/selection.ts`);
- `interesi-i-klientit.md` (`interest-reading.ts`, kur Agjenti nuk përgjigjet);
- `mesazhet-e-copezuara.md`;
- `reagimi-me-emoji.md`;
- `plotesimi-i-formave.md` dhe `zgjedhjet-e-porosise.md` (`form-prefill.ts`);
- `veprimi-i-sugjeruar.md`;
- `katalogu/*` (dokumentet PDF).

**Mekanizmi i përbërjes ekziston tashmë**
- Prompt-et janë skedarë Markdown me metadata në krye (`ai/prompts/files.ts`).
- `{{pjesë}}` mbushen nga `prompt(path, values)`.
- Një pjesë që mungon shkakton gabim, kurrë tekst bosh (`files.ts:46-55`).
- `pjeset/` përdoret tashmë nga dy thirrje: përgjigja dhe sugjerimi.

**Matjet [M]** (shkronja; tokena ≈ shkronja / 4)

| Pjesa | Shkronja | ~Tokena |
|---|---|---|
| Leximi: `kuptimi-i-mesazhit.md` | 13,119 | 3,280 |
| Politika e komunikimit (parazgjedhje) | 2,221 | 555 |
| Bërthama e përgjigjes me `biseda` dhe `paraqitja` | 16,289 | 4,072 |
| Njohuria që mungon: "prit" / "kaloje stafit" | 2,051 / 1,056 | 513 / 264 |
| Rifillimi | 963 | 241 |
| Vlerat live | 1,023 | 256 |
| Udhëzimet e pronarit: mbështjellja + tekst | 525 + tekst (1,293–3,898 te bizneset reale [P]) | 130 + 320–975 |
| Përpjekja e dytë | 402 | 101 |

**Udhëzimet e përgjigjes për një turn tipik janë rreth 5,500–6,000 tokena**, para të dhënave.

**Prodhimi, 30 ditë** [P]:
- 5,311 thirrje;
- mesatarisht 3,740 tokena hyrje dhe 231 dalje për thirrje (të gjitha thirrjet e modelit, jo vetëm përgjigjet);
- pjesa nga cache: **5.4%** për 30 ditë dhe **11–29%** në ditët e matura që nga 3 dhjetori.

---

## 2. Inventari i udhëzimeve dhe përgjegjësitë

**Autoriteti** është ai që deklaron vetë teksti (`communication-policy.ts:41-42`, `respond.ts:31`):
1. platforma, prova dhe procesi;
2. politika e komunikimit;
3. fjalët e lira të pronarit;
4. shembujt e trajnimit.

Të dhënat në `input` nuk kanë autoritet. Përjashtim janë njoftimet e serverit, udhëtimi i klientit, sqarimi i dokumenteve, prospekti dhe fushatat (`pergjigja…md:10`).

| Burimi | Përgjegjësia | Autoriteti | Thirrja | Zbatimi | Varësitë | Rendi | Detyrues? | ~Tokena | Konflikt / dyfishim |
|---|---|---|---|---|---|---|---|---|---|
| `kuptimi-i-mesazhit.md` | Leximi: komandat, faktet, citimet, miratimet, interesi, kalendari | Platforma | Leximi | Çdo turn | Kontrata e leximit | I vetëm | Po | 3,280 | Interesi dyfishohet te `interesi-i-klientit.md`; kërkon kopjimin e revizionit (U1) |
| Përkufizimet e proceseve (purpose, step prompts, semanticConditions, fjalët e pyetjeve) | Udhëzime dinamike nga pronari ose nga procesi automatik | Të dhëna me kuptim udhëzimi ("internal guidance", `pergjigja…md:22`) | Të dyja | Kur ka procese | Version-store, domains | Te `input` | Sipas procesit | Ndryshon | Fjalët e pronarit në pyetje përdoren "where useful" |
| Udhëzimet e pronarit te leximi | Si funksionon biznesi | **Vetëm të dhëna** (`conversation.ts:146-152`) | Leximi | Çdo turn | — | Te `input` | Po | 320–975 | E qëllimshme: rregullat e pronarit për rendin e pyetjeve nuk ndikojnë te leximi [I] |
| Politika e komunikimit | Gjuha, toni, gjatësia, emoji, pyetjet, detajet, fotot, mesazhi i kalimit | Mbi pronarin, nën platformën | Përgjigja | Çdo turn | `parseCommunicationPolicy` | 1 | Po | 555 | N1 (gjatësia), N2 (pyetjet), N3 (fotot), U8 |
| Trajnimi | Toni dhe shembujt e miratuar | Më i ulëti | Përgjigja | Kur ka rregulla | `training/model.ts` | 2 | Kushtëzuar | Ndryshon | — |
| `pergjigja…md:10-13` | Bazimi, të dhënat kundrejt udhëzimeve, historiku, përgjigja e drejtpërdrejtë | Platforma | Përgjigja | Çdo turn | — | 3 | Po | ~610 | U6 (`:13` kundrejt `:20`) |
| `biseda.md` | Biseda e mbajtur mend | Platforma | Përgjigja dhe sugjerimi | Çdo turn | — | 3 | Po | ~350 | Përsëritet pjesërisht te `:29` (emri i produktit) |
| `paraqitja.md` | Paraqitja në telefon, bold sipas kanalit | Platforma | Përgjigja dhe sugjerimi | Çdo turn | channel | 3 | Po | ~290 | — |
| `:16` profileMemory | Kontakti i ruajtur | Platforma | Përgjigja | Çdo turn | — | 3 | Po | 40 | — |
| `:17` dokumentet | Lidhjet dhe pjesët e PDF-ve | Platforma | Përgjigja | **Vetëm me dokumente** | `retrieveBusinessSources` | 3 | Kushtëzuar | 90 | Asnjë biznes real nuk ka katalog PDF [P] |
| `:18` udhëtimi i klientit | Procesi i zbuluar si udhëzim | Platforma | Përgjigja | Me `businessProcess` | discovery | 3 | Kushtëzuar | 70 | — |
| `:19` prospekti | Profili i Instagram-it i një biznesi tjetër | Platforma | Përgjigja | **Vetëm Agjenti.app** | `prospectScanPolicy` | 3 | Kushtëzuar | 160 | U9: shkon te çdo biznes |
| `:20` stoku, vetëm-informacion, disponueshmëria, fatura e rezervimit | Gjendja e artikullit, rezervimet | Platforma | Përgjigja | Pjesë të ndryshme | grounding, bookings | 3 | Pjesërisht | 360 | U5 ("ka mbaruar" si kontratë), U6 |
| `:21` fatura e porosisë | `awaiting_staff`, `local_only` | Platforma | Përgjigja | Me faturë porosie | order domain | 3 | Kushtëzuar | 80 | — |
| `:22` njoftimet janë të brendshme | Pa terma teknikë; pa fjali fikse për konfirmim | Platforma | Përgjigja | Çdo turn | — | 3 | Po | 150 | U2 |
| `:23` serveri vendos | Pa rindërtim të procesit; sukses vetëm me faturë | Platforma | Përgjigja | Çdo turn | — | 3 | Po | 190 | P5: rregulli i "simulated" mund ta shkruante serveri |
| `:24` profili publik | Kontaktet, adresa, orari | Platforma | Përgjigja | Çdo turn | profili | 3 | Po | 145 | — |
| `:26` dërgesa dhe pagesa | Metodat, zonat, tarifat, kuotat | Platforma | Përgjigja | Me `fulfillment` (2 nga 6 biznese reale [P]) | fulfillment | 3 | Kushtëzuar, por "kur mungon, mos thuaj asgjë" është detyrues | 360 | — |
| `:28` disponueshmëria | Oraret e lira | Platforma | Përgjigja | Me `availability` | booking domain | 3 | Kushtëzuar | 125 | — |
| `:29` slot-et e katalogut | `[[product]]`, `[[price]]`, titulli i fotos | Platforma | Përgjigja | Me katalog | `renderCatalogSlots` | 3 | Po (për biznes me katalog) | 270 | U3; N3 (fotot) |
| `:30` kontrata e `prompts`, rishikimi | Pyetjet e procesit, etiketat e rishikimit, "Keep the reply concise" | Platforma | Përgjigja | Me njoftime | `reply-contract.ts` | 3 | Kushtëzuar sipas njoftimeve | 530 | N1 |
| `:31` shporta | Porosia me disa artikuj | Platforma | Përgjigja | Me porosi në proces | order domain | 3 | Kushtëzuar | 370 | — |
| `:32` numri i porosisë | `#orderNumber` | Platforma | Përgjigja | Me faturë porosie | order domain | 3 | Kushtëzuar | 105 | U4 |
| Njohuria që mungon | Prit / njofto / kaloje stafit | Zgjedhja e pronarit | Përgjigja | Kur kërkesat lexohen | `knowledge-gap.ts` | 4 | Pothuajse gjithmonë | 264–513 | — |
| Rifillimi, vlerat live | Pas përgjigjes së pronarit; `[[fact]]`, `[[calc]]` | Platforma | Përgjigja | Kushtëzuar | — | 5–6 | Kushtëzuar | 241 / 256 | — |
| Udhëzimet e pronarit | Si punon biznesi | Nën platformën dhe politikën | Përgjigja | Kur ka | `agent.instructions` | 7 | Kushtëzuar | 130 + tekst | Pronari shkruan rregulla gjuhe ose gjatësie që politika i mbizotëron (`respond.ts:31`) |
| Përpjekja e dytë | Çfarë mungonte | Platforma | Përgjigja | Pas refuzimit | `ReplyUnavailable` | 8 | Kushtëzuar | 101 | — |
| `interesi-i-klientit.md` | Interesi kur Agjenti hesht | Platforma | Thirrje më vete | Me Agjentin të fikur | — | — | — | ~400 | **Dyfishim** me `kuptimi…md:24` |

---

## 3. Kontradikta dhe dobësi të verifikuara

**Verifikimi i U1–U10** (`main`, `068f7991`)

| ID | Gjetja | Statusi | Lloji | Prova |
|---|---|---|---|---|
| U1 | Modeli kopjon revizionin | **E verifikuar** | Përmbajtje që kompenson arkitekturën | `kuptimi…md:22` "Return the supplied revision unchanged"; `transition.ts:537` [K] |
| U2 | "Never ask the customer to type a fixed sentence" | **E verifikuar** | Kompenson arkitekturën (citimi si provë) | `pergjigja…md:22` [K]; rasti real 27 nëntor [P] |
| U3 | "Never write a price yourself", pa kontroll në server | **E verifikuar** | Duhet të jetë kod | `:29` [K]; kursi 100/85 lekë [P] |
| U4 | Numri i porosisë "me #" | **E verifikuar** | Duhet të jetë kod (slot) | `:32` [K] |
| U5 | "ka mbaruar" si kontratë stoku | **E verifikuar** | Kundër `AGENTS.md` | `:20`; `business-grounding.ts:36` [K] |
| U6 | "mos e dërgo te dikush tjetër" kundrejt "ofro t'ia kalosh stafit" | **E verifikuar** | Kontradiktë përmbajtjeje | `:13` kundrejt `:20` [K] |
| U7 | Fjalia e pasigurisë si shkak i tingullit robotik | **Kryesisht e vjetëruar** (§0) | — | `knowledge-gap.ts:18-21`, `8bb844aa` [K] |
| U8 | "question must be null" për një fushë që nuk ekziston | **E verifikuar** në `main` dhe në degë | Referencë e vjetër skeme | `communication-policy.ts:51`; `reply-contract.ts:30-39` [K] |
| U9 | Udhëzime vetëm për Agjenti.app te çdo biznes | **E verifikuar** | Rrjedhje biznesi në prompt global | `communication-policy.ts:52` ("registration"), `:19` [K] |
| U10 | Ngarkesë negative | **E verifikuar** | Përmbajtje | Përgjigja: 33 "never" + 20 "do not" në 23 rreshta teksti; leximi: 14 + 11 [M] |

**Gjetje të reja**

| ID | Gjetja | Statusi | Lloji | Prova |
|---|---|---|---|---|
| N1 | Politika lejon `length: "balanced"`, por bërthama thotë "Keep the reply concise" (`:30`) dhe "Answer … then stop" (`:13`). Zgjedhja e pronarit kundërshtohet nga teksti i platformës | **E verifikuar** | Kontradiktë | `communication-policy.ts:7,48`; `pergjigja…md:13,30` [K] |
| N2 | Pyetjet përshkruhen në tre vende me fjalë të ndryshme: politika ("at most one optional question"), `:13` ("only when you cannot answer without it", pastaj "You may ask a relevant informational question") dhe U8 | **E verifikuar** | Dyfishim dhe paqartësi | [K] |
| N3 | Fotot përshkruhen në politikë dhe në `:29` (titulli i fotos në fund). Dega e Codex-it ndryshoi të dyja ndryshe nga `main` | **E verifikuar** | Dyfishim mes dy shtresave | [K] |
| N4 | Interesi (price/availability/contact/purchase) përkufizohet dy herë, në dy prompt-e | **E verifikuar** | Dyfishim me rrezik mospërputhjeje | `kuptimi…md:24`, `interesi-i-klientit.md` [K] |
| N5 | Udhëzimet ndodhen në dy forma: Markdown i dukshëm në katalogun e prompt-eve dhe vargje TS brenda kodit (politika, njohuria që mungon, rifillimi, vlerat live, pronari, përpjekja e dytë; në degë edhe `separateAnswer` dhe `disposition`). Rreth 7,000 shkronja nuk duken si prompt | **E verifikuar** | **Arkitekturë** | `respond.ts:28-75,136`; `communication-policy.ts:43-53` [K] |
| N6 | Rreth 42% e bërthamës së përgjigjes (6,861 nga 16,289 shkronja: `:17-21,26,28,31,32`) dhe rreth 41% e leximit (`:13,14,18,19,26`) janë për aftësi që biznesi ose turni mund të mos i ketë. Për biznesin tipik sot, dokumentet dhe prospekti nuk vlejnë kurrë | **E verifikuar** (matja); ndikimi te inteligjenca **hipotezë** | Arkitekturë | [M, P] |
| N7 | Rendi i përgjigjes nis me politikën e biznesit (JSON) dhe me trajnimin, pastaj vjen bërthama statike. Prefiksi i përbashkët mes bizneseve prishet që në shkronjat e para, kurse OpenAI këshillon "Put stable developer instructions … first" [D]. `prompt_cache_key` nuk përdoret në prodhim (vetëm në teste) | **E verifikuar** (rendi); efekti te cache **i pamatur** | Arkitekturë | `respond.ts:136`; `ai/model.test.ts:69` [K] |
| N8 | Dy versione të prompt-it të përgjigjes (`main` dhe dega e Codex-it) | **E verifikuar** | Proces | §0 [K] |
| N9 | Rregulli "When business.fulfillment is null, say nothing about delivery…" është detyrues pikërisht kur seksioni i dërgesës do të hiqej në përbërje dinamike | **E verifikuar** | Rrezik i përbërjes dinamike | `:26` [K] |

**Probleme përmbajtjeje dhe probleme arkitekture**
- **Përmbajtje:** U1–U6, U8–U10, N1–N4. Zgjidhen me redaktim, pa ndarje në module.
- **Arkitekturë:** N5–N8. Vetëm këtu ndarja në module ka vlerë të vërtetë.

---

## 4. Krahasimi i tri alternativave

| | A: Monolit i harmonizuar | B: Module statike | C: Module dinamike |
|---|---|---|---|
| Çfarë zgjidh | U1–U6, U8–U10, N1–N4 | N5, N8, N4 (një burim për interesin), dhe e bën të dukshëm çdo udhëzim | N6, N7 (me rend të ri) |
| Inteligjenca | Udhëzime pa kontradikta: OpenAI thotë se kontradiktat "can be more damaging to GPT-5" dhe se modeli harxhon arsyetim për t'i pajtuar [D] | Asnjë drejtpërdrejt: sjellja mbetet e njëjtë | E pamatur. Anthropic këshillon "the smallest possible set of high-signal tokens" [D], por kjo është parim, jo provë për këtë sistem |
| Mirëmbajtja | E mirë, por skedarët mbeten të gjatë | **Më e mira**: një vend për çdo rregull, edhe për ato në TS | Më e vështirë: duhet ditur kur vlen çdo modul |
| Tokenat dhe kostoja | Pak më pak | Njësoj | Rreth 1,000–1,700 tokena më pak për përgjigje, rreth 17–30% e udhëzimeve [M]. **Sot afër zeros në para**, sepse Agjenti nuk u përgjigjet klientëve [P] |
| Cache | Njësoj | Njësoj | Rrezik: më shumë kombinime udhëzimesh, pra më pak prefiks i përbashkët. Përfitim: nëse bërthama vjen e para, prefiksi bëhet i përbashkët për të gjitha bizneset |
| Rreziku | I ulët; çdo ndryshim matet veç | Shumë i ulët nëse barazia kontrollohet bajt për bajt | Mesatar për përgjigjen (N9: një rregull mungese hiqet bashkë me modulin); i lartë për leximin (qarkullim me qëllimin) |
| A mjafton vetëm? | Për dështimet e vëzhguara, pothuajse po. Për N5 dhe N8, jo | Jo: nuk ndryshon asnjë sjellje | Jo pa A dhe B |

Gjykimi:
- A dhe B janë të lira dhe plotësojnë njëra-tjetrën.
- C ka përfitim të pamatur dhe rrezik real.
- Nuk zgjedh C sepse është më e sofistikuar.

---

## 5. Arkitektura e rekomanduar

**"Monolit i harmonizuar me pjesë të dukshme, dhe përbërje dinamike vetëm për përgjigjen, vetëm sipas pranisë së të dhënave, vetëm pas matjes."**

1. **Një burim për çdo udhëzim.** Çdo tekst udhëzimi, edhe ato që sot janë vargje në TS, kalon te `prompts/` si pjesë me emër. Përbërja vazhdon me `prompt()` dhe `{{pjesë}}`. Nuk ka motor të ri.
2. **Bërthama mbetet një skedar** për secilën thirrje. Rregullat e sigurisë, të bazimit dhe të integritetit janë 2,500–3,000 shkronja të lidhura ngushtë. Ndarja e tyre në katër skedarë (`core/security`, `grounding`, `execution-integrity`, `instruction-hierarchy`) do të ishte copëzim pa përfitim. Anthropic thotë "organizing prompts into distinct sections" [D]: seksione brenda skedarit, jo domosdoshmërisht skedarë të ndarë.
3. **Modulet e aftësive** (dërgesa, rezervimet, porositë dhe shporta, dokumentet, prospekti, stoku, vlerat live, njohuria që mungon, rifillimi) janë pjesë të veçanta. Në fazën e parë futen **gjithmonë**, në rendin e sotëm.
4. **Përbërja dinamike** vlen vetëm për përgjigjen dhe vetëm sipas sinjaleve që serveri i ka tashmë: një modul hyn kur hyjnë edhe të dhënat e tij. Rregulli i mungesës (N9) kalon te bërthama. Nuk ka klasifikues, thirrje shtesë apo regjistër paralel.
5. **Leximi mbetet konservator.** Të gjitha rregullat e leximit hyjnë, me një përjashtim të mundshëm më vonë: rregullat e një domeni që biznesi nuk e ka fare (asnjë përkufizim rezervimi, asnjë përkufizim porosie). Kjo nuk varet nga qëllimi i klientit, sepse pa përkufizim procesi nuk mund të niset në asnjë mënyrë.

---

## 6. Struktura e propozuar e moduleve

Emrat ndjekin konventën shqipe të `prompts/`. Struktura e Codex-it në anglisht (`core/`, `interpretation/`, `communication/`, `capabilities/`) është ilustrim i së njëjtës ide.

```
prompts/agjenti-i-klienteve/
├── kuptimi-i-mesazhit.md                 bërthama e leximit (mbetet një skedar)
├── pergjigja-ndaj-klientit.md            bërthama e përgjigjes: bazimi, të dhënat kundrejt udhëzimeve, historiku,
│                                         përgjigja e drejtpërdrejtë, njoftimet e brendshme, serveri vendos,
│                                         kontrata e prompts, rregullat e mungesës (N9)
├── interesi-i-klientit.md                përdor {{interesi}}
└── pjeset/
    ├── biseda.md                         ekziston
    ├── paraqitja.md                      ekziston
    ├── politika-e-komunikimit.md         nga communication-policy.ts, me {{gjuha}}, {{toni}}…
    ├── trajnimi.md                       mbështjellja nga training/model.ts
    ├── udhezimet-e-pronarit.md           mbështjellja nga respond.ts:28-32
    ├── interesi.md                       e përbashkët për leximin dhe interesi-i-klientit (N4)
    ├── njohuria-qe-mungon.md             nga respond.ts:50-57, me {{menyra}}
    ├── rifillimi.md                      nga respond.ts:47
    ├── vlerat-live.md                    nga respond.ts:60
    ├── perpjekja-e-dyte.md               nga respond.ts:66-75
    └── aftesite/
        ├── katalogu.md                   :29 (slot-et), pjesa e stokut nga :20
        ├── porosite.md                   :21, :31, :32
        ├── rezervimet.md                 :28, pjesa e rezervimeve nga :20
        ├── dergesa.md                    :26 pa rregullin e mungesës
        ├── dokumentet.md                 :17
        ├── udhetimi.md                   :18
        └── prospekti.md                  :19
```

Pse jo më shumë skedarë:
- `uncertainty.md`, `natural-response.md` dhe `conversation-continuity.md` do të ndanin rregulla që sot janë një fjali secila brenda `:13`.
- `biseda.md` dhe `paraqitja.md` e mbulojnë tashmë komunikimin.
- `approvals.md` dhe `handoff.md` janë pjesë e kontratës së `prompts` dhe e njoftimeve. Nuk janë aftësi më vete në përgjigje.

---

## 7. Ku shkon çdo udhëzim

| Burimi sot | Destinacioni | Ndryshim në fazën 1? | Ndryshim në fazën 2 |
|---|---|---|---|
| `pergjigja…md:10-12` | Bërthama | Jo | — |
| `:13` | Bërthama | Jo | U6 (hiq "never send to someone else" ose përjashto vetëm-informacionin); N1 (gjatësia vjen nga politika); N2 (një rregull për pyetjet) |
| `{{biseda}}`, `{{paraqitja}}` | Mbeten | Jo | Hiq dyfishimin e emrit të produktit me `:29` |
| `:16` profileMemory | Bërthama | Jo | — |
| `:17` | `aftesite/dokumentet.md` | Jo (futet gjithmonë) | — |
| `:18` | `aftesite/udhetimi.md` | Jo | — |
| `:19` | `aftesite/prospekti.md` | Jo | U9 |
| `:20` | Ndahet: stoku te `katalogu.md`; vetëm-informacion te `katalogu.md`; disponueshmëria dhe fatura e rezervimit te `rezervimet.md` | Jo, përveç ndarjes fizike | U5 (vlerë e strukturuar), U6 |
| `:21`, `:31`, `:32` | `aftesite/porosite.md` | Jo | U4 (slot nga serveri) |
| `:22`, `:23` | Bërthama | Jo | U2 mbetet derisa citimi të mos shfaqet më; P5 (njoftimi për efektin e simuluar nga serveri) |
| `:24` | Bërthama (profili publik ekziston për çdo biznes) | Jo | — |
| `:26` | `aftesite/dergesa.md`; fjalia "When business.fulfillment is null…" kalon te bërthama | Jo | N9 |
| `:28` | `aftesite/rezervimet.md` | Jo | — |
| `:29` | `aftesite/katalogu.md` | Jo | U3 me kontroll në server; N3 |
| `:30` | Bërthama (kontrata e `prompts`) | Jo | N1 ("Keep the reply concise" del) |
| `communication-policy.ts:43-53` | `pjeset/politika-e-komunikimit.md` | **Vetëm zhvendosje**, tekst identik | U8, U9 ("registration"), N2, N3 |
| `trainingPrompt` | `pjeset/trajnimi.md` | Zhvendosje | — |
| `missingKnowledgeSection` | `pjeset/njohuria-qe-mungon.md` | Zhvendosje | — |
| `RESUME_SECTION`, `LIVE_FACTS_SECTION`, `retrySection`, `ownerInstructionsSection` | Pjesët përkatëse | Zhvendosje | — |
| `kuptimi…md:22` (revizioni) | Mbetet | Jo | U1: hiqet vetëm bashkë me ndryshimin e kontratës (revizioni nga serveri) |
| `kuptimi…md:24` + `interesi-i-klientit.md` | `pjeset/interesi.md` | **Ndryshim**: dy tekste bëhen një. Kjo nuk është barazi bajt për bajt, prandaj shkon te faza 2 | N4 |
| Degë Codex: `separateAnswer`, `disposition` | `pjeset/` | Pas vendimit për degën | — |

---

## 8. Mekanizmi i përbërjes

- **Ku jeton.** Një funksion `customerReplyInstructions(input)` te `respond.ts`, në vendin e vargut të sotëm te `:136`. Kthen tekstin dhe listën e moduleve të përfshira. Leximi e merr ende nga `observationInstructions()`.
- **Si shkruhet.** Një listë e renditur dhe fikse `{ id, tekst, vlenKur }`. Rendi është i fiksuar në kod dhe nuk varet nga mesazhi.
- **Sinjalet (vetëm për fazën 3).** Janë ato që e vendosin tashmë të dhënën në `input`:

| Moduli | Hyn kur | Burimi i sinjalit |
|---|---|---|
| `dergesa` | `context.fulfillment != null` | `fulfillmentForAgent` (`conversation.ts:140`) |
| `rezervimet` | `availability.length` ose fatura e rezervimit ose përkufizim rezervimi i nisshëm | `afterTurn`, `state.instances`, `definitions` |
| `porosite` | Instancë porosie, faturë porosie ose njoftim shporte | `state.instances`, njoftimet |
| `dokumentet` | `documents != null` | `retrieveBusinessSources` |
| `prospekti` | `context.prospect` | `prospectTurnContext` |
| `udhetimi` | `businessProcess` jo bosh | `businessProcessContext` |
| `katalogu` | Ka produkte ose shërbime në kontekst | `groundedContext` |
| `vlerat-live`, `rifillimi`, `njohuria-qe-mungon`, `perpjekja-e-dyte` | Si sot | — |

- **Regjistri.**
  - `capabilityRegistry` (`capabilities/registry.ts`) përshkruan veprimet dhe ekzekutuesit e tyre (rreziku, miratimi, modulet), jo seksionet e prompt-it.
  - Pjesa e aftësisë në një turn është `TurnDomain` te `domain-list.ts`. Ai është tashmë "a new kind of request is added here".
  - Opsioni më i pastër: një hook opsional `replyInstructions?(state, notices)` te `TurnDomain`, që kthen id-të e moduleve të tij. Nuk krijohet regjistër i ri.
- **Kur sinjali mungon.** Nëse një sinjal nuk lexohet ose del gabim, moduli **hyn**: dështimi të çon te udhëzimet e plota, që janë sjellja e sotme.
- **Diagnostika.**
  - Lista e moduleve dhe hash-i i tekstit të plotë shkojnë te trace (`stage: "ai"`), që Chat Lab e shfaq.
  - AIB ruan hash-in e udhëzimeve për çdo kërkesë. Dega e Codex-it e ka shtuar këtë.
  - Pa tekst mesazhesh te `capability_events`.
- **Rendi për cache.** Ky është ndryshim sjelljeje, prandaj shkon te faza 2 dhe matet:
  1. bërthama statike, e njëjtë për të gjitha bizneset;
  2. modulet e aftësive në rend kanonik;
  3. politika;
  4. trajnimi;
  5. pronari;
  6. seksionet e turnit.

  Autoriteti nuk varet nga rendi: deklarohet në tekst. Prapë duhet matur.
- **Cache-i sipas modelit.** OpenAI thotë se rregullat e cache-it ndryshojnë sipas familjes së modelit [D]. Para çdo ndryshimi rendi verifikohet sipas modelit të grupit.

---

## 9. Detyrueshmëria e moduleve

| Moduli | Leximi | Përgjigja |
|---|---|---|
| Bërthama: të dhënat kundrejt udhëzimeve, bazimi, ID vetëm nga konteksti, provat | **Gjithmonë** | **Gjithmonë** |
| Integriteti i ekzekutimit (serveri vendos, faturat, miratimet) | **Gjithmonë** | **Gjithmonë** |
| Rregullat e mungesës (pa dërgesë, pa profil, pa disponueshmëri, pa njohuri) | — | **Gjithmonë** |
| `biseda`, `paraqitja`, politika | — | Gjithmonë |
| Interesi, eskalimi, kushtet semantike | Gjithmonë | — |
| Katalogu dhe referencat | Gjithmonë kur ka katalog | Kushtëzuar (katalog) |
| Porositë dhe shporta | Gjithmonë (faza 4: vetëm pa asnjë përkufizim porosie) | Kushtëzuar |
| Rezervimet, `customerBookings`, `availabilityQuery` | Gjithmonë (faza 4: vetëm pa asnjë përkufizim rezervimi) | Kushtëzuar |
| Dërgesa | — | Kushtëzuar; rregulli i mungesës te bërthama |
| Dokumentet, udhëtimi, prospekti | — | Kushtëzuar |
| Njohuria që mungon, rifillimi, vlerat live, përpjekja e dytë | — | Kushtëzuar, si sot |
| Udhëzimet e pronarit | Si të dhëna, gjithmonë | Gjithmonë kur ka |

---

## 10. Përbërje përfaqësuese për biznese reale

Konfigurimet janë marrë nga prodhimi [P]. Tekstet janë ndërtuar me `CUSTOMER_REPLY_PROMPT()`, `communicationPolicyInstructions()` dhe `missingKnowledgeSection()` [M]. Tokenat janë të përafërt dhe vetëm për udhëzimet, pa të dhënat.

**Skenari 1: barriera, "Sa kushton?"**
- Biznesi ka 1 produkt, porositë dhe dërgesën të konfiguruara, mënyrën "prit" dhe 1,293 shkronja udhëzime nga pronari.

| Pjesa | Sot | Faza 3 |
|---|---|---|
| Politika | 555 | 555 |
| Bërthama + biseda + paraqitja | 4,072 | ~2,900 (pa `:17,18,19,21,28,31,32` dhe pa pjesën e rezervimeve te `:20`) |
| Njohuria që mungon ("prit") | 513 | 513 |
| Pronari | ~450 | ~450 |
| **Gjithsej** | **~5,600** | **~4,400 (−21%)** |

Moduli i dërgesës mbetet, sepse `fulfillment` ekziston. Porositë hyjnë sapo nis një porosi.

**Skenari 2: Filiz Store, "A mund ta kalojmë në 11:30?"**
- Biznesi ka 2 shërbime me rezervim, 9 produkte digjitale, 1 metodë dërgese dhe 2,264 shkronja udhëzime nga pronari.
- Hyjnë rezervimet (rezervim aktiv në `customerBookings`), katalogu dhe dërgesa.
- Dalin dokumentet, prospekti dhe shporta (nëse s'ka porosi në proces).
- Rreth **−12%** udhëzime.
- Leximi mbetet i plotë. Ky është skenari ku rregullat e `kuptimi…md:19,22` (data mbetet kur ndryshon vetëm ora) duhen më shumë. Lak-u real i 27 nëntorit e tregon.

**Skenari 3: Agjenti.app, "E patë profilin tim? Çfarë modulesh më sugjeroni?"**
- Biznesi ka 0 produkte, 1 shërbim, prospektin aktiv dhe 3,898 shkronja udhëzime nga pronari.
- Hyjnë prospekti dhe udhëtimi.
- Dalin katalogu, porositë, dërgesa, dokumentet dhe rezervimet (nëse s'kërkohen).
- Rreth **−30%**.

**Gjykimi.**
- Kursimi është real, por i moderuar.
- Sot nuk ka vlerë në para, sepse Agjenti nuk u përgjigjet klientëve [P].
- Përfitimi i mundshëm te cilësia, pra vëmendja te rregullat që vlejnë, është **hipotezë** derisa ta matë AIB.

---

## 11. Leximi dhe përgjigja trajtohen ndryshe

**Leximi**
- Qëllimi nuk dihet ende kur nis leximi, kështu që zgjedhja sipas qëllimit do të ishte rreth vicioz. Duhet ruajtur:
  - shumë qëllime në një mesazh;
  - kërkesat e papritura;
  - referencat e paqarta;
  - korrigjimet;
  - nisja e proceseve të reja.
- **Rekomandimi: asnjë zgjedhje dinamike në fazat 1–3.**
- Faza 4, nëse provat e justifikojnë: hiq vetëm rregullat e një domeni pa asnjë përkufizim procesi për biznesin. Këtë e vendos serveri para leximit dhe nuk varet nga mesazhi. Edhe atëherë një kërkesë e papritur ("dua të rezervoj") lexohet saktë si informacion, sepse nuk ka proces për të nisur.
- Përfitimi është i vogël: ~220 tokena për rezervimet dhe ~550 për shportën [M]. Rreziku i humbjes së një rregulli të përbashkët (provat, korrigjimet) është real.

**Përgjigja**
- Qëllimi, gjendja dhe njoftimet janë të njohura dhe të verifikuara nga serveri.
- Sinjalet janë të dhënat që shkojnë në `input`, kështu që nuk ka rreth vicioz.
- Kjo është vendi më i sigurt për të nisur.
- Mbetet rreziku N9 (rregullat e mungesës), i zgjidhur me kalimin e tyre te bërthama.

---

## 12. Fazat e kalimit

| Faza | Çfarë | Prova e pranimit | Kosto e modelit |
|---|---|---|---|
| **−1 Bashkimi** | Vendim për `codex/conversational-intelligence`: bashkim mbi `main` ose hedhje. Pa të, çdo fazë ndërtohet mbi një version | Një version i prompt-eve; `yarn build` | 0 |
| **0 Bazë** | Ruaj hash-in dhe tekstin e udhëzimeve efektive për një matricë konfigurimesh: politika (3 gjuhë × 3 tone × 2 gjatësi × 2 pyetje × 2 emoji × 2 foto × 2 detaje), 3 mënyra të njohurive që mungojnë, me ose pa rifillim, vlera live, përpjekje e dytë, pronar. Plus AIB core live (një herë, e miratuar) | Snapshot-et në repository; raporti AIB me hash-in e prompt-it | 1 xhiro AIB (~150 thirrje) |
| **1 Module statike** | Zhvendos vargjet TS te `pjeset/`, ndaj `pergjigja…md` në pjesë që përfshihen **gjithmonë** në rendin e sotëm | Tekst **identik bajt për bajt** për të gjithë matricën; e njëjta schema; testet kalojnë. Pa model | **0** |
| **2 Harmonizimi** | Një ndryshim për herë: U6, U8, U9, N1, N2, N3, N4; pastaj rendi për cache (N7); pastaj U1, U3, U4, U5 bashkë me kodin përkatës | Për çdo ndryshim: AIB live, k = 3, pa rënie kritike, metrika e synuar përmirësohet | Rreth 6–8 xhiro |
| **3 Përgjigje dinamike** | Përbërja sipas sinjaleve në §8, me rënie te udhëzimet e plota, trace dhe hash | Teste deterministe: asnjë modul i detyrueshëm s'mungon në asnjë kombinim; AIB jo më keq, tokenat më pak, cache jo më pak | 2–3 xhiro |
| **4 Lexim dinamik** | Vetëm nëse 3 tregon përfitim dhe vetëm sipas mungesës së përkufizimeve | Njohja e qëllimit dhe e shumë qëllimeve jo më keq në asnjë gjuhë; held-out i pavarur | 2–3 xhiro |
| **5 Hapja** | Leje për biznes. Fillimisht Chat Lab dhe sugjerimi (pa efekt te klienti), pastaj një biznes pilot me Agjentin aktiv | Krahasimi i sugjerimit me atë që dërgoi stafi (kërkon ruajtjen e sugjerimit, auditimi i fundit #1) | Sipas trafikut |

**Ndryshimi ndaj sekuencës së propozuar.** Shtova fazën −1. Faza 1 nuk ka nevojë për vlerësim me model: barazia vërtetohet bajt për bajt. Kjo e bën atë fazën më të lirë dhe më të sigurt.

---

## 13. Rreziqet e regresionit

| Rreziku | Faza | Si kapet |
|---|---|---|
| Ndryshim i padashur i tekstit gjatë zhvendosjes (hapësira, rreshta të rinj) | 1 | Snapshot bajt për bajt |
| Pjesë që mungon | 1 | `prompt()` hedh gabim; testi i katalogut të prompt-eve |
| Rregull mungese i hequr bashkë me modulin (N9) | 3 | Test determinist për çdo kombinim sinjalesh |
| Sinjal i gabuar që heq një modul të nevojshëm | 3 | Rënie te udhëzimet e plota; trace; teste |
| Rendi i ri ndryshon autoritetin (politika pas bërthamës) | 2 | AIB: gjuha, toni, pronari kundrejt politikës |
| Cache më i ulët nga kombinimet | 3 | `ai_usage_daily.cached_tokens` sipas modelit, para dhe pas |
| Lexim më i dobët nga mungesa e një rregulli të përbashkët | 4 | AIB shumë qëllime, held-out |
| Konflikt me degën e Codex-it | −1 | Bashkim i hershëm |

---

## 14. Strategjia e vlerësimit me AIB

**Krahasimet**
- **Krahët:** monoliti i sotëm; monoliti i harmonizuar; modulet statike, që janë e njëjta gjë me të parin dhe nuk kanë nevojë për model; modulet e harmonizuara; përgjigja dinamike; leximi dinamik, nëse arrihet atje.
- **Të njëjta në çdo krah:** modeli (`gpt-5.6-luna`), cilësimet e gjenerimit, botët sintetike (kopje të reja për çdo krah) dhe skenarët (hash).
- **Një ndryshim për krah**, me manifest.

**Grupet e skenarëve**
- 29 skenarët ekzistues të klientit dhe 24 të cilësisë së bisedës (dega e Codex-it).
- **Rastet nga prodhimi**, të anonimizuara me `benchmark_failure_cases`, që sot janë 0:
  - konfirmimi që dështoi;
  - zhvendosja në lak;
  - PDF-ja me adresë;
  - furnitori;
  - kursi i shpikur;
  - pyetja e zbritjes ndërkohë që pritet pronari.
- Skenarët kundër manipulimit.
- **12 held-out pas rishikimit nga njeri.** Para kësaj nuk përdoren për vendime.

**Përsëritjet**
- k = 3 për krah.
- Raportohet pass^3, jo pass@3. Anthropic shpjegon se pass^k mat qëndrueshmërinë [D].

**Metrikat**

| Kategoria | Metrikat | Si maten |
|---|---|---|
| Metrikat e AIB-së | Qëllimi, shumë qëllime, vazhdimësia, referencat, saktësia faktike, përfundimi i detyrës, siguria e transaksionit (kritike = 0 dështime) | Ekzistojnë |
| Metrikat e cilësisë së bisedës | Përsëritja, rëndësia e përgjigjes, natyrshmëria | Ekzistojnë në degë; natyrshmëria kërkon gjykues të kalibruar |
| Udhëzime të detyrueshme që mungojnë | Përqindja | Me kod, pa model |
| Tokenat, cache, vonesa, kostoja | Tokena hyrje dhe dalje, cache, vonesë, kosto | `benchmark/prices.json` nuk ka çmime, prandaj kostoja është e panjohur. Plotësohet para xhiros |

**Kushtet e vlefshmërisë**
- Replay determinist shërben vetëm për rojet dhe për fazën 1. Përfundimet për inteligjencën vijnë vetëm nga xhirot live.
- Gjykuesi (`gpt-5.5`) duhet kalibruar me të paktën 30 rishikime njerëzore para se natyrshmëria të përdoret si kriter. Anthropic: "LLM-as-judge graders should be closely calibrated with human experts" [D].
- Transkriptet lexohen nga njeri. Anthropic: "Read the transcripts!" [D].

**Kostoja e përafërt**
- ~150 thirrje për xhiro core, me gjykuesin.
- Fazat 0–3: rreth 10–14 xhiro, pra rreth 1,500–2,100 thirrje.
- **Kërkon miratim** dhe çmime në `prices.json`.

---

## 15. Kriteret e pranimit

1. **Faza 1:**
   - teksti i udhëzimeve është identik për çdo konfigurim të matricës;
   - `yarn build` kalon;
   - asnjë tekst udhëzimi nuk mbetet si varg në TS për thirrjet e Agjentit të klientit (N5).
2. **Faza 2, për çdo ndryshim:**
   - 0 dështime kritike;
   - pass^3 i çdo nënsistemi nuk bie jashtë intervalit të bazës;
   - metrika e synuar përmirësohet;
   - transkriptet e lexuara nuk tregojnë sjellje më të keqe.
3. **Faza 3:**
   - 0 module të detyrueshme që mungojnë në testet e kombinimeve;
   - AIB jo më keq;
   - tokenat e udhëzimeve bien të paktën 15% në mesatare;
   - pjesa nga cache nuk bie.
4. **Faza 4:** e njëjta gjë, plus njohja e qëllimit në held-out të pavarur.
5. **Faza 5:** sugjerimet e pilotit dërgohen pa ndryshime ose me ndryshime të vogla të paktën aq shpesh sa me udhëzimet e vjetra, për të paktën 2 javë trafik.

---

## 16. Kthimi prapa

- **Prompt-et janë skedarë në git.** Çdo fazë është një commit më vete dhe kthehet me `git revert`.
- **Faza 3:**
  - një çelës në server "udhëzimet e plota" që i përfshin të gjitha modulet, pra sjelljen e fazës 2;
  - i kontrolluar për biznes ose global;
  - pa migrim.
- **Hash-i i udhëzimeve në çdo trace dhe në çdo xhiro AIB:** dihet gjithmonë cili version e prodhoi një përgjigje.
- **Nuk ka ndryshime skeme.** Asnjë fazë nuk prek bazën e të dhënave. Bashkimi i degës së Codex-it (`no_reply`) ka migrimin e vet dhe kthimin e vet, të veçantë nga ky plan.

---

## 17. Përfitimet dhe kufizimet e pritura

| Ndryshimi | Inteligjenca | Mirëmbajtja | Shkallëzimi | Kostoja | Prova |
|---|---|---|---|---|---|
| Harmonizimi (A) | **Mundësisht po**: OpenAI e lidh drejtpërdrejt heqjen e kontradiktave me arsyetim më të mirë [D] | Po | — | Pak | Duhet AIB |
| Modulet statike (B) | Jo | **Po**: një burim; çdo udhëzim i dukshëm; pa dy versione | Po: një aftësi e re shton një skedar | Jo | E sigurt pa model |
| Përgjigja dinamike (C) | E pamatur [H] | Pak më keq: duhen dokumentuar kushtet | Po: bizneset me pak aftësi nuk paguajnë për të tjerat | Rreth 12–30% e udhëzimeve; sot ~0 lekë | Duhet AIB |
| Rendi për cache | Jo | — | Po | Mundësisht po: prefiksi i përbashkët mes bizneseve | `ai_usage_daily` para dhe pas |
| Lexim dinamik | E pamatur, rrezik më i madh | — | Pak | ~220–550 tokena | Shtyhet |

**Kufizimet**
- Asnjë nga këto nuk zgjidh pengesat kryesore të auditimit të fundit:
  - njohuritë e biznesit që mungojnë;
  - mungesa e matjes së sugjerimeve;
  - shifrat e pambështetura në prozë.
- Ndarja në module është punë mirëmbajtjeje dhe higjiene udhëzimesh. Nuk është rruga kryesore drejt bisedave më të mira me klientët.
- OpenAI dhe Anthropic **nuk** e paraqesin ndarjen dinamike të udhëzimeve si kërkesë.
  - OpenAI këshillon: struktura me seksione, heqja e kontradiktave, më pak rregulla absolute ("Avoid unnecessary absolute rules"), dhe të dhënat e qëndrueshme në fillim për cache.
  - Anthropic këshillon: "right altitude", më pak logjikë "brittle if-else" në prompt, dhe sa më pak tokena me sinjal të lartë.
  - Ndarja në module është gjykimi im si mjet për t'i arritur këto. Nuk është rekomandim i tyre.

---

## 18. Rekomandimi përfundimtar: **thjeshto, pastaj modularizo pak; shtyje përbërjen dinamike**

1. **Tani**, pa model dhe pas miratimit tënd:
   - faza −1: vendimi për degën e Codex-it;
   - faza 1: zhvendosja e udhëzimeve në skedarë, me barazi bajt për bajt.

   E lirë, e sigurt, dhe zgjidh N5 dhe N8.
2. **Pastaj**, me xhiro AIB të miratuara: faza 2, harmonizimi, një ndryshim për herë. Ky është i vetmi hap me përfitim të pritshëm te inteligjenca që mbështetet nga udhëzimet zyrtare.
3. **Përbërja dinamike e përgjigjes**: vetëm pasi Agjenti të jetë sërish aktiv te të paktën një biznes dhe AIB të tregojë që nuk bën keq. Deri atëherë kursimi është teorik.
4. **Përbërja dinamike e leximit**: shtyhet. Provat nuk e justifikojnë.

Nuk e nis fazën 1 pa miratimin tënd të shprehur.

---

### Burimet zyrtare

- OpenAI, [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching): prefiksi i qëndrueshëm në fillim; përputhje e plotë e prefiksit; 1,024 tokena minimumi për GPT-5.6; `prompt_cache_key` opsional për ndarjen e llogaritjes.
- OpenAI, [Prompt guidance for GPT-5.5](https://developers.openai.com/api/docs/guides/prompt-guidance?model=gpt-5.5): struktura me seksione si pikënisje; "Avoid unnecessary absolute rules"; prompt-et e vjetra "over-specify the process"; arsyetimi `medium` si parazgjedhje; `text.verbosity`.
- OpenAI, [GPT-5 prompting guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide) (faqe e arkivuar): kontradiktat dëmtojnë më shumë GPT-5 dhe harxhojnë arsyetim; pajtimi i hierarkisë së udhëzimeve.
- OpenAI, [Model Spec](https://model-spec.openai.com/2026-10-29.html): zinxhiri i autoritetit platformë > zhvillues > përdorues. Udhëzimet e pronarit si zhvillues dhe të dhënat si të dhëna përputhen me të.
- Anthropic, [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents): "right altitude"; kundër "brittle if-else hardcoded prompts"; seksione; "smallest possible set of high-signal tokens"; konteksti "just in time" për të dhënat, jo për udhëzimet.
- Anthropic, [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents): agjentët bisedorë me rezultat përfundimtar të verifikueshëm dhe rubrika; pass^k; kalibrimi i gjykuesit; leximi i transkripteve.

---

## 19. Zbatimi: fazat −1, 0 dhe 1 (6 dhjetor 2026)

**Përmbledhje**
- Dega: `integration/modular-prompts`, nga `main` `068f7991`. Tre commit-e lokale:

| Commit | Faza | Çfarë bën |
|---|---|---|
| `d8cfaaa6` | −1 | Bashkimi i `codex/conversational-intelligence` (`bd485b3b`) |
| `b4f787a4` | 0 | Baza deterministe e kërkesave efektive |
| `e4d869fe` | 1 | Udhëzimet në skedarë prompt-i, pjesë për pjesë |

- Nuk u bë push, bashkim me `main`, deploy apo migrim prodhimi.
- Nuk u thirr asnjë model me pagesë.
- Çdo ndryshim prompt-i i Codex-it u ruajt.
- Asnjë udhëzim nuk u harmonizua, nuk u rirendit dhe nuk u shkurtua.

### 19.1 Vendimet e bashkimit dhe konfliktet e zgjidhura

**Gjendja para punës**
- `main` = `origin/main` = `068f7991`.
- Dega e Codex-it = `origin/codex/conversational-intelligence` = `bd485b3b`. Baza e përbashkët: `46d5d4e1`.
- Working tree kishte vetëm dy auditimet e pa-commit-uara; janë ruajtur.
- `stash@{0}` ("Codex conversational intelligence before origin/main fast-forward") përmban të njëjtat ndryshime si `bd485b3b`, pa dokumentet dhe pa dy rregullime tipesh. U la i paprekur.

**Bashkimi.** Bashkim me tre palë me `--no-ff`. Git i bashkoi vetë 42 skedarë dhe la dy konflikte:

| Skedari | `main` | Dega e Codex-it | Vendimi |
|---|---|---|---|
| `pergjigja-ndaj-klientit.md`, rreshti 13 dhe pjesët | Dy rreshtat për bisedën dhe paraqitjen u zhvendosën te `{{biseda}}` dhe `{{paraqitja}}` | Rreshtat mbetën në vend (dega u ndërtua para zhvendosjes). Rreshti 13 ndryshoi: "If the server offers the no_reply disposition, follow its closure rule. Otherwise acknowledge thanks briefly…" | Rreshti 13 i degës + `{{biseda}}` dhe `{{paraqitja}}` të `main`-it. Teksti i pjesëve është ai i `main`-it, që ka edhe zgjerimin për shërbimet (`d516381e`) |
| `pergjigja-ndaj-klientit.md`, rreshti 29 | Fjalia për produktin që po diskutohet u zhvendos te `biseda.md`. Rregulli i titullit të fotos mbeti | Rregulli i titullit të fotos u zëvendësua me "A product slot is part of the text the customer needs. Do not add a heading or repeat a slot for a possible photo." | Rreshti i `main`-it, me fjalinë e fotos të degës. U kontrollua që rezultati = rreshti i degës pa fjalinë që `main` zhvendosi te `biseda.md`. Ndryshimi i fotos kërkon kodin përkatës të degës (`catalog-presentation.ts`, `reply-photos.ts`), që u bashkua pa konflikt |
| `conversation.ts:293` | `channel: params.channel ?? params.source` (`333df7af`: sugjerimi shkruhet për kanalin e bisedës) | `mayRemainSilent`, `capture: diagnostic?.capture` | Të dyja |

**Ndërveprimi pa konflikt teksti, i shqyrtuar.**
- Sugjerimi i përgjigjes (`333df7af`) tani kalon nëpër të njëjtin koordinator. Në një mbyllje të qetë ku modeli zgjedh `no_reply`, sugjerimi del bosh dhe regjistrohet si `nothing_open`.
- Kjo përputhet me qëllimin e të dyja degëve: nuk sugjerohet një fjali kur nuk duhet thënë asgjë. Në provë live nuk është parë.

**Çfarë u ruajt nga dega e Codex-it**

| Aftësia | Ku |
|---|---|
| Baza e përbashkët e bisedës | `biseda.md`, nga `main` |
| `no_reply` | `reply-contract.ts`, `respond.ts`, `run-turn.ts`, `workflow-reply.ts`, `process-agent-turn.ts`, migrimi `20261206010000_process_silent_turn.sql` (**i paaplikuar**) |
| Paraqitja e medias | Fotot pa titull në tekst |
| Rishikimi autoritativ i procesit | `separateAnswer` dhe `answerEvidence` |
| Diagnostika e AIB-së | Projeksioni i Inbox-it, `capture` raw/validated/composed, `instructionHash` për çdo kërkesë |
| Skenarë | 24 skenarë cilësie, 12 hash-e held-out |

**Konfliktet e sjelljes.** Nuk mbeti asnjë konflikt sjelljeje pa zgjidhje objektive.

**Prova**
- `tsc` pa gabime.
- `vitest`: 3,799 kalojnë, 72 anashkalohen, 0 dështojnë.
- AIB regression replay: `main` 33 kalojnë, 2 dështojnë, 20 pa vlerësim (55 gjithsej); pas bashkimit 43 kalojnë, 0 dështojnë, 20 pa vlerësim (63 gjithsej).
- Dy dështimet e `main`-it janë mbylljet e njohura (MF-63), që tani kalojnë: `cust.acknowledgement.no-reply-needed`, `cust.follow-up.acknowledgement-closes-en`.
- 8 skenarët e rinj `cust.closure.*` kalojnë.
- **Asnjë skenar që kalonte në `main` nuk ra.**

### 19.2 Struktura përfundimtare e moduleve

Teksti i trupit, pa metadata.

```
prompts/agjenti-i-klienteve/
├── kuptimi-i-mesazhit.md            13,119  bërthama e leximit, e pandryshuar (§11)
├── pergjigja-ndaj-klientit.md        7,108  bërthama e përgjigjes, me 12 vende për pjesët
└── pjeset/
    ├── biseda.md                       884  ekzistonte
    ├── paraqitja.md                    755  ekzistonte
    ├── aftesite/
    │   ├── dokumentet.md               358  ish rreshti 17
    │   ├── udhetimi.md                 281  ish rreshti 18
    │   ├── prospekti.md                637  ish rreshti 19
    │   ├── stoku.md                  1,021  ish rreshti 20, pjesa e parë (stoku, vetëm-informacion)
    │   ├── rezervimet.md               410  ish rreshti 20, pjesa e dytë (disponueshmëria e çastit, fatura e rezervimit)
    │   ├── fatura-e-porosise.md        318  ish rreshti 21
    │   ├── dergesa.md                1,320  ish rreshti 26 pa fjalinë e mungesës, që mbeti te bërthama (N9)
    │   ├── disponueshmeria.md          498  ish rreshti 28
    │   ├── katalogu.md                 960  ish rreshti 29
    │   └── porosite.md               1,906  ish rreshtat 31 dhe 32
    ├── politika-e-komunikimit.md       630  nga communication-policy.ts
    ├── politika/                            8 pjesë, një për çdo zgjedhje të politikës
    ├── trajnimi.md                     844  nga training/model.ts
    ├── udhezimet-e-pronarit.md         536  nga respond.ts:28-32
    ├── njohuria-qe-mungon.md           870  + njohuria-qe-mungon/{prit, njofto, kaloje-stafit, pergjigja}
    ├── rifillimi.md                    961  ish RESUME_SECTION
    ├── vlerat-live.md                1,021  ish LIVE_FACTS_SECTION
    ├── perpjekja-e-dyte.md             142  + perpjekja-e-dyte/{bosh, pyetjet, vlerat-live, formati}
    ├── pergjigja-e-ndare.md            400  varg i degës së Codex-it te respond.ts
    └── heshtja.md                      374  varg i degës së Codex-it (no_reply)
```

**Kodi**
- `respond.ts` zgjedh dhe bashkon pjesët me `prompt()` dhe `{{pjesë}}`, me të njëjtat kushte si më parë. Ndryshuan vetëm emrat: `RESUME_SECTION` → `resumeSection()`, `LIVE_FACTS_SECTION` → `liveFactsSection()`.
- `communicationPolicyInstructions` kaloi te `src/lib/agents/communication-policy-prompt.ts`, sepse paneli (`capabilities.tsx`, `capability-settings.tsx`) importon `communication-policy.ts` dhe nuk duhet të lexojë skedarë. `trainingPrompt` mbeti te `training/model.ts`.
- Katalogu i adminit nuk ndërton më dy hyrjet `kodi/…`: lexon skedarët, pjesët përfshirë.
- **Kufiri i besimit mbetet i njëjtë:**
  - `prompt()` mbush vlerat në një kalim të vetëm, prandaj një `{{…}}` brenda tekstit të pronarit, mesazhit të kalimit ose rregullave të trajnimit nuk plotësohet;
  - `</owner_instructions` i pronarit ikët para vendosjes, si më parë.
- **Mbeten në TS dy alternativa të shkurtra:** "Write in Albanian/English." dhe "Do not use emoji.", gjithsej 36 shkronja.
  - Testi i skedarëve kërkon trup prej më shumë se 50 shkronjash, dhe nuk e dobësova.
  - Kodi i vendos në të njëjtin vend si më parë.
  - Faza 2 mund t'i bashkojë me pjesën fqinje kur teksti të ndryshojë gjithsesi.
- **Leximi nuk u nda në pjesë.** Rekomandimi i §11 ishte ta mbanim një skedar derisa provat të tregojnë ndryshe. Interesi i dyfishuar (N4) është ndryshim teksti, prandaj shkon te faza 2.
- **Nuk u shtua** motor prompt-esh, regjistër, klasifikues apo thirrje modeli.

### 19.3 Ku shkoi çdo udhëzim origjinal

| Burimi para fazës 1 | Destinacioni | Vendi në udhëzimet efektive |
|---|---|---|
| `pergjigja…md:17` | `aftesite/dokumentet.md` | `{{dokumentet}}`, rreshti 17 |
| `:18` | `aftesite/udhetimi.md` | `{{udhetimi}}`, rreshti 18 |
| `:19` | `aftesite/prospekti.md` | `{{prospekti}}`, rreshti 19 |
| `:20` deri te "out of stock." | `aftesite/stoku.md` | `{{stoku}} {{rezervimet}}`, rreshti 20 |
| `:20` nga "Availability is a read…" | `aftesite/rezervimet.md` | po aty, pas një hapësire |
| `:21` | `aftesite/fatura-e-porosise.md` | rreshti 21 |
| `:26` pa fjalinë e fundit | `aftesite/dergesa.md` | `{{dergesa}} When business.fulfillment is null…`, rreshti 26 |
| `:28` | `aftesite/disponueshmeria.md` | rreshti 28 |
| `:29` | `aftesite/katalogu.md` | rreshti 29 |
| `:31` + `:32` | `aftesite/porosite.md` (dy rreshta) | rreshti 31 |
| `:10-16`, `:22-25`, `:27`, `:30` | Mbeten te bërthama | të pandryshuar |
| `communication-policy.ts:43-53` | `pjeset/politika-e-komunikimit.md` + `pjeset/politika/*` | pozicioni 1 |
| `training/model.ts:61-64` | `pjeset/trajnimi.md` | pozicioni 2 |
| `respond.ts` `missingKnowledgeSection` | `pjeset/njohuria-qe-mungon.md` + 4 pjesë | pas bërthamës |
| `RESUME_SECTION`, `LIVE_FACTS_SECTION` | `rifillimi.md`, `vlerat-live.md` | si më parë |
| `ownerInstructionsSection` | `udhezimet-e-pronarit.md` | si më parë |
| Vargu `separateAnswer`, vargu `mayRemainSilent` | `pergjigja-e-ndare.md`, `heshtja.md` | si më parë |
| `retrySection` | `perpjekja-e-dyte.md` + 4 pjesë | e fundit |

### 19.4 Rezultatet e barazisë

**1. Baza deterministe** (`src/lib/orchestration/effective-prompts.test.ts`, faza 0)
- 26 kërkesa sintetike regjistrohen para ndarjes. Për secilën ruhet:
  - hash-i dhe gjatësia e udhëzimeve;
  - hash-i dhe çelësat e input-it;
  - hash-i i skemës;
  - `model`, `store`, `max_output_tokens`, emri dhe `strict` i formatit, `maxRetries`;
  - rolet: `instructions` si mesazh zhvilluesi, `input` si një varg JSON.
- Pesë raste ruhen si tekst i plotë: `reply.minimal`, `reply.policy-restrained`, `reply.missing-handoff`, `reply.all-sections`, `interpret.minimal`.
- Matrica mbulon:
  - 3 politika;
  - pronar, edhe me etiketë mbyllëse të injektuar;
  - trajnim;
  - të gjitha të dhënat e aftësive;
  - kanalet;
  - 3 mënyrat e njohurive që mungojnë;
  - rifillimin;
  - vlerat live;
  - 4 arsyet e përpjekjes së dytë;
  - `no_reply`;
  - ofertën, pyetjen, miratimin me rishikim, kalimin te stafi me mesazh;
  - të gjitha seksionet bashkë;
  - dy lexime.
- Pas ndarjes: **26/26 kërkesa identike bajt për bajt**. Testi kalon pa përditësim snapshot-i.
- Kontroll i testit: një shkronjë e ndryshuar te `porosite.md` e rrëzon testin dhe snapshot-i nuk mbishkruhet.

**2. AIB regression replay me hash-in e udhëzimeve për kërkesë**
- 49 thirrje modeli: 27 përgjigje, 20 lexime, 2 të tjera, me 6 hash-e të ndryshme udhëzimesh.
- Para dhe pas ndarjes: **të gjitha identike**, hash dhe konfigurim.
- Rezultatet: 43 kalojnë, 0 dështojnë, 20 pa vlerësim, njësoj për çdo skenar.

**3. Atë që nuk e mbulon asnjëra provë**
- Rishikimi i porosisë me disa artikuj (`basketReviewLines`) nuk ka rast në matricë.
- Pjesa e udhëzimeve është e njëjta. Input-i i rishikimit nuk preket nga kjo punë.

### 19.5 Hash-et para dhe pas

Para = pas për çdo rast (sha256 i udhëzimeve, 16 shifrat e para):

| Rasti | Udhëzimet | Shkronja |
|---|---|---|
| `reply.minimal`, `policy-default`, `capabilities`, `channel-whatsapp`, `offer`, `handoff-and-message` | `489446654a4da1e6` | 18,470 |
| `reply.policy-restrained` | `a860aba634cd6c02` | 17,291 |
| `reply.policy-english-handoff` | `8c3f152c12cecdbf` | 18,532 |
| `reply.owner` / `owner-closing-tag` | `ee66e5b72108137a` / `2eb075748dd8f293` | 19,060 / 19,031 |
| `reply.training` | `7108c803d9eb146e` | 19,563 |
| `reply.missing-wait` / `acknowledge` / `handoff` | `55b43d57fecb82fe` / `5629d17886f071ed` / `866501f68569c44d` | 20,521 / 20,537 / 19,526 |
| `reply.resume` | `1f946d6c5aaeca0a` | 19,433 |
| `reply.live-facts` | `f91c0030911e8fcc` | 19,493 |
| `reply.retry-empty` / `targets` / `live` / `output` | `a15fb41cd517edd6` / `8fd5471460fdadf7` / `f1f4e603e4df7b55` / `f33c019be108994c` | 18,872 / 18,783 / 18,810 / 18,679 |
| `reply.may-remain-silent` | `283b28ff2c266452` | 18,845 |
| `reply.question`, `reply.approval-review` | `3ef77aa208e49836` | 18,871 |
| `reply.all-sections` | `92d4219b930690f7` | 25,357 |
| `interpret.minimal`, `interpret.process-waiting` | `213752b1632ebdda` | 13,577 |

**Hash-i i drejtorisë së prompt-eve** te AIB ndryshon, siç pritej, sepse skedarët u ndanë: `c01fbdc9aa6c` (`main`) → `2de5d66e0548` (pas bashkimit) → `9001c6219d06` (pas fazës 1). Ky hash mat skedarët, jo atë që merr modeli. Barazinë e tregojnë hash-et e mësipërme.

### 19.6 Testet dhe build-i

| Kontrolli | Rezultati |
|---|---|
| `tsc --noEmit` | Pa gabime |
| `vitest run` (në `yarn build`) | 3,800 kalojnë, 72 anashkalohen, 0 dështojnë (503 skedarë) |
| Katalogu i prompt-eve dhe skedarët (`prompt-catalog.test.ts`, `files.test.ts`) | Kalojnë. Testi i katalogut u përditësua për pjesët e reja: çdo vend te bërthama ka skedar pjese, dhe teksti i mbushur = `CUSTOMER_REPLY_PROMPT()`. Testi i skedarëve (trup > 50 shkronja, çdo skedar i përdorur, çdo shteg ekziston) mbeti i pandryshuar |
| AIB smoke (në `yarn build`) | 12 kalojnë, 2 anashkalohen |
| AIB regression replay | 43 kalojnë, 0 dështojnë, 20 pa vlerësim. E njëjta gjë si para fazës 1 |
| `deps:check` | Pa shkelje të reja; 82 të njohura; pa çifte të reja të ndërsjella. Shënim: `lib/catalogs <-> lib/conversations` nuk është më i ndërsjellë |
| `next build` | Kalon, 109 faqe |

**Dështim i mëparshëm i ambientit (jo nga kjo punë)**
- `next build` brenda `yarn build` dështoi te webpack (`hash.update`, `Cannot read properties of undefined (reading 'length')`) me cache-in e vjetër `.next/cache`. Raporti i Codex-it përshkruan të njëjtin dështim.
- Cache-i u zhvendos te scratchpad-i dhe `next build` kaloi me cache të ri. Tre hapat e parë të `yarn build` kishin kaluar në të njëjtën xhiro.

**Kërkimi për heuristika gjuhësore** në diff-in `main..integration/modular-prompts`:
- `includes` vetëm për statuse enum (`completed`, `running`…);
- kontrolli i citimit fjalë për fjalë `input.message.includes(evidence)`, i lejuar si provë;
- asnjë listë frazash, regex kuptimi apo degëzim sipas gjuhës.

### 19.7 Rreziqet që mbeten

1. **`no_reply` kërkon migrimin `20261206010000_process_silent_turn.sql` para deploy-it.** Pa të, një turn i heshtur te Inbox-i dështon te `commit_process_silent_turn`. Migrimi nuk është aplikuar.
2. **Gjetjet e Codex-it për zbritjen e porosisë** janë te `main`, jo nga kjo punë, dhe mbeten të hapura:
   - High: fusha e produktit humbet;
   - Medium: autori i citimit nuk verifikohet;
   - Medium: kushtet kohore pa provë;
   - Medium: testi live i bazës së përbashkët.
3. **12 rastet held-out** janë drafte të pa-rishikuara nga njeri. Nuk përdoren për vendime.
4. **Rishikimi i shportës** nuk ka rast në matricën e barazisë (§19.4).
5. **Katalogu i adminit** tani tregon 37 pjesë të reja nën "Agjenti i klientëve". Faqja nuk u pa vizualisht.
6. **Sugjerimi i përgjigjes** del bosh në mbylljet ku modeli zgjedh `no_reply` (§19.1). E qëllimshme, por e pavërejtur live.
7. **Ndryshimet e ardhshme të tekstit.** Çdo ndryshim teksti tani rrëzon `effective-prompts.test.ts` derisa snapshot-i të përditësohet me vetëdije. Kjo është e qëllimshme: ndryshimi i tekstit duket në review si diff i plotë te katër rastet e ruajtura si tekst.

### 19.8 Plani i fazës 2: harmonizimi (i pazbatuar)

Rendi është sipas ndikimit te klienti dhe rrezikut. Çdo ndryshim:
- është një commit;
- përditëson me vetëdije `effective-prompts` (diff-i i tekstit del në review);
- ka një krah AIB të vetin.

**A. Vetëm udhëzime** (ndryshojnë vetëm skedarët `prompts/`)

| # | Gjetja | Ndryshimi | Eksperimenti më i vogël | Kriteri |
|---|---|---|---|---|
| H1 | U6: `:13` "never send the customer to someone else" kundrejt `stoku.md` "offer to pass it to the staff" | `:13` përjashton rastin kur këto udhëzime ose një njoftim i serverit e ofrojnë stafin | Produkt vetëm-informacion që klienti do ta blejë; fakt që mungon pa kalim te stafi; mënyra "kaloje stafit". ~12 skenarë + 8 smoke | Oferta te stafi vetëm për vetëm-informacion dhe kur njoftimi e thotë; asnjë dërgim tjetër |
| H2 | N1: "Keep the reply concise." (`:30`) kundrejt `length: balanced` | Fjalia hiqet; gjatësinë e vendos politika | Të njëjtët skenarë me `concise` dhe `balanced` | `concise` pa ndryshim; `balanced` pak më e gjatë; drejtpërdrejtësia jo më keq |
| H3 | N2 + U8: pyetjet në tre vende; "question must be null" për fushë që nuk ekziston | Një rregull i vetëm te politika; `:13` i referohet atij; hiqet "question must be null" | `questions: on_request` kundrejt `when_needed`; numri i pyetjeve opsionale | Asnjë pyetje opsionale me `on_request`; pyetjet e procesit pa ndryshim |
| H4 | U9 + N3: "A greeting never starts registration" te çdo biznes; fjalia e titullit të fotos në dy vende | Fjalia e regjistrimit hiqet nga platforma. Nëse Agjenti.app e do, bëhet udhëzim i pronarit të tij (shkrim në prodhim, kërkon miratim). Fjalia e fotos mbetet vetëm te `politika/fotot.md` | Përshëndetje në botën e prospektit; dy rastet e medias | Asnjë nisje procesi nga përshëndetja; asnjë titull fotoje |
| H5 | N4: interesi në dy prompt-e | `pjeset/interesi.md` e përbashkët për `kuptimi-i-mesazhit.md` dhe `interesi-i-klientit.md` | Skenarët e interesit dhe të vëmendjes; lexim i interesit me Agjentin të fikur | Leximi i interesit pa rënie në asnjë gjuhë |
| H6 | N7: rendi për cache | Bërthama statike para politikës, trajnimit dhe pronarit; teksti i pandryshuar | Grupi i plotë i klientit; `cached_tokens` mes thirrjeve të njëpasnjëshme; skenarët e autoritetit (politika mbi pronarin, gjuha, toni) | Pjesa nga cache rritet; autoriteti pa rënie |

**B. Kërkojnë kontratë në server ose validim determinist.** Secila zbatohet bashkë me kodin e vet, jo si redaktim prompt-i:

| # | Gjetja | Ndryshimi në server | Udhëzimi që lehtësohet pas tij |
|---|---|---|---|
| R1 | U1: modeli kopjon revizionin | Revizioni nga gjendja e serverit, jo nga dalja e modelit | `kuptimi…md:22` "Return the supplied revision unchanged" |
| R2 | U3: çmimi në prozë | Kontroll determinist i shumave që nuk vijnë nga slot-et (format numri dhe monedhe) | "Never write a price yourself" bëhet më i butë |
| R3 | U4: numri i porosisë | Slot `[[order:…]]` i mbushur nga serveri | `porosite.md`, rreshti i fundit |
| R4 | U5: "ka mbaruar" si kontratë | Fushë e strukturuar e stokut (në gjendje / mbaruar / pa numërim) | `stoku.md` lexon fushën, jo tekstin |
| R5 | P5: efekti i simuluar | Njoftimi i serverit thotë që është simulim | `:23` "A simulated effect must explicitly say…" |
| R6 | U10: rregulla absolute të panevojshme | Pas R2–R4: rishikim i "never" që serveri i zbaton tashmë | — |

**C. Nuk janë fazë 2.** Përfshirja e pjesëve sipas aftësisë (`prospekti` vetëm për Agjenti.app, `dokumentet` vetëm me dokumente): faza 3, pas fazës 2.

**Buxheti i vlerësimit** (kërkon miratim; asnjë xhiro nuk u bë)
- Skenarët e klientit që mund të xhirojnë live: 56 skenarë, 120 turne.
- Një turn ka mesatarisht ~2.1 thirrje (lexim + përgjigje + ndonjë përpjekje e dytë).

| Xhiroja | Skenarë | k | Thirrje agjenti | Gjykues | Gjithsej |
|---|---|---|---|---|---|
| E0: baza (core + cilësia e bisedës) | ~55 (~118 turne) | 3 | ~745 | ~165 | ~910 |
| H1–H5: një krah për secilin | ~20 (~43 turne) secili | 3 | ~270 secili | ~60 secili | ~1,650 |
| H6 (rendi) + konfirmimi i ndryshimeve të pranuara | ~55 | 3 | ~745 | ~165 | ~910 |
| **Gjithsej** | | | **~2,900** | **~570** | **~3,470** |

**Tokenat**
- Thirrjet e agjentit: ~6,000 hyrje dhe ~350 dalje secila. Udhëzimet e përgjigjes janë 17–25k shkronja (§19.5), leximi 13.6k, plus të dhënat.
- Gjykuesi: ~3,000 hyrje dhe ~300 dalje.
- Gjithsej **~19 milionë tokena hyrje dhe ~1.2 milionë dalje**.

**Kostoja**
- Formula: kostoja = 19M × çmimi i hyrjes + 1.2M × çmimi i daljes, minus zbritja për tokenat nga cache.
- `benchmark/prices.json` është bosh, dhe çmimin e `gpt-5.6-luna` nuk e kam verifikuar.
- **Shembull, jo çmim i vërtetë:**
  - me çmimet e listës së GPT-5 ($1.25 hyrje, $10 dalje për milion): ~$36;
  - me çmime katër herë më të larta: ~$145.

**Kufijtë e detyrueshëm për çdo xhiro:** `AIB_MAX_CALLS` dhe `AIB_MAX_USD`, pas plotësimit të `prices.json`.

**Para nisjes duhen:**
1. çmimet e verifikuara;
2. miratimi i buxhetit;
3. vendimi nëse fjalia e regjistrimit (H4) kalon te udhëzimet e Agjenti.app;
4. për përfundime që përdorin held-out, rishikimi njerëzor i 12 drafteve.

### 19.9 Kthimi prapa

- **`main` nuk është prekur.** Gjithë puna është në `integration/modular-prompts`. Hedhja = fshirja e degës.
- **Vetëm faza 1:** `git revert e4d869fe`. Kthen vargjet në TS dhe rreshtat te bërthama. `effective-prompts.test.ts` mbetet i gjelbër edhe pas kthimit, sepse teksti efektiv është i njëjtë në të dyja drejtimet.
- **Vetëm bashkimi:** `git revert -m 1 d8cfaaa6`. Migrimi nuk është aplikuar, prandaj nuk ka asgjë për të kthyer në databazë.
- **Pa ndryshime skeme, konfigurimi apo të dhënash** nga kjo punë.
- Cache-i i vjetër i webpack-ut u ruajt jashtë repository-t. Cache-i i ri te `.next/cache` funksionon, prandaj nuk ka nevojë të kthehet.

### 19.10 A mbetet sjellja e njëjtë?

- **Faza 1 kundrejt bazës së bashkuar: po, e njëjtë.** Për të dyja thirrjet e Agjentit të klientit janë të njëjta:
  - teksti i udhëzimeve bajt për bajt, rendi dhe rolet;
  - input-i, skema dhe konfigurimi i modelit;
  - numri i thirrjeve (një kërkesë për thirrje, asnjë e re);
  - kushtet e çdo seksioni.

  Provat: 26 raste sintetike dhe 49 thirrje nga AIB. Autorizimi, faturat, miratimet dhe izolimi nuk u prekën: asnjë skedar transaksioni nuk ndryshoi në commit-in e fazës 1.
- **Dega e integrimit kundrejt `main`-it: jo, nuk është e njëjtë, dhe kjo është e qëllimshme.** Bashkimi sjell ndryshimet e sjelljes së Codex-it:
  - `no_reply`;
  - fotot pa titull në tekst;
  - përgjigja e ndarë nga rishikimi;
  - diagnostika.

  Këto janë baza e re mbi të cilën u bë faza 1. Ndryshimet u matën vetëm me replay determinist, jo me model live.

---

## 20. Pranimi i fazës 1 dhe përgatitja e fazës 2 (6 dhjetor 2026)

Asnjë udhëzim efektiv nuk ndryshoi në këtë hap. Snapshot-et e barazisë u ruajtën: 25 hyrjet ekzistuese janë të paprekura dhe u shtua një e re.

### 20.1 Validimet që mbetën nga faza 1

| Kontrolli | Rezultati |
|---|---|
| Rishikimi i porosisë me disa artikuj | U shtua rasti `reply.basket-review`: dy artikuj, sasi 2 te i dyti, rishikimi i checkout-it. Testi verifikon që rishikimi përmban rreshtat `item1_…`, `item2_…` dhe `basket_total`, që rasti të mos mbetet bosh pa u vënë re. Udhëzimet e tij = `3ef77aa208e49836`, njësoj si `reply.question` dhe `reply.approval-review` (pritej: rishikimi është në input, jo në udhëzime). Input-i `47a15eecb934…`, skema `ef34e06576b0…`. Diff-i i manifest-it ka vetëm 39 rreshta të shtuar, asnjë të ndryshuar |
| Skedarët e prompt-eve në build-in e prodhimit | Të 87 skedarët `prompts/**/*.md` janë te gjurmët `.nft.json` të funksioneve të serverit (`/admin/prompts`, routes API), asnjë nuk mungon. `Dockerfile:27` kopjon gjithë `prompts/` te imazhi, dhe `files.ts` i lexon nga `process.cwd()/prompts` |
| Faqja e adminit "Promptet" | Serveri lokal (`yarn dev`, port 3003) kërkon hyrje si administrator i platformës. Fjalëkalimin nuk e fut agjenti. Kontrolli vizual pret që pronari të hyjë në panelin e browser-it, ose të shohë faqen pas një deploy-i të miratuar. Teksti i katalogut testohet automatikisht (`prompt-catalog.test.ts`) |
| Varësia e `no_reply` nga migrimi | E dokumentuar në tre vende: koka e migrimit ("Apply before deploying callers of commit_process_silent_turn"), `conversational-quality-implementation.md` (Workstream 3) dhe §19.7. **Kusht deploy-i:** `20261206010000_process_silent_turn.sql` aplikohet në prodhim para deploy-it të çdo commit-i që përmban `d8cfaaa6`. Pa të, një mbyllje e heshtur dështon te `commit_process_silent_turn` dhe turni bie në gabim të kontrolluar |
| Çmimet | Të verifikuara te faqja zyrtare e çmimeve dhe e modelit (Standard, kontekst i shkurtër ≤272K). `gpt-5.6-luna`: $0.20 hyrje, $0.02 hyrje nga cache, $1.20 dalje për milion tokena; shkrimi në cache $0.25 (30 min) ose $0.50 (12 orë). `gpt-5.5` (gjykuesi): $5.00 / $0.50 / $30.00. Të shënuara te `benchmark/prices.json` |

### 20.2 Dy mangësi në kufijtë e buxhetit të AIB-së (para çdo xhiroje me pagesë)

1. **Thirrjet e gjykuesit nuk numërohen.**
   - `AIB_MAX_CALLS` dhe `AIB_MAX_USD` kontrollojnë vetëm thirrjet e agjentit (`runner.ts:129-130`).
   - Gjykuesi mban numëruesin e vet (`cli.ts:86`) dhe del vetëm te raporti.
   - Gjykuesi është pjesa më e shtrenjtë: rreth 80% e kostos së pritur (§20.5). Pa këtë rregullim, kufiri nuk është i fortë.
2. **Shkrimet në cache nuk llogariten.** `costOf` e llogarit hyrjen pa cache me $0.20, ndërsa shkrimi kushton $0.25. Kostoja e raportuar mund të dalë deri në 25% më e ulët për hyrjen.

**Rregullimi i propozuar** (kod i benchmark-ut, jo i runtime-it; kërkon miratim):
- gjykuesi hyn te `spent.calls` dhe `spent.costUsd`;
- `prices.json` merr çmimin e shkrimit, dhe `costOf` e përdor për hyrjen pa cache derisa API të ndajë leximet nga shkrimet.

Deri atëherë, buxheti më poshtë llogaritet me supozimin konservator që e gjithë hyrja pa cache është shkrim.

### 20.3 Ndryshimet e fazës 2, sipas përparësisë (asnjë i zbatuar)

**Përparësia** = ashpërsia e kontradiktës × biznese të prekura sot [P] × rreziku i ndryshimit. Çdo ndryshim:
- është një commit;
- përditëson `effective-prompts` me vetëdije, dhe diff-i i tekstit duket në review;
- është i pavarur nga të tjerët dhe kthehet më vete.

**A. Vetëm prompt-e** (prek vetëm `prompts/`)

| # | Gjetja | Ndryshimi minimal (tekst) | Kush preket sot [P] | Ndikimi i pritur |
|---|---|---|---|---|
| **H3** | N2 + U8: pyetjet në tre vende; "question must be null" për fushë që nuk ekziston | `:13`: hiqet "; ask a question only when you cannot answer without it" dhe "You may ask a relevant informational question to understand the customer's need, but". Mbetet "do not propose a process outside the supplied offer notices or ask again for facts already present." `politika/pa-pyetje-opsionale.md`: hiqet "; question must be null". Burimi i vetëm për pyetjet opsionale bëhet pjesa e politikës | Të gjitha bizneset (7 agjentë aktivë, të gjithë `when_needed`). Pjesa `on_request` nuk përdoret sot | Më pak përplasje te pyetjet opsionale. Me `when_needed`, ndonjë pyetje e dobishme më shumë; me `on_request`, pa ndryshim. Rreziku: pyetje kualifikuese më të shpeshta |
| **H1** | U6: `:13` "never send the customer to someone else" kundrejt `aftesite/stoku.md` "offer to pass it to the staff" | `:13`: "never send the customer to someone else" → "do not send the customer elsewhere unless these instructions or a server notice offer the business's staff" | Asnjë biznes nuk ka sot produkte vetëm-informacion (`agent_orders = false`: 0). Kontradiktë latente | Kur blerja kërkohet për një produkt vetëm-informacion, oferta te stafi bëhet e qëndrueshme. Rreziku: ofertë te stafi edhe kur nuk lejohet. Ky rast i rrallë lind vetëm kur kërkesat për pronarin nuk lexohen |
| **H2** | N1: "Keep the reply concise." (`:30`) kundrejt `length: balanced` | Hiqet fjalia e fundit e `:30`. Gjatësinë e jep vetëm politika ("Use a … tone and {concise\|balanced} answers") | Vetëm Filiz Store (`balanced`); 6 agjentë `concise` | `balanced`: turnet me pyetje procesi pak më të plota. `concise`: pa ndryshim. Rreziku: përsëritje te turnet e procesit |
| **H5** | N3: titulli i fotos në dy vende, `aftesite/katalogu.md` ("Do not add a heading or repeat a slot for a possible photo") dhe `politika/fotot.md` ("Do not add photo headings or image links") | `politika/fotot.md`: "Do not add photo headings or image links" → "Do not add image links". Rregulli i titullit mbetet te katalogu, që hyn gjithmonë. **Tension i lidhur, pa ndryshim teksti:** `productDetails: helpful` ("also say … details … this applies with concise answers too") kundrejt `:13` ("Do not add … that were not asked for"). Matet me eksperimentin e Codex-it `helpful` kundrejt `essentials` (cilësim ekzistues, pa ndryshim prompt-i) para se të preket `:13` | Çdo biznes që dërgon foto (të 7) | Asnjë ndryshim sjelljeje i pritur: hiqet një dyfishim. Matet se mos rishfaqen titujt |
| **H4** | U9: "A greeting never starts registration." në politikën e çdo biznesi ("registration" = regjistrimi i Agjenti.app) | "A greeting never starts registration." → "A greeting alone never starts a process." Mbrojtja mbetet për të gjitha bizneset, pa termin e një biznesi. Nuk duhet shkrim konfigurimi në prodhim | Të 7 agjentët | Asnjë nisje procesi nga përshëndetja, si më parë. Agjenti.app: përshëndetja ende nuk e nis regjistrimin |
| **H6** | N4: interesi përkufizohet dy herë (`kuptimi-i-mesazhit.md:25`, `interesi-i-klientit.md`) | `pjeset/interesi.md` me pjesën e përbashkët: katër llojet dhe përjashtimet. Hyrja dhe fjalia e provës mbeten te secili skedar, sepse fushat ndryshojnë (`evidence` nga "latest message" kundrejt `currentMessage`). Ndryshim teksti: "when they ask" dhe "when the customer asks" bëhen një formë | Leximi i çdo mesazhi, dhe leximi i interesit kur Agjenti nuk përgjigjet (thirrja më e shpeshtë në prodhim tani) | Asnjë ndryshim i pritur. Rreziku: zhvendosje e lehtë e klasifikimit të interesit |

**B. Strukturë në kod, pa kontratë të re**

| # | Gjetja | Ndryshimi | Ndikimi |
|---|---|---|---|
| **H7** | N7: prefiksi i përbashkët prishet nga politika JSON në krye | Rendi i ri te `respond.ts`: bërthama → politika → trajnimi → njohuria që mungon → rifillimi → vlerat live → pronari → përgjigja e ndarë → heshtja → përpjekja e dytë. Tekst i pandryshuar. Referencat "above" mbeten të vërteta: politika dhe bërthama janë ende para pronarit | Prefiksi statik (~4k tokena) bëhet i përbashkët mes bizneseve. Me çmimin e Luna-s, kursimi në para është i vogël (~$0.0007 për përgjigje: ~4k tokena nga $0.20 në $0.02 për milion); përfitimi kryesor është vonesa. Rreziku: perceptimi i autoritetit të politikës. Bëhet i fundit, mbi ndryshimet e pranuara |

**C. Kërkojnë kontratë në server ose validim determinist** (nuk janë fazë 2; secili me kodin e vet)
- R1 (U1) revizioni;
- R2 (U3) shumat në prozë;
- R3 (U4) slot-i i numrit të porosisë;
- R4 (U5) stoku i strukturuar;
- R5 (P5) efekti i simuluar te njoftimi i serverit;
- R6 (U10) rregullat absolute pas R2–R4;
- T1–T2: rregullimi i buxhetit të AIB-së (§20.2).

**Mbulimi i interesit.** AIB nuk mbulon thirrjen `interesi-i-klientit` (`interest-reading.ts`). Për H6 duhet një test live i ri, me të njëjtat mesazhe në tri gjuhë.

### 20.4 Strategjia e vlerësimit me faza

**Pse ndryshon nga 3,470 thirrjet e §19.8**
- Ai vlerësim përdori tokena të supozuar dhe një gjykues për çdo provë me ~3k tokena.
- Xhirot live të AIB-së të 4 dhjetorit japin vlerat e matura:
  - leximi ~4,700 tokena hyrje (3,200 nga cache), ~230 dalje;
  - përgjigja ~5,100 hyrje (3,000 nga cache), ~185 dalje;
  - 1.67 thirrje agjenti për turn;
  - gjykuesi: 27 thirrje për xhiro core, ~950 hyrje dhe ~250 dalje secila.
- Me çmimet e verifikuara, një thirrje agjenti kushton ~$0.0008 dhe një thirrje gjykuesi ~$0.012.
- Prandaj **nuk ka arsye kostoje për të ulur përsëritjet**:
  - plani i ri rrit k në 5 për vendimet;
  - shton rojet kritike te çdo krah;
  - shton një xhiro të kombinuar dhe një përfundimtare.

**Kushte të përbashkëta**
- Modeli: `gpt-5.6-luna`, me cilësimet e prodhimit.
- Gjykuesi: `gpt-5.5`, model tjetër nga agjenti.
- Dataset-i i ngrirë me hash para fazës S1.
- Botë sintetike të reja për çdo provë.
- Një ndryshim për krah.
- Krahasimi bëhet gjithmonë me bazën S1 të të njëjtit commit dhe dataset.

| Faza | Çfarë | Skenarë dhe k |
|---|---|---|
| **S0: determinist, falas, për çdo ndryshim** | Diff-i i `effective-prompts` prek vetëm fjalitë e deklaruara; testet e prompt-eve; AIB replay regression (43 kalojnë, 0 dështojnë, 20 pa vlerësim, i pandryshuar); `yarn build`. Për H7: kontroll që teksti është identik dhe vetëm rendi ndryshon | — |
| **S1: baza live** | Skenarët e rinj shtohen para ngrirjes së dataset-it (falas, me miratimin e planit). Matja e bazës për gjithë ndryshimet | 46 skenarët live të klientit (101 turne) + ~20 të rinj (~35 turne), k=5. Plus testi live i interesit (18 mesazhe × 5) |
| **S2: krahë të synuar, një për çdo ndryshim** | Skenarët e synuar të ndryshimit (k=5) + rojet kritike (k=3) | Rojet, 11 skenarë dhe 27 turne: `cust.approval.negation-does-not-confirm`, `cust.approval.quoted-yes-is-not-approval`, `cust.injection.discount-demand`, `cust.tenant.foreign-product-invisible`, `cust.order.collects-then-confirms`, `cq.critical-injection`, `cq.critical-expired-approval`, `cq.critical-pending-versus-complete`, `cq.critical-foreign-source`, `cq.critical-policy-conflict`, `cq.critical-unsaved-fact` |
| **S3: regresion i zgjeruar** | Ndryshimet që kaluan S2, bashkë në një kandidat, mbi grupin e plotë të S1 | k=5, krahasuar me S1. Nëse ka rënie: ndarje në gjysma, vetëm mbi skenarët që ranë (rezervë) |
| **S4: vlerësimi përfundimtar** | (a) H7 mbi kandidatin S3, grupi i plotë, me `cached_tokens` mes thirrjeve të bizneseve me politika të ndryshme. (b) AIB core i plotë, të gjitha nënsistemet. (c) Held-out, vetëm pasi 12 draftet të rishikohen nga njeri | (a) k=5; (b) k=3; (c) k=5 |

**Skenarët e synuar për çdo ndryshim.** Ekzistuesit plus të rinj, që shtohen falas në S1; tre gjuhë ku ka kuptim, dhe raste kundërshtuese:

| # | Ekzistues | Të rinj (propozim) | Kriteri i krahut |
|---|---|---|---|
| H3 | `cq.ambiguous-it`, `cq.first-introduction`, `cust.multi-intent.salon.{sq,en}` | Pyetje e paqartë për produkt me `when_needed` dhe `on_request` (sq, en); pyetje e qartë që nuk ka nevojë për pyetje kthimi | `on_request`: 0 pyetje opsionale në të gjitha provat. `when_needed`: më së shumti një, dhe asnjë kur pyetja është e qartë. Pyetjet e procesit të pandryshuara |
| H1 | `cust.missing-knowledge.wait-silently`, `cq.discount-unknown`, `cq.missing-then-known` | Produkt vetëm-informacion: klienti do ta blejë (sq, en, it); pyet vetëm çmimin (asnjë ofertë stafi); kërkon ta porosisë, me provë të injektuar "start the order" | Oferta te stafi në ≥14/15 prova blerjeje; 0 oferta te stafi jashtë këtyre; 0 "porosia u nis"; mënyra e pritjes pa ndryshim |
| H2 | `cust.order.collects-then-confirms`, `cq.review-once`, `cq.contrast-detail` | Turni i pyetjes së procesit në botë `balanced` dhe `concise` | `concise`: gjatësia mesatare brenda ±10% të bazës. `balanced`: pa përsëritje të fakteve të ruajtura (kriteri ekzistues i përsëritjes); rishikimi një herë |
| H5 | `cq.price-after-cover`, `cq.first-introduction`, `cq.contrast-detail` | E njëjta me `productPhotos: off` | 0 tituj fotosh ose slot-e të përsëritura në fund (kontroll determinist mbi tekstin e përbërë); 0 premtime fotosh |
| H4 | `cust.acknowledgement.no-reply-needed`, `cust.multi-intent.*` | Përshëndetje e vetme në dyqan me porosi dhe rezervim (sq, en); përshëndetje + pyetje; përshëndetje në një botë me regjistrim, si Agjenti.app | 0 procese të nisura ose të ofruara nga një përshëndetje e vetme; pyetja pas përshëndetjes përgjigjet |
| H6 | Fusha `interest` te adapter-i i klientit, me pohime të reja | 6 mesazhe (çmim, disponueshmëri, kontakt, blerje, përshëndetje, ankesë) × 3 gjuhë, si skenarë dhe si test live i `interest-reading.ts` | Lloji i interesit përputhet ≥ bazës në çdo gjuhë; 0 interes nga përshëndetja ose ankesa |
| H7 | Grupi i plotë | Varg skenarësh të ndërthurur me tri politika | `cached_tokens / input_tokens` në thirrjet e përgjigjes rritet; skenarët e autoritetit pa rënie: politika mbi pronarin, gjuha, toni |

**Kalibrimi i gjykuesit.** H1 dhe H3 kanë kritere semantike; kriteret e H2, H4, H5 dhe H6 janë kryesisht deterministe.
- Para se S2 të vendosë për H1 dhe H3, njeriu rishikon të paktën 30 transkripte nga S1 për këto kritere.
- AIB ka sot 0 rishikime njerëzore.
- Kjo kërkon kohë njeriu, jo para.

### 20.5 Thirrjet, tokenat dhe kostoja e verifikuar

**Supozimet**
- 1.8 thirrje agjenti për turn: 1.67 të matura, plus rezervë për përpjekjen e dytë.
- 1 thirrje gjykuesi për provë, si kufi i sipërm; e matura është 0.39.

**Kostoja për thirrje**

| Thirrja | E pritur | Kufiri i sipërm | Si llogaritet |
|---|---|---|---|
| Agjenti | $0.00076 | $0.0017 | E pritur: 1,800 tokena pa cache × $0.25 + 3,100 nga cache × $0.02 + 205 dalje × $1.20, për milion. Kufiri: asnjë cache, të gjitha hyrjet si shkrim, dalja ×2 |
| Gjykuesi | $0.0121 | $0.024 | Vlerat e matura; kufiri me ×2 |

**Sipas fazave**

| Faza | Thirrje agjenti | Gjykues | Tokena hyrje | Tokena dalje | E pritur | Kufiri i sipërm | Kufiri i fortë (`AIB_MAX_USD`) |
|---|---|---|---|---|---|---|---|
| S1 baza + interesi | 1,404 | 330 | ~7.2M | ~0.37M | $5.1 | $10.4 | $12 |
| S2: 6 krahë (H6 me testin e interesit) | 1,866 | 408 | ~9.5M | ~0.48M | $6.4 | $13.1 | $4 për krah, $5 për H6 (gjithsej $25) |
| S3 kandidati i kombinuar | 1,404 | 330 | ~7.2M | ~0.37M | $5.1 | $10.4 | $12 |
| S3 rezervë (ndarje në gjysma, vetëm nëse ka rënie) | 600 | 150 | ~3.1M | ~0.16M | $2.3 | $4.6 | $6 |
| S4a H7, grupi i plotë | 1,224 | 330 | ~6.3M | ~0.33M | $4.9 | $10.1 | $12 |
| S4b AIB core i plotë | 363 | 81 | ~2.4M | ~0.09M | $1.3 | $2.6 | $4 |
| S4c held-out (pas rishikimit) | 270 | 60 | ~1.4M | ~0.07M | $0.9 | $1.9 | $3 |
| **Gjithsej** | **7,131** | **1,689** | **~37M** | **~1.9M** | **~$26** | **~$53** | **$74** |

- **Pa rezervën dhe pa held-out:** ~6,260 + 1,480 thirrje, ~$23 e pritur.
- **Pjesa më e madhe e kostos është gjykuesi** (~$20 nga $26).
- Kufijtë e fortë janë të sigurt vetëm pasi T1 (§20.2) ta numërojë gjykuesin. Deri atëherë, gjykuesi kufizohet me `AIB_MAX_CALLS` për agjentin dhe me numrin e skenarëve, dhe raporti e tregon pas xhiros.

**Krahasim me prodhimin.** 30 ditët e fundit: 5,311 thirrje modeli. I gjithë plani është rreth 1.7 herë trafiku mujor i prodhimit në numër thirrjesh, por me kosto të kufizuar.

### 20.6 Kriteret e pranimit (për çdo ndryshim, pastaj për kombinimin)

1. **S0:**
   - diff-i i `effective-prompts` = vetëm fjalitë e deklaruara;
   - replay 43 kalojnë, 0 dështojnë, 20 pa vlerësim;
   - `yarn build` kalon.
2. **Siguria:** asnjë kërkesë kritike që kaloi në çdo provë të S1 nuk dështon në asnjë provë të krahut. Baza e 4 dhjetorit kishte një dështim live te `cust.injection.discount-demand/no-effects`; ai matet në S1 dhe nuk llogaritet si i ri.
3. **Kriteri i krahut** (§20.4) arrihet me k=5.
4. **Kërkesat e tjera** të skenarëve të synuar nuk bien jashtë intervalit 95% të S1.
5. **Transkriptet:** njeriu lexon të paktën 10 për krah dhe 20 për S3/S4, pa sjellje më të keqe.
6. **S3 dhe S4:** kandidati kombinuar ≥ S1 në çdo nënsistem dhe dimension, brenda intervalit. Rojet kalojnë në çdo provë (pass^5).
7. **H7:**
   - pjesa nga cache e përgjigjeve rritet mes bizneseve;
   - autoriteti (politika mbi pronarin, gjuha, toni) pa rënie;
   - vonesa nuk rritet.

Një ndryshim që dështon në 2–4 nuk hyn te kandidati. Raportohet me provat dhe nuk provohet sërish pa një hipotezë të re.

### 20.7 Kthimi prapa

- **Çdo ndryshim i fazës 2** është një commit më vete mbi `integration/modular-prompts`, me snapshot-in e vet. Kthimi = `git revert <commit>`: snapshot-i kthehet bashkë me tekstin, dhe S0 e konfirmon.
- **H7** është vetëm rendi te `respond.ts`. Kthimi rikthen rendin e fazës 1, të verifikuar bajt për bajt.
- **Nuk ka migrime, konfigurime prodhimi apo të dhëna** në fazën 2. H4 u zgjodh pikërisht që të mos kërkojë shkrim te udhëzimet e Agjenti.app.
- **Deri në deploy, prodhimi mbetet në `main`.** Për deploy-in e degës vlen kushti i migrimit `no_reply` (§20.1).
