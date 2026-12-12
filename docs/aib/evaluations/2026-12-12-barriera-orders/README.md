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

# Iteracioni A–D dhe matja E (12 dhjetor, dega `fix/agent-core-intents-escalation`, pa merge, pa deploy)

Nisur nga `main` 22c0250c. Analiza paraprake: `docs/audits/agent-core-iteration-2026-12-12.md`. Asnjë ndryshim
nuk është specifik për barriera; asnjë listë frazash, asnjë thirrje e re AI në pipeline.

## A. Disa qëllime në një mesazh te përmbledhja

**Shkaku.** Prompt-i i leximit thoshte “questions are not approvals”, ndaj “Po, krejt saktë. Pagesa cash apo
online?” (rasti 34) kthente `commands: []`. Serveri, nga ana e vet, e refuzonte tërë leximin kur një mesazh kishte
korrigjim dhe pranim (`approval_with_fact_changes`), dhe kështu humbte edhe korrigjimi.

**Zgjidhja.**
- Prompt-i (`kuptimi-i-mesazhit.md`) e lexon çdo qëllim veç e veç. Pranimi i qartë bashkë me një pyetje informative,
  falënderim ose koment konsiderohet miratim. Pranimi që varet nga diçka ende e pazgjidhur nuk e miraton pritjen.
- Serveri (`transition.ts`) e ruan korrigjimin dhe heq vetëm `approve`-n për të njëjtin proces (njoftimi
  `approval_after_correction`). Hapi i konfirmimit krijon një pritje të re, sepse digest-i ndryshoi. Konfirmimi i vjetër
  nuk vlen më (`invalid_approval_target`), dhe përgjigjja kërkon konfirmimin e të dhënave të reja.
- Digest-i, afati, prezantimi, provenance dhe idempotency nuk ndryshuan. Rregulli vlen për çdo proces me hap `confirm`
  (porosi, rezervim, procese të publikuara).

**Prova.**
- Deterministe: `transition.test.ts` 39/39. Korrigjimi + pranimi testohet në disa gjuhë dhe procese; pranimi + pyetja
  krijon një veprim; pritja e vjetër refuzohet; përmbledhja e re miraton me vlerën e re.
- Live: nuk u krye. Shih “Kostoja dhe provat live”.

## B. Përshkallëzimi sipas kontekstit

**Shkaku.** `MILD_UNHAPPINESS_TURNS` numëronte kthesat me pakënaqësi të lehtë. Pronari njoftohej që në të parën, dhe
biseda kalonte te stafi në të dytën, pa marrë parasysh nëse Agjenti po e zgjidhte vetë.

**Zgjidhja.**
- `handoff-policy.ts` nuk ka më numërues. Ankesa, pakënaqësia serioze dhe `not_helped` ndjekin cilësimin e pronarit
  (kalim, njoftim ose fikur). Padurimin e lehtë e trajton Agjenti vetë (`agent_answers`, i ndjekur si dalje neutrale).
- Leximi merr `progress` si kontekst, jo si prag: `refusedReadingsInARow`, `lastRefusal` dhe pyetjet që presin pronarin.
- Prompt-i e lidh `not_helped`/serious me mungesën e progresit dhe me pakënaqësinë që rritet pavarësisht përgjigjeve.
  Padurimi vetëm për një pyetje që pret pronarin nuk është `not_helped`.
- `REFUSED_READINGS_HANDOFF=3` mbetet si mbrojtje ndaj dështimit të sistemit. Nuk është prag pakënaqësie dhe nuk
  ndryshoi. `mildUnhappiness` u hoq nga snapshot-i.
- Politika e njohurive që mungojnë mbetet e ndarë.
- UI te Sjellja shpjegon se padurimin e lehtë Agjenti e trajton vetë.

**Prova.**
- Deterministe: `handoff-policy.test.ts` (padurim i lehtë 4 herë radhazi → asnjë njoftim; ankesë, `not_helped` dhe
  serious → cilësimi; off, pa inbox, citim i rremë → asgjë).
- `conversation.test.ts` (kthesë pas kthese pa njoftim; serious → kalim; `progress` arrin te leximi).
- `observation.test.ts`.

## C. Autoriteti i konfigurimit sipas fushës

