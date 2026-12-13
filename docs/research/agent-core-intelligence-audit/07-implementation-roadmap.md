# 07. Roadmap-i i zbatimit (rishikuar 13 dhjetor 2026)

Ky dokument propozon; nuk zbaton asgjë. Rishikimi ndjek udhëzimet e pronarit të 13.12: Alt 1, pa replay live, pa
thirrje LLM të reja, pa ndryshim parazgjedhjesh, instrumentimi para P0. Versioni i parë i këtij dokumenti u zëvendësua;
ndryshimet kryesore janë në fund (§6).

**Kolona "Verifikimi":** **Det** = provohet me teste deterministe (fixtures, përgjigje modeli të mock-uara, teste
ekzistuese), pa pagesë. **Live** = kërkon modelin real; bëhet në një fazë të mëvonshme me miratim buxheti. Një test
Det provon sjelljen e **serverit** me një lexim/përgjigje të dhënë; **nuk** provon që modeli real e prodhon atë.

Përgjigjet e modelit në fixtures janë **sintetike, të shkruara me dorë** (transkriptet nuk ruajtën output-in `raw`) dhe
etiketohen si të tilla. Shembujt gjuhësorë janë vetëm të dhëna testi.

## 1. Plani përfundimtar i P0

Rendi: **P0-0 → P0-1 → P0-3 → P0-4 → P0-5 → P0-2**. Çdo njësi është commit më vete, e kthyeshme me revert, pa migrim
databaze. Asnjë njësi s'shton thirrje LLM. Sjellja e re që varet nga modeli (P0-5 refuzimi i pohimeve) hyn pas flag-u
të çaktivizuar.

