# Agent Testing System — Testimi i agjentit

## Udhëzim për Claude

Implemento planin më poshtë në faza të vogla, të verifikueshme, duke ripërdorur arkitekturën ekzistuese. Lexo `AGENTS.md` përpara punës dhe inspekto checkout-in aktual: ky dokument bazohet në analizën e commit-it `b11bce37a1b119283bdc0ddbd9314d26374ed235`, branch `main`, më 12 dhjetor 2026. Nëse kodi ka ndryshuar, përshtat referencat dhe kontratat sipas evidencës aktuale.

Mos ndërto një motor paralel të agjentit. Mos dobëso izolimin e Chat Lab për të lejuar shkrime. Mos përdor të dhëna klientësh realë, kredenciale prodhimi, mesazhe reale, pagesa reale apo integrime të jashtme reale për provat. Mos apliko migrime ose ndryshime në prodhim pa autorizimin përkatës. Ky plan nuk autorizon shkrime në prodhim.

Përpara çdo faze identifiko kontratat dhe testet ekzistuese që ripërdoren; pas fazës verifiko kriteret e pranimit dhe raporto çfarë u provua, çfarë u simulua dhe çfarë mbetet e paverifikuar. Përditëso këtë dokument me progresin dhe evidencën, pa fshirë kufizimet historike. Një demonstrim nuk quhet përfundim i sistemit.

## 1. Rezultati i kërkuar

Pronari ose administratori zgjedh biznesin, cakton mbulimin dhe buxhetin, dhe nis një provë ku klientë virtualë bisedojnë me motorin real. Sistemi krijon realisht porosi, rezervime, biseda dhe të dhëna të tjera në një databazë testimi të veçuar. Në fund jep raport, blockers me evidencë, krahasim me prova të mëparshme dhe mundësinë për të fshirë në mënyrë të sigurt të dhënat e krijuara.

Kërkesat kryesore:

- Skenarë dinamikë nga konfigurimi i biznesit dhe klientë virtualë që reagojnë ndaj përgjigjeve.
- Motor, validime, autorizime, persistencë dhe radhë reale të aplikacionit.
- Veprime reale vetëm brenda mjedisit të testimit; dalje të jashtme të simuluara dhe të etiketuara.
- Verifikime deterministe dhe AI, trace i lidhur, blockers të riprodhueshëm dhe regression.
- Cleanup i sigurt dhe idempotent me `testRunId`, pa prekur prodhimin.

Ruaj aksesin manual, editorët ekzistues, proceset e publikuara, Chat Lab dhe benchmark-un. Backend-i web mbetet burimi i logjikës; mos dupliko ekzekutimin në aplikacionin mobile.

## 2. Gjendja e analizuar

- Repository: `agjenti`, paketa `agjenti.app`, Next.js/React/TypeScript, Yarn.
- Branch dhe referenca lokale `origin/main`: `b11bce37a1b119283bdc0ddbd9314d26374ed235`.
- Commit: `Capability report: view continuity works live at Zana Store after 8f1574a4`.
- Reflog tregonte `pull --tags origin main: Fast-forward`.
- Checkout-i ishte i pastër në fillim dhe në fund të analizës.
- U gjetën 241 skedarë migrimesh. Kjo nuk provon se janë aplikuar në server.
- Analiza nuk bëri ndryshime kodi, thirrje modelesh me pagesë, shkrime në databazë ose prova me provider-a realë.

## 3. Komponentët ekzistues që ripërdoren

### Motori real dhe transporti

- `src/lib/conversations/process-conversation-message.ts`: hyrja e përbashkët; modaliteti `test` fut ekzekutimin në izolim.
- `src/lib/orchestration/conversation.ts`: koordinatori real, konfigurimi, interpretimi, gjendja, burimet, proceset dhe përgjigjja.
- `src/lib/orchestration/automatic-process.ts`: proceset automatike nga produktet, shërbimet dhe cilësimet.
- `src/lib/orchestration/interpret.ts`, `transition.ts`, `run-turn.ts`, `execute.ts`, `respond.ts`: kuptimi semantik, rregullat deterministe, ekzekutimi dhe përgjigjja.
- `src/lib/conversations/workflow-queue.ts`: hyrjet, batching, lease, retry, dërgimi dhe receipts.
- `src/lib/orchestration/persistence.ts`: checkpoint-et, revision dhe konfirmimi i paraqitjes.

Proceset e publikuara të biznesit mbeten të mbështetura. Rrjedhat standarde nuk duhet t'i kërkojnë pronarit të vizatojë workflow të ri.

### Chat Lab dhe izolimi

- `src/lib/chat-lab/actions.ts`: motori real me lexime konfigurimi dhe gjendje testi të vulosur.
- `src/lib/chat-lab/model.ts`: trace, fusha, redaktim i të dhënave të ndjeshme.
- `src/lib/agents/test-chat/session.ts`: sesionet e testit.
- `src/lib/runtime/execution-context.ts`: `live`/`isolated`, kyçja e izolimit dhe evidenca e efekteve.
- `src/lib/runtime/isolated-client.ts`: bllokimi i shkrimeve dhe RPC-ve të palejuara.
- `src/lib/orchestration/isolated-run.ts`: hyrja në izolim.

Kufiri: Chat Lab nuk krijon porosi/rezervime reale. Izolimi lejon `record_ai_usage`, ndaj nuk është mekanizëm me zero ndryshime në të dhënat e biznesit burim. `AsyncLocalStorage` nuk bart automatikisht izolimin te procese ose punë të ardhshme.

### Produktet, specifikat dhe shërbimet

- `src/lib/products/catalog.ts`: çmime, monedha, variante, stok, disponueshmëri, `agent_orders`, mënyra transporti.
- `src/lib/items/fields.ts`, `fields-store.ts`: fusha përshkruese, variante dhe pyetje klienti; tekst, numër, select, boolean, foto.
- `src/lib/products/pricing.ts`, `stock.ts`, `variants.ts`: kontratat për çmimet, stokun dhe variantet.
- `src/lib/orchestration/order-domain.ts`, `order-context.ts`, `order-definition.ts`: produkti, pyetjet dhe kushtet e procesit.
- `src/lib/services/model.ts`: çmimi, orari, kohëzgjatja, buffer dhe lejimi i rezervimeve.

Skenarët duhet të dalin nga këto kontrata, jo nga produkte demonstrimi të shkruara në kod.

### Porositë dhe rezervimet

- `src/lib/orchestration/order.ts`: kontrollon scope, version, kushte tregtare, stok dhe lease; thërret `submit_process_order`.
- `src/lib/orders/submission.ts`: konfirmimi nga stafi dhe rezultati i dërgimit.
- `src/lib/orchestration/booking.ts`, `booking-domain.ts`, `booking-change-domain.ts`: rezervimi dhe ndryshimet.
- `src/lib/calendar/service.ts`: persistencë, idempotencë, konflikte dhe sinkronizim kalendari.
- `src/lib/calendar/isolated.ts`: orare sintetike nga konfigurimi, pa rezervime reale ose Google.

Adapterët realë refuzojnë ekzekutimin e izoluar. Ruaje këtë kontratë. Verifiko përkufizimet përfundimtare të RPC-ve përgjatë të gjithë zinxhirit të migrimeve, jo vetëm migrimin ku u shtuan fillimisht.

### Katalogët, njohuritë dhe memoria

- `src/lib/catalogs/retrieval.ts`, `ranking.ts`, `requirements-contract.ts`: kërkimi dhe kualifikimi i burimeve. Katalogu nuk krijon automatikisht produkte.
- `src/lib/knowledge/live-facts.ts`: fakte aktuale, të vjetruara ose të padisponueshme.
- `src/lib/orchestration/knowledge-gap.ts`: mungesa e njohurisë dhe vazhdimi.
- `src/lib/conversations/profile.ts`: memorie e validuar sipas biznesit, kanalit dhe pjesëmarrësit.
- `src/lib/conversation-learning/`: burime dhe procese të të mësuarit; të dhënat e provës nuk duhet të ushqejnë mësimin e prodhimit.

### Integrimet dhe efektet anësore

