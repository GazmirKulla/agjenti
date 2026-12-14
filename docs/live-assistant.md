# Asistenti i drejtpërdrejtë: gjendja dhe çfarë ka mbetur

Gjendja më 15 dhjetor 2026, pas commit-it `72e809d5`.

## Si punon
- `/live-assistant` (pajisja kryesore) mban mikrofonin dhe lidhjen e vetme me OpenAI Realtime (`src/lib/live-assistant/client.ts`).
- **Kopjo linkun për partnerin** hap `/live-assistant/partner/<token>`. Partneri nuk ka llogari; tokeni i rastësishëm është leja. Ai lexon, shton foto dhe kërkon pauzë ose vazhdim.
- Raportimi, **Ndalo** dhe **Pastro** kërkojnë çelësin që e ka vetëm pajisja kryesore. Rregullat janë te `src/lib/live-assistant/shared.ts`.
- Pajisja kryesore i dërgon serverit ndryshimet; partneri i merr si rrjedhë ngjarjesh: fillimisht gjithë bisedën, pastaj vetëm ndryshimet.
- Komandat kanë numër rendor dhe mbeten "në pritje" derisa pajisja kryesore t'i konfirmojë. Një "Vazhdo" i pamarrë skadon pas 15 sekondash.
- Fotot zvogëlohen në JPEG deri 175 KB dhe i jepen modelit si `input_image`, me të njëjtin id në çdo rilidhje.
- Teksti dhe fotot rrinë vetëm në memorien e serverit. Fshihen me **Ndalo**, ose pas 30 minutash pa lidhje nga pajisja kryesore. Zëri nuk ruhet. Nuk ka tabela, migrim apo konfigurim.

## E provuar
Lokalisht, me dy shfletues, zë të simuluar në anglisht dhe OpenAI real: hyrja në mes të bisedës, rrjedha në të dyja pajisjet, dy foto ushtrimesh dhe pyetje me zë për to, foto gjatë pauzës, pauzë/vazhdo nga të dyja pajisjet, rifreskimi i partnerit, rënia e lidhjes me OpenAI, humbja e rrjetit te pajisja kryesore, mbyllja e linkut me **Ndalo**.

## Për t'u provuar
1. Në agjenti.app, pas publikimit: rrjedha e partnerit duhet të vijë menjëherë, jo me vonesë nga proxy-ja.
2. Me dy telefona realë (iPhone dhe Android): kamera, fotot HEIC, ekrani i kyçur dhe kalimi Wi-Fi/celular.
3. Rinisja e serverit gjatë një seance: pajisja kryesore duhet ta rihapë vetë; ky rast nuk është provuar.
4. Ushtrime të shkruara me dorë ose foto të errëta: u provuan vetëm faqe të shtypura dhe të qarta.

## Kufizime të njohura
- Punon me një proces të vetëm serveri. Me disa kopje të aplikacionit, të dyja pajisjet duhet të bien te e njëjta kopje, ose gjendja duhet kaluar në një ruajtje të përbashkët.
- Pas rinisjes së serverit, fotot e mëparshme nuk i shfaqen më partnerit; modeli dhe pajisja kryesore i kanë ende.
- Rifreskimi i faqes kryesore e mbyll seancën: biseda mbahet vetëm në atë faqe.
- Kush ka linkun, hyn. Kufijtë për seancë: 30 foto dhe 10 lidhje njëkohësisht.
- Rrugët e partnerit nuk kanë kufi kërkesash në minutë; i kufizon vetëm tokeni dhe numri i fotove e i lidhjeve.

## Lënë jashtë me vendim të pronarit
Versioni i parë u kërkua minimal, vetëm me link unik. Nuk u bënë:
- menaxhimi i ftesave: skadim i caktuar dhe revokim pa e ndalur seancën (tani linkun e mbyll vetëm **Ndalo**);
- ruajtja e seancës në databazë, që do të zgjidhte dy kufizimet e para.
