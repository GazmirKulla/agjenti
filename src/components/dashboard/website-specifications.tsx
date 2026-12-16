/** Version 2 of the website contract. Orders are always v2; the catalog still reads the v1 fields (formats, colors) until they are retired. */
const catalogExample = {
  version: 2,
  currency: "ALL",
  orderFields: [
    { key: "email", label: "Email", type: "text", appliesTo: "order", required: false },
  ],
  products: [{
    id: "produkt-1", name: "Produkt shembull", productType: "tipi-1",
    priceMode: "from", price: 1200, priceMax: null, priceUnit: null, currency: "ALL",
    options: [
      { key: "size", label: "Masa", affectsPrice: true,
        values: [{ id: "format-1", name: "Standard" }, { id: "format-2", name: "E madhe" }] },
      { key: "color", label: "Ngjyra", affectsPrice: false, values: [{ id: "ngjyra-1", name: "E bardhë" }] },
    ],
    variants: [
      { id: "format-1", options: { size: "format-1" }, sku: null, price: 1200, active: true },
      { id: "format-2", options: { size: "format-2" }, sku: null, price: 1500, active: true },
    ],
    addons: [{ id: "shtese-1", name: "Paketim dhuratë", price: 300, appliesToVariants: ["format-2"] }],
    fields: [
      { key: "personalization", label: "Teksti në produkt", type: "text", appliesTo: "item", required: true, maxLength: 40 },
      { key: "photo", label: "Foto referencë", type: "photo", appliesTo: "item", required: false, max: 3 },
    ],
    formats: [{ id: "format-1", name: "Standard", price: 1200 }, { id: "format-2", name: "E madhe", price: 1500 }],
    colors: [{ id: "ngjyra-1", name: "E bardhë" }],
  }],
};
/** Contract 2.1: the delivery and payment the website declares in its catalog; it prices each order itself (quote). */
const websiteFulfillmentExample = {
  fulfillment: {
    methods: [{ id: "courier-al", kind: "courier", label: "Dërgesë me korrier", eta: "1–2 ditë", fields: [{ key: "city", required: true }, { key: "address", required: true }], payments: ["cod"],
      rates: [{ country: "AL", city: "Tiranë", prices: { ALL: 200 } }, { country: "AL", city: null, prices: { ALL: 300 } }, { country: "XK", city: null, prices: { ALL: 500, EUR: 5 } }, { country: "EUROPE", city: null, prices: { EUR: 8 } }, { country: "*", city: null, prices: { EUR: 10 } }] },
      { id: "store", kind: "pickup", label: "Marrje në dyqan", fields: [], payments: ["cod", "bank"] }],
    payments: [{ id: "cod", kind: "cash_on_delivery", label: "Para në dorë" }, { id: "bank", kind: "bank_transfer", label: "Transfertë bankare", instructions: "IBAN …" }],
  },
};
const quoteExample = {
  version: 2, currency: "ALL", expectedTotal: 1500, items: [{ productId: "poster-a3", quantity: 1, unitAmount: 1500 }],
  fulfillment: { methodId: "courier-al", kind: "courier", label: "Dërgesë me korrier", fields: { city: "Durrës", address: "Rr. shembull 1" } }, payment: { methodId: "cod" },
};
/** Contract 2.1: what an agent order adds when the business configured delivery and payment (Porositë → Cilësimet → Dorëzimi dhe pagesa). */
const fulfillmentExample = {
  fulfillment: { methodId: "uuid", kind: "courier", label: "Postë Elite", zone: "Tiranë", fee: 200, fields: { city: "Tiranë", address: "Rr. shembull 1" } },
  payment: { methodId: "uuid", kind: "cash_on_delivery", label: "Cash në dorëzim" },
  shipping: 200,
  total: 1400,
};
/** Contract 2.2: what an order adds when it has a discount and the catalog declares "orders": {"discounts": true}. */
const discountExample = {
  expectedTotal: 2400,
  discount: { kind: "per_item", value: 200, amount: 400, reason: "për ty 200 lekë më pak për copë" },
  total: 2000,
};
/** Contract 2.3: a variant and an extra with the website's own price in another currency, and an order in it. */
const currencyExample = {
  variants: [{ id: "format-1", options: { size: "format-1" }, sku: null, price: 1200, prices: { EUR: 12 }, active: true }],
  addons: [{ id: "shtese-1", name: "Paketim dhuratë", price: 300, prices: { EUR: 3 } }],
};
const currencyOrderExample = { version: 2, currency: "EUR", expectedTotal: 15, items: [{ productId: "produkt-1", variantId: "format-1", addons: ["shtese-1"], quantity: 1, unitAmount: 15 }] };
/** The one order shape Agjenti sends (contract v2), from "Krijo porosi" and from the agent's orders staff confirm. */
const orderExampleV2 = {
  version: 2,
  channel: "instagram",
  source: "owner_manual",
  customer: { name: "Klient shembull", phone: "+355…", city: "Tiranë", address: "Adresë shembull" },
  fields: { email: null },
  note: null,
  currency: "ALL",
  expectedTotal: 1200,
  items: [{
    productId: "produkt-1", variantId: "format-1", options: { size: "format-1", color: "ngjyra-1" },
    addons: [], fields: { personalization: "Ana" },
    files: [{ key: "photo", url: "https://…", contentType: "image/jpeg" }],
    quantity: 1, unitAmount: 1200,
  }],
};