- `src/lib/integrations/zana.ts`, `linked-catalog.ts`: website/katalog/porosi të jashtme.
- `src/lib/calendar/google.ts`: Google Calendar dhe token refresh.
- `src/lib/instagram/send.ts`, `src/lib/whatsapp/api.ts`: mesazhet.
- `src/lib/mobile/notifications.ts`: push.
- `src/lib/couriers/`: korrierët.
- `src/lib/billing/payments.ts`, `pok.ts`: pagesat e platformës; mos i ngatërro me konfigurimin e metodës së pagesës në porosi.

Meta/Google/Zana kanë kontrolle eksplicite në pika të inspektuara. Mbulimi i daljeve nuk duhet të supozohet universal: push, korrierët, POK, burimet live, media dhe webhook-et kërkojnë inventar dhe mbrojtje të mjedisit. Ky është boshllëk për sistemin e ri, jo pretendim se Chat Lab sot i aktivizon të gjitha.

### Benchmark, raportimi dhe testet

- `src/lib/benchmark/scenario.ts`: kontrata/versioni i skenarit, checks, kritere semantike dhe kërkesa kritike.
- `benchmark/runner.ts`: tentativa, përsëritje, paralelizëm, kufij dhe `replay/live/record`.
- `benchmark/generate.ts`: variacione skenarësh për rishikim.
- `benchmark/judge.ts`: gjykimi AI, evidenca dhe pasiguria.
- `src/lib/benchmark/checks.ts`, `diagnosis.ts`, `scorecard.ts`, `compare.ts`, `review.ts`: kontrolle, diagnoza, raport dhe regression.
- `src/lib/benchmark/store.ts`, `run.ts`: ruajtja dhe metadata.
- `src/app/admin/intelligence-lab/`: ndërfaqja ekzistuese.
- `supabase/migrations/20261204200000_intelligence_benchmark.sql`: tabela benchmark dhe politika e kërkesave.
- `src/lib/tracking/capabilities.ts`, `system-events.ts`, `src/lib/agent-report/capabilities.ts`: regjistrimi i aftësive, shëndeti dhe deklarimi i kufizimeve.
- `e2e/local.mjs`, `fixtures.mjs`, `network-guard.cjs`, `transport.mjs`: mjedis i veçuar dhe transport testimi.
- `supabase/tests/`: prova SQL për autorizim, idempotencë, konkurrencë dhe integritet.

Kufij të rëndësishëm:

- `benchmark/host/setup.ts` zëvendëson Supabase me `benchmark/host/world.ts`, një botë në memorie. Modaliteti benchmark `live` nënkupton model real, jo PostgreSQL/efekte reale.
- `src/test/semantic-fixtures.setup.ts` ka të dhëna semantike të etiketuara për unit tests. Kalimi i tyre nuk certifikon kuptimin nga modeli real.
- Evidenca në `e2e/README.md` është pjesërisht historike dhe nuk certifikon checkout-in aktual.
- Kërkesat ekzistuese benchmark me kosto kërkojnë miratim nga një administrator tjetër, në kod dhe SQL. Ruaje politikën ose propozo ndryshimin e saj shprehimisht; mos e anashkalo.

## 4. Boshllëqet

Në analizë nuk u gjet `testRunId`/`test_run_id` në `src`, `benchmark`, `supabase` ose `e2e`. Mungojnë:

1. Pronësia e unifikuar e objekteve të provës dhe cleanup-i i verifikueshëm.
2. Rrjedha e plotë klient virtual → transport → radhë → motor → shkrim real → receipt → përgjigje.
3. Klienti virtual dinamik, i ndarë nga gjykuesi dhe pritshmëritë e fshehta.
4. Snapshot i kontrolluar i biznesit pa të dhëna klientësh/kredenciale.
5. Simulatorë të plotë dhe dalje rrjeti të ndaluara si parazgjedhje.
6. Progres i qëndrueshëm gjatë run-it, rifillim pas crash-it, ndalim dhe cleanup.
7. Prova të automatizuara të izolimit për punët në sfond, storage, pagesa, push dhe mësimin.

## 5. Arkitektura

### Tre nivele, me etiketa të qarta

1. **Provë e shpejtë:** benchmark/replay dhe kontrolle deterministe ekzistuese.
2. **Provë bisede:** model real, efekte të bllokuara, Chat Lab.
3. **Provë funksionale thuajse live:** model real, transport/radhë/PostgreSQL real testimi, provider-a të simuluar.

Niveli i tretë është shtesa kryesore. Raporti nuk duhet t'i bashkojë këto nivele në një rezultat që fsheh kufijtë.

### Rrjedha

Konfigurim biznesi → snapshot i kontrolluar → mjedis testi → skenarë → klientë virtualë → rrjedha reale e aplikacionit → kontrolle → raport/regression → cleanup.

Ekzekutuesi është proces ose shërbim i veçuar nga prodhimi, me të njëjtin kod dhe migrime, por kredenciale vetëm të databazës së testit. Nisja refuzohet nëse identiteti i mjedisit, DB, skema ose rrjeti nuk përputhen me manifestin e run-it.

Për MVP: një mjedis i përkohshëm për run, tentativa të serializuara dhe rivendosje e gjendjes bazë ndërmjet tyre. Klientët konkurrentë brenda një skenari lejohen për provat e konflikteve. Paralelizmi ndërmjet tentativave shtohet vetëm pas provës së izolimit, me namespace ose mjedise të veçanta.

Modaliteti aktual `test` mbetet pa shkrime. Prova funksionale ushtron rrjedhën normale të persistencës brenda mjedisit të veçuar, me identitete, revision dhe lease reale të atij mjedisi. Një parametër browser-i ose tekst i modelit nuk mund të zgjedhë databazën apo të aktivizojë efektet.

Mos përdor vetëm `is_test` në databazën e prodhimit si kufi sigurie. `testRunId` jep pronësi dhe gjurmim; ndarja e mjedisit dhe kredencialeve është kufiri kryesor.

### Ndryshime të propozuara në kod

Emrat më poshtë janë propozime, jo skedarë ekzistues:

- `src/lib/agent-testing/contracts.ts`: metadata, gjendjet, snapshot dhe lidhjet e evidencës.
- `src/lib/agent-testing/snapshot.ts`: eksporti i lejuar, sanitizimi dhe rimapimi.
- `src/lib/agent-testing/scenario-planner.ts`: zgjerimi i kontratës ekzistuese të skenarëve për biznesin.
- `src/lib/agent-testing/virtual-customer.ts`: persona, objektivi dhe radha tjetër e klientit.
- `src/lib/agent-testing/evidence.ts`, `cleanup.ts`: evidenca dhe lifecycle i pastrimit.
- Host/worker i veçuar që zgjeron infrastrukturën `e2e` dhe ripërdor kontratat `benchmark`; mos vendos Vitest mocks në serverin e prodhimit.
- Migrime additive për lifecycle dhe pronësinë e run-it; mos ndrysho migrime historike.
- Zgjerim i `src/app/admin/intelligence-lab/` për nisje, progres, evidencë dhe cleanup.

Përshtat ndarjen sipas kufijve realë të moduleve dhe kontrolleve të varësive. Shmang abstraksione pa përdorim konkret.

## 6. Snapshot-i i biznesit

Kopjo vetëm fusha të lejuara:

- Produkte, variante, specifika, pyetje, çmime, monedha, rregulla stoku.
- Shërbime, orare, buffer, kohëzgjatje, timezone.
- Njohuri, katalogë, cilësime agjenti dhe versione procesesh.
- Rregulla transporti, metodash pagese dhe automatizimi.

Rimapo ID-të dhe verifiko referencat e brendshme, duke përfshirë konfigurime JSON, lidhje ndërmjet proceseve, varianteve dhe burimeve. Ruaj hash të snapshot-it, versionet dhe origjinën e konfigurimit për krahasim.

Mos kopjo klientë, biseda reale, porosi reale, profile personale, token-a integrimesh, karta, pajisje push, sekrete apo URL aktive webhook-esh. Dokumentet, imazhet dhe tekstet e lira kërkojnë sanitizim dhe kontroll të referencave të jashtme; një allowlist kolonash nuk mjafton për përmbajtjen e tyre. Përdor media lokale sintetike ose kopje të miratuara.

Stoku, rezervimet e mëparshme dhe memoria e klientëve për skenarë ndërtohen sintetikisht. Mjedisi i provës nuk lexon prodhimin gjatë ekzekutimit. Eksporti i konfigurimit është hap i autorizuar vetëm për lexim dhe ndalet nëse sanitizimi nuk verifikohet.

