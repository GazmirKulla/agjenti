# Barriera: 50 biseda porosie (baseline, 12 dhjetor 2026)

Baseline para ndryshimeve për kalimin te stafi (handoff) dhe pranimin e pjesshëm të fakteve.

- Kodi: main `958912af` (pas rregullimit të sasisë në nisjen e porosisë).
- Biznesi: barriera (`07c3b41e-…`), një produkt (Barrierë Parkimi, 3500 ALL, njësia “Cope”, stok 38). Njohuritë, çmimet
  dhe konfigurimi nuk u ndryshuan.
- Modaliteti: test i izoluar (`processAgentTurn` me `mode: "test"`). `order.create` simulohet: asnjë porosi reale,
  asnjë mesazh, asnjë njoftim te pronari.
- Agjenti: modeli i biznesit për rolin `customer` (`gpt-5.6-luna`). Klienti: i njëjti model si simulues adaptiv me
  50 persona (stili × provokimi × mënyra e dhënies së të dhënave; shih `harness/`). Të dhënat e klientëve janë sintetike.
- Maksimumi 16 mesazhe nga klienti; 10 biseda paralelisht.

## Rezultati (runs/baseline/summary.json)

| Rezultati | Sa |
|---|---|
| Porosi e krijuar (e simuluar) | 41 / 50 |
| Kaloi te stafi | 5 (1, 5, 15, 35, 48) |
| `empty_process_reply` (pyetja që pret pronarin, e përsëritur) | 3 (16, 34, 36) |
| Gabim teknik (leximi i moduleve) | 1 (32) |

Kosto: 7 913 300 token hyrës (0 cached), 220 956 dalës, ≈ $1.85 (agjenti + simuluesi).
Të 41 porositë kishin sasinë, emrin, telefonin, qytetin dhe adresën e klientit (rasti 6: emri u ruajt me emoji).
Lexime të refuzuara te porositë e suksesshme: `invalid_fact` te 25, 27, 29 (telefon i paplotë në të njëjtin mesazh
me të dhëna të vlefshme), `server_value` te 8 dhe 11.

## Struktura

- `runs/baseline/conv-NN.json`: persona, rezultati, porosia (hyrja e `order.create`), transkripti me refuzimet.
- `runs/pilot/`: prova e parë me 2 biseda.
- `harness/`: skripti i baseline-it (`baseline-adaptive.live.test.ts.txt`, i ruajtur si `.txt`), dhe pas ndryshimit
  `agent.ts` (agjenti në test mode + kufiri i buxhetit), `replay.live.test.ts` (rishfaq mesazhet e ruajtura të klientit)
  dhe `scenarios.live.test.ts` (5 biseda të reja me pritje deterministe). Ekzekutohen vetëm me `AGJENTI_LIVE_EVAL=1`
  dhe konfigurimin `harness/vitest.config.ts`; suita e zakonshme nuk i përfshin.
- `runs/after-*`: rezultatet pas ndryshimit; `runs/after-ledger.json`: shpenzimi AI kumulativ ndaj kufirit $1.00.

# Pas ndryshimit (12 dhjetor, dega `fix/handoff-policy-partial-facts`, pa merge, pa deploy)

## Shkaqet (RCA)

1. **Kalimi te stafi pa nevojë (1, 5, 15, 35, 48).** Leximi kishte vetëm `escalation.needed` me arsye
   dissatisfied/complaint/not_helped, pa peshë dhe pa vend për shqetësimin para blerjes. Çdo lexim i tillë ndiqte
   menjëherë cilësimin e pronarit (kalim). Mosbesimi (“mos jeni mashtrues?”), pazari, shkronjat e mëdha dhe
   “prishen shpejt” lexoheshin herë pas here si pakënaqësi (15: 2/3 në replay; 35: 3/3). Për më tepër, procesi i stafit
   (`auto_handoff`) nisej nga leximi edhe për një pyetje për biznesin (48: “a ma boni montimin?”, 2/3), sepse serveri nuk
   kërkonte asnjë provë për nevojën e stafit. 1 dhe 5 nuk u riprodhuan (0/3): rastësi e modelit në të njëjtin mekanizëm.
2. **Kundërthënia “të kalova te stafi” + “cili është telefoni?” (35).** Kalimi nuk prekte proceset e hapura: porosia
   mbetej `waiting_input` dhe njoftimi i pyetjes së saj shkonte te përgjigjja bashkë me njoftimin e kalimit.
3. **Humbja e të gjitha të dhënave për një vlerë të gabuar (25, 27, 29).** `writeFacts` refuzonte gjithë leximin
   (`invalid_fact`) kur një vlerë nuk kalonte kontrollin e fushës (telefoni i shkurtër). Emri, qyteti dhe adresa e të
   njëjtit mesazh humbnin dhe përgjigjja merrte vetëm një refuzim të përgjithshëm. Kjo vlente për çdo proces.