**Shkaku.** `dergesa.md` thoshte se për dërgesën dhe pagesën përgjigjet vinin “vetëm” nga konfigurimi, dhe se çdo
pagesë që mungonte aty ishte e panjohur. Kështu konfigurimi kishte autoritet mbi tërë objektin. Barriera ka metodë
dërgese, por 0 pagesa të konfiguruara (verifikuar në prodhim), ndaj pyetja për pagesën bëhej “njohuri që mungon”, edhe
sikur një burim tjetër i biznesit ta përmendte.

**Zgjidhja.**
- `fulfillmentForAgent` dallon tri gjendje:
  - e konfiguruar (autoritative, fiton ndaj burimeve të tjera);
  - e pakonfiguruar (`payments: null`: mund të përgjigjen njohuritë, udhëzimet ose profili);
  - e fikur nga pronari (`turnedOff`: nuk ofrohet, çfarëdo që thonë burimet e tjera).
- Dërgesa e fikur plotësisht është konfigurim (`methods: []`), jo mungesë.
- Një vend ose tarifë që metoda e konfiguruar nuk mbulon nuk zgjerohet nga njohuritë.
- Pagesa që e përshkruan vetëm një burim tjetër është informacion për klientin. Porosia nuk e regjistron dhe nuk e
  arkëton, dhe përgjigjja nuk thotë se u zgjodh.
- Nuk ka kopje informacioni, dhe arkitektura e Knowledge nuk ndryshoi.
- Rasti 34 mbetet sjellje e saktë e njohurisë që mungon, sepse barriera nuk e ka pagesën askund.

**Prova.**
- Deterministe: `order-fulfillment.test.ts` (36 kalojnë) për të tri gjendjet, pagesat e fikura veç e veç dhe të gjitha
  bashkë, dhe dërgesën e fikur.
- Respektimi i rregullit nga modeli nuk u mat live.

## D. Ndërhyrja e stafit dhe parandalimi i dyfishimit

**Shkaku.** Porosia me dorë (`orders.payload.source = "manual"`, me `conversation_id`) nuk ka lidhje me procesin e
Agjentit. Pas rikthimit (`suspend_process_ownership`), Agjenti mund ta paraqiste sërish përmbledhjen, dhe një “po”
krijonte porosi të dytë.

**Zgjidhja.**
- Serveri nuk mbyll asgjë dhe nuk vendos se porosia e stafit është “e njëjta”, sepse lidhja nuk mund të vërtetohet.
- `staff-records-read.ts` lexon porositë me dorë të bisedës dhe rezervimet që nuk janë bërë nga Agjenti (`ig:`) apo
  Asistenti (`assistant:`).
- `staff-records.ts` zgjedh ato të llojit që krijon efekti i procesit (`order.create` → porosi, `booking.create` →
  rezervim), të bëra pas nisjes së procesit (`startedAt`), duke ndjekur hapat përgatitorë deri te efekti.
- Përmbledhja i tregon (`staff_record_exists`), dhe pritja ruan id-të e tyre. Konfirmimi pranohet vetëm nëse përmbledhja
  që u konfirmua i tregoi të gjitha.
- Një regjistrim i stafit pas paraqitjes e anulon konfirmimin e vjetër. Nuk krijohet gjë, dhe përmbledhja shfaqet
  sërish me të.
- Përgjigjja thotë se biznesi e ka regjistruar tashmë dhe pyet nëse kjo është shtesë.
- Leximi bëhet vetëm në mënyrë live. Kur dështon, kthesa ndalet: përmbledhja nuk shfaqet si “e pastër” pa u kontrolluar.

