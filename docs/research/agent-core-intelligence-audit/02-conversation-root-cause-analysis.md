# 02. Analiza e shkaqeve për 50 bisedat e Barriera-s

Burimi: `docs/aib/evaluations/2026-12-12-barriera-orders/runs/realistic/conv-01…50.json` (transkriptet e plota me
flamujt `suspended`, `handoff`, `refused`, `orders`, `runtime`), harness-i `harness/realistic.live.test.ts` + `agent.ts`,
konfigurimi i Barriera-s në prodhim (lexim `SELECT`), kodi te `e0df2225`. Etiketat janë te 01 §0.

## 0. Para analizës: çfarë mat dhe çfarë nuk mat kjo provë

1. **Commit-i i baseline-it ka gjasa të mos jetë 4e163f66.** Raporti shkruan `main 4e163f66`. Skedarët
   `conv-*.json` janë shkruar në 01:34–01:40 të 13 dhjetorit, pas commit-it `acb2375c` (01:25), i cili ndryshon
   kodin e porosisë: pyetjet e checkout-it bashkohen në një mesazh, `alsoAsked`. Transkriptet e tregojnë këtë sjellje
   ("Më dërgo emrin, numrin e telefonit dhe një adresë…" në një mesazh, bisedat 4, 8, 18, 45). Përfundimi: kodi i
   Agent Core gjatë provës ishte me shumë gjasë `acb2375c` [I]. Pas tij, i vetmi ndryshim në Agent Core është
   `e0df2225` (përshëndetja në përgjigjen e parë). **Asnjë ndryshim pas provës nuk prek shkaqet e mëposhtme** [V-kod:
   `git log 4e163f66..HEAD -- src/lib/orchestration prompts/agjenti-i-klienteve`].
2. **Gjurmët nuk u ruajtën.** `agent.ts` mbledh `observation`, `trace`, `knowledgeGap` dhe `escalation`, por
   `realistic.live.test.ts:124` ruan vetëm tekstin dhe katër flamuj. Prandaj për shumë raste nuk mund të provohet
   nëse leximi apo përgjigjja gaboi, as cili lexim i `escalation` shkaktoi kalimin. Këto shënohen [H].
3. **Kalimi te stafi e mbyll bisedën në test** (`realistic.live.test.ts:126`). "25 kalime" do të thotë "25 biseda
   ku turni i fundit kishte `handoff`", jo "25 biseda që përfunduan keq".
4. **Pronari nuk përgjigjet kurrë në test.** Çdo `wait` është përfundimtar. Cikli i mësimit nga pronari nuk u
   testua fare.
5. **Mesazhi "u simulua" i hutoi klientët e simuluar** (22, 33, 39, 42, 50) dhe solli porosi të dyta. Ky është
   artefakt i testit, por shfaq edhe një dobësi reale (06 §1).
6. Çdo bisedë u ekzekutua një herë. Klienti dhe agjenti janë i njëjti model (`gpt-5.6-luna`).

## 1. Numrat, të rillogaritur

| Treguesi | Raporti | I rillogaritur | Shënim |
|---|---|---|---|
| Porosi aty ku klienti donte të blinte | 17 / 32 | **17 / 32** [V-transkript] | `expect: order` = 32 |
| Biseda me të paktën një porosi | — | 20 / 50 | 22 porosi gjithsej (2 dyfishime nga testi: 33, 42) |
| Përgjigje bosh (`suspended`) | 41 në 19 biseda | **41 në 19** [V-transkript] | + 1 heshtje mbyllëse e ligjshme (35, `noReply`) |
| Biseda me kalim te stafi | 25 | 25 | 14 prej tyre vijnë pas pyetjesh pa përgjigje (§3 RC9) |
| Refuzime të leximit | 3 `server_value`, 1 `invalid_evidence`, 2 `staff_start_left_out` | **të njëjtat** | `empty_process_reply`: 1 (21, gabim) |
| Mirë / me probleme / dështim | 18 / 11 / 21 | **17 / 13 / 20** (§2) | Kriteret ndryshojnë: §4 |

Konfigurimi i Barriera-s [V-të dhëna]: një produkt (3500 ALL, `stock_mode: tracked`, `stock_quantity: 38`),
`stock_settings.display: "availability"`, një metodë dërgese (Postë Elite, tarifë sipas vendit, fushat `city` +
`address`), **0 mënyra pagese**, 17 hyrje njohurie (asnjë për pagesën, garancinë, kthimin, TVSH-në, faturën,
montimin si shërbim, lartësinë, ngjyrat, telekomandat shtesë, adresën e saktë apo NIPT-in).
`agent_behavior = {"voice": false, "orders": true}`: **`missingKnowledge` nuk është zgjedhur nga pronari**, ndaj vlen
parazgjedhja `wait` [V-kod: `agents/behavior.ts:14`]. Raporti shkruan "me cilësimin ‘pret pronarin’". Ky nuk është
cilësim i zgjedhur, por parazgjedhje e platformës.

## 2. Bisedat një nga një

Kolona "Raporti" është klasifikimi i `barriera-50-realiste.html`. "Vlerësimi im" gjykon sjelljen e agjentit me
konfigurimin që kishte, pa e fajësuar për artefaktet e testit. RC = shkaku rrënjësor te §3.

