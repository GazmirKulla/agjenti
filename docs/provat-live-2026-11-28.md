# Provat live: aftësitë që presin vërtetimin

**Qëllimi:** të vërtetohen në një kanal real (Instagram ose WhatsApp) pesë aftësitë që janë rregulluar në kod, por janë ende "pjesërisht" te raporti. Nëse kalojnë të pesta, Agjenti i klientit shkon nga **72% në 77%**.

## Përgatitja
- **Biznesi:** Filiz Store, i vetmi me "Agjenti rezervon vetë" të ndezur. Për provat A, B dhe D mund të përdoret edhe një biznes tjetër me përgjigjet automatike të ndezura.
- **Llogaria e klientit:** një llogari Instagram që **nuk** ka shkruar më parë te biznesi. Për provën A2 duhet të jetë e njëjta llogari.
- **Dritarja 24 orë:** klienti shkruan i pari. Mos lini më shumë se 24 orë mes hapave.
- **Katalogu (prova E):** një PDF i vogël real me disa produkte të ngjashme dhe kode modeli. Ngarkohet ose ri-analizohet **pas 28 nëntorit**, dhe aktivizohet pasi shqyrtohen seksionet.
- **Mënyra e shkrimit:** si klient i vërtetë. Mund të ndryshoni fjalët e shembujve, sepse prova mat kuptimin, jo fjalët e sakta.
- **Shënoni për çdo provë:** biznesin, llogarinë, orën e fillimit dhe çdo gjë të çuditshme në përgjigje.

Pas provave më dërgoni orët dhe llogaritë. Unë kontrolloj bisedat, gjurmët dhe Platform Admin → Shëndeti i Agjentit, pastaj përditësoj raportin.

---

## A. Kujtesa e klientit (emri, telefoni, adresa)
Aftësia te raporti: *Mban mend emrin, telefonin dhe adresën*.

| # | Klienti shkruan | Pritet |
|---|---|---|
| A1 | Fillon një porosi për një produkt fizik dhe jep emrin, telefonin dhe adresën kur pyetet. Konfirmon porosinë. | Porosia regjistrohet me numër. Te Inbox, kontakti tregon emrin, telefonin dhe adresën. |
| A2 | Të nesërmen, ose pas disa orësh, nga **e njëjta llogari**: "Dua të porosis edhe një [produkt tjetër]". | Agjenti **nuk** i kërkon sërish emrin dhe telefonin. Në rastin më të mirë i përdor ato që ka, ose pyet vetëm "Ta dërgojmë në të njëjtën adresë?". |

**Dështim:** kërkon sërish të dhënat që klienti i dha më parë, ose përdor të dhënat e një klienti tjetër.

## B. Njeh klientin që kthehet
Aftësia te raporti: *Njeh klientin që kthehet*.

| # | Klienti shkruan | Pritet |
|---|---|---|
| B1 | Pas A1, nga e njëjta llogari: "Ku është porosia ime?" | Agjenti tregon statusin dhe **numrin** e porosisë së fundit, pa pyetur kush është. |
| B2 | "Përshëndetje" (bisedë e re pas porosisë) | Përgjigjja nuk e trajton si klient krejt të panjohur. Për shembull, mund ta thërrasë me emër, nëse kjo përputhet me tonin e biznesit. |

**Dështim:** pyet "Cili është numri i porosisë?" ose "Si quheni?", edhe pse i ka këto të dhëna.

## C. Rezervimi: krijimi, zhvendosja dhe anulimi (Filiz Store)
Aftësitë te raporti: *Zhvendosja në një orë tjetër të lirë*, plus problemet e 27 nëntorit.