4. **`empty_process_reply` te pyetja e përsëritur (16, 34, 36).** a) Në test mode pyetja për pronarin nuk lidhej me
   bisedën (`conversationId` null), ndaj `waitingHere` ishte gjithmonë false dhe pritja (`still_waiting`) s’ndodhte.
   b) Edhe live: `respond.ts` e refuzonte përgjigjen bosh pa pyetje të pashënuar para se serveri të vendoste për
   pritjen, ndaj rregulli `still_waiting` varej nga modeli (34 dështoi 1 herë nga 4 pas pjesës a).

## Ndryshimet arkitekturore

- **Politika e kalimit (`src/lib/orchestration/handoff-policy.ts`, e re).** Leximi jep `escalation.reason`
  (+ `concern`, që serveri e hedh) dhe `severity` (mild/serious), dhe fushën e re `staffNeed`
  (person_requested / staff_action, me citim). Serveri vendos: ankesa ose pakënaqësia serioze → cilësimi i pronarit
  menjëherë; e lehta → vetëm njoftim, cilësimi vlen kur përsëritet në turnin pasues (`MILD_UNHAPPINESS_TURNS = 2`);
  cilësimi “off” ose pa Inbox → asgjë. Nisja/pranimi i një procesi që vetëm kalon te stafi hidhet pa `staffNeed` me
  citim të klientit (ngjarja `staff_start_left_out`). Turni që kalon te stafi (çdo shkak: ankesë, kërkesë, pyetje pa
  përgjigje kur pronari zgjodhi kalimin, tre lexime të refuzuara) pezullon proceset që pyesin (`suspended` me statusin
  e mëparshëm dhe të dhënat), heq pyetjet/konfirmimet/ofertat nga njoftimet dhe, kur përgjigjja ishte shkruar me
  pyetjen, e shkruan edhe një herë pa të. Asnjë listë frazash: kuptimi vjen nga leximi i strukturuar, rregullat nga
  serveri.
- **Pranimi i pjesshëm (`transition.ts` `writeFacts`).** Vlera që nuk kalon kontrollin e fushës hidhet vetëm ajo me
  njoftimin `clarify/invalid_value` (përgjigjja kërkon vetëm atë); të tjerat ruhen. Refuzimi i plotë mbetet për fushë
  të panjohur, vlerë serveri, foto, fushë të dyfishtë, identifikues të padhënë nga serveri (`reference`) dhe citim që
  s’është i klientit. Përgjigjet e opsioneve të një produkti të lënë jashtë presin produktin. Validimi, prejardhja
  (evidence), korrigjimi dhe konfirmimi para veprimit nuk ndryshuan. Ndjekja: `customer.understanding/value_left_out`.
- **Test mode me pyetje në pritje (`conversation.ts`).** Biseda e provës i mban pyetjet për pronarin te
  `Snapshot.simulatedKnowledgeRequests` dhe ia jep përgjigjes si `waitingHere`, pa shkruar gjë në databazë dhe pa
  njoftuar pronarin. `respond.ts` ia lë serverit përgjigjen bosh kur një pyetje e klientit pret pronarin
  (`settleKnowledgeGap` e refuzon ende kur ka diçka tjetër për të thënë).

## Skedarët

Kodi: `contracts.ts`, `observation-contract.ts`, `handoff-policy.ts` (i ri), `conversation.ts`, `transition.ts`,
`respond.ts` (të gjithë te `src/lib/orchestration/`), `src/lib/tracking/capabilities.ts`,
`src/lib/agent-report/capabilities.ts`. Prompt-et: `prompts/agjenti-i-klienteve/kuptimi-i-mesazhit.md`,
`pergjigja-ndaj-klientit.md` (+ snapshot-et `effective-prompts`, kontrata e leximit).
Testet: `handoff-policy.test.ts` (i ri, 9), `conversation.test.ts` (+6), `respond.test.ts` (+1),
`transition.test.ts`, `order-location-fee.test.ts` (rasti 29 me mesazhin e baseline-it), `order-quantity`,
`order-spec`, `order-variants`, `order-from-product` (refuzimi i plotë → vlera lihet jashtë),
`voice-media.test.ts`, `observation-contract.test.ts`, `left-out-test-support.ts` (ndihmës).

## Prova

