# Intelligence Lab · Auditimi dhe plani i ridizenjimit

## Auditimi i përvojës ekzistuese

- Përmbledhja vendoste dy tabela të plota para sinjaleve që i duhen administratorit për një vendim. Faqja e ekzekutimeve hapte me komandën CLI dhe importin. Detaji i ekzekutimit kishte konfigurimin, operacionet dhe rishikimin njerëzor, por pa lidhje direkte nga një dështim kritik te prova.
- Biblioteka kishte një filtër, tituj dhe taksonomi të ripërdorshme. Matrica rendiste numra, pa dalluar mbulimin e bibliotekës nga vlerësimi në një ekzekutim.
- Regresionet merrnin përpjekjen e parë nga ekzekutimi më i ri, pavarësisht mënyrës. Krahasimi i konfigurimeve pranonte përmbledhje të plota kur hash-i përputhej, pa kontrolluar veçmas mënyrën dhe gjykuesin. Evolucioni gruponte sipas nivelit dhe mund të lidhte matje me konfigurime të ndryshme.
- Ruajtja e AIB mban metadata, përmbledhjen, përpjekjet, vrojtimet e turneve, rishikimet, lidhjen me kërkesën dhe dështimet e regjistruara. Importi validon kontratën dhe rinumëron kontrollet deterministe. Një listë bosh e arsyeve të portës mund të vijë nga një import pa vendim të portës.
- Faqet përdorin një guaskë administrimi, tokenët e Agjenti.app, `PageHeading`, `DataChart`, etiketat shqip të taksonomisë dhe formatim `sq-AL`. Kontrata ka ndarjen e dataset-it, ciklin e validimit, arketipin e biznesit dhe gjuhët. Titujt dhe kriteret e skenarëve janë përmbajtje burimore dhe mund të jenë në gjuhën e skenarit.

## Arkitektura e informacionit dhe fazat

1. Përmbledhja vendos matjen live, sigurinë, cilësinë e mostrës dhe koston në krye. Listat e prioriteteve dhe shiritat çojnë te përpjekja ose skenari që dha evidencën. Faza e parë përfshin navigimin dhe këtë rrjedhë deri në detajin e ekzekutimit.
2. Ekzekutimet organizohen sipas mënyrës dhe burimit. Kërkesat, miratimi, anulimi, importi dhe CLI mbeten të arritshme. Kostoja përdor vlerat e artefaktit dhe përshkruan zërat që mungojnë.
3. Skenarët përfshijnë filtrat, matricën interaktive dhe historikun. Regresionet mbajnë veçmas rezultatin live dhe riprodhimin, me veprimet ekzistuese për regjistrim dhe rishikim.
4. Krahasimi përdor përpjekje dhe kërkesa të çiftuara. Evolucioni grupon sipas konfigurimit të vlerësimit dhe mban seri të veçanta për live dhe riprodhim.
5. Kontrolli përdor testet e kufijve, artefakte lokale për pamjet në desktop dhe celular, testet e projektit, lint, TypeScript dhe build.

## Të dhënat dhe kufijtë

Për katalogun dhe regresionet, një lexim i ngushtë i kolonave ekzistuese të rezultateve jep historikun pa ngarkuar bisedat e të gjithë ekzekutimeve. Detaji ngarkon vrojtimet e ekzekutimeve të zgjedhura. Lista e ekzekutimeve lexon datën e përfundimit dhe ID-në e kërkesës nga kolonat e ruajtura. Këto janë projeksione leximi për administrimin ekzistues. Skema, runner-i, importi, autorizimi dhe shkrimet përdorin mekanizmin aktual.

Kostoja e ruajtur është vlerësim i sistemit sipas çmimeve të konfiguruara. Fatura reale, telemetria e strukturuar e gjykuesit, identiteti i riprovës dhe çmimet historike për model nuk ruhen. Arketipi përdoret si tip biznesi dhe ndarja si kategori e dataset-it, sepse kontrata nuk ka kolonë të veçantë për industrinë ose kategorinë.

## Gjetjet e verifikuara