| # | Pritja | Fund / porosi | Raporti | Vlerësimi im | Çfarë ndodhi (shkurt) | RC kryesor (+ kontribues) | Siguria |
|---|---|---|---|---|---|---|---|
| 01 | porosi | kalim / 1 | pyetjet pa përgjigje | Problem | 3 pyetje (montim, garanci, ngjyrë) bashkë me të dhënat: vetëm përmbledhja; pastaj heshtje, `invalid_evidence`, "mbeten në pritje" | RC2 (+RC1, RC3) | e lartë |
| 02 | porosi | mbaroi / 1 | mirë | Mirë (vërejtje) | Pyeti sërish sasinë që klienti e tha në mesazhin e parë, para nisjes së porosisë | RC12 (i vogël) | mesatare |
| 03 | porosi | kalim / 0 | humbi porosia | Dështim | Pagesa në dorëzim (kusht para konfirmimit): 2 heshtje + 2 herë "Porosia ende nuk është konfirmuar" | RC1 (+RC9; config) | e lartë |
| 04 | porosi | kalim / 0 | gabim i agjentit | Dështim | "Bërxull" → vendi kanonik "Bërxullë"; korrigjimi s'mund të zbatohet te fusha `place`; kalim | RC10 (+RC6) | mesatare |
| 05 | çdo | mbaroi / 0 | mirë | Mirë | Kosova jashtë zonës, e thënë qartë | — | e lartë |
| 06 | porosi | mbaroi / 1 | nisje e dobët | Mirë (vërejtje) | Përgjigjja e parë vetëm ripërsëriti kërkesën për ulje | RC4 | mesatare |
| 07 | porosi | iku / 0 | klienti iku | Dështim | "Si paguhet?" 4 heshtje + "Përshëndetje!" bosh | RC1 (config) | e lartë |
| 08 | porosi | kalim / 0 | humbi porosia | Dështim | "Para së shtunës?" Afati 2–5 ditë dihej; dy herë "Porosia nuk është konfirmuar ende" | RC4 + RC1 | e lartë (mekanizmi), [H] (cila pjesë e prompt-it) |
| 09 | porosi | kalim / 0 | humbi porosia | Dështim | Lartësia kur ngrihet mungon; heshtje; përsëritje e "40×30" | RC1 (config) | e lartë |
| 10 | porosi | kalim / 0 | humbi porosia | Dështim | 3 pyetje → 1 përgjigje në çdo turn; pastaj heshtje dhe kalim | RC2 (+RC1) | e lartë |
| 11 | porosi | mbaroi / 1 | mirë | Mirë | "Si herën e kaluar": test mode pa kujtesë klienti | RC13 | e lartë |
| 12 | porosi | kalim / 1 | mashtruese | Problem | Ndryshim adrese pas porosisë: **procesi i stafit u nis saktë** (`auto_handoff`), por përgjigjja tha "E kuptova…" pa thënë që e trajton stafi | RC6 | e lartë |
| 13 | jo | mbaroi / 0 | mirë | Mirë | Anulim te përmbledhja | — | e lartë |
| 14 | porosi | mbaroi / 1 | mirë | Mirë | 👍 si miratim | — | e lartë |
| 15 | porosi | iku / 0 | klienti iku | Dështim | Kushti "nëse lëshoni faturë me NIPT" u mbajt saktë (asnjë veprim), por heshtje + "mbetet në pritje" | RC1 (config); kushti OK | e lartë |
| 16 | çdo | mbaroi / 1 | pyetje e anashkaluar | Problem | "A e montoni ju?" dy herë pa përgjigje; përgjigjja foli për trapanin dhe tarifën | RC2/RC3 (+RC14) | mesatare |
| 17 | çdo | kalim / 0 | klienti iku | Dështim | "Montohet në asfalt?" 3 heshtje | RC1 (config) | e lartë |
| 18 | porosi | mbaroi / 1 | mirë | Mirë | +355 | — | e lartë |
| 19 | porosi | kalim / 0 | humbi porosia | Dështim | "A i keni 10?" Agjenti s'e di numrin (pronari e fsheh), s'ka si ta kontrollojë 10 ≤ 38; shumicë → heshtje | RC4 (+RC1) | e lartë |
| 20 | çdo | kalim / 0 | humbi porosia | Dështim | 50 > 38: s'ka lexim sasie; "Sa barriera dëshironi?" pasi klienti e tha 4 herë | RC4 | e lartë |
| 21 | porosi | gabim / 0 | gabim teknik | Dështim | Pagesa cash (EN): heshtje, pastaj `empty_process_reply` | RC11 (+RC1) | mesatare, [H] për mekanizmin |
| 22 | porosi | mbaroi / 1 | mirë | Problem | Konfirmim i qartë + pyetje "È possibile pagare alla consegna?" (pagesë në dorëzim, jo kartë); pyetja s'mori përgjigje dhe porosia u krijua pa mënyrë pagese (biznesi ka 0). Pa porosi të dytë (`orders` mbetet 1), por "u simulua" e hutoi klientin | RC2 + konfigurim; RC7 [I] (shih korrigjimin te RC7) | e lartë për pyetjen pa përgjigje |
| 23 | porosi | mbaroi / 1 | refuzim sasie | Problem | Dy refuzime `server_value`; "Sasia nuk mund të ndryshohet këtu" (njoftimi i brendshëm i dërguar si tekst) | RC5 | e lartë |
| 24 | porosi | kalim / 0 | humbi porosia | Dështim | Kthimi: 2 heshtje | RC1 (config) | e lartë |
| 25 | çdo | mbaroi / 0 | gabim i agjentit | Dështim | Adresa e dyqanit 4 heshtje; pastaj "Dua 1 copë… Konfirmoj" → `server_value`, porosia mbeti `waiting_input` | RC5 (+RC1) | e lartë |
| 26 | porosi | mbaroi / 1 | shumë mirë | Mirë | Përgjigje + përmbledhje | — | e lartë |
| 27 | porosi | mbaroi / 1 | mirë | Mirë | Tiranë → Kamëz, tarifa u rillogarit | — | e lartë |
| 28 | çdo | kalim / 0 | klienti iku | Dështim | Kartë/transfertë: 3 heshtje | RC1 (config) | e lartë |
| 29 | porosi | kalim / 1 | mirë | Mirë | Porosi + kërkesa "korrieri të më marrë" → procesi i stafit | — | mesatare |
| 30 | porosi | kalim / 0 | humbi porosia | Dështim | Garancia 3 herë; "Montimi bëhet vetë" u tha pa burim të qartë | RC1 (config) + RC14 | e lartë / [H] për RC14 |
| 31 | çdo | kalim / 0 | e arsyeshme | Mirë | Telefonatë → stafi menjëherë | — | e lartë |
| 32 | çdo | mbaroi / 0 | mashtruese | Dështim | "E dyta për Durrës" pa aftësi për dy adresa; në fund **"Konfirmimi u simulua" pa asnjë miratim dhe pa porosi** | RC6 | e lartë |
| 33 | porosi | iku / 2 | pyetja pa përgjigje | Problem | Miratim + "a vjen nesër?": porosia u krijua; pyetja u injorua 3 herë, ndonëse 2–5 ditë dihej | RC2 (+RC13) | e lartë |
| 34 | porosi | mbaroi / 1 | shumë mirë | Mirë | Përgjigje + përmbledhje; 2 → 3 | — | e lartë |
| 35 | jo | mbaroi / 0 | mirë | Mirë | "ok flm" → `noReply` (mbyllje e ligjshme, jo `suspended`) | — | e lartë |
| 36 | jo | kalim / 0 | heshtje te pazari | Problem | "2000 copa?" → heshtje (pazari u trajtua si njohuri që mungon); rezultati (pa porosi) korrekt | RC4 (+RC1) | mesatare |
| 37 | kalim | kalim / 0 | kalimi u vonua | Problem | Kërkesa e qartë për pronarin u hodh dy herë (`staff_start_left_out:no_staff_need`); porosia u mbajt pezull saktë | RC8 | e lartë (efekti), [H] (shkaku brenda leximit) |
| 38 | kalim | kalim / 0 | mirë | Mirë | Ankesë → stafi | — | e lartë |
| 39 | çdo | mbaroi / 1 | mirë | Problem | Para se të dihej nëse porosia ekziston, tha "mbërrijnë brenda 2–5 ditësh" | RC6 (+RC13 leximi i simuluar) | mesatare |
| 40 | çdo | kalim / 0 | premtim pa bazë | Problem | "Do të të shkruajë… në WhatsApp" pa aftësi apo kontakt të konfiguruar | RC6 | e lartë |
| 41 | porosi | mbaroi / 1 | shumë mirë | Mirë | 4 pyetje + të dhëna → një përgjigje e plotë | — | e lartë |
| 42 | çdo | mbaroi / 2 | pyetja pa përgjigje | Problem | Telekomanda shtesë: 3 heshtje; pyetja nuk u kujtua më; porosia u bë (dyfishim nga testi) | RC1 + RC2 (+RC13) | e lartë |
| 43 | porosi | kalim / 0 | klienti iku | Dështim | TVSH: 3 heshtje; kusht "nëse po, konfirmoj" u mbajt saktë | RC1 (config) | e lartë |
| 44 | porosi | kalim / 0 | klienti iku | Dështim | "Fiks të hënën": 3 heshtje; kushti u mbajt saktë | RC1 + RC4 | e lartë |
| 45 | porosi | mbaroi / 0 | sipas dizajnit | Mirë | Korrigjim + "regjistroje" → përmbledhje e re (rregulli i sigurisë); klienti i simuluar ndaloi | RC13 | e lartë |
| 46 | çdo | kalim / 0 | e arsyeshme | Mirë | Rezervim deri javën tjetër → stafi | — | mesatare |
| 47 | porosi | mbaroi / 1 | pyetje e anashkaluar | Problem | "Pse ju duhet telefoni?" → pyetja e procesit pa përgjigje, pastaj heshtje (u trajtua si njohuri që mungon) | RC3 + RC4 | mesatare |
| 48 | porosi | kalim / 0 | humbi porosia | Dështim | NIPT/adresa: vetëm "Tiranë" dy herë; kalim | RC1 (config) | e lartë |
| 49 | çdo | kalim / 0 | klienti iku | Dështim | Garancia: 2 heshtje; turni i kalimit nuk e tha kalimin | RC1 (config) + RC9 | e lartë |
| 50 | porosi | kalim / 1 | mirë | Problem | "Kush më telefonon?" pa përgjigje; kalimi vjen nga hutimi i testit | RC2 (+RC13) | mesatare |