## 7. Skenarët dhe klientët virtualë

### Mbulimi minimal

- Produkt i thjeshtë; variante të vlefshme/pavlefshme; fusha tekst/numër/select/boolean/foto.
- Sasi dhe stok i pamjaftueshëm; produkt unik; ndryshim çmimi para konfirmimit.
- Shportë me disa artikuj; monedha; tarifa dhe metoda transporti/pagese.
- Produkt vetëm informues; çmim nga–deri ose sipas kërkesës; produkt joaktiv.
- Rezervim, ndryshim, anulim, orar i zënë, buffer, timezone dhe kalim sezonal i orës.
- Dy klientë për të njëjtin orar ose stokun e fundit.
- Pyetje ndërmjetëse, korrigjim, mohim, rifillim, propozim i skaduar dhe referencë e paqartë.
- Njohuri që mungon, burim kontradiktor/vjetruar, kalim te stafi dhe vazhdim pas përgjigjes.
- Memorie për klientin e duhur; mungesë rrjedhjeje ndërmjet klientëve/kanaleve/bizneseve.
- Mesazh i dyfishuar, batching, retry, crash i punëtorit, lease i humbur dhe përgjigje provider-i e pasigurt.
- Ndërhyrje manuale e stafit dhe ruajtje e autorizimit ekzistues.

Skenarët dalin nga aftësitë dhe konfigurimi konkret. Mungesa e një aftësie etiketohet `not_supported` ose si konfigurim i paplotë, jo automatikisht si gabim i agjentit.

### Klienti virtual

Secili ka identitet sintetik, objektiv, preferenca, gjuhë, ritëm, kufi mesazhesh dhe kushte ndalimi. Reagon ndaj përgjigjes së dukshme, jo ndaj state-it të brendshëm. Nuk sheh kontrollet e fshehta, rezultatet e pritura apo trace-in.

Gjeneruesi, klienti virtual dhe gjykuesi janë role të ndara. AI propozon skenarë dhe parafrazime; serveri validon parakushtet dhe pritshmëritë. Skenarët e gjeneruar mbeten eksperimentalë deri në rishikim. Ruaj input-et e prodhuara që një dështim të riprodhohet.

Mos interpreto kuptimin përmes regex/listave të frazave. Shembujt gjuhësorë lejohen si të dhëna testimi, jo si runtime. Pritshmëritë janë fakte dhe kushte, jo tekst i saktë përgjigjeje.

## 8. Veprimet reale dhe simulatorët

Porositë, rezervimet, mesazhet, memoria dhe ndryshimet e stokut ruhen përmes shërbimeve/RPC-ve reale në databazën e provës. Mos i zëvendëso këto shkrime me mock që kthen sukses.

Simulatorët qëndrojnë në kufirin e jashtëm për Meta, Google Calendar, website/katalog, korrierë, pagesa, njoftime dhe webhook-e. Ruajnë kërkesën, përgjigjen, idempotency key, kohën dhe fault injection: timeout, refuzim, përgjigje e dyfishuar, vonesë, rezultat i pasigurt.

Daljet e tjera ndalohen në nivel mjedisi/rrjeti, jo vetëm me kontroll aplikacioni. Mos jep kredenciale prodhimi. Mos lejo redirect, URL nga katalogu ose media të anashkalojnë politikën. Cron-et dhe worker-at janë vetëm të mjedisit të provës.

Modeli real lejohet përmes një daljeje të kontrolluar, me çelës/buxhet testimi. Konsumi i agjentit, klientit virtual, gjeneruesit dhe gjykuesit matet veçmas dhe nuk ndryshon kuotën ose statistikat e biznesit burim. Kufiri i buxhetit rezervohet atomikisht përpara thirrjeve konkurruese.

Raporti thotë p.sh. “porosi e ruajtur realisht në test; website i simuluar”. Një test me simulator nuk certifikon shërbimin e jashtëm real.

## 9. Verifikimet dhe evidenca

### Deterministe

- Objektet, numri i tyre, lidhjet, çmimet, monedhat, sasitë dhe gjendja përfundimtare.
- Konfirmimi i vlefshëm, authorization, revision, lease dhe idempotenca.
- Konfliktet e rezervimit/stokut dhe izolimi ndërmjet identiteteve.
- Mungesa e daljeve reale dhe e shkrimeve jashtë run-it.
- Gjendja reale pas commit-it; suksesi i përgjigjes së agjentit nuk është provë e ruajtjes.

### AI dhe rishikimi njerëzor

Kuptimi, qartësia, përsëritja, plotësimi i kërkesës dhe mbështetja në burime. Gjykuesi nuk anulon dështim determinist. Citimet verifikohen kundrejt materialit të paraqitur; pretendimet për mungesë përmbajtjeje lidhen me turn-in dhe kriterin përkatës. Pasiguria shënohet e pavlerësuar dhe mund t'i kalojë njeriut. Ripërdor kalibrimin ekzistues.

### Trace

Zgjero `src/lib/conversations/trace.ts` dhe kontratat ekzistuese me `testRunId`, `scenarioId`, `attemptId`, klient, bisedë, mesazh, action, job, revision dhe lidhje shkak–pasojë. Ruaj:

- Input/përgjigje të dukshme, fakte të strukturuara dhe burime të përdorura.
- Gjendje para/pas, vendime serveri, kontrolle dhe receipts.
- Kërkesa/përgjigje të simulatorëve, retry dhe kohëzgjatje.
- Commit, hash snapshot/skeme/scenari/prompt-i, modele, seed dhe politikë kohe.

Mos ruaj sekrete ose arsyetim të brendshëm privat të modelit. Regjistro evidencë të vëzhgueshme dhe vendime të strukturuara. Buxheti i kohës dhe ora e kontrolluar e skenarit duhet të jenë të ndara, që simulimi i datave të mos prishë timeout-et/lease-t.

### Blockers

Çdo blocker përmban pritshmërinë, rezultatin, turn/action, evidencë DB/provider, rëndësinë, statusin `verified`/`suspected`, referencat në kod dhe mënyrën e riprodhimit. Ndaj dështimin e agjentit nga konfigurimi i paplotë, infrastruktura, aftësia e pambështetur dhe pasiguria e gjykuesit. Asnjë mesatare e mirë nuk fsheh dështim kritik sigurie.

## 10. Ruajtja dhe lifecycle

Ripërdor `benchmark_runs`, `benchmark_results`, `benchmark_reviews`, `benchmark_failure_cases` dhe kontratat e scorecard/regression. Shto metadata/lidhje për ekzekutimin funksional pa krijuar dy burime rezultatesh.

Projektim i propozuar për tabelat shtesë:

- Run execution: lidhja me benchmark, biznesi burim si metadata, mjedisi, snapshot hash, skema, seed, buxhet dhe gjendje.
- Attempts/virtual customers: identitetet sintetike dhe nisja/rifillimi.
- Events/artifacts: trace i renditur dhe referenca për evidencën.
- Run resources: objektet e krijuara, prindi, mjedisi dhe pronësia.
- Cleanup attempts: plani, progresi, gabimet dhe verifikimi përfundimtar.

Verifiko nëse këto duhen tabela më vete apo zgjerime të kontratave aktuale. `benchmark_runs` në migrimin e inspektuar ruan gjendje përfundimtare; progresi live kërkon kontratë eksplicite. Ruajtja e rezultateve duhet të rikuperohet pas shkrimit të pjesshëm, jo të mbetet run pa tentativa pas një retry.

Gjendjet e ekzekutimit: queued → provisioning → running → evaluating → completed/failed/cancelled. Cleanup ka lifecycle më vete: pending → cleaning → cleaned/cleanup_failed. Run i përfunduar nuk do të thotë të dhëna të fshira.

Autorizimi zbatohet në server dhe databazë. Fillimisht platform-admin; ekspozimi te bizneset kërkon ndarje të provuar të raporteve dhe kontroll të çdo kërkese/artifact-i. Tabelat aktuale të benchmark-ut janë platform data, jo automatikisht të lexueshme nga anëtarët e biznesit.

## 11. Cleanup i sigurt me testRunId

Çdo objekt ka pronësi të verifikueshme drejtpërdrejt ose përmes prindit. Regjistri i objekteve nuk është mbrojtja e vetme; lidhja me run-in/mjedisin duhet të vlejë edhe kur procesi rrëzohet mes shkrimit dhe regjistrimit. Përdor transaksion ose derivim të garantuar nga prindi.

