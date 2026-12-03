# Dorëzimi dhe pagesa — çfarë ka mbetur

4 dhjetor 2026. Gjendja pas commit-eve të 4 dhjetorit (backend `fc458374`, aplikacioni `aa7a471`).
Specifikimi i plotë: https://claude.ai/artifact/KHNPM2sBJJrSV8ngci8HgU · Ky dokument si doc: https://claude.ai/artifact/GbtEXoNULjPYifjswVNtjm

## Çfarë është live

- **Faza 1:** mënyrat, zonat, tarifat dhe pagesat te Cilësimet → Dorëzimi dhe pagesa; porosia llogarit tarifën dhe ruan totalin me dërgesë; agjenti përgjigjet nga konfigurimi.
- **Ndryshimi i dërgesës pas porosisë** nga Asistenti (`order.delivery`).
- **Elite Post me llogarinë e biznesit:** lidhja te Cilësimet, krijimi i pakos nga porosia ose me Asistentin (`order.ship`), gjurmimi me njoftime ose rifreskim, kodi dhe statusi te klienti. Migrimi `20261203233000_courier_shipments` është aplikuar.
- **Porosia tregon dorëzimin, tarifën, pagesën dhe pakon** në panel dhe në aplikacion.
- **«Plotëso nga njohuritë»:** propozon konfigurimin nga njohuritë; pas Ruaj fik njohuritë e zgjedhura.

## Për t'u provuar me të dhëna reale

- Elite Post me një llogari të vërtetë: krijimi i një pakoje, adresa e njoftimeve te Elite Post, dhe nënshkrimi i njoftimeve (u mor nga kodi i Zana Store, pa dokumentacion zyrtar).
- Kontrolli i një llogarie vetëm me API token (bëhet me një kërkesë gjurmimi për një pako që nuk ekziston).
- «Plotëso nga njohuritë» me AI-në e vërtetë te një biznes me tekste dërgese.
- Që `NEXT_PUBLIC_APP_URL` të jetë vendosur, se adresa e njoftimeve varet prej saj.

## Kontrata 2.1 me faqet: e pa nisur (vetëm Agjenti)

U vendos të bëhet vetëm në anën e Agjentit. Asnjë kod nuk është shkruar ende. Plani i gjetur:

1. **Databaza:** `external_id` te `fulfillment_methods` dhe `payment_methods`; `fee_mode` merr edhe `external`; funksion `save_website_fulfillment` që ruan mënyrat e faqes me `source = website`.
2. **Sinkronizimi** (`src/lib/products/linked-sync.ts`): kur katalogu ka `fulfillment`, mënyrat dhe pagesat e faqes ruhen si `website`; kur nuk ka, hiqen ato të faqes.
3. **Cilësimet:** vetëm për lexim kur mënyrat vijnë nga faqja; `storeFulfillment` dhe `fulfillment.manage` refuzojnë ndryshimin.
4. **Tarifa nga faqja para konfirmimit:** motori (`transition.ts`) është sinkron, prandaj `checkoutFulfillment` hedh një gabim «duhet quote» me kërkesën; `run-turn.ts` e kap, thërret `POST {orders_url}/quote`, ruan tarifën në env për këtë turn dhe e rinis transition-in (maksimumi 2 herë). Pa përgjigje: sqarim, jo tarifë e shpikur.
5. **Body-ja e quote** duhet përcaktuar në kontratë: artikujt me id-të e faqes (`products.external_id`), sasinë dhe çmimin, `fulfillment.methodId` e faqes, fushat dhe `payment.methodId`. Përditëso `website-specifications.tsx` shqip dhe anglisht.
6. **`order_fulfillment`:** për `external` pranon tarifën e konfirmuar nga snapshot-i (≥ 0) dhe shton `external_id` te fotografia e çastit; pa tarifë refuzon. `order_dispatch_payload` dërgon `methodId` dhe `payment.methodId` e faqes.
7. **Ndryshimi i dërgesës** (`order.delivery`) refuzon mënyrat `external`: ndryshohen te faqja.
8. Kujdes: `submit_process_order` dhe `order_dispatch_payload` janë në rrugën e çdo porosie të Zana Store. Provë me rollback para aplikimit.

## Të tjera të hapura

### Nga faza 1

- Pyetjet e porosisë nuk i filtrojnë mënyrat sipas produkteve në shportë (databaza i refuzon, por klientit i ofrohen të gjitha).
- Kur ndryshojnë vetëm artikujt e një porosie, tarifa nuk rillogaritet.
- Redaktori i porosisë në panel nuk ka fushë për dorëzimin (vetëm Asistenti e ndryshon).

### Faza 2

- Fushat e personalizuara (p.sh. emri i kompanisë për faturë).
- Plotësimi për klientët që kthehen: agjenti të përdorë adresën e porosisë së mëparshme.
- Produktet dixhitale: filtrimi i mënyrave sipas shportës (e njëjta pikë si më lart).

### Faza 3

- Tarifa nga vetë korrieri dhe korrierë të tjerë përveç Elite Post.
- Gjurmimi nga Zana Store te Agjenti: endpoint-i i porosisë së Zana-s nuk dërgon ende kodin e gjurmimit dhe statusin e postës.

### Jashtë dorëzimit

- Njoftimet në web («Merr njoftime» te menuja majtas) dhe njoftimi i pronarit kur agjenti ka nevojë për stafin: pritet zgjedhja e rasteve.
- Opsionale: ruajtja e shkakut dhe hapit të `turn_failed`.
- Migrimet e aplikuara me dorë nuk janë të regjistruara te `supabase_migrations.schema_migrations` (i fundit i regjistruar: 20261123120000).
