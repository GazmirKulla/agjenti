# Dorëzim pune: porositë e Agjentit (1 dhjetor 2026)

Ky dokument është për agjentin që vazhdon punën. Lexo fillimisht `AGENTS.md`: zbatohet i gjithi, sidomos rregulli
që ndalon listat e frazave dhe regex-et për të kuptuar mesazhet e klientit, dhe detyrimi për të përditësuar
`src/lib/agent-report/capabilities.ts` dhe ndjekjen te `src/lib/tracking/`.

## 1. Ku jemi

Gjithçka më poshtë është në `main` dhe publikohet vetë në prodhim (Vercel, rreth 2 minuta pas push-it).
Commit-i i fundit i kësaj pune: `3404f3b`.

### Çfarë u bë (sipas radhës)

| Puna | Commit | Migrimi (aplikuar në prodhim) |
|---|---|---|
| Porositë nuk krijohen më nga workflow-et; u fshinë dy workflow-et lineare të porosive (Lende Drusore Destani, Zana Store) dhe një draft i barriera-s | `cbf16aa` | `20261130160000_remove_order_workflows` |
| U fshinë tabelat e workflow-eve lineare dhe `products.workflow_id` | `261ece2` | `20261130180000_drop_order_workflow_tables` |
| U hoqën kolonat e fundit `workflow_id`/`step_key` (mbetet `conversation_states.step_key`, e përdor runtime-i) | `f64224d`, `2f015e4` | `20261130200000_drop_leftover_workflow_columns` |
| Testi i konfigurimit pranon porosinë e simuluar nga procesi | `aac3afe` | — |
| **Shporta, faza 1:** databaza pranon një porosi me disa artikuj (`lines`, 1–10) | `00c3cd4` | `20261130220000_agent_order_several_lines` |
| **Shporta, faza 2:** Agjenti merr disa produkte në një porosi, me një përmbledhje dhe një konfirmim | `ae68f59` | — |
| Biseda reale në ChatLab punon sërish (konteksti i fushatave) | `12b0070` | — |
| Stafi konfirmon porosinë me disa artikuj me fotot e çdo artikulli | `e22e4a6`, `564b7ae` | — |
| Stafi ka 7 ditë për të konfirmuar porosinë e Agjentit (më parë 15 min); stafi zgjedh fotot për çdo artikull; Agjenti merr dy produkte të njëjta me zgjedhje të ndryshme në një mesazh | `db4826c` | `20261201120000_staff_confirm_window` |
| Gabimi i bisedës reale regjistrohet (`system.panel_chat`); datat e aktivitetit njësoj në server dhe shfletues | `9367314` | — |
| Pastrim: të gjitha testet TS kalojnë; u hoq kodi i mbetur i workflow-eve lineare | `3404f3b` | — |
| U hoq rruga e vjetër e porosive (`submit_confirmed_order`, `submit_agent_confirmed_order`, `submit_confirmed_order_internal`, `assert_order_workflow_ready`); funksionet e stokut emërtojnë `pg_temp` të fundit; testet e sigurisë, të izolimit dhe të konkurrencës tani provojnë `submit_process_order` | (2 dhjetor) | `20261202090000_remove_old_order_path` |
| Të 107 funksionet `SECURITY DEFINER` në `public` emërtojnë `pg_temp` të fundit (`public, pg_temp` ose `pg_catalog, pg_temp`); testi `security_definer_paths.sql` e ruan këtë për funksionet e reja | (2 dhjetor) | `20261202120000_security_definer_pg_temp_last` |
| Tre çelësa te Kanalet dhe te «Aktivizo»: përgjigjet automatike, porositë (kur ka produkte), rezervimet (kur ka shërbime); procesi automatik punon edhe kur procesi i pronarit është i fikur; «Kur Agjenti nuk e di përgjigjen» ruhet sërish | (2 dhjetor) | `20261202150000_agent_orders_switch` |
| Faza 2: një workflow i pronarit nuk ka më hapa rezervimi, ndryshimi rezervimi ose rrjedha rezervimi (editori, Asistenti dhe databaza); «Statusi i porosisë» mbetet si hap. Auditimi në prodhim: asnjë version, draft ose bisedë aktive me hapa të tillë | (2 dhjetor) | `20261202180000_refuse_booking_workflows` |
| Faza 3: editori ofron vetëm procedura të posaçme (Informacion, Staf, Rrjedhë tjetër, Regjistrim biznesi); «Porosi», «Rezervim» dhe «Statusi i porosisë» nuk janë më rrjedha (statusi mbetet hap); editori dhe produktet tregojnë procesin automatik kur procesi i pronarit është i fikur | (2 dhjetor) | — |