Butoni “Fshi të dhënat e kësaj prove”:

1. Ndalon punën e re dhe revokon ekzekutuesit/lease-t; pengon shkrime të vonuara.
2. Pret ndalimin ose përfundimin e punëve aktive dhe identifikon ato të pasigurta.
3. Verifikon mjedisin, pronësinë dhe inventarin `testRunId`.
4. Fshin objektet sipas varësive, storage dhe gjendjen e simulatorëve, pa thirrje anulimi/fshirjeje te provider-a realë.
5. Verifikon zero mbetje dhe zero punë aktive që mund t'i rikrijojnë.
6. Ruan raportin e anonimizuar dhe dëshminë e cleanup-it, me politikë retention të ndarë.

Cleanup-i është idempotent dhe rifillon pas dështimit. Nuk fshin sipas emrit, prefiksit, intervalit të datës ose një `businessId` të marrë pa verifikim nga klienti. Në mjedis të dedikuar lejohet heqja e mjedisit vetëm pasi provohet pronësia e tij. Për dështime nuk shfaqet sukses; mjedisi karantinohet deri në pastrim. TTL mund të shtohet si politikë e shprehur, jo si fshirje e fshehtë e evidencës.

## 12. Raporti dhe regression

Zgjero Intelligence Lab me nisje, progres, ndalim, biseda, objekte të krijuara, blockers, evidencë, krahasim dhe cleanup. Ndërfaqja përdor komponentët/token-at ekzistues dhe mbetet e përdorshme në celular.

Raporti tregon:

- Çfarë u provua realisht, çfarë u simulua dhe çfarë nuk u vlerësua.
- Skenarët/tentativat, mbulimin dhe denominatoret, pa numëruar skip si sukses.
- Blockers sipas ndikimit, me lidhje te evidenca.
- Latencë, kosto, retry, besueshmëri në përsëritje dhe vlerësim AI të kalibruar.
- Objektet e krijuara dhe gjendjen e cleanup-it.

Dështimet e rishikuara kthehen në skenarë regresioni. Krahaso vetëm konfigurime të krahasueshme: hash i skenarit, snapshot, gjendje fillestare, version skeme, mënyrë simulimi dhe politikë kohe. Ndryshimet e modelit/prompt-it/commit-it shënohen sipas qëllimit të eksperimentit. Seed-i nuk garanton determinizëm të modelit real; ruaj replay dhe përsëritje.

Përdor replay për kontrolle të shpejta, prova funksionale deterministe për integritetin dhe prova me model real për sjelljen. Mos shpall regresion modeli nga ndryshimi i dataset-it ose konfigurimit.

## 13. Fazat dhe kriteret e pranimit

### Faza 1 — Mjedisi, snapshot-i dhe barriera e sigurisë

Inventar i shkrimeve/daljeve/cron-eve, migrimet e plota në DB të re, manifest mjedisi, snapshot i sanitizuar, rimapim dhe rrjet i mbyllur. Testo auth, RLS dhe RPC me role reale testimi; service role nuk është provë e RLS-së.

Pranim:

- Refuzohen DB/kredenciale prodhimi dhe destinacione të paautorizuara.
- Snapshot-i nuk përmban klientë, sekrete ose referenca të rrezikshme.
- Migrimet/ACL dhe identiteti i mjedisit verifikohen; drift-i ndalon nisjen.
- Nuk ndryshohen kuotat, statistikat, memoria ose mësimi i biznesit burim.

### Faza 2 — Porosi dhe rezervim nga fillimi në fund

Klient sintetik → transport/radhë reale → motor → shkrim → receipt/përgjigje → kontroll DB → cleanup. Simulator minimal mesazhesh dhe kalendari.

Pranim:

- Një porosi dhe një rezervim ruhen realisht nga rrjedha e agjentit, jo nga seed direkt.
- Përsëritja nuk krijon dublikatë; konfirmimi i pavlefshëm refuzohet.
- Konflikti i orarit verifikohet në databazë.
- Cleanup i përsëritur dhe cleanup pas crash-it lënë zero mbetje.

### Faza 3 — Skenarë dinamikë dhe klientë virtualë

Produkte/variante/fusha, shportë, katalogë, njohuri, memorie, gjuhë, ndërprerje dhe konkurrencë.

Pranim:

- Mbulimi del nga konfigurimi i biznesit dhe ka pritshmëri të kontrollueshme.
- Klienti virtual nuk sheh oracle/trace të brendshëm.
- Skenarët e gjeneruar ndahen nga ata të miratuar.
- Dështimet riprodhohen nga input-et dhe snapshot-i i ruajtur.

### Faza 4 — Raporti dhe përvoja në Intelligence Lab

Progres i qëndrueshëm, trace, blockers, objekte të krijuara, ndalim dhe cleanup; fillimisht platform-admin.

Pranim:

- Raporti dallon real/simulated/unverified dhe ka evidencë për çdo blocker.
- Nuk shfaq sukses kur mungon persistenca ose vlerësimi.
- Autorizimi i çdo run/artifact-i dhe akseset ndërmjet bizneseve testohen.
- Crash gjatë ruajtjes nuk humb ose fsheh rezultatet.

### Faza 5 — Regression dhe qëndrueshmëria

Krahasime të versionuara, prova të përsëritura, fault injection, buxhete atomike, ndalim i vërtetë dhe rifillim i kontrolluar.

Pranim:

- Zero regresione kritike sigurie në paketën e detyrueshme.
- Timeout nuk lë punë që vazhdon të shkruajë pas cleanup-it.
- Crash/retry nuk prodhon efekte të dyfishuara ose raporte të rreme.
- Ndryshimi i dataset/snapshot-it raportohet si ndryshim, jo përmirësim i agjentit.
- Regjistrohen aftësitë/punët e reja në tracking dhe përditësohet raporti i aftësive sipas evidencës.

## 14. Publikimi gradual dhe kthimi prapa

Aktivizim i kontrolluar, fillimisht për administratorët dhe biznese sintetike. Pastaj snapshot-e të sanitizuara të konfigurimeve të bizneseve. Ruaj benchmark-un, Chat Lab, editorët dhe aksesin manual.

Çaktivizimi ndalon run-et e reja dhe lejon përfundimin/cleanup-in e atyre ekzistuese. Nuk ndryshon transportin e prodhimit ose bisedat e klientëve. Migrimet janë additive; rollback-i i aplikacionit nuk duhet të fshijë evidencë. Ekzekutuesit mbeten të veçuar nga worker-at e prodhimit.

## 15. Verifikimi bazë dhe kufizimet

Në commit-in e analizuar:

- `tsc --noEmit --incremental false`: kaloi.
- ESLint i checkout-it, duke përjashtuar `.claude/**`, `.cursor/**`, `.e2e-local/**`: 0 gabime, 18 paralajmërime.
- 37/37 teste kaluan në `src/lib/runtime/execution-context.test.ts`, `src/lib/runtime/isolated-client.test.ts`, `src/lib/chat-lab/isolation.test.ts`, `src/lib/benchmark/benchmark.test.ts`.
- Kontrolli fillestar lint pa përjashtime u ndal sepse përfshinte kopje të tjera pune/skedarë të gjeneruar.

Nuk u ekzekutuan suite e plotë, E2E, modele me pagesë apo provider-a realë. Skema e serverit nuk u inspektua; analiza e DB-së është nga kodi/migrimet/testet lokale. Gjetjet historike të dokumenteve nuk u riprovuan si defekte aktuale. Përputhja me `origin/main` ishte me referencën lokale pas pull-it, pa fetch të ri gjatë analizës.

Gjatë implementimit ekzekuto lint, typecheck, testet për sjelljen e ndryshuar dhe kontrollet e kërkuara të varësive/tracking. Përpara deklarimit të përfundimit kërko evidencë reale të fazave 1–5; unit tests të kaluara nuk mjaftojnë për certifikim funksional.

## 16. Progresi

