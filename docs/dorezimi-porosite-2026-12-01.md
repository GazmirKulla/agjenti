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

## 2. Çfarë ka mbetur (sipas rëndësisë)

1. **Qasja në databazën e prodhimit.** `SUPABASE_ACCESS_TOKEN` në `.env.local` është komentuar sepse serveri u
   ndryshua. Pa një token të ri nuk aplikohen dot migrime në prodhim nga ky mjedis. Merre token-in e ri nga pronari
   para çdo migrimi. Migrimet aplikoheshin me Management API
   (`POST https://api.supabase.com/v1/projects/<ref>/database/query`) dhe nuk regjistrohen te
   `supabase_migrations.schema_migrations`.
2. **Vendim i hapur: heqja e rrugës së vjetër të porosive.** `submit_confirmed_order`,
   `submit_agent_confirmed_order`, `submit_confirmed_order_internal` dhe `assert_order_workflow_ready` nuk punojnë
   më (varen nga workflow-et që krijojnë porosi, që tani refuzohen) dhe aplikacioni nuk i thërret. I referohen ende
   14 skedarë: `supabase/tests/{tenant_customer_integrity,order_submission,order_submission_security,order_write_boundary,sql_readiness_boundary,assistant_configuration_execution}.sql`,
   `supabase/tests/order_submission_concurrency.py`, `order_correction_concurrency.py`,
   `supabase/tests/fixtures/order_readiness.sql`, `e2e/tenant-customer-integrity.spec.mjs` dhe 4 teste TS
   (`src/lib/products/bootstrap.test.ts`, `src/lib/runtime/{isolated-client,isolated-entitlements,collection-policy}.test.ts`).
   **Pyet pronarin** para se ta heqësh: kërkon një migrim në prodhim dhe pastrimin e këtyre skedarëve.
3. **Prova e një porosie reale nga Instagram ose WhatsApp** me dy artikuj (deri tani vetëm Provo Agjentin dhe ChatLab).
   Kërkon që pronari të shkruajë nga telefoni. Pas provës përditëso rreshtin e shportës te
   `src/lib/agent-report/capabilities.ts` (tani është «pjes»).
4. **Teste SQL që dështonin para kësaj pune, për arsye të tjera** (jo nga shporta): `agent_training.sql`
   ("Untrained business fingerprint changed"), `context_onboarding.sql` ("Untested context launched"),
   `business_discovery.sql` ("agent_limit_reached"), `capability_navigation_suite.sql` ("incorrect capability
   registry"), `readable_business_slugs.sql`, `sql_readiness_boundary.sql` (kufizimi
   `conversation_states_native_snapshot`). Ato që lidhen me rrugën e vjetër të porosive i përkasin pikës 2.
5. **Të dhëna prove në prodhim**, te Zana Store: porosia #1027 (edhe në webin e tyre, anuloje atje nëse nuk duhet të
   vazhdojë), disa biseda ChatLab në inbox, dhe një kërkesë porosie e pakonfirmuar te biseda `62d5bbb8-…` (tani
   mund të konfirmohet deri më 7 dhjetor; mos e konfirmo pa pyetur, dërgohet te webi i Zana Store).

## 3. Si testohet

- **TS:** `npx tsc --noEmit -p .`, `npx eslint src --quiet`, `npx vitest run` (tani: 3091 kalojnë, 0 dështojnë).
- **SQL lokal:** një Postgres 17 i përkohshëm (Homebrew `postgresql@17`). Krijo rolet dhe skemat që Supabase i ka
  vetë (`anon`, `authenticated`, `service_role bypassrls`, skemat `auth`, `storage`, `realtime` me `auth.users`,
  `auth.uid()`, `auth.role()`, `realtime.send`, `storage.objects`, `storage.foldername`), pastaj apliko
  `supabase/migrations/*.sql` me radhë, secilën në `begin/commit`. Dy migrime kërkojnë një rresht para tyre:
  - `20261014140000_order_write_boundary.sql`: `set agjenti.w0b_dependencies_verified='on';`
  - `20261109130000_multiple_businesses_per_user.sql`:
    `alter table public.onboarding_audio_attempts drop constraint if exists onboarding_audio_attempts_user_id_fkey;`

  Testet te `supabase/tests/*.sql` kërkojnë një databazë që mbaron me `_test` (disa me `_w4_test`). Krahaso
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