### P0-0. Instrumentimi dhe harness-i (para çdo ndryshimi sjelljeje)
- **Qëllimi:** çdo provë e ardhshme (e miratuar) të dallojë "modeli s'e shkroi" nga "serveri e hodhi", pa provë shtesë.
- **Skedarët:**
  - `docs/aib/evaluations/2026-12-12-barriera-orders/harness/agent.ts`, `realistic.live.test.ts:124`: ruaj për çdo
    turn `observation` (raw + validated), `trace`, `replyDiagnostic` (raw/validated/composed — ekziston te
    `conversation.ts:99,363,431`), `knowledgeGap`, `escalation`, kodet e refuzimit, `usage` për thirrje (input, cached,
    output), numrin e thirrjeve, latencën. Asnjë tekst nuk dërgohet jashtë.
  - `src/lib/orchestration/interpret.ts` / `conversation.ts`: `capture("observation_raw")` vetëm në `mode: test`
    (si `replyDiagnostic`).
  - `src/lib/orchestration/respond.ts:176-178`: kthen `answerDropped: "quote_not_in_message"` në vend që ta hedhë
    pa gjurmë (sjellja s'ndryshon këtu; ndryshon te P0-3).
  - `src/lib/tracking/capabilities.ts`: dalje e re `customer.reply` → `answer_dropped` (neutral); regjistrohet pas
    ruajtjes, vetëm kode.
  - Fixture runner i ri i vogël: `src/lib/orchestration/__fixtures__/turns/*.json` + helper testi që kalon një turn
    nëpër `processConversation` me OpenAI të mock-uar (modeli i `respond.test.ts:11`), me output-e sintetike të
    etiketuara.
  - `src/lib/agent-report/capabilities.ts`: ul vlerësimet sipas 00/02 (njohuritë "po" → "pjesërisht"; RC1, RC2, RC5,
    RC6 si probleme) — detyrim i AGENTS.md.
- **Varësitë:** asnjë.
- **Pranimi:** testi i mbulimit të tracking kalon; harness-i shkruan fushat e reja (kontrolluar me një run të mock-uar,
  pa API); asnjë ndryshim në tekstin e klientit.
- **Testet e regresionit:** `tracking/coverage.test.ts`, `respond.test.ts`, `conversation.test.ts` ekzistuese; test i
  ri për `answer_dropped`.
- **Verifikimi:** Det.

### P0-1. Vendimi i heshtjes te serveri; heqja e kontradiktës K1/K2 (pa `asks`)
- **Shkaku:** RC1, RC11. **Ruhet:** `wait` = heshtje për pyetjen që mungon; asnjë parazgjedhje s'ndryshon.
- **Varësia nga `asks` u hoq:** vendimi llogaritet vetëm nga të dhëna që serveri i ka sot: `missing.mode`, njoftimet pa
  `targetId` (`completed`, `handoff`, `message`, `blocked`), `targets`, `handoff`, `waitingHere`.
- **Skedarët dhe ndryshimet:**
  - `orchestration/respond.ts`: serveri llogarit `mustSay` (ka njoftim pa target ose kalim) dhe ia jep përgjigjes si
    fakt strukturor; kur `mustSay`, `answer` bosh refuzohet nga kontrata (`reply-contract.ts`, refine) → ri-kompozimi
    ekzistues `retry: "empty"`. Kështu `empty_process_reply` i 21 bëhet i pamundur si rrugë e heshtur.
  - `prompts/.../njohuria-qe-mungon.md`: hiqet "(for example that you are still checking it)" nga teksti i përbashkët;
    sjellja për mesazhin që ngul këmbë vjen nga pjesa e zgjedhjes: `prit.md` → "nothing about it is said; the server
    keeps the customer waiting"; `njofto.md` → mund të thotë që po e kontrollon. Kjo e përputh tekstin me
    `behavior.ts:7` ("wait silently").
  - `prit.md` / `njofto.md` / `kaloje-stafit.md`: "The business owner chose…" zëvendësohet me fjali neutrale
    ("This business waits for the owner…"); `chosenByOwner` nuk i jepet modelit (s'ndryshon sjelljen e tij).
  - `orchestration/knowledge-gap.ts`: s'ndryshon logjikën `quiet/suspended`; shtohet ngjarja `silent_by_policy` vs
    `silent_by_default` (dallimi nga `agent_behavior` i lexuar) për raportin.
- **Varësitë:** P0-0 (fixture runner).
- **Pranimi:** (a) `wait` + vetëm pyetje që mungon → heshtje, si sot; (b) `wait` + njoftim procesi → mesazh jo bosh,
  0 `empty_process_reply`; (c) `acknowledge` → pranimi një herë për pyetje, si sot; (d) teksti i prompt-it s'ka më dy
  udhëzime të kundërta (test i `effective-prompts`).
- **Testet:** D1 (`knowledge-gap.test` i ri + `conversation.test` me fixture të 21: wait + njoftim `approval`);
  `effective-prompts.test.ts`; `respond.test.ts`.
- **Verifikimi:** Det për serverin. **Live** për sa heshtje bien realisht — **pritet pak efekt te bizneset në `wait`**,
  sepse heshtja është sjellja e konfiguruar; ulja e madhe e heshtjeve kërkon vendimin tënd për parazgjedhjen (P0-2).

### P0-3. Citati i përgjigjes me palosje
- **Shkaku:** RC3. **Skedarët:** eksporto `quotes()` nga `transition.ts:85` (ose zhvendose te `definition.ts`), përdore
  te `respond.ts:177`; ngjarja `answer_dropped` nga P0-0 mbetet për rastet që s'kalojnë.
- **Varësitë:** P0-0.
- **Pranimi:** përgjigjja pranohet kur `quotes()` e pranon (shkronja të mëdha/vogla, diakritikë, hapësira, apostrof,
  emoji); refuzohet kur citati s'është në mesazh.
- **Testet:** D2 te `respond.test.ts` (variante formati, në disa gjuhë); `transition.test.ts` për `quotes` i pandryshuar.
- **Verifikimi:** Det. Rregull formati, jo gjuhësor.

### P0-4. Fushat e serverit vetëm-për-lexim te leximi
- **Shkaku:** RC5 (23: 2 turne vonesë; 25: porosi e humbur).
- **Skedarët:** `orchestration/observation.ts:98` dhe pjesa e `instances` (`fields: definition.fields`): fushat
  `source: "server"` dalin te `readOnlyFields` (id, etiketë, vlerë), jo te `fields`; `kuptimi-i-mesazhit.md`: fjalia
  "Fields with source server… Never supply" zëvendësohet nga struktura. `transition.ts:243-256`
  (`withoutServerValues`) mbetet si mbrojtje.
- **Varësitë:** asnjë (mund të shkojë paralel me P0-1).
- **Pranimi:** asnjë fushë `source: server` në listën e shkrueshme; fixture-i sintetik i 25 (lexim që e vendos sasinë te
  fusha e klientit) çon te përmbledhja; lexim i vjetër që shkruan fushën e serverit refuzohet si sot.
- **Testet:** D3 te `observation.test.ts` (snapshot i kontratës, përditësim i qëllimshëm), `server-facts.test.ts`,
  `order-quantity.test.ts`, `order-start-quantity.test.ts`.
- **Verifikimi:** Det për projeksionin. **Live** që modeli zgjedh fushën e duhur (pritet, s'provohet).

### P0-5. Integriteti i ekzekutimit pa thirrje shtesë (prioritet i ngritur nga P1-5)
- **Shkaku:** RC6 (04, 12, 32, 39, 40). Gjendja ishte e saktë; teksti jo.
- **Ndryshimi (determinist):**
  1. `turnOutcome` nga serveri, i dhënë përgjigjes: për çdo instance, faktet që ndryshuan në këtë turn, efektet me
     status receipt-i (`succeeded/simulated/failed/unknown/prepared`), kalimet e nisura, korrigjimet e **pazbatuara**
     (p.sh. `correction_requires_new_instance` → `{ unapplied: [fieldId] }`). Burimi: diff i snapshot-it para/pas
     `transitionCustomer` + receipt-et — pa model.
  2. Kontrata e përgjigjes merr `claims: [{ ref, kind: "done" | "will_happen" }]`, ku `ref` është id nga `turnOutcome`
     ose njoftim kalimi. Serveri e refuzon përgjigjen kur `ref` s'ekziston ose statusi s'përputhet (`done` me receipt
     jo-`succeeded`/`simulated`) → ri-kompozimi ekzistues, pastaj dështim i kontrolluar. Pas flag-u, default joaktiv;
     me flag joaktiv vetëm regjistrohet ngjarja `claim_unsupported`.
  3. Mënyra test: shënimi "u simulua" shtohet nga serveri nga receipt-i `simulated` (jo nga modeli);
     `pergjigja-ndaj-klientit.md:24` s'i kërkon më modelit ta shkruajë. *Prek pamjen e "Testimi i Agjentit" — kërkon
     miratimin tënd para zbatimit.*
- **Skedarët:** `orchestration/conversation.ts` (diff), `respond.ts`, `reply-contract.ts`,
  `pergjigja-ndaj-klientit.md`, `tracking/capabilities.ts` (`claim_unsupported`, `claim_refused`).
- **Varësitë:** P0-0.
- **Pranimi:** fixture-i i 12 (kalim + korrigjim i pazbatuar) jep `turnOutcome.unapplied`; pohim `done` pa receipt →
  refuzim/ngjarje; pohim me receipt `simulated` → shënim nga serveri; asnjë ndryshim në tekst kur s'ka pohime.
- **Kufizimi i deklaruar:** pohimi që modeli **s'e deklaron** te `claims` nuk zbulohet deterministikisht (do kërkonte
  interpretim gjuhe). Masa e vërtetë e efektit është **Live** (B5).
- **Testet:** D6 (`respond.test.ts`, `conversation.test.ts` me fixtures 12, 32, 40), `execute.test.ts`, `run-turn.test.ts`.

### P0-2. Parazgjedhja e treguar pronarit (vetëm UI, pa ndryshim sjelljeje)
- **Skedarët:** UI e cilësimeve të agjentit (Settings, `SettingsRow`), lexim i `agent_behavior` raw për të ditur nëse
  `missingKnowledge` mungon.
- **Ndryshimi:** etiketa "Parazgjedhje" + pasoja ("klienti s'merr përgjigje derisa të përgjigjesh"). **Ndryshimi i
  parazgjedhjes nuk është në P0**; është vendim produkti që të takon ty.
- **Pranimi:** asnjë biznes s'ndryshon sjellje; pronari sheh nëse po përdor parazgjedhjen. **Verifikimi:** Det + kontroll
  vizual lokal.

## 2. P1 — kontrata të reja (pas P0)

- **P1-1 `asks`** me ciklin e plotë të jetës (05 §3.1a) dhe sigurinë e kushteve (05 §3.1b). Varësitë: P0-0, P0-1, P0-3.
  Pranimi Det: D5 (approve + condition i hapur → pa veprim), deduplikim/zëvendësim/skadim/kufi i rritjes. Pranimi Live:
  B1 `gold_ask_coverage` ≥ 0.95, B4 `condition_respected` = 1 (06 §2).
- **P1-2** "Mjafton për N" dhe dritarja e dorëzimit (deterministe). Varet nga P1-1 (`refersTo`).
- **P1-3** Klasa "e derivuar me pasiguri" + cilësim biznesi për temat e ndaluara. Live (E4).
- **P1-4** Politika e çmimit/pazarit si cilësim.
- **P1-5** (ish P1-6) `staffNeed` pa citat → sqarim, jo heshtje.
- **P1-6 (zhvendosur nga P2-5) Zgjedhja e njohurive me kontekst:** fokusi = mesazhi + `asks` të hapura `info`
  (+ `knowledge_requests` që presin këtu). Vetëm hyrja e zgjedhjes ndryshon; thirrja ekzistuese mbetet e vetme. Varet
  nga P1-1. Det: fokusi i ndërtuar; Live: saktësia e zgjedhjes.

## 3. P2 — konfigurimi, kostoja, UX
P2-1 kombinimi i cilësimeve me pasojat · P2-2 vendi/adresa · P2-3 fakt kundrejt rregulli procesi te njohuritë ·
P2-4 tokena (lista e vendeve, `clarify` sipas arsyes) · P2-6 placeholder-at shqip · P2-7 simulator pronari në harness.

## 4. P3 — vetëm pas matjes live
Alt 2 nëse leximi i dyfishtë mbetet shkak · refuzim jo-atomik · `needsClarification` sipas komandës · revizioni që
modeli kopjon.

## 5. Matrica e gjurmueshmërisë (P0)

| Bisedat | RC | Hapi | Det | Live (më vonë) |
|---|---|---|---|---|
| 03, 07, 08, 15, 21, 48 | RC1, RC11 | P0-1, P0-2 | D1 | B3 |
| 01, 16, 47 | RC3 | P0-3 | D2 | rifillimi me gjurmë |
| 23, 25 | RC5 | P0-4 | D3 | rifillimi me gjurmë |
| 04, 12, 32, 39, 40 | RC6 | P0-5 | D6 | B5 |
| të gjitha | — | P0-0 | coverage + harness i mock-uar | çdo provë e ardhshme |

## 6. Çfarë ndryshoi nga versioni i parë
- Instrumentimi (ish P2-7 pjesërisht) → P0-0, para çdo ndryshimi.
- E1–E3 u hoqën (pa miratim); E3 → D3, E2 → gjurmët e P0-0.
- P0-1 s'varet më nga `asks` (ishte mospërputhje: përmendte "asks të tjera" para P1-1).
- Integriteti i ekzekutimit → P0-5, determinist; kontrolli me thirrje shtesë u hoq nga plani.
- Zgjedhja e njohurive me kontekst → P1-6, e lidhur me `asks`.
- `ask_coverage` → kundrejt kërkesave të etiketuara (06 §2).
- Parazgjedhja `wait` s'ndryshon pa miratim; P0-1 e ruan heshtjen e konfiguruar.
- Korrigjime: 22 (pyetje, jo kusht "me kartë"), 23/25 (25 humbi porosinë), buxheti ($0.3, jo $0.6).