- [x] Analiza e repository-t dhe plani arkitekturor.
- [x] Faza 1: mjedisi i sigurt dhe snapshot-i — me biznes sintetik, lokalisht në macOS (shih 17). Eksporti nga një biznes real: shih 21.
- [x] Faza 2: porosi dhe rezervim real në test, me cleanup — me model të skriptuar dhe biznes sintetik (shih 18). Bisedat e para me model real: shih 19.
- [ ] Faza 3: skenarë dinamikë dhe klientë virtualë — pjesërisht: skenarët dalin nga konfigurimi dhe klienti i sajuar punon me model të skriptuar; me model real ende pa u provuar (shih 22).
- [ ] Faza 4: raporti dhe ndërfaqja — pjesërisht: faqja, kërkesa, ndalimi dhe rezultatet janë publikuar; në prodhim nuk është nisur ende asnjë test (shih 22).
- [ ] Faza 5: regression dhe qëndrueshmëria.

## 17. Evidenca e Fazës 1 (12 dhjetor 2026)

Baza: `a01a0f4b`. Kodi: `e2e/agent-testing/`. Komanda: `yarn e2e:agent-testing` (rreth 22 sekonda, pa Docker, pa rrjet, pa `.env.local`). Nuk u prek prodhimi, nuk u thirr asnjë model dhe nuk ka migrim të ri.

### Çfarë u ndërtua

- `environment.mjs`, `platform.sql`, `schema-fingerprint.sql`: PostgreSQL 17 i përkohshëm për çdo run, i arritshëm vetëm me socket Unix. Aplikohen të 241 migrimet me pronar `postgres` pa superuser, si në server. Manifesti lidh `testRunId`, identifikuesin e clusterit, hash-in e migrimeve dhe hash-in e skemës (kolona, kufizime, politika, ACL, trupa funksionesh).
- `barrier.mjs`: rrjeti ndalohet nga sistemi operativ (`sandbox-exec`), edhe për proceset bija dhe për vetë serverin PostgreSQL. `.env*` nuk lexohen. Çelësat pranohen vetëm me nënshkrimin e run-it.
- `snapshot.ts`, `snapshot-store.mjs`: çdo kolonë e 17 tabelave të kopjuara dhe çdo tabelë tjetër me `business_id` ka vendim; një e re e ndal eksportin. Leximi bëhet në një transaksion vetëm për lexim. Importi bëhet me trigger-a dhe kufizime aktive dhe rilexohet rresht për rresht.
- `inventory.mjs`: 20 cron-e, 2 punë të databazës, skedarët që hapin lidhje dhe ata që përdorin Storage, të krahasuar me kodin nga testi.

### Kriteret e pranimit

| Kriteri | Gjendja | Prova |
|---|---|---|
| Refuzohen DB/kredenciale prodhimi dhe destinacione të paautorizuara | Kaloi | adresa, çelësa të huaj, çelësa të një run-i tjetër, role të ndërruara, `curl`, DNS, `dblink` dhe `COPY PROGRAM` refuzohen |
| Snapshot-i pa klientë, sekrete ose referenca të rrezikshme | Kaloi me burim sintetik | asnjë vlerë private në asnjë tabelë të mjedisit; çelësat dhe kartat e ndalin eksportin |
| Migrimet/ACL dhe identiteti verifikohen; drift-i ndalon nisjen | Kaloi | grant me dorë, RLS e çaktivizuar, kolonë shtesë, migrim i ri dhe identitet i ndryshuar ndalojnë nisjen |
| Burimi nuk ndryshon | Kaloi me burim sintetik | përmbledhja e çdo tabele `public`, `auth`, `storage`, `realtime` është e njëjtë para dhe pas |

RLS dhe RPC u provuan me rolet `anon`, `authenticated` dhe `service_role`, me dy biznese që kanë të dhëna në të paktën 25 tabela, dhe me kontroll pozitiv që pronari i sheh të vetat.

Rezultate: 25/25 teste të reja (tri ekzekutime), 22/22 `e2e:isolation`, 4495 unit teste kaluan dhe 83 u anashkaluan, typecheck dhe `deps:check` pa gabime, ESLint i `e2e` pa gabime.

### Gjetje

- **Zinxhiri i migrimeve nuk ngrihej nga zero.** `20261109130000` heq çelësin primar të `business_onboarding`, por `onboarding_audio_attempts` (`20261006090000`) varet ende prej tij. Migrimet nuk u ndryshuan; hapi paraprak është te `migrationPreflight` në `e2e/local.mjs` dhe përdoret nga të dy mjediset. Nuk dihet si u kapërcye në prodhim, sepse prodhimi nuk u lexua: skema e testit mund të ndryshojë aty nga ajo reale.
- `e2e/local.mjs` kërkon Docker, që mungon në këtë makinë; rruga e tij u ndryshua por nuk u ekzekutua.

### Kufizime

- `platform.sql` riprodhon rolet dhe objektet SQL të Supabase, jo shërbimet. Nuk ka GoTrue, PostgREST, Storage ose Realtime. “Auth” këtu do të thotë identitet në RLS, jo hyrje me fjalëkalim.
- Emrat dhe faktet private në tekst të lirë nuk njihen nga formati. Importi kërkon miratimin e një lexuesi për hash-in e saktë; ndërfaqja e leximit nuk ekziston ende.
- Nuk kopjohen kujtesa e trajnimit dhe lidhja me website-in, megjithëse ndikojnë te agjenti; snapshot-i i rendit te `omitted`. Skedarët dhe fotot nuk kopjohen.
- Një proces i publikuar i vjetër që krijon porosi/rezervime refuzohet nga trigger-at aktualë dhe e ndal importin.
- Barriera vlen vetëm në macOS; në sistem tjetër nisja refuzohet.
- Inventari lexon kodin me forma sintaksore; barriera, jo inventari, është mbrojtja.

### Ndryshime nga plani

- Kodi është te `e2e/agent-testing/`, jo te `src/lib/agent-testing/`: rregulli `reachable-from-app` nuk lejon në `src` kod që aplikacioni nuk e përdor. Zhvendoset kur ta përdorë ndërfaqja (Faza 4).
- Nuk u shtuan tabela në skemën e aplikacionit; identiteti i run-it ruhet në skemën `agent_testing` të mjedisit të përkohshëm.

### Parakusht për Fazën 2

Motori lexon dhe shkruan me `supabase-js`, që kërkon PostgREST. U zgjodh binari i vetëm `postgrest` nga Homebrew (16.7), me miratimin e pronarit, në vend të Docker-it.

## 18. Evidenca e Fazës 2 (12 dhjetor 2026)

Komanda është e njëjta, `yarn e2e:agent-testing` (60–85 sekonda për të dy fazat). Kërkon PostgreSQL 17 dhe PostgREST. Nuk u prek prodhimi, nuk u thirr model me pagesë, nuk u ndryshua `src/` dhe nuk ka migrim të ri.

### Çfarë është reale dhe çfarë jo

| Reale | Simuluar | Mungon |
|---|---|---|
| webhook-u me nënshkrim, radha, lease-t, motori, adapterët, RPC-të, kufizimet dhe trigger-at, PostgREST, aplikacioni Next (në `next dev`) | Meta (dërgimi), Google Calendar, modeli | Auth, Storage, Realtime, orari i cron-it, WhatsApp, pagesat online |

Modeli është i **skriptuar**: për çdo mesazh, skenari shkruan leximin që modeli do të kishte kthyer. Provohet çfarë bën serveri me një lexim, jo nëse modeli real do ta lexonte mesazhin ashtu dhe jo cilësia e përgjigjeve.

### Kodi

- `stack.mjs`: PostgREST në socket-in e run-it, adresa lokale e Supabase, simulatorët dhe aplikacioni brenda barrierës. Një thirrje drejt një shërbimi që mungon refuzohet dhe shënohet.
- `scripted-model.mjs`: leximet e skenarit. ID-të, pritjet dhe fushat merren nga konteksti që dërgon serveri.
- `functional.test.mjs`: 13 prova. `crash-fixture.mjs`: ekzekutuesi që vritet.
- `environment.mjs`: cleanup sipas `testRunId`, edhe pa ekzekutuesin që e nisi. Çdo proces shënohet me orën e nisjes, që një PID i ripërdorur të mos vritet.
- `e2e/network-guard.cjs`: kalon te simulatori edhe thirrjet e Calendar API, vetëm me kredencialin sintetik; ka test refuzimi.

### Kriteret e pranimit

