# Udhëzime të përhershme për Agjenti.app

## Rregull i detyrueshëm: kuptimi i bisedës nuk shkruhet si lista frazash
- Lexo këtë seksion përpara çdo planifikimi, prompt-i zhvillimi, implementimi dhe review në këtë projekt. Zbatohet edhe për agjentët e deleguar.
- NDALOHEN regex-et, listat e fjalëve/frazave, `includes`, `startsWith` dhe degëzimet sipas gjuhës që interpretojnë qëllimin, pranimin/refuzimin, vazhdimin, anulimin, korrigjimin, pyetjet ose kuptimin e përgjigjes së klientit. Mos shto një frazë për të rregulluar një shembull bisede.
- Mos i zhvendos këto lista në JSON, konfigurim, prompt, helper ose një modul të ri për ta anashkaluar rregullin. Zgjidhja duhet të interpretojë kuptimin në kontekst, në çdo gjuhë, për çdo lloj biznesi.
- Interpretimi semantik prodhon një rezultat të strukturuar me referencë te propozimi/hapi përkatës dhe evidencë nga mesazhi. Serveri validon skemën, identitetet dhe përputhjen me gjendjen aktuale. Rezultati i AI-së nuk është autorizim për efekt real.
- Kodi përcakton rregullat deterministe: autorizimin, izolimin mes bizneseve, versionet, skadimin, idempotencën, gjendjen, fushat e detyrueshme dhe formatet si email, numër, UUID. Këto kontrolle nuk hiqen për t'ia deleguar sigurinë modelit.
- Pyetja sqaruese nuk anulon vetvetiu propozimin apo procesin. Pranimi duhet t'i referohet objektit të duhur; paqartësia kërkon sqarim dhe nuk autorizon veprime.
- Sjellja dhe njohuritë e një biznesi ruhen në konfigurimin e tij; motori nuk përmban përjashtime për Agjenti.app apo emra biznesesh.
- Tekstet e UI-së, gabimet e kontrolluara dhe etiketat e konfigurueshme lejohen. Mos i përdor tekstet e shfaqura si kontratë për të interpretuar përgjigjen e ardhshme.
- Në mungesë/dështim të modelit, mos përdor fjalor frazash si fallback. Ruaj progresin, shfaq dështimin e kontrolluar ose kërko sqarim; mos konfirmo veprime.
- Testet verifikojnë parafrazime, gjuhë të ndryshme, mohime, pyetje ndërmjetëse, referenca të paqarta dhe propozime të skaduara. Shembujt gjuhësorë lejohen si të dhëna testimi, jo si logjikë runtime.
- Para dorëzimit kërko heuristika gjuhësore në të gjithë rrjedhën e prekur. Nëse mbeten të vjetra, identifikoji shprehimisht; mos pretendo se janë hequr të gjitha.

Zbatohen në të gjithë këtë repository. Lexoji para planifikimit dhe ndryshimit të kodit. Ky skedar është burimi i rregullave të bashkëpunimit; kërkesat e drejtpërdrejta të përdoruesit kanë përparësi.

## Faza e tanishme: Agjenti i klientit, grup pas grupi (vendim i pronarit, 13 dhjetor 2026)
Agjenti i klientit provohet dhe ndreqet vetëm sipas grupeve të testimit (Platform Admin → Bizneset → “Testo agjentin”; skenarët te `src/lib/agent-testing/scenarios.ts`). Punohet një grup në një kohë; grupi tjetër nis vetëm pasi pronari e mbyll të parin.
1. **Informacione — TANI.** Vetëm dhënia e informacionit te klienti: çmime, variante, dërgesë, pagesë, kushte, pyetje për biznesin.
2. **Veprime** (porosi, rezervime, ndryshime, anulime) — pas mbylljes së grupit 1.
3. **Gjuha** dhe **Sjellja me klientin** — më pas; radhën e cakton pronari.
- Nis vetëm skenarët e grupit aktual; mos i prish paratë dhe kohën me të gjithë grupet.
- Problemi i një grupi tjetër që del gjatë punës shënohet te `docs/fazat-e-agjentit.md`, nuk ndreqet tani. Përjashtim bën vetëm kërkesa e drejtpërdrejtë e pronarit.
- Ndreqjet bëhen në motor, për çdo biznes, jo për biznesin ku u gjet problemi.
- Kur pronari mbyll një grup, përditëso këtë seksion dhe `docs/fazat-e-agjentit.md` në të njëjtin ndryshim.