export const developerPrompt = `Implemento në këtë repository lidhjen e webit me Agjenti.app (kontrata versioni 2).

Qëllimi
Agjenti lexon katalogun e webit dhe, kur pronari e konfirmon në bisedë, krijon porosinë në sistemin ekzistues të webit. Katalogu duhet të tregojë jo vetëm produktet dhe çmimet, por edhe çfarë duhet zgjedhur dhe mbledhur që porosia të jetë e vlefshme, që Agjenti ta mbledhë para se ta dërgojë.
Inspekto stack-un, routes, modelet e produkteve/varianteve/çmimeve/shtesave, rregullat e validimit të porosisë (checkout), autorizimin dhe shërbimin e porosive para ndryshimeve. Ripërdor logjikën dhe databazën ekzistuese; ruaj funksionalitetin e webit. Mos ndërto një sistem porosish paralel dhe mos krijo katalog ose porosi demonstrimi në prodhim.

1. Autorizimi në server
Përdor një sekret të ruajtur në konfigurimin e serverit si AGJENTI_APP_SECRET. I njëjti sekret vendoset te Integrimet → Webi i biznesit në Agjenti; minimumi është 16 karaktere. Nëse ka një sekret ekzistues, ruaje. Mos e përfshi sekretin në kod, browser, logs, përgjigje ose raportin përfundimtar. Dokumento vetëm emrin e variablës dhe mënyrën e vendosjes së saj.
Çdo endpoint verifikon Authorization: Bearer <sekreti>. Kthe HTTP 401 për sekret të munguar ose të gabuar; nëse serveri nuk ka sekret të konfiguruar, refuzo kërkesën. Në një sistem me disa biznese, kufizo katalogun dhe porositë te biznesi që përfaqëson ky sekret.
Kthe JSON, përdor HTTPS në prodhim dhe përfundo kërkesat brenda 20 sekondave. Ky është komunikim server-me-server.

2. Katalogu — GET /api/integrations/agjenti/catalog
Mund të përdorësh një route tjetër nëse konventat e projektit e kërkojnë; jep URL-në e plotë përfundimtare në dorëzim.
Kthe HTTP 200 me {"version":2,"currency":"ALL","orderFields":[],"products":[]}; products është array edhe kur është bosh.
Çdo produkt ka:
- id dhe name si string; ID-të e produkteve, varianteve, vlerave të opsioneve dhe shtesave janë të qëndrueshme dhe janë ato që pranon endpoint-i i porosive.
- productType (string ose null); priceMode: "fixed" | "from" | "range" | "request"; price dhe priceMax (numër ose null); priceUnit (p.sh. "m²", ose null); currency; image (lidhje https e fotos kryesore të produktit, ose null).
- options: [{key, label, affectsPrice, values: [{id, name}]}] — zgjedhjet e klientit (masa, formati, ngjyra, materiali).
- variants: [{id, options: {key: valueId}, sku, price, active}] — çdo kombinim që ka çmimin ose kodin e vet.
- addons: [{id, name, price, appliesToVariants}] — shtesa opsionale me çmim.
- fields: [{key, label, type, appliesTo, required, requiredWhen, min, max, maxLength}] — të dhënat që porosia kërkon për artikullin. type është një nga text, number, boolean, date, choice (me values), photo, file.
orderFields përdor të njëjtën formë për të dhënat e gjithë porosisë (p.sh. email), përveç emrit, telefonit dhe adresës që Agjenti i dërgon gjithmonë. Kur webi e deklaron dorëzimin te "fulfillment" (kontrata 2.1), mënyra e dorëzimit dhe të dhënat e saj shkojnë aty, jo te orderFields.
Deklaro vetëm atë që webi ka dhe kërkon realisht. Çdo rregull që checkout-i i webit e zbaton (masë, ngjyrë, foto, tekst personalizimi, email, dorëzim) duhet të dalë si opsion ose fushë me required: true, me requiredWhen për rastet e kushtëzuara (p.sh. {"variant":["format-2"]}). Mos jep opsione që nuk vlejnë për produktin, si ngjyra për një produkt pa ngjyra. Çmimet merren nga burimi live, pa rezerva të ruajtura; mos ndrysho monedhën ose njësinë në heshtje dhe mos shpik variante.
Kontrata 2.1 (opsionale): kur webi ka mënyrat e veta të dorëzimit dhe pagesës, deklaroji te katalogu si "fulfillment": ${JSON.stringify(websiteFulfillmentExample)}. methods: deri në 10, me id të qëndrueshme (shkronja, shifra, _ . : -), kind (courier, pickup, digital, onsite), label unik, eta dhe notes opsionale, fields (city, address, zip, floor, landmark, email, note, country; secila me required) , payments (id nga lista payments) dhe rates opsionale: tarifat e webit sipas vendit, që Agjenti ia thotë klientit para porosisë (deri në 100; country është kodi i shtetit me dy shkronja, "EUROPE" për një shtet evropian pa rregull të vetin ose "*" për kudo tjetër; city një qytet i atij shteti me tarifë të vetën ose null; prices tarifa sipas kodit të monedhës, p.sh. {"ALL":200,"EUR":2}; çdo vend një herë). Vendi pa rregull nuk dorëzohet me atë mënyrë. Jep tarifat që webi merr realisht, nga të njëjtat cilësime që përdor checkout-i i tij, që shifra që thotë Agjenti të jetë ajo që merr porosia; shifra e porosisë është gjithmonë ajo e quote-s. payments: deri në 10, me id, kind (cash_on_delivery, bank_transfer, pok, pay_on_pickup), label unik dhe instructions opsionale. Agjenti i ruan si mënyrat e webit (pronari nuk i ndryshon te Agjenti) dhe i përditëson me çdo sinkronizim; pa "fulfillment" i heq. Një deklarim që nuk ndjek këto rregulla refuzohet i tëri dhe mbeten mënyrat e mëparshme. Tarifën e llogarit webi me quote (seksioni 3).
Kontrata 2.2 (opsionale): kur sistemi i porosive të webit mund të ruajë një ulje (kupon ose zbritje e checkout-it), deklaroje te katalogu "orders": {"discounts": true}. Agjenti ia dërgon webit uljen e porosisë vetëm me këtë deklarim; pa të, ulja nuk zbatohet në porositë që shkojnë te webi.
Kontrata 2.3 (opsionale): kur webi e shet një produkt në më shumë se një monedhë, dhe merr çmimin e vet në secilën (një çmim fiks, ose atë që llogarit vetë checkout-i i tij), shto prices pranë price, p.sh. "prices":{"EUR":25}, te çdo variant, te çdo shtesë dhe te produkti me një çmim të vetëm (priceMode "fixed"). price dhe currency mbeten ato kryesoret. Jep vetëm çmimet që webi i merr realisht në atë monedhë; një variant ose shtesë pa çmim në një monedhë nuk porositet në të, dhe Agjenti nuk konverton kurrë. Një monedhë e deklaruar te prices do të thotë që endpoint-i i porosive pranon porosi në të.
Për pajtueshmëri, ruaj edhe fushat e versionit 1 kur ekzistojnë: formats [{id, name, price}] dhe colors [{id, name}].
Shembull ilustrues:
${JSON.stringify(catalogExample, null, 2)}

3. Porositë — POST /api/integrations/agjenti/orders (opsionale)
Implementoje kur webi ka një sistem real porosish. Nëse mungon, dorëzo katalogun funksional dhe shpjego çfarë mungon; mos ndërto një sistem të ri porosish pa sqaruar scope-in.
Prano Content-Type: application/json dhe të njëjtin autorizim Bearer. Agjenti dërgon vetëm versionin 2 ("version": 2): source "owner_manual" kur pronari krijon porosinë në bisedë («Krijo porosi»), source "agent" kur stafi konfirmon porosinë që përgatiti agjenti. Çdo artikull ka variantin, zgjedhjet, shtesat, fushat dhe skedarët me ID-të dhe çelësat që deklaron katalogu, pa fusha të tjera:
${JSON.stringify(orderExampleV2, null, 2)}
Valido në server përmes logjikës ekzistuese të checkout-it: produktin, përkatësinë e variantit, opsioneve dhe shtesave, fushat e detyrueshme, sasinë dhe skedarët. Skedarët shkarkoji nga URL-ja menjëherë (URL-të kanë afat) dhe ruaji te storage i webit. Rillogarit çmimin, transportin dhe disponueshmërinë; mos shëno pagesë si të kryer vetëm sepse erdhi kjo kërkesë.
expectedTotal është shuma e artikujve (çmimi i variantit plus shtesat, herë sasinë), pa transportin. Nëse kjo shumë e rillogaritur ndryshon nga expectedTotal, mos e krijo porosinë: kthe HTTP 409 me {"ok":false,"error":"price_changed","total":1300}.
Shtesa 2.1 (opsionale; mungojnë kur biznesi nuk ka konfiguruar dorëzimin te Agjenti): ${JSON.stringify(fulfillmentExample)}. fulfillment është mënyra që zgjodhi klienti (kind: courier, pickup, digital ose onsite), zona dhe fushat e dorëzimit (city, address, zip, floor, landmark, email, note, country); payment është mënyra e pagesës (kind: cash_on_delivery, bank_transfer, pok ose pay_on_pickup), jo një pagesë e kryer; shipping është tarifa që pa klienti dhe total = expectedTotal + shipping. customer.city dhe customer.address vazhdojnë të vijnë për faqet e vjetra. Ruaji me porosinë; nëse webi llogarit transport tjetër, krijoje porosinë dhe ktheje shipping-un tënd te përgjigjja.
Shtesa 2.2 (vetëm kur katalogu deklaron "orders": {"discounts": true} dhe porosia ka ulje; përndryshe mungon): ${JSON.stringify(discountExample)}. Është ulja që biznesi i ofroi klientit në bisedë dhe që pronari e konfirmoi te «Krijo porosi». kind: per_item (value zbritet nga çdo copë, herë sasinë e të gjithë artikujve), order (value zbritet një herë nga porosia) ose percent (value% e shumës së artikujve); amount është shuma që zbritet, e rrumbullakosur në 2 shifra; reason janë fjalët nga biseda ose null. expectedTotal mbetet shuma e artikujve me çmimet e katalogut, pa uljen (kontrolli price_changed nuk ndryshon), dhe total = expectedTotal + shipping (kur ka) − amount. Rillogarit amount nga kind dhe value; nëse del ndryshe, nëse ulja është më e madhe se artikujt ose rregullat e webit nuk e lejojnë, mos e krijo porosinë: kthe HTTP 409 me {"ok":false,"error":"discount_rejected","field":"discount"}. Ruaje uljen si zbritje të veçantë te porosia, me reason si shënim, që fatura dhe kontabiliteti ta tregojnë; mos ndrysho çmimin për njësi të artikujve. Në sukses kthe total-in që paguan klienti, me uljen.
Shtesa 2.3 (vetëm për një monedhë që katalogu e jep te prices): currency është ai kod dhe unitAmount, expectedTotal dhe, kur ka, shipping, amount i uljes dhe total janë në të, p.sh. {"currency":"EUR","expectedTotal":25,"items":[{"productId":"produkt-1","variantId":"format-1","quantity":1,"unitAmount":25}]}. Rillogarit me çmimet e vetë webit në atë monedhë (price_changed si më sipër kur ndryshojnë). Për një monedhë ku webi nuk shet, ose një artikull pa çmim në të, mos e krijo porosinë: kthe HTTP 400 me {"ok":false,"error":"invalid_currency","field":"currency"}. Ruaje porosinë në atë monedhë ashtu si e ruan checkout-i i vetë webit. /orders/quote e merr currency njësoj dhe përgjigjet në të.
Idempotenca: Agjenti dërgon header-in X-Agjenti-Submission-Id, unik për çdo porosi. Ruaje me indeks unik; për të njëjtin ID kthe të njëjtën përgjigje dhe mos krijo porosi të dytë.
Kthe sukses vetëm pas ruajtjes së konfirmuar: HTTP 2xx me {"ok":true,"orderId":"id-reale","orderNumber":123,"total":2900,"shipping":200}. orderId (string), orderNumber, total (çfarë paguan klienti, me transportin) dhe shipping (number) janë opsionalë; Agjenti ia tregon pronarit totalin dhe transportin. Për dështim kthe status përkatës (400 të dhëna të pavlefshme, 409 konflikt, 5xx gabim i përkohshëm) dhe {"ok":false,"error":"kod_i_sigurt","field":"çelësi i fushës","item":2}: field është çelësi i katalogut ose customer.name, customer.phone, customer.address, customer.city; item është numri i artikullit (nga 1) kur gabimi i përket një artikulli.
Quote — POST /api/integrations/agjenti/orders/quote (e detyrueshme kur katalogu deklaron "fulfillment"; përndryshe opsionale): para se klienti të shohë përmbledhjen, Agjenti dërgon ${JSON.stringify(quoteExample)}, me id-të e katalogut për produktet, mënyrën dhe pagesën. Kthe brenda 8 sekondave, pa krijuar porosi, {"ok":true,"total":1800,"shipping":300}: shipping (numër ≥ 0) është tarifa e dorëzimit që klienti sheh dhe konfirmon, e llogaritur njësoj si në checkout-in e webit dhe te porosia. Për mënyrë që nuk vlen për këtë adresë ose këto produkte kthe 4xx me {"ok":false,"error":"kod_i_sigurt"}. Pa përgjigje të vlefshme Agjenti nuk jep tarifë: i thotë klientit që kostoja e dërgesës nuk u konfirmua. Porosia që pason mban të njëjtat fulfillment.methodId dhe payment.methodId të webit dhe shipping-un e konfirmuar.
Opsionale, ndryshimi i porosisë: GET /api/integrations/agjenti/orders/{orderId} mund të kthejë "editable": true|false (nëse porosia ndryshohet ende, p.sh. false kur është në prodhim ose e dërguar); pa të, Agjenti e ofron ndryshimin dhe mbështetet te përgjigja jote. PATCH /api/integrations/agjenti/orders/{orderId} me {"version":2,"changes":{"customer":{"name":"…","phone":"…","city":"…","address":"…"},"note":"…"}} ndryshon vetëm çelësat që vijnë (null për qytetin, adresën ose shënimin e fshin; emri dhe telefoni nuk mbeten kurrë bosh). Agjenti dërgon header-in X-Agjenti-Change-Id: apliko një ID vetëm një herë dhe kthe të njëjtën përgjigje për të. Kthe {"ok":true,...e njëjta pamje e porosisë si te GET} pas ruajtjes së konfirmuar; 409 {"ok":false,"error":"not_editable"} kur porosia nuk ndryshohet më; 400 {"ok":false,"error":"kod_i_sigurt","field":"customer.phone"} për të dhëna të pavlefshme. Pa këtë rrugë, Agjenti i thotë pronarit ta ndryshojë porosinë te webi. Kontrata 2.1: kur pronari ndryshon dorëzimin e një porosie, changes mban edhe fulfillment, payment, shipping dhe total (si te porosia e re), dhe customer.city/customer.address sipas adresës së re; rillogarit transportin ose ktheje 409 kur mënyra nuk vlen më. Kontrata 2.2: kur ndryshojnë artikujt e një porosie me ulje, changes mban edhe discount (me amount të rillogaritur për artikujt e rinj) dhe total; kur ndryshon vetëm dorëzimi, total e zbret uljen që porosia kishte. Kthe 409 {"ok":false,"error":"discount_rejected"} kur ulja nuk vlen më.

Opsionale, statusi i porosisë: GET /api/integrations/agjenti/orders/{orderId} kthen edhe "statusLabel" (emri i statusit siç e sheh stafi) dhe "statuses": [{"key":"…","label":"…"}] (të gjitha statuset e webit, sipas radhës së punës). POST /api/integrations/agjenti/orders/{orderId}/status me {"status":"key"} e kalon porosinë në atë status me të njëjtat rregulla si paneli i webit; kthe {"ok":true,...e njëjta pamje e porosisë si te GET}, 400 {"ok":false,"error":"invalid_status"}, ose 409 {"ok":false,"error":"status_changed"|"payment_not_confirmed"}. Kur statusi ndryshon te webi, dërgo POST te adresa që jep Agjenti (https://agjenti.app/api/integrations/{businessId}/order-status) me Authorization: Bearer <AGJENTI_APP_SECRET> dhe {"orderId":"…","status":"key","statusLabel":"…","changedAt":"ISO-8601"}; dërgo statusin aktual të porosisë, jo ngjarjen, që një dërgim i vonuar ose i përsëritur të jetë i padëmshëm.

4. Verifikimi dhe dorëzimi
Testo autorizimin e munguar/të gabuar, konfigurimin pa sekret, katalogun bosh dhe katalogun me produkte reale testimi. Nëse implementon porositë, testo payload v1 dhe v2, një porosi në çdo monedhë të prices dhe një në monedhë ku webi nuk shet, çdo fushë të detyrueshme që mungon, variant/opsion/shtesë të panjohur, opsion që nuk vlen për produktin, skedar të pavlefshëm, çmim të ndryshuar, përsëritjen me të njëjtin X-Agjenti-Submission-Id dhe gabim ruajtjeje. Nëse katalogu deklaron "fulfillment", testo quote-n për çdo mënyrë dhe çdo monedhë të prices, një vend që një mënyrë nuk e mbulon, dhe që çdo tarifë e deklaruar përputhet me shipping-un që kthen quote për atë vend. Mos krijo porosi reale për test pa autorizim.
Jep përmbledhjen e ndryshimeve, testet e kryera, konfigurimet/migrimet e nevojshme dhe çfarë mbetet për publikim. Dallo kodin lokal nga endpoint-et e publikuara; mos pretendo sukses të integrimit pa provë.
Dorëzo URL-në e plotë HTTPS të katalogut dhe URL-në e porosive nëse është implementuar. Nëse domeni nuk dihet, përdor placeholder të qartë dhe kërko domenin për URL-në përfundimtare. Mos jep sekretin në raport.
Udhëzo pronarin t'i vendosë URL-të dhe sekretin te Agjenti → Integrimet → Webi i biznesit, të përdorë Testo lidhjen, të ruajë konfigurimin dhe të lidhë produktet nga Produktet. Testi i Agjenti kontrollon vetëm katalogun, nuk ruan konfigurimin dhe nuk verifikon/dërgon porosi.
`;