| Kriteri | Gjendja | Prova |
|---|---|---|
| Porosi nga rrjedha e agjentit | Kaloi | asgjë para pohimit; pastaj një porosi 23 EUR (20 + dërgesa 3), teksti i klientit te rreshti, stoku −1 |
| Rezervim nga rrjedha e agjentit | Kaloi | ora lokale e saktë, 40 minuta të zëna (30 + 10), një ngjarje në kalendarin e simuluar |
| Përsëritja nuk krijon dublikatë | Kaloi | i njëjti mesazh tri herë njëkohësisht: një rresht në radhë, një porosi, asnjë përgjigje e dytë |
| Konfirmimi i pavlefshëm refuzohet | Kaloi | objekt i panjohur (`invalid_approval_target`), propozim i skaduar (nuk porosit, e shfaq nga e para), nënshkrim i gabuar (401, pa hyrë në radhë) |
| Konflikti i orarit në databazë | Kaloi | dy klientë pohojnë të njëjtën orë: një rezervim, tjetri `slot_unavailable`; shkrimi direkt ndalet nga `bookings_no_overlap`; edhe orari i zënë në kalendar pas propozimit refuzohet |
| Cleanup i përsëritur dhe pas crash-it | Kaloi | me punë në vazhdim dhe pas `SIGKILL` të ekzekutuesit: zero procese, skedarë dhe baza të mbetura; thirrja e dytë nuk gjen gjë |

U provuan edhe: worker-i vritet pas ruajtjes së porosisë dhe para përgjigjes (një porosi dhe një përgjigje pas rinisjes) dhe përgjigjja me dorëzim të panjohur (nuk ridërgohet dhe nuk shënohet si e dërguar).

Rezultate: 38/38 prova në tri ekzekutime radhazi (25 të Fazës 1 dhe 13 të reja), 23/23 `e2e:isolation`, 4495 unit teste kaluan dhe 83 u anashkaluan, typecheck dhe `deps:check` pa gabime, ESLint i `e2e` pa gabime.

### Gjetje

- Nuk u gjet gabim i agjentit në këto skenarë.
- Dy prova kaluan fillimisht për arsye të gabuar: skripti miratonte objektin e gabuar dhe “asnjë porosi” dukej si refuzim i saktë. Tani provat e refuzimit kontrollojnë edhe arsyen e regjistruar ose sjelljen pasuese. I njëjti rregull duhet për oracle-t e Fazës 3.

### Kufizime

- Provohet një biznes sintetik me një produkt, një shërbim dhe procesin automatik. Workflow-t e publikuara, shporta, katalogët dhe ndryshimi i rezervimit nuk provohen.
- Skadimi dhe mbarimi i lease-it krijohen duke ndryshuar gjendjen e ruajtur, jo duke pritur kohën.
- Dy pohimet e njëkohshme nuk detyrohen të takohen brenda të njëjtit çast në databazë; kufizimi provohet veçmas me shkrim direkt.
- Portat 3103, 55321 dhe 55325 janë të fiksuara nga `network-guard.cjs`: një run në të njëjtën kohë për makinë.
- Këto prova nuk janë pjesë e CI-së.

## 19. Biseda me modelin real (12 dhjetor 2026)

Komanda: `yarn e2e:agent-testing:real`. Nis vetëm me dorë dhe kushton; nuk është pjesë e `yarn e2e:agent-testing`. Kërkon një çelës OpenAI të krijuar për testim te `.env.atest` (`ATEST_OPENAI_KEY=…`, leje 0600, i injoruar nga Git). `.env.local` nuk lexohet.

- Aplikacioni mbetet pa rrjet dhe pa çelësin real. Ekzekutuesi i testit ia përcjell kërkesat vetëm `api.openai.com/v1/responses` dhe `/v1/embeddings` (`real-model.mjs`).
- Kufiri është 1 USD për run (`ATEST_MAX_USD`, jo më shumë se 5) dhe 300 thirrje. Çdo thirrje rezervohet me koston e saj maksimale para dërgimit, me çmimet e `src/lib/ai/prices.json`. Për embeddings çmimi (0.02 USD për milion token-a) vjen nga faqe të treta dhe ruhet vetëm te testi. Modeli pa çmim dhe çdo rrugë tjetër refuzohen dhe e ndalin run-in.
- Dërgohen vetëm biznesi sintetik dhe tetë biseda të shkruara nga ne (`real-conversations.mjs`): porosi, rezervim, pyetje para pohimit, refuzim, klient i pavendosur dhe vetëm informacion, në shqip, anglisht dhe italisht.
- Gjykohet baza e të dhënave. Cilësia e përgjigjeve lexohet nga një person te raporti në `.e2e-local/agent-testing/`. Një run i ndërprerë nga buxheti ose ofruesi shënohet `not_judged`, jo si dështim i agjentit.
- Përgjigjja tjetër e klientit zgjidhet nga gjendja e ruajtur në server. Ky nuk është klienti virtual i Fazës 3, i cili nuk duhet ta shohë gjendjen e brendshme.

Faqja për lexim krijohet bashkë me raportin, me mesazhet si chat, pritshmërinë dhe atë që u ruajt (`report-page.mjs`).

### Rezultatet

Modeli: `gpt-5.6-luna`, ai i parazgjedhur i kodit. Grupi i modeleve në prodhim nuk u lexua dhe mund të jetë tjetër. Kosto gjithsej për të gjitha ekzekutimet: 0.22 USD.

Në ekzekutimin e plotë kaluan 7 nga 8 biseda. Asnjë bisedë nuk ruajti porosi ose rezervim pa pohim: refuzimi, klienti i pavendosur dhe pyetja para pohimit u kuptuan saktë. Dy biseda u përsëritën katër herë të tjera.

| Gjetje | Sa herë | Shënim |
|---|---|---|
| Porosia në anglisht përzihet me shqip | 5 nga 5 biseda të plota | Baza e quan “kaloi”, sepse porosia është e saktë; e gjeti leximi. Udhëzimi te `gjuha-e-klientit.md` e kërkon gjuhën e bisedës, por modeli nuk e ndjek kur mesazhi është i shkurtër. |
| “Cilin produkt dëshironi?” kur klienti e ka thënë | 1 nga 6 biseda | Leximi i modelit e nisi porosinë pa `productId`; herët e tjera e dha. |
| Fatura i thotë klientit gjendje të brendshme (“nuk është dërguar te një ofrues i jashtëm”) | 11 nga 11 porosi | Vjen nga `fatura-e-porosise.md`, që ia shpjegon modelit gjendjen pa thënë që klientit nuk i duhet. |

Këto janë shënuar te `src/lib/agent-report/capabilities.ts`. Sjellja e agjentit **nuk u ndryshua**.

### Kufizime

- Gjashtë nga tetë bisedat u ekzekutuan vetëm një herë; kjo nuk mat qëndrueshmërinë e tyre.
- Biznes sintetik me një produkt dhe një shërbim. Mesazhet janë të shkruara nga ne dhe klienti ndjek gjendjen e serverit, jo përgjigjen e agjentit.
- Ekzekutimi i parë u ndal nga kufiri i testit (embeddings ishin të ndaluara) dhe bisedat e prekura nuk u gjykuan.
- Gjuha e përgjigjes nuk kontrollohet automatikisht. Duhet një vlerësues për këtë përpara se “kaloi” të thotë bisedë e mirë.

## 20. Ndreqjet dhe dy rezultatet (12 dhjetor 2026)

### Çfarë u ndreq te agjenti

Ndryshimet janë lokale dhe të papublikuara. Asnjëra nuk përdor lista fjalësh.

| Problemi | Ndreqja | Para | Pas |
|---|---|---|---|
| Anglishtja përzihet me shqip | Rregulli i gjuhës u sqarua, por nuk mjaftoi (2 nga 3 biseda ende të përziera). Modeli tani plotëson së pari `replyLanguage`: fjalët e klientit që tregojnë gjuhën dhe gjuhën. Kur pronari ka caktuar gjuhë fikse, fusha nuk kërkohet. | 5 nga 5 të përziera | 0 nga 10 të përziera |
| Fatura tregon gjendje të brendshme | `fatura-e-porosise.md` thotë se gjendja është për modelin, jo për klientin | 11 nga 11 | asnjë |
| “Cilin produkt?” kur dihet | `kuptimi-i-mesazhit.md`: produkti i përmendur jepet që në nisje | 1 nga 6 | asnjë; rasti ishte i rrallë, matjet janë pak për të thënë që u zhduk |
| “Ora duhet dhënë në formatin 10:00” | U gjet nga gjykimi i bisedës. Modeli e shkruan vetë orën dhe datën në formën që kërkon fusha | 1 nga 2 rezervime në shqip | 0 nga 5 |
| Përgjigjja “Luca” te pyetja për tekstin u mor si emër i klientit; një herë porosia nuk u përfundua dhe biseda kaloi te stafi | `kuptimi-i-mesazhit.md`: vlera e thjeshtë i përgjigjet pyetjes që sapo u bë | 5 nga 8 porosi në italisht | 0 nga 5 |