## Qëllimi dhe scope-i
- Për ndryshime të mëdha, përmblidh në maksimum 5 pika rezultatin e kërkuar, çfarë ruhet, çfarë përjashtohet dhe kriteret e pranimit. Mirato drejtimin përpara implementimit; mos kërko përsëri miratim kur është dhënë.
- Një shembull demonstrues nuk është objektivi i projektit. Mos e kthe një skenar produkti në ridizenjim të gjithë modulit kur qëllimi është përvoja e përgjithshme.
- Çdo grup ndryshimesh duhet të ketë lidhje të drejtpërdrejtë me rezultatin e miratuar. Nëse puna devijon ose zbulon një zgjedhje që ndryshon scope-in, ndalo pjesën e varur dhe shpjegoje shkurt.
- Për ridizenjim, dorëzo fillimisht një pjesë të vogël që përfaqëson drejtimin e përgjithshëm: navigimin dhe një rrjedhë ekzistuese të plotë brenda tij. Mos investo në hollësi të një moduli të izoluar para këtij kontrolli.

## Ruajtja e funksionalitetit
- Inspekto routes, komponentët, shërbimet, kontratat e të dhënave dhe testet përkatëse para se të propozosh zëvendësime.
- Ripërdor funksionalitetin ekzistues. Ndryshimi i pamjes nuk autorizon heqjen, fshehjen pa hyrje alternative ose thjeshtimin e aftësive.
- Procesi i zakonshëm i Agjentit ndërtohet nga serveri prej produkteve dhe cilësimeve të biznesit. Një sjellje e re e Agjentit shtohet si cilësim biznesi, jo si nyje workflow që pronari duhet ta vizatojë.
- Editori i workflow-ve mbetet mjet i avancuar për bizneset që kanë publikuar procesin e vet (p.sh. veprime të jashtme). Ruaj editorin, nyjet, kushtet, lidhjet, validimin, provat, versionet dhe publikimin që sistemi mbështet realisht; mos e hiq pa kaluar më parë bizneset që e përdorin.
- Ruaj aksesin manual; mos detyro përdorimin e chat-it për procese që kanë ndërfaqe funksionale.
- Mos ndërto një implementim paralel vetëm sepse është më i lehtë për demonstrim. Nëse nevojitet migrim gradual, përcakto mënyrën e kalimit dhe shmang dy burime të së vërtetës.
- Të dhënat sintetike dhe simulimet lejohen vetëm në prototipe të izoluara, të etiketuara qartë. Mos i paraqit si integrim real.

## Inxhinieri softuerike afatgjatë
- Merr vendime për korrektësi, mirëmbajtje dhe evoluim të sistemit; mos prodho kod vetëm që të duket sikur punon ("vibe coding").
- Zgjidh problemin në shtresën e duhur. Ruaj ndarjen mes UI-së, logjikës së biznesit dhe ruajtjes; shmang logjikën e kopjuar dhe varësitë e fshehta.
- Përdor konventat dhe stack-un aktual. Mos shto abstraksione, biblioteka apo infrastrukturë pa një nevojë konkrete.
- Për ndryshime arkitekturore, shpjego shkurt arsyen, alternativën kryesore, pasojat dhe mënyrën e migrimit/kthimit. Mos mbiprojekto për nevoja hipotetike.
- Autorizimi, izolimi mes bizneseve dhe validimi i shkrimeve duhet të zbatohen në server. Ruaj përputhshmërinë e kontratave dhe integrimeve ekzistuese.
- Trajto gabimet, gjendjet bosh, dështimin e rrjetit dhe konfliktet sipas ndikimit real të veprimit. Mos shfaq sukses pa konfirmim.
- Prefero ndryshime të kufizuara, koherente dhe të rishikueshme. Mos përfshi pastrime ose refaktorime të palidhura.