### Si funksionon shporta (për të mos e prishur)

- Çdo produkt është **instanca e vet** e procesit të porosisë (`auto_order`), me pyetjet e veta (variantet, pyetjet e
  produktit, fotot). Kur i ka të gjitha përgjigjet, rifreskon kushtet (hapi `resolve`) dhe **pret gati** në shportë
  (hapi `wait` me `eventType = order_checkout`).
- Serveri (jo modeli) hap një **checkout**: një instancë e të njëjtit proces pa produkt, me `checkout: true`. Ai pyet
  të dhënat e klientit një herë dhe tregon **një përmbledhje** me çdo artikull, totalin dhe kontaktin (fakti i
  serverit `lines`). Konfirmimi i tij krijon **një** `order.create` me `lines`.
- Artikujt pyeten **një nga një**; checkout-i nuk tregon asgjë sa kohë një artikull është ende duke u plotësuar, dhe
  një miratim i vjetër në atë kohë nuk porosit.
- Shtimi, ndryshimi ose heqja e një artikulli e tregon përmbledhjen sërish. Refuzimi ose anulimi i checkout-it e hedh
  gjithë shportën. Një porosi e dështuar i mban artikujt gati.
- Kodi kryesor: `src/lib/orchestration/transition.ts` (`syncBaskets`, `basketLines`, `pendingItems`,
  `completeBasket`, `joinBasket`, `basketPosition`), `order-definition.ts` (`finishOrder`, `basketBlocks`),
  `order.ts` (adapteri me `lines`), `review-summary.ts` (`basketReviewLines`), `src/lib/orders/submission.ts`
  (konfirmimi i stafit), `supabase/migrations/20261130220000_*` dhe `20261201120000_*` (`submit_process_order`,
  `process_order_line`).
- Testet: `src/lib/orchestration/order-basket.test.ts`, `order-lines-adapter.test.ts`,
  `supabase/tests/agent_order_lines.sql`.
- Udhëzimet e modelit për shportën: `prompts/agjenti-i-klienteve/kuptimi-i-mesazhit.md` dhe
  `pergjigja-ndaj-klientit.md` (paragrafët "Several products in one order" dhe "An order may hold several items").

### Provat që janë bërë

- Teste lokale (TS dhe SQL në një Postgres lokal me të gjitha migrimet).
- «Provo Agjentin» (mënyra test) te Zana Store: dy bluza me masa dhe personazhe të ndryshme në një mesazh → një
  përmbledhje me totalin. Dy prova rresht të sakta me udhëzimet përfundimtare (vetëm dy prova me model).
- ChatLab në mënyrë reale te Zana Store: porosia **#1027** me dy bluza (6/Spiderman, 8/Elsa, 2400 ALL), e
  konfirmuar nga stafi dhe **e pranuar nga webi i Zana Store** (`ord_192a58d1-…`).

### Faza 4: provat reale (3 dhjetor 2026)

- **Porosia me dy puzzle me foto** (Zana Store, «Provo Agjentin», klienti Bora Mato): çdo artikull mori foton e vet
  dhe ndryshimi i formatit të dytë (A3-48 → A4-54) shkoi te artikulli i duhur, 3600 ALL. Defekt: kur dy artikuj
  zgjidhen në një mesazh, përmbledhja i nxirrte me radhë të rastësishme (renditeshin sipas ID-së). Rregulluar:
  çdo instancë mban `started` (radha e nisjes), dhe shporta rendit sipas saj kur produktet kanë të njëjtin revision.
  «Real chat» (vetëm tekst) nuk mund të dërgojë foto, prandaj aty biseda me @bora.mato24 mbeti te «dërgoni foton».
- **Rezervimi** (Biznes provë 2, shërbimi «Konsultë prove», çelësi «Rezervimet» te Kanalet): u krijua nga biseda
  reale (në pritje → konfirmuar nga stafi), u zhvendos nga 7 dhjetor 10:00 te 8 dhjetor 11:00 dhe u anulua nga
  kalendari; kalendari dhe databaza u përputhën pas çdo hapi. Agjenti nuk zhvendos/anulon në ChatLab, sepse aty
  klienti nuk ka identitet kanali (`customer_identity_unverified`, me qëllim): kjo provohet vetëm nga Instagram/WhatsApp.
  Defekt: «te hënën» i klientit u citua nga modeli si «të hënën» dhe serveri refuzonte gjithë leximin
  (`invalid_evidence`). Rregulluar: citati krahasohet pa shenjat (ë, ç), pa dallim shkronjash të mëdha dhe hapësirash,
  por mbetet një pjesë e vazhdueshme e mesazhit.