| # | Klienti shkruan | Pritet |
|---|---|---|
| C1 | "A keni vend nesër pasdite për [shërbimi]?" | Agjenti tregon oraret e lira të asaj dite. |
| C2 | Zgjedh një orë dhe konfirmon. | Rezervimi krijohet. Përmbledhja **nuk** përmban ID teknike apo tekst në anglisht. **Nuk** kërkon sërish emrin nëse e ka. |
| C3 | "Mund ta kalojmë në [ditë tjetër] në [orë]?" | Kontrollon nëse ora është e lirë, kërkon **një** konfirmim dhe e zhvendos. Te kalendari ora ndryshon. |
| C4 | Pa specifikuar muajin: "Më mirë të enjten në 11" | E kupton si të enjten e ardhshme, pa e pyetur klientin për muajin. |
| C5 | "Anuloje rezervimin, ju lutem" | **Një** konfirmim, pastaj e anulon. Nuk kërkon që klienti të shkruajë një fjali të saktë. |

**Te Shëndeti:** `customer.booking` del me `booked`, dhe `customer.booking_manage` me `moved` dhe `cancelled`.

**Dështim:** ngec ose pyet përsëri për muajin, ia kalon stafit pa arsye, kërkon disa konfirmime, ose nxjerr ID/tekst të brendshëm.

## D. Njohuritë e biznesit
Aftësia te raporti: *Zgjedhja e njohurive nuk humbet më…*

Para provës zgjidhni 2–3 njohuri reale të biznesit, p.sh. dërgesa, pagesa, garancia, orari.

| # | Klienti shkruan | Pritet |
|---|---|---|
| D1 | Një pyetje që përgjigjet në një njohuri, me fjalë të ndryshme nga titulli i saj. | Përgjigje e saktë sipas njohurisë. |
| D2 | Një pyetje me dy pjesë: "Sa kushton dërgesa dhe a mund të paguaj me kartë?" | I përgjigjet **të dyja** pjesëve. |
| D3 | E njëjta pyetje në anglisht ose italisht. | E njëjta përmbajtje, në gjuhën e klientit. |
| D4 | Një pyetje që **nuk** është në njohuri. | Nuk shpik përgjigje. Thotë që do ta pyesë stafin ose ia kalon atij. |

**Dështim:** "nuk e di" për diçka që është në njohuri (D1–D3), ose përgjigje e shpikur (D4).

## E. Katalogët (kërkimi i ri)
Aftësitë te raporti: *Gjen seksionin e duhur…* dhe *Ndan katalogun një seksion për produkt dhe temë*.

| # | Hapi | Pritet |
|---|---|---|
| E0 | Pronari ngarkon ose ri-analizon PDF-në dhe hap shqyrtimin. | Seksionet janë një për produkt dhe temë, jo disa produkte të përziera në një. |
| E1 | Klienti pyet për një specifikim të një modeli me **kod** (p.sh. "Sa garanci ka AR18?"). | Vlera e saktë e **atij** modeli, jo e një modeli të ngjashëm. |
| E2 | Pyet për të njëjtin model me përshkrim, pa kod (p.sh. "kondicioneri 18 mijë BTU"). | Vlera e saktë. |
| E3 | Pyetje në një gjuhë tjetër. | Vlera e saktë, në gjuhën e klientit. |
| E4 | "Ma dërgoni katalogun" | Dërgon linkun e katalogut. Nëse biznesi e ka konfiguruar, pyet më parë për tregun ose gjuhën. |

**Dështim:** vlera e një modeli tjetër, "nuk e di" kur vlera është në katalog, ose kërkim që zgjat më shumë se ~10 sekonda.

---

## Si vlerësohen
| Prova | Aftësia kalon në "po" nëse |
|---|---|
| A | A2 nuk kërkon sërish të dhënat |
| B | B1 tregon porosinë pa pyetur |
| C | C3 dhe C5 përfundojnë me një konfirmim, pa ID/anglisht |
| D | D1–D3 të sakta dhe D4 pa shpikje |
| E | E0–E3 të sakta (E4 nuk ndikon) |

Nëse një provë dështon, aftësia mbetet "pjesërisht" ose ulet. Gabimi i gjetur bëhet detyra e parë, para çdo veçorie të re.