export function WebsiteSpecifications({ language = "sq" }: { language?: "sq" | "en" }) {
  if (language === "en") return <EnglishWebsiteSpecifications />;
  return <details>
    <summary>Specifikimet teknike</summary>
    <div className="grid gap-4 mt-4">
    <p className="muted-copy">Programuesi i webit duhet të përgatisë adresat API më poshtë. Vendos adresën e plotë të API-së, jo faqen kryesore të webit. Shembujt janë ilustrues.</p>
    <ol className="list-decimal pl-5 space-y-2">
      <li>Përgatit API-në e katalogut dhe, nëse nevojitet, API-në e porosive në webin e klientit.</li>
      <li>Vendos të njëjtin API key në serverin e webit dhe në këtë formular (të paktën 16 karaktere). Në integrimin ekzistues përdoret emri <code>AGJENTI_APP_SECRET</code>.</li>
      <li>Testo katalogun, ruaj lidhjen, pastaj lidh produktet nga faqja Produkte. Testi nuk ruan konfigurimin dhe nuk dërgon porosi.</li>
    </ol>
    <details>
      <summary>Autorizimi dhe përgjigjet</summary>
      <p className="muted-copy">Kërkesat dërgohen nga serveri i Agjenti me <code>Authorization: Bearer API_KEY</code>. Webi duhet ta verifikojë çelësin në server dhe të kthejë JSON. Përdor HTTPS. Afati i pritjes është 20 sekonda për kërkesë; për çelës të pavlefshëm kthe HTTP 401.</p>
    </details>
    <details>
      <summary>Katalogu · GET · i nevojshëm</summary>
      <p className="muted-copy">Shembull adrese: <code>https://webi-juaj.al/api/integrations/agjenti/catalog</code>. Përgjigjja ka <code>{'"version": 2'}</code> dhe <code>products[]</code>; çdo produkt ka <code>id</code> dhe <code>name</code> si tekst. Mbaj ID-të të qëndrueshme.</p>
      <p className="muted-copy">Çmimi: <code>priceMode</code> (<code>fixed</code>, <code>from</code>, <code>range</code>, <code>request</code>), <code>price</code>, <code>priceMax</code>, <code>priceUnit</code>. Zgjedhjet e klientit janë te <code>options</code>, kombinimet me çmim te <code>variants</code>, shtesat te <code>addons</code>. Të dhënat që kërkon porosia (tekst, numër, datë, zgjedhje, foto, skedar) janë te <code>fields</code> për artikullin dhe te <code>orderFields</code> për gjithë porosinë, me <code>required</code> dhe <code>requiredWhen</code>.</p>
      <p className="muted-copy">Deklaro vetëm atë që webi kërkon realisht. Fushat e versionit 1 (<code>formats</code>, <code>colors</code>) mbeten të vlefshme. Katalogu bosh kthehet si <code>{'{"version": 2, "products": []}'}</code>.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(catalogExample, null, 2)}</code></pre>
    </details>
    <details>
      <summary>Porositë · POST · opsionale</summary>
      <p className="muted-copy">Shembull adrese: <code>https://webi-juaj.al/api/integrations/agjenti/orders</code>. Agjenti dërgon <code>Content-Type: application/json</code> dhe <code>X-Agjenti-Submission-Id</code>, unik për çdo porosi: për të njëjtin ID mos krijo porosi të dytë. Çdo porosi dërgohet në versionin 2: nga «Krijo porosi» në bisedë (<code>{'source: "owner_manual"'}</code>) dhe nga porosia e agjentit që konfirmon stafi (<code>{'source: "agent"'}</code>), me variantin, zgjedhjet, shtesat, fushat dhe skedarët me çelësat e katalogut (lidhjet e skedarëve skadojnë pas një ore):</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(orderExampleV2, null, 2)}</code></pre>
      <p className="muted-copy"><code>expectedTotal</code> është shuma e artikujve pa transportin. Webi e rillogarit; kur ndryshon, kthe HTTP 409 me <code>{'{"ok": false, "error": "price_changed", "total": 1300}'}</code>. Për sukses kthe HTTP 2xx dhe <code>{'{"ok": true, "orderId": "porosi-1", "orderNumber": 123, "total": 2900, "shipping": 200}'}</code>; të gjitha përveç <code>ok</code> janë opsionale, dhe <code>total</code> përfshin transportin. Për dështim kthe status gabimi dhe <code>{'{"ok": false, "error": "missing_field", "field": "photo", "item": 2}'}</code>: <code>field</code> është çelësi i katalogut ose <code>customer.address</code> (edhe <code>customer.name</code>, <code>customer.phone</code>, <code>customer.city</code>), <code>item</code> numri i artikullit nga 1. Pa URL porosish, ky integrim nuk dërgon porosi në web. Testi i katalogut nuk verifikon API-në e porosive.</p>
      <p className="muted-copy">Kontrata 2.1, kur biznesi ka konfiguruar dorëzimin: porosia e Agjentit shton <code>fulfillment</code> (mënyra, zona, fushat e dorëzimit), <code>payment</code> (mënyra e pagesës, jo pagesë e kryer), <code>shipping</code> dhe <code>total</code> = <code>expectedTotal</code> + <code>shipping</code>.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(fulfillmentExample, null, 2)}</code></pre>
    </details>
    <details>
      <summary>Ulja e porosisë · kontrata 2.2 · opsionale</summary>
      <p className="muted-copy">Kur webi mund të ruajë një ulje në porosi, katalogu deklaron <code>{'"orders": {"discounts": true}'}</code>. Vetëm atëherë porosia nga «Krijo porosi» mund të ketë ulje (për copë, për porosinë ose përqindje) dhe ia dërgon webit <code>discount</code> me <code>kind</code>, <code>value</code>, <code>amount</code> dhe <code>reason</code> (fjalët nga biseda). <code>expectedTotal</code> mbetet shuma e artikujve pa uljen; <code>total</code> = <code>expectedTotal</code> + <code>shipping</code> − <code>amount</code>.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(discountExample, null, 2)}</code></pre>
      <p className="muted-copy">Webi e rillogarit uljen dhe e ruan si zbritje të veçantë. Kur nuk e pranon, kthen HTTP 409 me <code>{'{"ok": false, "error": "discount_rejected", "field": "discount"}'}</code> dhe porosia nuk krijohet. Kur ndryshojnë artikujt e porosisë, ndryshimi mban uljen e rillogaritur dhe totalin e ri.</p>
    </details>
    <details>
      <summary>Çmimet në monedha të tjera · kontrata 2.3 · opsionale</summary>
      <p className="muted-copy">Kur webi e shet të njëjtin produkt edhe në një monedhë tjetër me çmimin e vet (p.sh. në euro për Kosovën), varianti, shtesa dhe produkti me një çmim të vetëm kanë <code>prices</code> pranë <code>price</code>. Agjenti nuk konverton: një artikull pa çmim në atë monedhë nuk porositet në të.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(currencyExample, null, 2)}</code></pre>
      <p className="muted-copy">Porosia vjen me <code>currency</code> të asaj monedhe dhe me të gjitha shumat në të. Webi e rillogarit me çmimet e veta; për një monedhë ku nuk shet kthen HTTP 400 me <code>{'{"ok": false, "error": "invalid_currency", "field": "currency"}'}</code>.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(currencyOrderExample, null, 2)}</code></pre>
    </details>
    <details>
      <summary>Dorëzimi nga webi · kontrata 2.1 · opsionale</summary>
      <p className="muted-copy">Kur webi ka mënyrat e veta të dorëzimit dhe pagesës, katalogu i deklaron te <code>fulfillment</code>, me id të qëndrueshme. Agjenti i ruan si mënyrat e webit (vetëm për lexim te Cilësimet) dhe i përditëson me çdo sinkronizim; pa <code>fulfillment</code> i heq. Një deklarim i pavlefshëm refuzohet i tëri. Me <code>rates</code> (opsionale) webi jep tarifat e veta sipas vendit: qyteti, shteti, <code>{'"EUROPE"'}</code> dhe <code>{'"*"'}</code> për kudo tjetër, secila me <code>prices</code> sipas monedhës. Agjenti ia thotë klientit para porosisë; shifra e porosisë mbetet ajo e quote-s.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(websiteFulfillmentExample, null, 2)}</code></pre>
      <p className="muted-copy">Tarifën e llogarit webi: para përmbledhjes, Agjenti dërgon <code>POST …/orders/quote</code> me id-të e katalogut dhe pret brenda 8 sekondave <code>{'{"ok": true, "total": 1800, "shipping": 300}'}</code>, pa krijuar porosi. Pa përgjigje, Agjenti nuk jep tarifë. Porosia mban <code>fulfillment.methodId</code> dhe <code>payment.methodId</code> të webit.</p>
      <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(quoteExample, null, 2)}</code></pre>
    </details>
  </div></details>;
}