- **Leximet e porosisë/rezervimit** kërkonin ende modulin «workflows» (`order-context`, `order-status`,
  `booking-manage`); u hoq, si te regjistri i aftësive.
- **Publikimi i një workflow-i ankese** dështonte («Përgjigjja e verifikimit me AI nuk kaloi validimin»): modeli
  citonte qëllimin e rrjedhës (`purpose`), por burimi `flow:<id>` mbante vetëm emrin. Rregulluar (`reviewSources`).
- **Shërbimet:** ruajtja e një shërbimi të ri rrëzonte faqen në Chrome 156, sepse `scrollIntoView` kthen Promise dhe
  efekti e kthente si pastrim. Rregulluar.
- **Të dhënat e provës:** porosia #1027 nuk ekziston më te webi i Zana Store (`order_not_found`); te Agjenti mbetet
  «E përcjellë», sepse porositë nuk kanë status anulimi. Kërkesa te `62d5bbb8-…` nuk ka buton refuzimi; skadon vetë
  më 7 dhjetor pa u dërguar. Te Biznes provë 2 mbeten shërbimi «Konsultë prove», rezervimet të ndezura dhe një
  rezervim i anuluar.
- **Pas publikimit të `4576e186`** (Biznes provë 2): rrjedha «Ankesë» (Staf, me qëllim të shkruar) u publikua dhe
  u aktivizua. Një bisedë e re rezervoi «Konsultë prove» me mesazh pa ë («te henen, ne oren 12:00») pranë procesit
  të pronarit, pastaj ankesa kaloi nëpër rrjedhën e pronarit te stafi (biseda u pauzua). Biseda e nisur para
  publikimit vazhdoi me versionin e vjetër të ngarkuar, mori emrin dhe telefonin nga mesazhet e mëparshme dhe
  rezervoi sërish. Të gjitha rezervimet e provës janë anuluar/refuzuar.
- **Vërejtje në përgjigje** (pa rregulluar): «[Konsultë prove]» me kllapa; «rezervimi mbetet në pritje» pasi stafi e
  kishte konfirmuar; «u ruajt lokalisht në kalendar» (fjalë teknike për klientin); përmbledhja e rezervimit herë-herë i shkruan detajet dy herë.

## 2. Çfarë ka mbetur (sipas rëndësisë)

1. ~~**Qasja në databazën e prodhimit.**~~ Supabase punon tani në serverin tonë (`https://db.agjenti.app`);
   `SUPABASE_ACCESS_TOKEN` dhe Management API nuk vlejnë më. SQL ekzekutohet me `POST $NEXT_PUBLIC_SUPABASE_URL/pg/query`
   dhe çelësin service, si e përshkruan `AGENTS.md` (seksioni "Databaza"). Merr variablat nga `.env.local` i repo-s
   kryesore: ai i një worktree-je të vjetër mund të tregojë ende projektin e mëparshëm `*.supabase.co`.
   Migrimet nuk regjistrohen te `supabase_migrations.schema_migrations`.
2. ~~**Vendim i hapur: heqja e rrugës së vjetër të porosive.**~~ **U bë më 2 dhjetor** (shih tabelën), edhe në prodhim: katër funksionet nuk ekzistojnë
   më, API-ja i kthen `PGRST202`, dhe funksionet e stokut kanë `search_path=public, pg_temp`. Testet që i përdornin u
   fshinë ose kaluan te `submit_process_order`.
3. **Prova e një porosie reale nga Instagram ose WhatsApp** me dy artikuj (deri tani vetëm Provo Agjentin dhe ChatLab).
   Kërkon që pronari të shkruajë nga telefoni. Pas provës përditëso rreshtin e shportës te
   `src/lib/agent-report/capabilities.ts` (tani është «pjes»).