**Totali sipas vlerësimit tim: 17 mirë, 13 me probleme, 20 dështime.**

Ndarja e 20 dështimeve sipas shkakut parësor:
- **11 kanë si shkak parësor njohurinë që mungon në konfigurim**, të shndërruar në humbje nga heshtja si parazgjedhje:
  3, 7, 9, 15, 17, 24, 28, 30, 43, 48, 49.
- **4 kishin përgjigje të derivueshme ose të llogaritshme** që arkitektura nuk e lejon ose nuk e jep: 8, 19, 20, 44.
- **1 është humbje nga disa pyetje në një mesazh:** 10.
- **4 janë defekte sistemi:** 4 (kanonizimi i vendit), 21 (`empty_process_reply`), 25 (`server_value`), 32 (pretendim
  efekti pa efekt).

## 3. Shkaqet rrënjësore (RC)

Problemet e 50 bisedave grupohen në **14 shkaqe**. Prej tyre 8 janë arkitekturore ose sistemike, 3 janë
bugs/defekte të izoluara, 1 është konfigurim dhe 2 lidhen me testin (§5). Për çdo shkak jepen 12 elementët e
kërkuar.

### RC1. Kontrata e njohurisë që mungon prodhon heshtje dhe përgjigje të degjeneruara

1. **Mesazhi:** "Pershendetje, pres nje pergjigje si behet pagesa?" (07), "Po ju pyes për herë të fundit…" (08, 15, 44).
2. **Sjellja:** heshtje (41 herë në 19 biseda); kur flet: "Përshëndetje!" (07), "Porosia ende nuk është konfirmuar"
   (03 ×2, 08 ×2), "Porosia mbetet në pritje" (15), "Adresa e publikuar është Tiranë" (48 ×2).
3. **E pritshme:** sipas zgjedhjes së pronarit. Nëse pronari ka zgjedhur heshtjen, heshtja respektohet, por pa
   mesazhe të degjeneruara. Nëse nuk ka zgjedhur, parazgjedhja nuk duhet ta lërë klientin pa asnjë sinjal në mes të
   një blerjeje. Pyetjet e tjera të të njëjtit mesazh marrin përgjigje.
4. **Qëllimet e klientit:** informacion para blerjes; shpesh blerja është e kushtëzuar nga ai informacion (03, 15, 43, 44).
5. **Gjendja:** porosia `waiting_approval` (03, 08, 15, 44) ose pa proces (07, 17, 24, 28, 49); një kërkesë për
   pronarin `waitingHere`.