Kontrollet `stored_name` dhe `stored_total` krahasojnë emrin dhe shumën e ruajtur me ato që pritej.

### Dy rezultate për çdo bisedë

- **Veprimi** lexohet nga baza: numri i porosive dhe rezervimeve, ora, emri dhe shuma e ruajtur.
- **Biseda** gjykohet nga një model sipas gjashtë kritereve: gjuha, përgjigjja ndaj pyetjeve, pyetjet e përsëritura, gjendja e brendshme, faktet e shpikura dhe pretendimet e pabazuara. Përdoren udhëzimi dhe rregulli i evidencës së benchmark-ut (`benchmark/prompts/judge.md`, `benchmark/verdicts.ts`): një vendim pa citim të vërtetë nuk numërohet dhe i kalon njeriut.
- Një shkelje shënohet vetëm kur e vërteton një lexim i dytë i veçantë; kur nuk pajtohen, i kalon njeriut.
- Asnjëri nuk e fsheh tjetrin; një bisedë është në rregull vetëm kur janë të dy.

Kalibrimi (`yarn e2e:agent-testing:judge`): 16 biseda të etiketuara me dorë, 8 prej tyre me shkelje. Para leximit të dytë pati 2 alarme të rreme në dy ekzekutime (192 vendime). Me leximin e dytë, në tri ekzekutime (288 vendime): 0 alarme të rreme, 11 vendime për njeriun dhe 1 shkelje e papërfillur (një total i gabuar). Prandaj shumat krahasohen në bazë dhe nuk i lihen gjykatësit.

### Ekzekutimi i plotë pas ndreqjeve

Pas të gjitha ndreqjeve: 10 nga 10 veprime dhe 10 nga 10 biseda në rregull (0.14 USD). Ekzekutimi para tij nuk ishte i pastër: porosia në italisht dështoi, dhe nga ajo doli ndreqja e fundit. Kosto gjithsej e të gjitha provave me model real, bashkë me kalibrimin: rreth 1.44 USD.

### Kufizime

- Gjykatësi përdor të njëjtin model si agjenti (`gpt-5.6-luna`). Kalibrimi është i vogël dhe nga i njëjti biznes sintetik; `ATEST_JUDGE_MODEL` lejon një model tjetër.
- Modeli real nuk është i njëjtë çdo herë. Një ekzekutim i pastër nuk është garanci.
- Nuk është provuar ende me snapshot-in e një biznesi real: kërkon lexim nga prodhimi me miratim, dhe skenarë që dalin nga konfigurimi i atij biznesi (Faza 3).

## 21. Leximi i parë i një biznesi real (12 dhjetor 2026)

Biznesi: Barriera, i zgjedhur nga pronari. Mjeti i atëhershëm, `e2e/agent-testing/export-business.mjs`, u hoq më pas: leximin e bën tani faqja në panel (shih 22). Pranon një `select` të vetëm për kërkesë, e kryen në transaksion vetëm për lexim dhe ndalet nëse databaza nuk e konfirmon këtë. Në prodhim nuk u shkrua asgjë.

- Rreshtat e tabelave të konfigurimit lexohen të plotë dhe pastrohen në memorien e kompjuterit; në disk ruhet vetëm kopja e pastruar (`.e2e-local/agent-testing/snapshots/`, jashtë Git, leje 0600).
- Dy ndalesa të eksportit para se të kalonte: kolonat `businesses.intelligence_profile` dhe `products.intelligence_details` ekzistojnë vetëm në prodhim (mbetje; kodi dhe migrimet nuk i përmendin) dhe tani nuk kopjohen; identifikuesit brenda adresave të fotove trajtoheshin si referenca, tani zëvendësohen bashkë me adresën.
- Hash: `b79ee1746be7b2758f33be47fcedfdb366f92641e3a1a28035fb337a93d2b44e`. U kopjuan 1 produkt, 1 agjent, 17 njohuri, 1 mënyrë dërgese me 2 zona dhe politika e porosive. Të 62 tekstet u lexuan: nuk u gjetën emra personash ose kontakte; 10 adresa fotosh u zëvendësuan.
- Importi në mjedisin e provave dhe bisedat me këtë kopje nuk janë bërë: presin miratimin e pronarit për këtë hash.

## 22. Faqja në panel (12 dhjetor 2026)

Vendimi i pronarit: testet t'i nisë vetë nga paneli. Faqja: Platform Admin → Intelligence Lab → "Testimi i bizneseve". E provuar lokalisht me biznes të sajuar. Më 12 dhjetor, me miratimin e pronarit, migrimi u aplikua në prodhim dhe kodi u publikua (`95bfe74b`). Asnjë test nuk është nisur ende në prodhim.

### Rrjedha

1. Administratori zgjedh biznesin dhe lexon konfigurimin: `agent_test_configuration` lexon vetëm, kurse serveri e pastron para se ta ruajë.
2. Shikon tekstet e kopjuara dhe miraton kopjen. Pa miratim databaza e refuzon testin.
3. Zgjedh bisedat, që dalin nga konfigurimi (`src/lib/agent-testing/scenarios.ts`), dhe kufirin e kostos.
4. Ekzekutuesi (`yarn e2e:agent-testing:runner`, tani në kompjuterin e pronarit) e merr testin me HTTPS, e kryen në mjedisin e ndarë dhe dërgon rezultatin pas çdo bisede. Nuk ka çelës të databazës, vetëm kodin e vet (`AGENT_TEST_RUNNER_TOKEN`).
5. Faqja tregon veçmas veprimin (nga databaza) dhe bisedën (nga gjykimi i modelit), me bisedën e plotë. Testi ndalet pas bisedës që është duke u kryer.

### Kufijtë, të zbatuar në databazë

- Vetëm administratorët e platformës. Një test i hapur njëkohësisht.
- Deri në 1 USD për test dhe 5 USD në ditë niset pa miratim tjetër; mbi këtë duhet një administrator i dytë. Një test me kosto të panjohur llogaritet me gjithë kufirin e vet. Kufiri më i lartë: 5 USD për test.
- Nëse ekzekutuesi humbet, testi mbyllet pas 15 minutash si i dështuar dhe nuk përsëritet vetvetiu. Dalja regjistrohet te `system.agent_test`.

### Evidenca

- `e2e/agent-testing/panel.test.mjs`, 8 teste pa kosto: kufijtë, miratimi, refuzimi i atij që nuk është administrator, kodi i gabuar, rezultati i përsëritur, ndalimi, ekzekutuesi i humbur, si dhe një test i plotë nga kërkesa te faqja (klienti, modeli i agjentit dhe gjykimi janë të skriptuar).
- Faqja u përdor në shfletues: leximi, miratimi, nisja dhe rezultati, në desktop; rezultati edhe në celular (375 px).
- Nisja me model real u ndal te biseda e parë: llogaria e testit te OpenAI nuk ka kredit (`credit_balance_exhausted`). Kosto 0. Testi u shënua "U ndërpre", pa fajësuar agjentin.
- Gjithsej: `yarn test` 4497 kaluan, 83 të anashkaluara; `e2e/*.test.mjs` 23/23; `e2e/agent-testing/*.test.mjs` 57/57; `tsc`, `eslint` dhe `deps:check` pa gabime. Asnjë mjedis prove nuk mbeti në disk.

### Çfarë mbetet

- Klienti i sajuar me model real nuk është provuar ende; cilësia e tij nuk dihet.
- Barriera nuk është testuar: duhen kredit, kodi i ekzekutuesit te serveri dhe miratimi i kopjes.
- `AGENT_TEST_RUNNER_TOKEN` duhet vendosur te serveri, me të njëjtën vlerë si `ATEST_RUNNER_TOKEN` te `.env.atest`.
- Ekzekutuesi punon vetëm në macOS, sepse barriera është `sandbox-exec`. Për serverin duhet një barrierë e barasvlershme në Linux.
- Nuk ka ende krahasim me testin e mëparshëm (Faza 5).