4. **Teste SQL që dështojnë për arsye të tjera** (jo nga porositë). Më 2 dhjetor, lokalisht me të gjitha migrimet: 34
   kalojnë, 23 dështojnë, të njëjtat para dhe pas heqjes së rrugës së vjetër. Ato që dështojnë: `agent_collection_policy`,
   `instagram_message_batches`, `panel_real_chat`, `product_removal`, `shared_business_operations`,
   `workflow_delivery_receipts`, `workflow_staff_handoff` (gjendje e vjetër që kufizimi `conversation_states_native_snapshot`
   e refuzon), `agent_training`, `context_onboarding`, `catalogs` (nënshkrime të ndryshuara), `capability_navigation` dhe
   `module_entitlements` ("incorrect capability registry"), `business_discovery`, `readable_business_slugs`,
   `self_service_onboarding`, `audio_onboarding`, `inbox_row_signals`, `agent_configuration_versions`,
   `product_csv_import`, `unified_flow_references` (funksion i hequr), `workflow_message_runtime`, si dhe
   `assistant_identity` e `capability_navigation_suite`, që kërkojnë harness-in e tyre (`conversation_transport.py`).
5. **Të dhëna prove në prodhim**, te Zana Store: porosia #1027 (edhe në webin e tyre, anuloje atje nëse nuk duhet të
   vazhdojë), disa biseda ChatLab në inbox, dhe një kërkesë porosie e pakonfirmuar te biseda `62d5bbb8-…` (tani
   mund të konfirmohet deri më 7 dhjetor; mos e konfirmo pa pyetur, dërgohet te webi i Zana Store).

## 3. Si testohet

- **TS:** `npx tsc --noEmit -p .`, `npx eslint src --quiet`, `npx vitest run` (2 dhjetor: 3107 kalojnë, 0 dështojnë; 22 gabime të pakapura nga mock-et te tre testet e `business-assistant`, njësoj si në `main`).
- **SQL lokal:** një Postgres 17 i përkohshëm (Homebrew `postgresql@17`). Krijo rolet dhe skemat që Supabase i ka
  vetë (`anon`, `authenticated`, `service_role bypassrls`, skemat `auth`, `storage`, `realtime` me `auth.users`,
  `auth.uid()`, `auth.role()`, `realtime.send`, `storage.objects`, `storage.foldername`), pastaj apliko
  `supabase/migrations/*.sql` me radhë, secilën në `begin/commit`. Dy migrime kërkojnë një rresht para tyre:
  - `20261014140000_order_write_boundary.sql`: `set agjenti.w0b_dependencies_verified='on';`
  - `20261109130000_multiple_businesses_per_user.sql`:
    `alter table public.onboarding_audio_attempts drop constraint if exists onboarding_audio_attempts_user_id_fkey;`

  Shto edhe grantet që Supabase jep vetë (`alter default privileges in schema public grant all on tables/sequences`
  dhe `grant execute on functions` te `anon, authenticated, service_role`), përndryshe testet me role dështojnë.
  Postgres-i i Homebrew-it nis vetëm me `LC_ALL=C`, dhe socket-i duhet të jetë në një rrugë të shkurtër (p.sh. `/tmp/...`).

  Testet te `supabase/tests/*.sql` kërkojnë një databazë që mbaron me `_test` (disa me `_w4_test`). Një porosi e
  Agjentit që pret stafin krijohet me `fixtures/process_order.sql` (`pg_temp.reviewed_process_order`). Krahaso
  gjithmonë rezultatin para dhe pas një migrimi, që të dallosh dështimet e vjetra nga ato të reja.
- **Me modelin:** «Provo Agjentin» (`/b/<slug>/agents/test`, mënyra test, asgjë nuk krijohet). Gjendjen e procesit e
  lexon nga `GET /api/agent-test/turns?slug=…&stream=…` (`result.nextState.runtime`); për administratorët,
  `result.labObservation.trace` tregon leximin e modelit ("Process observation validated").
- **Mënyra reale:** Platform Admin → ChatLab → «Real chat» (krijon biseda dhe kërkesa reale). Në zhvillim lokal,
  ripërpjekjet shkojnë te `NEXT_PUBLIC_APP_URL`; gabimi i një radhe tani shihet te Shëndeti i Agjentit
  (`system.panel_chat`).

## 4. Shënime

- Kur dy produkte të njëjta porositen në një mesazh, çdo citat (`evidence`) duhet të jetë një pjesë e vazhdueshme e
  mesazhit; serveri e refuzon gjithë leximin nëse modeli ngjit copa të ndryshme. Kjo është e qëllimshme.
- Njohuritë e biznesit që përshkruajnë hapat e porosisë ("ngarko foton, pastaj përfundo") udhëzojnë përgjigjen, nuk e
  vonojnë nisjen e porosisë.
- `confirm()` i shfletuesit te «Konfirmo porosinë» dhe Enter që shton rresht në ekranet e ngushta janë të qëllimshme.