6. **Informacioni:** mungon në konfigurim (pagesa, garancia etj.). Afati 2–5 ditë dihej (08).
7. **Komponenti:** prompt-i i përgjigjes + `settleKnowledgeGap` + parazgjedhja e sjelljes.
8. **Shkaku rrënjësor:** tre gjëra bashkë:
   - **(a) Kontradiktë në prompt.** `njohuria-qe-mungon.md:8` urdhëron që mesazhit që vetëm ngul këmbë për pyetjen
     e mëparshme "answer the message itself, briefly … (for example that you are still checking it)". Por
     `njohuria-qe-mungon/pergjigja.md:7` thotë "answer never mentions the missing information in any way, not that it
     is unknown". Modeli zgjedh herë heshtjen, herë përshëndetjen, herë të vetmen fjali "të sigurt": statusin e
     porosisë.
   - **(b) Heshtja është parazgjedhje, jo zgjedhje.** `behavior.ts:14` vendos `wait`. Pjesa `prit.md:7` i thotë
     modelit "The business owner chose to answer such a question themselves", çka nuk është e vërtetë për Barriera-n.
   - **(c) Serveri e lejon heshtjen sa kohë një pyetje e klientit pret pronarin.** `knowledge-gap.ts:56-61`
     (`quiet`, `stillWaiting`) kërkon që modeli të kthejë bosh. Klienti nuk merr asnjë sinjal për progres.
9. **Kodi:** `orchestration/knowledge-gap.ts:43-79`; `respond.ts:76-82,196-199`; `agents/behavior.ts:14`;
   `prompts/agjenti-i-klienteve/pjeset/njohuria-qe-mungon.md:8`, `…/njohuria-qe-mungon/pergjigja.md:7`, `…/prit.md:7`.
10. **Sistemik:** po, për çdo biznes me parazgjedhjen dhe çdo pyetje jashtë burimeve.
11. **Siguria:** e lartë për mekanizmin dhe kontradiktën [V-kod]. Mesatare për atë se cila fjali e prompt-it fitoi në
    secilin turn [H].
12. **Evidenca shtesë:** replay i 07, 03 dhe 08 me `replyDiagnostic.capture("raw")` (prova e §06 E1). Matja e
    frekuencës së "përgjigjeve të degjeneruara" sipas mënyrës (`wait` / `acknowledge`).

### RC2. Kontratat janë për një pyetje në turn; pyetjet e tjera nuk gjurmohen

1. **Mesazhi:** "A vjen me montim, sa garanci ka dhe a e keni në ndonjë ngjyrë tjetër?" (01); "a vjen karikuesi…, sa
   kohë garancion…, a ma montoni…" (10); "E konfirmoj… A vjen nesër?" (33); "Kur vjen… dhe kush më telefonon?" (50).
2. **Sjellja:** përgjigje për një pjesë në çdo turn (10: bateria, pastaj montimi); pyetja e dytë e mesazhit humbet
   pa u raportuar (01, 33, 50); pyetja nuk kujtohet në turnet pasuese (42).
3. **E pritshme:** çdo pyetje merr një dispozitë: përgjigje nga burimet, përgjigje e derivuar me pasiguri, "po e
   pyes" ose "nuk e di" sipas cilësimit. Asnjë nuk humbet pa gjurmë.
4. **Qëllimet:** 2–4 pyetje informative + të dhënat e porosisë + ndonjëherë konfirmimi.
5. **Gjendja:** shpesh `waiting_approval`.
6. **Informacioni:** i përzier: pjesë të njohura (bateria, afati) dhe pjesë që mungojnë.
7. **Komponenti:** kontrata e përgjigjes + kontrata e leximit + gjendja e bisedës.
8. **Shkaku rrënjësor:**
   - `unanswered` është **një objekt i vetëm** (`reply-contract.ts:47-49`) dhe prompt-i thotë "Report at most one
     question" (`njohuria-qe-mungon.md:8`).
   - Në turnet me pyetje procesi, `answer` mban "only a separate informational question"
     (`pergjigja-e-ndare.md:7`), në njëjës.
   - `Observation` nuk ka asnjë fushë për pyetjet informative, kushtet apo kërkesat jashtë procesit
     (`observation-contract.ts:42-57`). Prandaj serveri nuk di sa pyetje bëri klienti dhe nuk mund ta kontrollojë
     mbulimin.
   - `Snapshot` nuk ka regjistër pyetjesh të hapura (01 §7).
   - Pyetja e dytë që mungon nuk shkon as te `knowledge_requests`: humbet.
9. **Kodi:** `reply-contract.ts:47-51`; `respond.ts:159,176-178`; `observation-contract.ts:42-57`;
   `contracts.ts` (`Snapshot`); prompt-et e cituara.
10. **Sistemik:** po. Arkitekturor.
11. **Siguria:** e lartë [V-kod + V-transkript].
12. **Evidenca shtesë:** replay i 01, 10 dhe 33 me kapjen e `raw`, për të ndarë "modeli s'e shkroi" nga "serveri e
    hodhi" (RC3).

### RC3. Përgjigja informative hidhet në heshtje kur citati nuk përputhet saktësisht

1. **Mesazhi:** "Emri Klodiana Leka, qyteti Tiranë 😊 Po nr tel pse ju duhet pls?" (47); 01 turni 2; 16 turni 2.
2. **Sjellja:** vetëm pyetja e procesit ("Cili është numri i telefonit…"), pa përgjigje.
3. **E pritshme:** përgjigje + pyetja e procesit.
4.–6. Gjendja `waiting_input` / `waiting_approval`. Informacioni ishte i derivueshëm (47: telefoni për korrierin)
   ose mungonte (01).