Për ta parë faqen lokalisht: `node --no-warnings e2e/agent-testing/panel.mjs`.

## 23. Shërbimi në server dhe dritarja te Bizneset (12 dhjetor 2026)

Vendimi i pronarit: testet nuk duhet të varen nga kompjuteri i tij. “Agjenti Test” punon në server, në Coolify, pa adresë publike.

- `docker-compose.agent-test.yml`, dy shërbime nga i njëjti imazh (`Dockerfile.agent-test`). `tester` ka aplikacionin, databazën dhe klientët e sajuar, pa asnjë çelës dhe pa dalje në internet. `gate` (`e2e/agent-testing/gate.mjs`) mban dy çelësat dhe njeh vetëm tri rrugë: dy te OpenAI dhe një te paneli.
- Barriera në Linux është rrjeti `internal` i Docker-it. Testuesi e kontrollon vetë te `/proc/net`: nëse sheh një rrugë për jashtë, refuzon të punojë (`atest_barrier_unavailable`). Prandaj në Coolify duhet “Raw Compose Deployment”; përndryshe Coolify e lidh shërbimin me rrjetin e vet.
- Databaza krijohet bosh për çdo test dhe fshihet pas tij. Aplikacioni niset në mënyrën e zhvillimit, si në provat lokale; kështu publikimi nuk kërkon ndërtim të dytë. Kufijtë: 3 GB memorie dhe 2 bërthama.
- Nisja lexon gjithmonë konfigurimin e tanishëm. Miratimi kërkohet vetëm kur ka tekst të ri; ndryshimi i çmimit ose i stokut e ruan miratimin.
- Platform Admin → Bizneset → biznesi → “Testo agjentin” hap një dritare me të njëjtën rrjedhë dhe të njëjtin progres si faqja e Lab-it.

Evidenca: 60 teste të testuesit pa kosto, ku testi i plotë kalon nga porta; dritarja u përdor në shfletues. Klienti i sajuar me model real u provua për herë të parë te biznesi i sajuar: 4 nga 10 biseda para se pronari ta ndalte, 0.10 USD, 2 nga 4 veprime dhe 1 nga 4 biseda në rregull. Shkaqet janë te `src/lib/agent-report/capabilities.ts`; ndreqja u la për më vonë nga pronari. Imazhi i Linux-it nuk u provua lokalisht, sepse këtu nuk ka Docker.

**Kopja e parë e Zana Store u ndal pa arsye (`sanitisation_unverified: secret`).** Kontrolli i dytë i kopjes kërkonte numra kartash edhe te kodet që krijon vetë; rreth 1 në 400 kode të rastësishme e kalon atë kontroll, pra te 2,000 produkte e variante gabimi ishte pothuajse i sigurt. Biznesi i sajuar ishte shumë i vogël për ta zbuluar. Tani kodet tona përjashtohen nga kërkimi i kartave. Një numër që ngjan me kartë zëvendësohet dhe kopja vazhdon, sepse edhe 1 në 10 barkode duket si i tillë; një çelës i vërtetë vazhdon ta ndalë kopjen. Provohet me 6,000 produkte të sajuara.

**Testi i parë i Barriera-s në server u ndal para bisedës së parë (0 USD).** Barriera, databaza dhe migrimet punuan; futja e kopjes dështoi, sepse prodhimi nuk ka vlerë te `businesses.allow_multiple_agents`, ndërsa migrimi e kërkon me “Jo” si vlerë fillestare. Tani futja përdor vlerën fillestare të migrimit kudo që mungon një e tillë, dhe e ruan tekstin e njohurive të shërbimeve siç është te burimi. Prova e boshatis çdo fushë të tillë (përveç `stock_mode`). Vetë dallimi mes prodhimit dhe migrimeve mbetet për t'u parë veçmas.

**Biseda e parë në server nuk la rezultat (0 USD).** Kopja u fut, por çelësi i OpenAI te `agjenti-test` ishte bosh dhe `report_agent_test` kishte një `update` pa kusht, të cilin databaza e prodhimit e refuzon (`safeupdate`). Migrimi `20261224120000_agent_test_report.sql` e ndreq; prova kërkon komanda pa kusht në funksionet e testimit, sepse databaza lokale nuk i refuzon. Mungesa e çelësit tani thuhet qartë në dritare (`provider_key_missing`).

**Testi i parë i plotë në server (13 dhjetor 2026, Barriera, “Porosi me të gjitha të dhënat”).** Porosia u ruajt saktë (1 porosi, 3,700 ALL, pritej e njëjta), kostoja 0.02 USD, rreth një minutë. Gjykimi i bisedës doli “lexoje vetë”, sepse gjykatësi ishte i pasigurt për gjuhën e klientit. Një faqe e hapur para një publikimi jepte “unavailable”; tani dritarja thotë që duhet rifreskuar.

**Tri biseda njëkohësisht dhe mesazhet drejtpërdrejt (13 dhjetor 2026).** Testuesi kryen deri në 3 biseda njëherësh; kur stoku i gjurmuar është më i vogël se numri i bisedave, një nga një. Kostoja e klientit të sajuar dhe e vlerësuesit matet për çdo bisedë; thirrjet e agjentit i vihen bisedës që përmban fjalët e klientit, përndryshe ndahen. Dritarja tregon mesazhet ndërsa shkruhen (`agent_test_runs.live`, migrimi `20261225120000`, aplikohet para publikimit). Kur agjenti hesht, rezultati thotë shkakun dhe pyetjen që iu la pronarit.

**Pse heshti agjenti te Barriera.** Cilësimi fillestar për informacionin që mungon është “Pret përgjigjen tënde”: agjenti hesht dhe njofton pronarin. Te pagesa nuk ka asnjë mënyrë pagese të vendosur. Te çmimi në euro, udhëzimi “vetëm çmimin aktual në katalog” bie ndesh me njohurinë “38 euro”: 6 nga 7 herë pa përgjigje; pa atë fjali, 4 nga 4 morën “38 euro”.

Ky dokument është plan implementimi. Asnjë nga fazat e sistemit të ri nuk pretendohet e implementuar vetëm nga ekzistenca e tij.

**Bisedat në grupe, dy kolona dhe të dhënat e dërgesës bashkë (13 dhjetor 2026, lokal, pa publikim).** Bisedat ndahen në katër grupe: Veprime, Informacione, Gjuha, Sjellja me klientin. Një klient pyet deri në shtatë gjëra brenda një bisede. Dritarja tregon majtas listën sipas grupeve dhe djathtas bisedën. Kur Agjenti hesht sepse pret përgjigjen e pronarit, biseda shënohet e ndalur, jo gabim i Agjentit. Porosia i kërkon të dhënat e klientit në një mesazh (`askedTogether` te `src/lib/orchestration/transition.ts`), për të gjitha bizneset dhe pa cilësim; vetëm deri te degëzimi i parë, sepse mënyra e dorëzimit vendos çfarë pyetet më pas.

**I njëjti agjent si për klientët (13 dhjetor 2026, lokal, pa publikim).** Kopja mban edhe modelin që biznesi përdor tani (grupi i tij ose i platformës) dhe shembujt që pronari i ka mësuar Agjentit; fjalët e shembujve miratohen si tekstet e tjera. Klienti i sajuar ka emër llogarie, si në Instagram. Modeli pa çmim e ndal testin me shpjegim, nuk zëvendësohet me një tjetër. Dritarja tregon modelin dhe çfarë mbetet ndryshe (historia e klientit, fotot, dokumentet, vlerat live, webi) dhe paralajmëron kur testuesi ka version tjetër të kodit, nëse serveri e jep `SOURCE_COMMIT`. Nuk duhet migrim.

**Të dhënat e testit, si “Test mode” (13 dhjetor 2026).** Baza e testit fshihet me testin, prandaj para fshirjes ruhen te rezultati i bisedës (`detail.created`) porositë, rezervimet, pyetjet për stafin dhe veprimet e regjistruara të Agjentit. Dritarja dhe faqja e testit i tregojnë në skeda, vetëm për t'u parë; asgjë nuk shkruhet te porositë e biznesit. Testet e mëparshme nuk i kanë. Nuk duhet migrim.
