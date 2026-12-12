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
- [ ] Faza 1: mjedisi i sigurt dhe snapshot-i.
- [ ] Faza 2: porosi dhe rezervim real në test, me cleanup.
- [ ] Faza 3: skenarë dinamikë dhe klientë virtualë.
- [ ] Faza 4: raporti dhe ndërfaqja.
- [ ] Faza 5: regression dhe qëndrueshmëria.

Ky dokument është plan implementimi. Asnjë nga fazat e sistemit të ri nuk pretendohet e implementuar vetëm nga ekzistenca e tij.