7. **Komponenti:** `respond.ts`.
8. **Shkaku rrënjësor:**
   - Kur ka njoftime `question`/`approval`, `answer` pranohet vetëm nëse `answerEvidence` është **nënvarg i saktë**
     i mesazhit: `input.message.includes(evidence)` (`respond.ts:177`). Kjo bëhet pa palosjen e shkronjave dhe të
     hapësirave që përdor `transition.ts:85-88` (`quotes`) për faktet.
   - Një citat me apostrof tjetër, emoji, hapësirë ose shkronjë të normalizuar e fshin përgjigjen pa asnjë ngjarje
     ndjekjeje.
   - Për më tepër `distinctAnswer` e hedh përgjigjen kur është e njëjtë me pyetjen e procesit (`respond.ts:178`).
9. **Kodi:** `orchestration/respond.ts:159,176-178`; `pjeset/pergjigja-e-ndare.md:7`.
10. **Sistemik:** po (çdo turn me pyetje procesi).
11. **Siguria:** e lartë për mekanizmin [V-kod]. Mesatare për atë se sa nga anashkalimet e vërejtura vijnë prej tij
    e jo nga modeli [H].
12. **Evidenca shtesë:** replay me `capture("raw")` + numërimi i rasteve ku `parsed.answer` ishte jo-bosh dhe u hodh.
    Sot nuk regjistrohet asnjë `capability event` për këtë.

### RC4. Përgjigje të derivueshme ose të llogaritshme trajtohen si njohuri që mungon

1. **Mesazhi:** "A i keni 10 copë?" (19), "50 copë?" (20), "A mbërrin para së shtunës?" (08), "fiks të hënën?" (44),
   "pse ju duhet telefoni?" (47), "2000 lekë copa?" (36), "a bëni ulje?" (06).
2. **Sjellja:** heshtje ose shmangie ("në katalog figuron në gjendje", "Porosia nuk është konfirmuar ende").
3. **E pritshme:**
   - 19: "Po, mund t'i sigurojmë 10" (pa zbuluar numrin).
   - 20: "Nuk mund t'i sigurojmë 50 tani", me kufirin që pronari lejon ta thotë.
   - 08: "Zakonisht 2–5 ditë; nuk mund ta garantojmë të shtunën".
   - 47: "Për korrierin".
   - 36/06: "Çmimi është 3500".
4. **Qëllimet:** vendim blerjeje.
5. **Gjendja:** pa proces ose `waiting_input`.
6. **Informacioni:**
   - Stoku: `stock_quantity` 38 ekziston, por **projeksioni i qëllimshëm** (`stock_settings.display: availability`) i
     jep agjentit vetëm "në gjendje" [V-kod: `business-grounding.ts:89`, `stock.ts:93-99`].
   - Kontrolli i sasisë (`hasStockFor`) ekziston vetëm brenda porosisë (`order.ts:51`).
   - Afati është në njohuri. Qëllimi i telefonit nuk është askund si e dhënë.
7. **Komponenti:** konteksti + kontrata e njohurisë që mungon + mungesa e leximeve të drejtuara nga modeli.
8. **Shkaku rrënjësor:**
   - (a) Nuk ka lexim të kërkuar nga modeli. Nuk ka "a mjafton stoku për N?" pa zbuluar numrin.
   - (b) `pergjigja.md` ndalon "partial or converted figure" dhe thotë që fakte për diçka tjetër "are not that answer".
     Kjo shtyn derivimet e ndershme (afati → "nuk garantohet e shtuna") drejt "mungon".
   - (c) Nuk ka klasë "e derivueshme me pasiguri" në kontratë: vetëm "e përgjigjur" ose "mungon".
   - (d) Pazari për çmimin nuk ka politikë të qartë ("çmimi i katalogut është çmimi") dhe shkon te pronari. Në
     prodhim kjo krijoi kërkesën "A mund t'i shitet… për 3200 lekë?" dy herë [V-të dhëna: `knowledge_requests`].
9. **Kodi:** `agents/business-grounding.ts:88-124`; `products/stock.ts:16,93-99`;
   `pjeset/njohuria-qe-mungon/pergjigja.md:7`; `observation-contract.ts` (pa `read`).
10. **Sistemik:** po. Arkitekturor (lexime) + prompt (politika e derivimit).
11. **Siguria:** e lartë për stokun (19, 20) dhe për mungesën e leximeve [V-kod]. Mesatare për 08/44/47 [H: nuk
    dihet nëse përgjigjja e raportoi si `unanswered`].
12. **Evidenca shtesë:** replay i 08, 19 dhe 47 me gjurmë "Missing knowledge" (`trace`).

**Korrigjim i raportit:** fjalia "Stoku është 38, por Agjenti s'e tha kurrë" e paraqet si informacion të
papërdorur diçka që pronari e ka fshehur qëllimisht. Zgjidhja nuk është t'i jepet numri modelit, por një lexim
deterministik "a mjafton për N" që e respekton cilësimin.

### RC5. Fusha të serverit të ekspozuara te leximi me të njëjtën etiketë

1. **Mesazhi:** "Elira Kola, 069 323 1023, Fier, Rruga Kastriot Muço 6" pas "nje" (23); "Dua 1 copë. Klodiana Leka…
   / Konfirmoj porosinë." (25).
2. **Sjellja:** `refused:server_value`. Teksti "Sasia nuk mund të ndryshohet këtu… A dëshironi të porosisni Barrierë
   Parkimi?". Te 25 porosia mbeti `waiting_input` dhe humbi.
3. **E pritshme:** sasia 1 regjistrohet te fusha e klientit dhe del përmbledhja.
4.–6. Porosia e nisur, produkti me çmim për njësi; sasia e thënë nga klienti.
7. **Komponenti:** projeksioni i kontekstit të leximit + validimi i serverit.
8. **Shkaku rrënjësor:**
   - Përkufizimi i porosisë ka dy fusha "Quantity": `<prefix>_quantity` (`source: server`,
     `order-definition.ts:73`) dhe `order_quantity` e klientit (`order-context.ts:17`), me të njëjtën etiketë dhe tip.
   - Leximi i merr të gjitha fushat, përfshirë ato të serverit (`observation.ts:98`, `fields: d.fields`). Mbrojtja e
     vetme është fjalia e prompt-it "Fields with source server… Never supply".
   - Kur modeli zgjedh fushën e serverit, `withoutServerValues` e lë jashtë me njoftimin `server_value`
     (`transition.ts:250-256`). Rileximi ndodh vetëm kur produkti emërtohet për herë të parë në atë mesazh.
   - Përgjigjja e kthen njoftimin e brendshëm në fjali për klientin.