## Kohë, token-a dhe verifikim
- Lexo dhe kërko vetëm çfarë nevojitet për vendimin aktual. Grumbullo leximet e pavarura; mos rilexo pa arsye materiale.
- Mbaji përditësimet të shkurtra dhe konkrete. Mos krijo dokumente, raporte, pamje apo agjentë shtesë pa nevojë ose kërkesë.
- Testo sjelljen dhe rreziqet e ndryshuara. Mos shkruaj teste që vetëm pasqyrojnë implementimin dhe mos përsërit kontrolle të kaluara pa ndryshim ose shqetësim të ri.
- Verifiko pamjen herët për punë UI, para investimit të madh në implementim. Kontrollet teknike nuk zëvendësojnë përputhjen me përvojën e kërkuar.
- Në dorëzim krahaso rezultatin me kriteret fillestare. Thuaj çfarë funksionon, çfarë u testua dhe çfarë mungon; dallo kodin lokal, provën me të dhëna reale dhe publikimin.
- Mos shpall të përfunduar një kërkesë të gjerë kur ke realizuar vetëm një pjesë të saj.
- Çdo aftësi e agjentit të klientit ose e Asistentit regjistrohet te `src/lib/tracking/capabilities.ts` me hyrjen dhe daljet e saj, dhe kodi i regjistron pasi puna të jetë ruajtur (vetëm kode, pa tekst mesazhesh). Po ashtu çdo punë në sfond (cron, radhë me `claim_*`) dhe çdo integrim me një shërbim të jashtëm (Meta, Google, POK, njoftime) regjistron daljen me kodin e shkakut dhe hapin (`src/lib/tracking/system-events.ts`); gabimi nuk mbetet vetëm në log ose në një fushë teksti. Testi i mbulimit dështon për një aftësi, punë ose radhë pa ndjekje; mos e anashkalo. Rezultatet shihen te Platform Admin → Shëndeti i Agjentit.
- Kur një ndryshim shton, heq ose kufizon një aftësi të agjentit të klientit ose të Asistentit, përditëso në të njëjtin ndryshim vlerësimin te `src/lib/agent-report/capabilities.ts` (shfaqet te Platform Admin → Shëndeti i Agjentit → Aftësitë e Agjentit; udhëzimet në krye të skedarit). Po ashtu, kur një gjetje (provë live, review, test) tregon se agjenti i klientit ose Asistenti punon më keq se ç'shkruan raporti, ul vlerësimin dhe shënoje te problemet e raportit.

## Masat dhe elementet e UI-së
- Masat e panelit (tekst, butona, fusha, kërkime, filtra, karta, tabela, miniatura) vijnë nga tokenat `--ui-*` te `src/components/dashboard/workspace-standard.css`. Përdor tokenat; mos fut numra të rinj. Nëse duhet një masë e re, shtoje fillimisht si token atje.
- Përdor elementet e përbashkëta (`.btn`, `.field`, `.record-search`, `.data-table`, `SettingsCard`/`SettingsRow`, kontrolli i segmentuar, `PageHeading`) në vend të stileve për një faqe të vetme. Desktopi është kompakt; në celular kontrollet mbeten 44px.

## Hostimi (Coolify në serverin tonë)
- Agjenti.app, Supabase e tij, agjenti-test dhe Zana Store (zana-store.com me Supabase-n e vet te `db.zana-store.com`) punojnë në një server tonin, të menaxhuar me Coolify te `https://coolify.agjenti.app` (IP 2.24.151.54, DNS në Cloudflare, proxy Traefik). Nuk përdoren Vercel, Supabase Cloud apo databaza të jashtme; mos sugjero komanda, panele apo diagnoza të tyre.
- Publikimi bëhet nga Coolify kur dega `main` merr push (rreth 5–8 minuta); log-et, metrikat dhe proxy-ja shihen te Coolify.
- Kur faqja ose databaza nuk përgjigjet, kontrollo fillimisht serverin (lidhja TCP, Traefik, kontejnerët te Coolify) para kodit. Mos rinis shërbime në prodhim pa konfirmim.

## Databaza (Supabase në serverin tonë)
- Supabase punon në serverin tonë te `https://db.agjenti.app`, jo në Supabase Cloud. `SUPABASE_ACCESS_TOKEN`, `supabase db push` dhe Supabase MCP nuk vlejnë; porta e databazës nuk është publike.
- SQL ekzekutohet direkt me HTTPS dhe çelësin service nga `.env.local`: `POST $NEXT_PUBLIC_SUPABASE_URL/pg/query` me headerat `apikey` dhe `Authorization: Bearer` = `SUPABASE_SERVICE_ROLE_KEY` dhe trupin `{"query":"select ..."}`. Përgjigjja është një listë JSON me rreshtat.
- Një migrim aplikohet duke dërguar përmbajtjen e skedarit si `query` (p.sh. `jq -Rs '{query: .}' skedari.sql`); me disa komanda kthehen vetëm rreshtat e komandës së fundit.
- Çelësi service ka fuqi të plotë mbi të dhënat: kërko konfirmim para shkrimeve, fshirjeve ose ndryshimeve të skemës në prodhim dhe mos e printo çelësin.

## Ndryshimet ekzistuese dhe kthimi prapa
- Kontrollo gjendjen e Git para punës. Mos mbishkruaj ndryshimet e përdoruesit ose punë të palidhura.
- Kur kërkohet anulim, hiq vetëm ndryshimet e identifikuara të asaj pune. Dallo kodin nga të dhënat, konfigurimet dhe publikimet që mund të kërkojnë kthim veçmas.
- Kërko sqarim vetëm kur mungesa ndryshon rezultatin ose veprimi e kërkon. Për çdo konfirmim të domosdoshëm, shpjego saktë arsyen dhe burimin e kufizimit.