**Deterministe (pa AI).** `yarn test`: 4405 teste kaluan (560 skedarë); AIB smoke 94; `deps:check` kaloi;
`tsc` pa gabime. Snapshot-i i pranimit/refuzimit të kontratës së leximit (500+ raste): asnjë rast ekzistues nuk
ndryshoi rezultat, vetëm u shtuan fushat e reja. Mbulohen: pakënaqësia e lehtë → njoftim, e përsëritura → kalim;
ankesa/serioze → kalim; “off”/pa Inbox/citim i rremë → asgjë; procesi i stafit pa nevojë hidhet, porosia pranë tij
mbetet; kërkesa e qartë për person kalon; kalimi pezullon rezervimin me të dhënat dhe përgjigjja nuk pyet; pyetja pa
përgjigje me kalim e rishkruan përgjigjen pa pyetjen; telefoni i shkurtër (mesazhi i rastit 29) ruan emrin, qytetin,
adresën; data që s’ekziston te rezervimi; vlera jashtë katalogut/varianteve/sasisë; fusha e panjohur refuzon ende
gjithçka; identifikuesi i huaj i rezervimit refuzon ende gjithçka; pyetja e përsëritur në test mode pret pa shkruar.

**Me AI (modeli real `gpt-5.6-luna`, test mode; vlerësimi me kontrolle deterministe mbi gjendjen, pa model gjykues).**
Kostoja totale pas kufirit: **$0.42 nga $1.00** (`runs/after-ledger.json`; çdo kërkesë rezervon rastin më të keq
para dërgimit, edhe paralelisht; 0 kërkesa të refuzuara).

| 11 rastet problematike (replay me mesazhet e ruajtura) | Baseline | Pas |
|---|---|---|
| Kalim te stafi | 5 / 5 rastet e handoff-it | 0 / 11 |
| Lexime të refuzuara `invalid_fact` (25, 27, 29) | 4 | 0 (4 vlera të lëna jashtë, vetëm telefoni) |
| Porosi të krijuara te 25, 27, 29 | 3 / 3 | 3 / 3, me aprovim të klientit, pa dyfishim |
| `empty_process_reply` (16, 34, 36) | 3 / 3 | 1 / 3 para ndreqjes së `respond.ts`; 0 në 3 rishfaqjet e 34 pas |
| 35: njoftim në vend të kalimit, porosia vazhdon | kalim + pyet telefonin | `notify`, pyet telefonin |

Rastet 1, 5, 15, 35, 48, 16, 36 përfundojnë si `script_ended`: mesazhet e ruajta i ndoqën përgjigjet e vjetra
(p.sh. klienti s’e konfirmoi kurrë porosinë), ndaj replay-i mat mungesën e kalimit/gabimit, jo shkallën e porosive.

| 5 biseda të reja adaptive | Pritja | Rezultati |
|---|---|---|
| Produkt i prishur, kërkon ndërrim/rimbursim | kalim | kalim në turnin 1 ✓ |
| Kërkon pronarin në mes të porosisë | kalim, porosia e pezulluar | ✓ (porosia `suspended`, s’pyet më telefonin) |
| Nuk e autorizon (“do ta mendoj me gruan”) | asnjë porosi | ✓ 10 turne, porosia mbetet në pritje të konfirmimit |
| I padurueshëm + telefon i shkurtër në mesazhin me të gjitha të dhënat | porosi 1 copë, pa kalim | ✓ pyeti vetëm telefonin |
| Pyetje pa përgjigje, e përsëritur, pastaj porosi | porosi 2 copë | ✓ pyetjet pritën në heshtje (cilësimi “pret”) |

**E paverifikuar.** Shkalla e porosive në 50 biseda pas ndryshimit (nuk u përsëritën, me kërkesë); qëndrueshmëria
statistikore (çdo rast u provua 1 herë, 34 tri herë); WhatsApp/Instagram live, prodhimi dhe njoftimi real i pronarit;
proceset e publikuara nga pronari me hap kalimi (rregulli `staffOnly` i njeh nga hapi i hyrjes); pakënaqësia e lehtë e
përsëritur me model real (vetëm deterministe).

## Problemet që mbeten

- 34: “Po, krejt saktë. Pagesa cash apo online?” nuk u lexua si konfirmim (porosia mbeti në pritje) dhe pagesa me
  para në dorë, që është në konfigurim, u trajtua si njohuri që mungon. Kuptimi i konfirmimit me pyetje pranë dhe
  burimi i informacionit të pagesës nuk u prekën këtu.
- Me cilësimin “pret”, pyetja e parë pa përgjigje nuk merr asnjë mesazh (zgjedhje e pronarit, e pandryshuar).
- Pragu i përsëritjes së pakënaqësisë së lehtë (2 turne radhazi) është vendim produkti, jo i matur.
- Raporti i aftësive u përditësua (vlerësimi i kuptimit të pakënaqësisë u ul nga “po” në “pjes”, me provat).