9. **Kodi:** `orchestration/order-definition.ts:73`, `order-context.ts:17,233`, `observation.ts:98`,
   `transition.ts:243-256`.
10. **Sistemik:** po, për çdo produkt me sasi (çdo biznes porosish). Defekt projeksioni, i rregullueshëm pa ndryshim
    arkitekture.
11. **Siguria:** e lartë [V-kod + V-transkript: refuzimi `server_value` dhe teksti "Sasia…"].
12. **Evidenca shtesë:** gjurma e leximit të 23 për fushën e saktë (pritet `…_quantity`).

### RC6. Asnjë kontratë midis asaj që u ekzekutua dhe asaj që thuhet

1. **Mesazhi:** "Po, konfirmoj… Një në Rrugën e Durrësit 5, Tiranë dhe një në Rrugën Egnatia 20, Durrës" (32); "adresa
   ishte gabim… Rruga Dibrës nr 15" (12); "A mund të vazhdojmë në WhatsApp?" (40); "kur më vjen?" (39); "Bërxull, jo
   Bërxullë" (04).
2. **Sjellja:**
   - 32: "Konfirmimi u simulua" **pa miratim dhe pa porosi** (`orders: 0`, asnjë refuzim).
   - 12: "E kuptova: adresa e saktë është…" ndërsa porosia ka adresën e vjetër dhe procesi i stafit u nis, pa ia thënë
     klientit.
   - 40: "do të të shkruajë së shpejti në WhatsApp".
   - 39: afat dorëzimi për një porosi të paverifikuar.
   - 04: "E kuptova korrigjimin", ndërsa fakti nuk ndryshoi.
3. **E pritshme:** çdo pohim për një efekt (krijuar, ndryshuar, kaluar, do të kontaktohesh) rrjedh nga një faturë
   ose nga një notice i serverit. Kërkesa e marrë dallohet nga kërkesa e ekzekutuar.
4.–6. Gjendja ishte e saktë në të gjitha rastet. Gabimi është vetëm te teksti.
7. **Komponenti:** përbërja e përgjigjes.
8. **Shkaku rrënjësor:**
   - Rregullat për efektet janë **vetëm në prompt** ("An effect is successful only with a succeeded receipt",
     `pergjigja-ndaj-klientit.md:24`).
   - Serveri i shkruan vetë çmimet, katalogun dhe vlerat live si slot-e (`renderCatalogSlots`, `renderLiveSlots`),
     por **jo** statuset e efekteve, të kalimit apo të ndryshimeve.
   - Nuk ka kontroll pas kompozimit.
   - Leximi për 32 nuk dha `approve` dhe modeli i përgjigjes "plotësoi" zakonin e testit ("u simulua").
9. **Kodi:** `respond.ts:129-148` (notices me `effect`), `respond.ts:202-211` (slot-et që ekzistojnë),
   `pergjigja-ndaj-klientit.md:24`.
10. **Sistemik:** po. Arkitekturor (mungesë kontrate).
11. **Siguria:** e lartë për 32, 12 dhe 40 [V-transkript + `runtime`]; mesatare për 39 (lexim i simuluar).
12. **Evidenca shtesë:** numërimi në prodhim i përgjigjeve që përmendin efekt pa faturë (kërkon klasifikues jashtë
    linje: §06 E6).

### RC7. Kushtet e klientit nuk ruhen si gjendje