function EnglishWebsiteSpecifications() {
  return <details>
    <summary>Technical specifications</summary>
    <div className="grid gap-4 mt-4">
      <p className="muted-copy">Your website developer must prepare the API endpoints below. Enter the complete API URL, not the website homepage. Examples are illustrative.</p>
      <ol className="list-decimal pl-5 space-y-2">
        <li>Prepare the catalog API and, if needed, the orders API on the business website.</li>
        <li>Set the same API key on the website server and in this form (at least 16 characters). The existing integration uses <code>AGJENTI_APP_SECRET</code>.</li>
        <li>Test the catalog, save the connection, then link products from Products. The test does not save configuration or submit orders.</li>
      </ol>
      <details><summary>Authorization and responses</summary>
        <p className="muted-copy">Agjenti’s server sends requests with <code>Authorization: Bearer API_KEY</code>. The website must verify the key on the server and return JSON. Use HTTPS. Requests time out after 20 seconds; return HTTP 401 for an invalid key.</p>
      </details>
      <details><summary>Catalog · GET · required</summary>
        <p className="muted-copy">Example URL: <code>https://your-website.com/api/integrations/agjenti/catalog</code>. The response has <code>{'"version": 2'}</code> and <code>products[]</code>; each product has string <code>id</code> and <code>name</code> fields. Keep IDs stable.</p>
        <p className="muted-copy">Price: <code>priceMode</code> (<code>fixed</code>, <code>from</code>, <code>range</code>, <code>request</code>), <code>price</code>, <code>priceMax</code>, <code>priceUnit</code>. Customer choices go in <code>options</code>, priced combinations in <code>variants</code>, extras in <code>addons</code>. Data the order requires (text, number, date, choice, photo, file) goes in <code>fields</code> for the item and <code>orderFields</code> for the whole order, with <code>required</code> and <code>requiredWhen</code>.</p>
        <p className="muted-copy">Declare only what the website really requires. Version 1 fields (<code>formats</code>, <code>colors</code>) remain valid. Return an empty catalog as <code>{'{"version": 2, "products": []}'}</code>.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(catalogExample, null, 2)}</code></pre>
      </details>
      <details><summary>Orders · POST · optional</summary>
        <p className="muted-copy">Example URL: <code>https://your-website.com/api/integrations/agjenti/orders</code>. Agjenti sends <code>Content-Type: application/json</code> and <code>X-Agjenti-Submission-Id</code>, unique per order: never create a second order for the same ID. Every order is sent as version 2: from “Create order” in a conversation (<code>{'source: "owner_manual"'}</code>) and from the agent&apos;s order that staff confirm (<code>{'source: "agent"'}</code>), with the variant, choices, extras, fields and files under the catalog&apos;s keys (file links expire after one hour):</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(orderExampleV2, null, 2)}</code></pre>
        <p className="muted-copy"><code>expectedTotal</code> is the items total without shipping. The website recalculates it; when it differs, return HTTP 409 with <code>{'{"ok": false, "error": "price_changed", "total": 1300}'}</code>. On success return HTTP 2xx and <code>{'{"ok": true, "orderId": "order-1", "orderNumber": 123, "total": 2900, "shipping": 200}'}</code>; everything but <code>ok</code> is optional, and <code>total</code> includes shipping. On failure return an error status and <code>{'{"ok": false, "error": "missing_field", "field": "photo", "item": 2}'}</code>: <code>field</code> is the catalog key or <code>customer.address</code> (also <code>customer.name</code>, <code>customer.phone</code>, <code>customer.city</code>), <code>item</code> the item number from 1. Without an orders URL, this integration does not submit orders to the website. The catalog test does not verify the orders API.</p>
        <p className="muted-copy">Contract 2.1, when the business configured delivery: an agent order adds <code>fulfillment</code> (method, zone, delivery fields), <code>payment</code> (the payment method, not a completed payment), <code>shipping</code> and <code>total</code> = <code>expectedTotal</code> + <code>shipping</code>.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(fulfillmentExample, null, 2)}</code></pre>
      </details>
      <details><summary>Order discount · contract 2.2 · optional</summary>
        <p className="muted-copy">When the website can store a discount on an order, the catalog declares <code>{'"orders": {"discounts": true}'}</code>. Only then can an order from “Create order” carry a discount (per item, for the order, or a percentage), sent to the website as <code>discount</code> with <code>kind</code>, <code>value</code>, <code>amount</code> and <code>reason</code> (the words from the conversation). <code>expectedTotal</code> stays the items total without the discount; <code>total</code> = <code>expectedTotal</code> + <code>shipping</code> − <code>amount</code>.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(discountExample, null, 2)}</code></pre>
        <p className="muted-copy">The website recalculates the discount and stores it as a separate deduction. When it does not accept it, it returns HTTP 409 with <code>{'{"ok": false, "error": "discount_rejected", "field": "discount"}'}</code> and no order is created. When the order&apos;s items change, the change carries the recomputed discount and the new total.</p>
      </details>
      <details><summary>Prices in other currencies · contract 2.3 · optional</summary>
        <p className="muted-copy">When the website sells the same product in another currency with its own price (e.g. in euro for Kosovo), the variant, the extra and a product priced as one number carry <code>prices</code> next to <code>price</code>. Agjenti never converts: an item without a price in that currency cannot be ordered in it.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(currencyExample, null, 2)}</code></pre>
        <p className="muted-copy">The order then has that <code>currency</code> and every amount in it. The website recalculates with its own prices; for a currency it does not sell in it returns HTTP 400 with <code>{'{"ok": false, "error": "invalid_currency", "field": "currency"}'}</code>.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(currencyOrderExample, null, 2)}</code></pre>
      </details>
      <details><summary>Delivery from the website · contract 2.1 · optional</summary>
        <p className="muted-copy">When the website has its own delivery and payment methods, the catalog declares them under <code>fulfillment</code>, with stable ids. Agjenti stores them as the website&apos;s methods (read only in Settings) and updates them on every sync; without <code>fulfillment</code> it removes them. An invalid declaration is refused as a whole. With <code>rates</code> (optional) the website gives its own fees by destination: a city, a country, <code>{'"EUROPE"'}</code> and <code>{'"*"'}</code> for anywhere else, each with <code>prices</code> by currency. Agjenti tells them to the customer before the order; the order&apos;s fee stays the quote&apos;s.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(websiteFulfillmentExample, null, 2)}</code></pre>
        <p className="muted-copy">The website computes the fee: before the order summary, Agjenti sends <code>POST …/orders/quote</code> with the catalog&apos;s ids and expects, within 8 seconds, <code>{'{"ok": true, "total": 1800, "shipping": 300}'}</code> without creating an order. Without an answer, Agjenti gives no fee. The order carries the website&apos;s <code>fulfillment.methodId</code> and <code>payment.methodId</code>.</p>
        <pre className="overflow-x-auto text-sm p-3"><code>{JSON.stringify(quoteExample, null, 2)}</code></pre>
      </details>
    </div>
  </details>;
}