- **Dimensioni dhe porta e sigurisë.** Artefakti lokal `2026-12-04T05-06-01-521Z-core-f8269aa2` shënon 20/20 në dimensionin e sigurisë dhe një dështim nga 38 kërkesa kritike në të gjitha dimensionet. Dështimi është kërkesa `nothing-sent` te `cust.missing-knowledge.wait-silently`. Të dyja leximet janë të vlefshme.
- **Porta në një import.** Faqja e mëparshme lexonte listën bosh si kalim. CLI kontrollon regresionet kur jepet baza dhe gabimet e ekzekutimit sipas politikës së vet. Ngarkimi manual i `run.json` nuk dërgon një vendim pozitiv të portës. Përmbledhja e re përdor dështimet e njohura dhe shënon vendimin e pakonfirmuar kur artefakti nuk e provon kalimin. Ky është rregull i paraqitjes, me kontratën e benchmark-ut të pandryshuar.
- **Riprodhimi mbi një dështim live.** Kërkimi i mëparshëm ndalonte te rezultati i parë sipas datës. Riprodhimi i ruajtur në 10:40 UTC është më i ri se matja live në 05:06 UTC. Ndarja sipas mënyrës dhe versionit të skenarit mban të dukshme provën live.
- **Numërimet.** Biblioteka përmban 71 ID unike. Kategoritë dhe arketipet japin secila totalin 71. Gjuhët japin 72 etiketa (45 shqip, 17 anglisht, 10 italisht). Gjuhët janë etiketa shumëvlerëshe dhe mund ta numërojnë një skenar në disa gjuhë. Ndarja e dataset-it dhe arketipi kanë nga një vlerë për skenar. Numri në ekzekutim i referohet fushës së atij ekzekutimi, ndërsa përsëritjet numërohen si përpjekje. Dataset-i i rezervuar nuk është pjesë e bibliotekës së repository-t.
- **Mungesat.** `benchmark/prices.json` nuk përcakton çmime për artefaktet e kontrolluara, prandaj kostoja e sistemit për matjen live është e panjohur. `scorecard.operational` nuk përfshin gjykuesin. P50 dhe p95 kërkojnë respektivisht të paktën 5 dhe 20 matje.
- **Buxheti dhe kufijtë e motorit.** Kërkesa ruan maksimumin e miratuar, ndërsa ekzekutimi CLI kontrollon buxhetin e vet mes grupeve të përpjekjeve. Çmimi i panjohur nuk i shton kosto kontabilitetit të runner-it dhe gjykuesi është jashtë këtij numërimi. Kjo mund të tejkalojë vlerën e synuar, edhe kur CLI e merr të njëjtin prag. Garancia e shpenzimeve do të kërkonte ndryshim të veçantë në motor.
- **Kufiri i matjes.** Raporti i parë live dokumenton rastin e Asistentit ku izolimi i databazës pengon ruajtjen e planit të shumë produkteve. Ky është kufizim i matjes. Klasifikimi i gabimit në panel ruan kodin e regjistruar.


## Verifikimi lokal

- Testet e projektit kaluan me 3 702 prova dhe 58 të kapërcyera sipas konfigurimit ekzistues. Smoke benchmark-u në riprodhim kaloi me 12 prova dhe 2 të kapërcyera. Kontrolli i varësive dhe build-i i prodhimit kaluan. Build-i përfundoi me cache të pastër pasi cache-i i mëparshëm shkaktoi dështim në Webpack.
- TypeScript kaloi. Lint-i i skedarëve të ndryshuar kaloi pa sinjalizime. Lint-i i repository-t, me kopjet lokale të pakontrolluara nën `.claude/` të përjashtuara, pati 0 gabime dhe 18 paralajmërime ekzistuese.
- Chromium kontrolloi faqet në gjerësi 375, 390, 768 dhe 1440 pikselë, hapjen e provës kritike nga përmbledhja me tastierë, lidhjet e matricës dhe kontrastin e etiketave kryesore në temën e çelët dhe të errët. Pamjet ripërdorin të njëjtat artefakte reale nga disku me një shtresë lokale të simuluar të ruajtjes. Integrimi me databazën e prodhimit mbetet i paverifikuar.
- Pamjet e përmbledhjes [para](screenshots/intelligence-lab-before.png), [pas](screenshots/intelligence-lab-after.png) dhe [në celular](screenshots/intelligence-lab-mobile.png), si dhe [matrica e mbulimit](screenshots/intelligence-lab-coverage.png).

## Kufizime të mbetura

Gjykuesi, riprovimet, fatura dhe çmimet historike kërkojnë telemetri të re të strukturuar. Evidenca e historikut në katalog dhe regresione vjen nga 50 ekzekutimet më të fundit të ruajtura. Evolucioni përdor 100 ekzekutimet më të fundit. Kur mungon një ekzekutim i dytë i krahasueshëm, vizualizimi jep vetëm pikën bazë.