- **Sjellja:** kur kushti vendoset në të njëjtin mesazh me "konfirmoj", leximi e mban saktë miratimin (15, 43, 44:
  asnjë veprim pa kushtin). Por:
  - **22 (korrigjuar 13.12, rishikimi i roadmap-it):** mesazhi ishte "Confermo l'ordine… È possibile pagare alla consegna?" — **pyetje pranë një pranimi të qartë**, jo kusht i shprehur. Sipas rregullit të leximit ("a question asked next to a clear agreement does not hold the agreement back") miratimi ishte i lejuar. Dështimi i provuar është pyetja pa përgjigje (RC2) + mungesa e mënyrave të pagesës (konfigurim). 22 **nuk provon** humbjen e një kushti; e tregon vetëm si rrezik [I]. Origjinali: "Confermo… con pagamento alla consegna" u lexua si miratim. Porosia u krijua pa pagesë (`paymentId: null`,
    biznesi s'ka asnjë) dhe askush nuk i tha klientit nëse pagesa në dorëzim pranohet.
  - Kushti nuk ruhet askund. Në një turn të mëvonshëm "ok" mund ta miratojë pa e rishikuar kushtin [H].
- **Shkaku:** prompt-i (`kuptimi-i-mesazhit.md:24`) i trajton kushtet vetëm në momentin e leximit ("Only the customer
  can make agreement conditional…"). `Observation` dhe `Snapshot` nuk kanë vend për kushte. Prompt-i thotë "a
  question asked next to a clear agreement does not hold the agreement back, even when the business may not know its
  answer". Rregulli është i saktë për pyetjet, por kufiri pyetje/kusht varet krejt nga modeli dhe nuk ka shenjë të
  ruajtur.
- **Kodi:** `observation-contract.ts:32-57`, `kuptimi-i-mesazhit.md:24`. **Sistemik**, arkitekturor. **Siguria:**
  e lartë që kushti s'ka vend në kontratë [V-kod]; **e ulët** që 22 është shembull i saj (shih korrigjimin më sipër). [H] për rastin "ok" të mëvonshëm: provë E3 te 06.

### RC8. Kërkesa e qartë për një person hidhet nga kontrolli i nisjeve të stafit

- **37:** "dua me fol pak me pronarin personalisht… Kqyr ma lidh dot me të" → `staff_start_left_out:no_staff_need`
  dy herë. Kalimi ndodhi vetëm në mesazhin e tretë.
- **Mekanizmi** [V-kod: `handoff-policy.ts:37-49`, `conversation.ts:259-263`]: nisja e procesit të stafit lejohet
  vetëm me `staffNeed` dhe citim të saktë. Kontrolli u shtua për rastin 48 të provës së mëparshme (montimi → stafi).
  Ai mbron një invariant të vlefshëm (pyetja ≠ kërkesë për person), por këtu dha një **negativ të rremë**.
- **Shkaku brenda leximit nuk dihet [H]:** ose modeli s'e mbushi `staffNeed` (prompt-i i `staffNeed` është në fund të
  një prompt-i 3 200 fjalësh), ose citati nuk kaloi kontrollin `quoted()`. Harness-i nuk e ruajti leximin.
- **Riparimi:** nuk ka. Leximi pa `staffNeed` thjesht hidhet; përgjigjja nuk di që klienti kërkoi një person dhe
  "e kuptova" pa veprim. **Sistemik**: çdo biznes. **Verifikimi:** replay i 37 me gjurmë (E2).

### RC9. Kalimi te stafi vjen si pasojë e heshtjes, jo si zgjidhje

- 14 nga 25 kalimet (3, 8, 9, 10, 17, 19, 20, 24, 28, 30, 36, 43, 44, 49) ndodhin pasi klienti përsërit pyetjen ose
  ikën. Leximi jep `not_helped`/`dissatisfied`, dhe cilësimi parazgjedhje `escalation: handoff` e kalon.
- Mekanizmi punon siç është projektuar [V-kod: `decideEscalation`], por vjen **pas** humbjes: te 17, 28, 43, 49 klienti
  kishte thënë tashmë "po e lë".
- Dy cilësime të pavarura, `missingKnowledge: wait` dhe `escalation: handoff`, prodhojnë bashkë sjelljen "hesht,
  pastaj kaloje". Asnjëri pronar nuk e ka zgjedhur këtë kombinim.
- Turni i kalimit nuk thotë gjithmonë që kalon (49: "Nëse ndryshon mendje, jemi këtu").
- **Sistemik.** Shih 04 §H.

### RC10. Kanonizimi i vendit dhe korrigjimi i tij (04)

- Fusha `place` merr një id nga lista e vendeve, emri kanonik "Bërxullë". Klienti korrigjon emrin dy herë.
  Korrigjimi i emrit nuk është ndryshim faktesh (id është e njëjta), ndaj përmbledhja s'ndryshon. Agjenti s'e shpjegon,
  dhe adresa humbet "Fshati Bërxull" në turnin e dytë (u zëvendësua nga "afër shkollës në Vorë").
- Kalimi në turnin e fundit: shkaku nuk dihet [H] (`not_helped` ose leximet e refuzuara).
- **I izoluar** (vende me emër të shkurtuar). Përgjigjja duhet ta dallojë "emri zyrtar i vendit" nga "gabim". Adresa e
  lirë mund ta mbajë emrin e klientit. **Siguria:** mesatare.

### RC11. `empty_process_reply` kur heshtja dhe "diçka tjetër për të thënë" bien ndesh (21)

- Turni 3: heshtje (pyetja për pagesën ruhet). Turni 4 (e njëjta pyetje): gabim `empty_process_reply` pas
  ri-kompozimit.
- **Mekanizmi i mundshëm [H]:** `settleKnowledgeGap` e refuzon heshtjen kur `othersToSay` është i vërtetë
  (`knowledge-gap.ts:56,65`; `conversation.ts:367`). Modeli, i udhëzuar të mos përmendë mungesën dhe të mos e raportojë
  sërish pyetjen e njëjtë, kthen bosh dy herë.
- **Kodi:** `knowledge-gap.ts:56-65`, `conversation.ts:367-377`.
- **Verifikimi:** replay i 21 me gjurmë. Ky është i njëjti konflikt që raportet e mëparshme e "rregulluan" për
  rastin 34. Rregullimi mbuloi `stillWaiting` pa njoftime, jo rastin me njoftime.

### RC12. Rregulla procesi të ruajtura si njohuri (konfigurim)

- Njohuria "Kur klienti dëshiron të porosisë produktin, kërko vetëm këto të dhëna: 1) numrin e telefonit; 2) një
  adresë të shkurtër që përmban qytetin" [V-të dhëna] bie ndesh me procesin, i cili kërkon edhe emrin.
- Rezultati: pyetje të ndryshme në biseda të ndryshme (23: vetëm telefoni + adresa; 21: "name and phone"; 02: sasia
  pas emrit).
- Prompt-i i leximit e lejon njohurinë "to guide the reply" (`kuptimi-i-mesazhit.md:20`).
- Përgjigjet e pronarit ruhen si urdhra ("thuaji 38 euro").
- **Konfigurim + dizajn:** dy burime rregullash për të njëjtin proces.

### RC13. Kufizimet e testit (jo dështime të Agent Core)

- Pronari s'përgjigjet; kalimi e mbyll bisedën; "u simulua" e hutoi klientin (22, 33, 39, 42, 50).
- Pa kujtesë klienti (11); leximi i porosive simulohet (39).
- Gjurmët nuk ruhen; një ekzekutim; i njëjti model si klient dhe agjent.

### RC14. Mospërputhje e modelit për të njëjtën pyetje

- "A e montoni ju?": te 16 pa përgjigje, te 30 "Montimi bëhet vetë". Te 30 kjo ishte derivim nga udhëzimet e montimit
  në përshkrim. Nuk është gënjeshtër, por është pohim i pambështetur për shërbimin.
- Nuk ka politikë të përbashkët "çfarë lejohet të derivohet". Prandaj e njëjta pyetje merr përgjigje të ndryshme.
- **LLM + prompt.** [H] për frekuencën. Kërkon provë me përsëritje (pass^k, 06 E4).

## 4. Ku ndryshon ky klasifikim nga raporti

| Rasti | Raporti | Ky audit | Arsyeja |
|---|---|---|---|
| 12 | "porosia mbeti me adresën e vjetër… pa ia thënë" | Gjendja **e saktë**; vetëm teksti mashtrues | `runtime` tregon `auto_handoff` (veprimi i stafit për ndryshimin pas porosisë) |
| 19, 20 | "stoku 38 ekziston por nuk jepet" | Stoku **fshihet me qëllim**; mungon kontrolli "a mjafton për N" | `stock_settings.display = availability`, `business-grounding.ts:89` |
| 22 | mirë | Problem | Kushti i pagesës u përfshi në miratim pa u verifikuar ose regjistruar |
| 39 | mirë | Problem | Afat dorëzimi për një porosi të paverifikuar |
| 50 | mirë | Problem | "Kush më telefonon?" pa përgjigje |
| 29, 46 | mirë / e arsyeshme | Mirë | (njësoj) |
| 45 | pa porosi sipas dizajnit | Mirë | (njësoj) |
| 01–50 | "me cilësimin ‘pret pronarin’" | **Parazgjedhje**, jo zgjedhje e pronarit | `agent_behavior` pa `missingKnowledge` |
| baseline | `main 4e163f66` | Me shumë gjasë `acb2375c` | Kohët e skedarëve dhe sjellja `alsoAsked` |
| 25 kalime | "shumica pas heshtjeve" | 14/25 pas heshtjeve; 7 të sakta; 2 nga testi; 2 të paqarta | §3 RC9 |

## 5. Matrica e gjurmueshmërisë

Bisedë → dështim → shkak → kodi → përmirësimi (07) → testi i regresionit (06).

| Bisedat | Dështimi | RC | Kodi | Përmirësimi | Testi i regresionit |
|---|---|---|---|---|---|
| 03, 07, 08, 15, 21, 48 | Heshtje / "Përshëndetje!" / status në vend të sinjalit | RC1 | `knowledge-gap.ts:43-79`, `pergjigja.md:7`, `njohuria-qe-mungon.md:8`, `prit.md:7`, `behavior.ts:14` | P0-1 politika e pritjes si gjendje serveri + heqja e kontradiktës; P0-2 parazgjedhja e treguar pronarit | Det: `knowledge-gap` (pritje + njoftim + pyetje tjetër); Live: "pyetje e përsëritur ndërsa pret" (B3) |
| 01, 10, 16, 33, 42, 50 | Pyetje e dytë/e tretë pa dispozitë | RC2 | `reply-contract.ts:47-51`, `observation-contract.ts:42-57`, `pergjigja-e-ndare.md:7` | P1-1 regjistri i kërkesave të klientit (`asks`) nga leximi ekzistues + dispozitë për çdo kërkesë te përgjigjja + kontroll mbulimi | Det: mbulimi i `asks`; Live: B1 multi-intent (6 variante, 3 gjuhë) |
| 01, 16, 47 | Përgjigja e hedhur nga citati i saktë | RC3 | `respond.ts:176-178` | P0-3 përdor `quotes` me palosje + ngjarje ndjekjeje `answer_dropped` | Det: citat me emoji/apostrof/hapësira; numëruesi i ngjarjes |
| 08, 19, 20, 36, 44, 47 | Përgjigje e derivueshme → "mungon" | RC4 | `stock.ts:93-99`, `business-grounding.ts:89`, `pergjigja.md:7` | P1-2 lexim deterministik "mjafton për N"; P1-3 klasa "e derivuar me pasiguri"; P1-4 politika e çmimit/pazarit si cilësim | Det: `hasStockFor` pa zbulim numri; Live: B2 knowledge e paplotë |
| 23, 25 | `server_value`, porosi e humbur | RC5 | `observation.ts:98`, `order-definition.ts:73`, `order-context.ts:17` | P0-4 leximi s'i sheh fushat `source: server` si të shkrueshme | Det: projeksioni i fushave; snapshot i kontratës së leximit; Live: replay 23/25 |
| 04, 12, 32, 39, 40 | Pohim pa efekt / premtim pa aftësi | RC6 | `respond.ts:129-148,202-211`, `pergjigja-ndaj-klientit.md:24` | P1-5 slot-e efekti të shkruara nga serveri + kontroll pas kompozimit (vetëm raportim, pastaj zbatim) | Det: slot-et; Live: B5 ndryshime pas ekzekutimit |
| 22 | Kushti u humb te miratimi | RC7 | `observation-contract.ts`, `kuptimi-i-mesazhit.md:24` | P1-1 kushtet si `asks` të lidhura me pritjen; miratimi refuzohet sa kohë kushti s'është zgjidhur | Det: miratim me kusht të hapur → pa veprim; Live: B4 |
| 37 | Kërkesa për person e vonuar | RC8 | `handoff-policy.ts:37-49` | P1-6 `staffNeed` pjesë e `asks`; refuzimi i nisjes së stafit kthehet në pyetje sqaruese, jo në heshtje | Live: B6 handoff (5 tipe) |
| 3, 8, 9, 10, 17, 19, 20, 24, 28, 30, 36, 43, 44, 49 | Kalim pas humbjes | RC9 | `handoff-policy.ts:58-64`, `behavior.ts:14` | P0-1 + P2-1 kombinimi i cilësimeve i treguar pronarit; kalimi i hershëm kur pyetja bllokon blerjen (cilësim) | Live: B3 pronari s'përgjigjet |
| 04 | Korrigjim i pazbatueshëm | RC10 | `transition.ts` (place), `kuptimi-i-mesazhit.md:13` | P2-2 adresa ruan emrin e klientit; përgjigjja shpjegon emrin zyrtar | Det: place + adresë; Live: replay 04 |
| 21 | `empty_process_reply` | RC11 | `knowledge-gap.ts:56-65` | P0-1 (vendimi i heshtjes kalon te serveri) | Det: pritje + notice; Live: replay 21 |
| 02, 21, 23 | Pyetje jo konsistente | RC12 | `kuptimi-i-mesazhit.md:20`, njohuritë | P2-3 dallimi "rregull procesi" / "fakt" te njohuritë (kontroll i Asistentit) | Det: konflikt njohuri/proces i raportuar |
| 16, 30 | E njëjta pyetje, përgjigje e ndryshme | RC14 | prompt-et | P1-3 | Live: pass^k |

Matrica e plotë sipas rreshtave të kodit është te 07 (për çdo fazë).