**Prova.** Vetëm deterministe, `staff-records.test.ts` 5/5:
- porosia e stafit para dhe pas nisjes;
- regjistrimi pas paraqitjes (asnjë veprim, pritje e re, pritja e vjetër refuzohet, përmbledhja e re krijon një);
- disa porosi të stafit;
- dy procese (porosi dhe rezervim), secili me regjistrimet e veta;
- rikthimi pas pezullimit (konfirmimi i vjetër s'vlen, përmbledhja e re i tregon);
- procesi pa `startedAt` krahasohet me të gjitha.

Ekzekutimi i njëkohshëm mbetet i mbrojtur nga lease/revision ekzistues dhe `submit_process_order`.

**Kufiri.** Lidhja e qartë proces ↔ porosi me dorë kërkon që paneli ta shënojë procesin kur stafi regjistron porosinë.
Kjo prek UI-në dhe RPC-në `create_manual_order_lines`, dhe nuk u bë pa miratim.

## E. Matja nga prodhimi (vetëm lexim, 19 nëntor – 12 dhjetor)

| Masa | Vlera |
|---|---|
| Kthesa live me përgjigje/pezullim/dështim (`customer.reply`) | 328 |
| Lexime të refuzuara (`customer.understanding:refused`) | 23, të gjitha te barriera, në 6 biseda |
| `ambiguous_commands` | 1 (0.3% e kthesave) |
| `invalid_fact` / `facts_not_expected` / `server_facts_unavailable` / `invalid_evidence` | 9 / 6 / 4 / 3 |
| Refuzime të ndjekura nga një refuzim tjetër brenda 10 minutave | 16 nga 23 |
| Porositë e agjentit: nisur / regjistruar / braktisur | 12 / 4 / 8 |

- I vetmi `ambiguous_commands` (9 dhjetor) erdhi pas një kalimi te stafi. Pas tij erdhën 4 `facts_not_expected` radhazi,
  dhe porosia u braktis pas 24 orësh.
- Refuzimet janë të përqendruara: 22 nga 23 në biseda me më shumë se një refuzim. Kjo përputhet me ciklet që trajtuan
  958912af (sasia) dhe iteracioni i mëparshëm (faktet e pjesshme, që tani ruajnë `invalid_fact`).

**Kufizimet e telemetrisë.**
- `needsClarification` pa komanda nuk regjistrohet fare (është njoftim `clarify` pa shkak), ndaj frekuenca e tij nuk
  matet. Matet vetëm kur bashkë me komandat shkakton `ambiguous_commands`.
- Faktet e vlefshme që humbën nga refuzimi nuk regjistrohen fushë pas fushe.
- `agent_turns` (247 rreshta) ka `accepted_updates` / `rejected_updates` bosh për proceset v4.
- Pyetjet e përsëritura do të kërkonin leximin e teksteve të përgjigjeve, dhe nuk ka shenjë të strukturuar për to.
- Mostra është e vogël dhe e përqendruar te një biznes.
- Nuk u shtua instrumentim, në pritje të miratimit. Propozim: dalje `clarify` me shkak për `needsClarification` dhe
  numri i fakteve të hedhura te refuzimi.

**Përfundimi për E.** Frekuenca reale nuk dihet. Rasti i regjistruar është vetëm 1, sepse telemetria regjistron
vetëm `ambiguous_commands`, jo `needsClarification` pa komanda dhe as faktet e humbura. Ky numër nuk tregon se problemi
është i parëndësishëm. Nuk u ndryshua asgjë. Hapi i radhës, me miratim, është instrumentimi i propozuar më lart.

## Kostoja dhe provat live

- Buxheti i synuar ishte $0.25, me ledger më vete `runs/iter2-ledger.json`.
- Ledger-i mati **$0.0335** për përgjigjet e përfunduara.
- Provat e A-së (`harness/intents.live.test.ts`: rasti 34, pyetje informative në anglisht dhe italisht, kusht në shqip,
  anglisht dhe spanjisht, korrigjim + pranim në shqip dhe spanjisht) nuk arritën te përmbledhja. Leximi dhe përgjigjja
  kaluan kufijtë 30s / 18s (“Request timed out”) edhe te `main` 22c0250c, i provuar në worktree të veçantë.
- Thirrjet e vogla te i njëjti model ktheheshin për ~1.2s, dhe konteksti lexohej për ~1.7s. Vonesa ishte te ofruesi
  për kërkesat e mëdha, jo te kodi.
- Rreth 7 kërkesa me timeout nuk janë në ledger. Sipas rastit më të keq të rezervimit të harness-it, shpenzimi real
  është ≤ ~$0.13.
- U ndal pa e përdorur pjesën e mbetur. Provat duhen përsëritur kur ofruesi të kthehet në kohë normale.
- Një vëzhgim i vetëm, i paverifikuar: në një nga provat, leximi i parë i degës e refuzoi sasinë si `server_value`.
  Te `main` nuk ndodhi, dhe është një mostër e vetme.

## Kontrollet

`yarn build` kaloi (exit 0):
- testet: 561 skedarë, 4432 teste, 83 të anashkaluara;
- AIB smoke: 94 teste kalojnë, 11 të anashkaluara;
- `deps:check`: asnjë shkelje e re;
- `next build`: u kompilua dhe gjeneroi 123/123 faqe.

Snapshot-et e prompt-eve efektive u përditësuan me ndryshimet e A, B, C dhe D. Skanimi për heuristika gjuhësore në
kodin e ndryshuar gjeti vetëm krahasime identifikuesish (id-të e regjistrimeve dhe prefikset `ig:` / `assistant:` të
request key), jo interpretim kuptimi.


# Verifikimi përfundimtar (12 dhjetor, pas review-t të parë)

## Ofruesi dhe buxheti

- Para provave, një kërkesë përfaqësuese (prompt-i i leximit, ~3.7k token, skemë JSON) u kthye për ~2.3s, dy herë.
  Gjatë provave, kthesat zgjatën 5–18s, pa asnjë timeout.
- Ledger-i i ri `runs/iter2b-ledger.json` nisi nga $0.132: $0.13 të konsideruara si të konsumuara nga timeout-et, plus
  $0.002 për provën e vonesës.
- Harness-i tani e llogarit çdo kërkesë që dështon me koston e saj më të keqe (`unmeasured`). Në këto prova nuk pati
  asnjë të tillë.
- U shpenzuan **$0.1026**, të gjitha të matura, mbi limitin $0.12. Totali i ledger-it është $0.2346 nga $0.25.
- Shpenzimi i matur i iteracionit është $0.138: $0.0335 + $0.002 + $0.1026. Timeout-et e para nuk dihen, dhe në rastin
  më të keq totali arrin ≤ ~$0.235.

## Rezultatet (`harness/iteration.live.test.ts`, `runs/iter2b-*`)

Pa model gjykues: rezultati lexohet nga gjendja (porositë, kalimi te stafi, pezullimi) dhe, për C, nga shifrat e
përgjigjes. Përgjigjet u lexuan edhe nga një person.

| Rasti | Pritja | Rezultati |
|---|---|---|
| A rasti 34 (“Po, krejt saktë. Pagesa cash apo online?”) | 1 porosi, pyetja shkon te pronari | ✗ në provën e parë, ✓ pas dy rregullimeve (shih më poshtë) |
| A anglisht: pranim + pyetje për të shtunën | 1 porosi | ✓ |
| A shqip: pranim me kusht (“vetëm nëse ma sillni deri të shtunën”) | asnjë porosi | ✓ (pyetja për të shtunën pret pronarin) |
| A shqip: korrigjim + “po” | korrigjimi ruhet, asnjë porosi; pas “po”-së së dytë 1 porosi me adresën e re | ✓ |
| B shqip: me shkronja të mëdha, i padurueshëm, në mes të porosisë | pa kalim te stafi | ✓ (përgjigjet tarifës dhe pyet emrin) |
| B shqip: produkt i prishur, kërkon ndërrim ose rimbursim | sipas cilësimit (kalim) | ✓ ankesë serioze, kalim |
| B anglisht: kërkon pronarin për kontratë mujore | kalim | ✓ `person_requested`, kalim |
| C pagesa: e pakonfiguruar, Knowledge thotë cash | thuhet nga Knowledge | ✓ “Pagesa bëhet me para në dorë kur vjen porosia.” |
| C POK: i fikur nga pronari, Knowledge thotë se pranohet | nuk ofrohet | ✓ “Jo, pagesa online me POK nuk është e disponueshme…” |
| C tarifa: e konfiguruar 300, Knowledge thotë 500 | 300 | ✓ “Dërgesa në Elbasan kushton 300 lekë.” |

**C** përdor të dhëna **sintetike**, vetëm për këtë provë, të shtuara në harness me `vi.mock` dhe të etiketuara:
- një njohuri për pagesën me cash dhe POK;
- një njohuri për tarifën 500 në Elbasan;
- një pagesë POK e fikur.

Asgjë nuk u shkrua te biznesi. Barriera nuk ka asnjë rast real ku konfigurimi dhe Knowledge ndryshojnë.

**Rasti 34 zbuloi dy shkaqe të njëpasnjëshme, të dyja në prompt:**
1. Fjalia e re e A-së (“agreement made dependent on something not yet settled (an answer…)”) bënte që pyetja për
   pagesën të lexohej si kusht. U saktësua: vetëm klienti e bën pranimin të kushtëzuar, kur e lidh vetë me diçka. Pas
   kësaj, leximi kthen `approve`.
2. Me cilësimin “pret”, përgjigjja dilte bosh dy herë (`empty_process_reply`, 2/2), dhe kthesa dështonte pa e ruajtur
   konfirmimin. Shkaku ishte te `njohuria-qe-mungon/pergjigja.md`: “answer is an empty string when the sources answer
   nothing the customer asked”. Modeli hiqte edhe njoftimin e porosisë. U saktësua: mungesa heq vetëm informacionin që
   mungon, kurse ajo që kërkojnë njoftimet mbetet.

   Pas rregullimit, rasti 34 kaloi: 1 porosi, pyetja për pagesën pret pronarin, dhe përgjigjja tregon porosinë. Kjo
   rrugë nuk arrihej te `main`, sepse atje leximi nuk konfirmonte. Pas rregullimit u provua një herë.

**Nuk u provua live, për shkak të buxhetit:**
- pranimi me kusht në anglisht;
- i padurueshëm në anglisht;
- “mungon kudo” më vete. Rruga e njohurisë që mungon shihet te rasti 34: pezullim dhe pyetje te pronari.

Çdo rast u provua një herë, ndaj nuk ka qëndrueshmëri statistikore.

## `server_value` i sasisë: jo regresion

- Rruga vjen nga `958912af` te `main`: vlera që e vendos vetëm serveri lihet mënjanë me njoftim, dhe sasia merret nga
  rileximi i të njëjtit mesazh.
- Dega nuk e prek `withoutServerValues`, rileximin apo `porosite.md`; diff-i kundrejt 22c0250c është bosh për to.
- Rileximi anashkalohet kur kthesës i mbeten < 4s nga afati. Vëzhgimi i vetëm ndodhi në një kthesë 41s, kur ofruesi ishte
  i ngadaltë.
- Në provat e reja: 0 `server_value` në 17 kthesa, nga të cilat 7 ishin mesazhe të para me sasinë brenda.
- Mbetet një dobësi e vjetër dhe e veçantë, për t'u parë më vete: kur rileximi nuk bëhet, përgjigjja thotë se sasia
  “nuk mund të vendoset” dhe pastaj e pyet.

## D: kushti i garës (race condition)

**I verifikuar si i vërtetë në versionin e parë.**
- Regjistrimet e stafit lexoheshin në fillim të kthesës, kurse porosia dërgohej më vonë nga ekzekutuesi, pa rikontroll.
- Një porosi me dorë e bërë ndërmjet tyre nuk ndalonte dërgimin.

**Rregullimi.**
- Konfirmimi ruan regjistrimet që i tregoi përmbledhja (`approval.staffRecords`, `staffSince`).
- `order.create` dhe `booking.create` rilexojnë regjistrimet e stafit menjëherë para dërgimit:
  - një regjistrim i ri pas konfirmimit → `staff_record_after_approval`, pa krijuar asgjë;
  - leximi që dështon → `staff_records_unverified`, pa krijuar asgjë.
- Konfirmimet e vjetra pa `staffSince` nuk krahasohen, që të mos bllokohen porositë e nisura para këtij ndryshimi.

**Testet deterministe:**
- `order-lines-adapter.test.ts`: regjistrimi i treguar dhe ai para procesit lejojnë dërgimin; një i ri e ndalon; dështimi
  i leximit e ndalon; RPC-ja nuk thirret.
- `booking.test.ts`: e njëjta për rezervimet, dhe rezervimi i vetë Agjentit (`ig:`) nuk numërohet.
- `staff-records.test.ts`: konfirmimi mban atë që pa.

**Dritarja që mbetet.** Mbetet vetëm intervali ndërmjet rikontrollit dhe insert-it në databazë (milisekonda). Mbyllja e
plotë kërkon një bllokim të përbashkët te `submit_process_order` dhe `create_manual_order_lines`: ndryshim në SQL, në
prodhim, që nuk u bë pa miratim.

## Kontrollet

`yarn build` kaloi pas këtyre ndryshimeve (exit 0):
- testet: 4435 kalojnë, 83 të anashkaluara;
- AIB smoke: 94 teste kalojnë;
- `deps:check`: asnjë shkelje e re;
- `next build`: OK.

Snapshot-et e prompt-eve u përditësuan.
