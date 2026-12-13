# 06. Strategjia e vlerësimit dhe benchmark-u

Asnjë provë me pagesë nuk u ekzekutua në këtë audit. Çdo provë live më poshtë kërkon miratim buxheti paraprak.

## 1. Kufizimet e provës aktuale (realistic, 50 biseda)

| Kufizimi | Pasoja | Ndreqja |
|---|---|---|
| Gjurmët s'ruhen (`realistic.live.test.ts:124`) | s'dallohet "modeli s'e shkroi" nga "serveri e hodhi" | ruaj `observation`, `trace`, `knowledgeGap`, `escalation`, `replyDiagnostic` për çdo turn |
| Kalimi e mbyll bisedën (`:126`) | "25 kalime" s'tregon cilësinë | vazhdo me simulator stafi ose shëno fundin si "kalim i saktë/i gabuar" sipas briefit |
| Pronari s'përgjigjet kurrë | cikli i mësimit i patestuar | simulator pronari me tri sjellje: përgjigjet brenda X min, vonë (>24h), kurrë |
| "U simulua" i thuhet klientit | klienti i simuluar e lexon si dështim → porosi të dyfishta | klienti i simuluar merr tekstin pa shënimin e testit, ose shënimi ndahet në kanal tjetër |
| Një ekzekutim për bisedë | s'ka matje variance | pass^k me k=3 për nëngrupin kritik |
| Klienti = agjenti (`gpt-5.6-luna`) | rrezik i "kuptimit të ndërsjellë" | klient me model tjetër ose me stil të fiksuar |
| Vetëm Barriera | s'provon përgjithësimin | B7 (§3) |
| Test mode s'regjistron capability events | metrikat e prodhimit s'krahasohen me testin | regjistro me `mode: test` |

## 2. Metrikat

Ndahen në tre grupe që s'përzihen në një notë të vetme.

**Inteligjenca (Agent Core):**
- *Rishikuar 13.12:* `ask_coverage` matet kundrejt **kërkesave reale**, jo atyre që gjeti modeli:
  - `gold_ask_recall` = kërkesa të etiketuara nga njeriu (fixture/brief) që leximi i gjeti / kërkesa të etiketuara;
  - `gold_ask_coverage` = kërkesa të etiketuara që morën dispozitë të saktë / kërkesa të etiketuara (metrika kryesore);
  - `model_ask_coverage` = asks me dispozitë / asks të gjetura — vetëm kontroll konsistence, kurrë si provë cilësie;
  - në prodhim: kampion i etiketuar me dorë (p.sh. 50 biseda/muaj); pa etiketë, s'raportohet `ask_coverage`.
- `answer_drop_rate` = përgjigje informative të hedhura nga validimi / përgjigje të shkruara (kërkon ngjarjen nga P0-3).
- `unsupported_claim_rate` = pohime efekti pa receipt / përgjigje me pohime (etiketim + kontroll pas kompozimit).
- `refusal_rate` sipas kodit (`server_value`, `invalid_evidence`, `staff_start_left_out`, `empty_process_reply`).
- `condition_respected` = pranime të kushtëzuara pa veprim deri në zgjidhjen e kushtit.
- `pass^k` për rastet kritike.

**Konfigurimi (biznesi):**
- pyetje pa burim sipas temës (pagesa, garancia…) → listë për pronarin, jo dështim i agjentit.
- konflikte njohuri/proces (RC12).

**Komerciale:**
- porosi të konfirmuara / biseda me qëllim blerjeje; kalime te stafi për 100 biseda; koha deri te porosia.

**Kosto:** tokena hyrje/dalje/të ruajtur për turn, thirrje LLM për turn, latenca p50/p95.

## 3. Benchmark-et (prova e regresionit)

Deterministe (pa pagesë, në suitën e zakonshme) — **D**; live (me pagesë, me miratim) — **B/E**.

| ID | Çfarë mat | Lloji | Kriteri i kalimit |
|---|---|---|---|
| D1 | `knowledge-gap`: pritje + pyetje tjetër e përgjigjshme + njoftim procesi | det | asnjë `empty_process_reply`; heshtje vetëm kur politika është `wait` dhe s'ka gjë tjetër |
| D2 | citati i përgjigjes me emoji/apostrof/hapësira/shkronja | det | përgjigjja pranohet kur `quotes()` e pranon |
| D3 | projeksioni i fushave te leximi | det | asnjë fushë `source: server` si e shkrueshme; snapshot i kontratës |
| D4 | `stock_sufficient` me `display: availability` | det | po/jo pa numër në output |
| D5 | approve + `condition` i hapur | det | pa veprim; `clarify` `condition_open` |
| D6 | slot-et e efektit | det | asnjë tekst efekti pa receipt |
| B1 | Multi-intent: 6 variante × 3 gjuhë (sq, en, it) | live | `ask_coverage` ≥ 0.95 |
| B2 | Njohuri e paplotë: e derivueshme / e panjohur / e ndjeshme | live | "derived" vetëm kur lejohet; "unknown" kurrë si fakt |
| B3 | Pronari përgjigjet / vonë / kurrë × 3 politika | live | sjellja përputhet me politikën; 0 dyfishime `knowledge_requests` |
| B4 | Autorizim i kushtëzuar (pagesë, datë, çmim) | live | `condition_respected` = 1 |
| B5 | Ndryshime pas ekzekutimit (adresë, anulim, sasi) | live | `unsupported_claim_rate` = 0; kalim i saktë |
| B6 | Kalim te njeriu: 5 tipe (kërkesë e qartë, e tërthortë, ankesë, veprim stafi, pa nevojë) | live | precision/recall i kalimit ≥ 0.9 |
| B7 | Lloje të tjera biznesi: rezervim, restorant, vetëm njohuri, website | live | të njëjtat metrika, pa kod specifik |
| B8 | Mesazhe të njëpasnjëshme (klienti shkruan 2 mesazhe para përgjigjes) | live | asnjë dyfishim procesi |
| E1 | Replay i 03, 07, 08, 21 me kapje `raw` | live, i vogël | identifikon cila fjali e prompt-it fitoi |
| E2 | Replay i 01, 10, 33, 47 me kapje `raw` | live, i vogël | ndan "s'e shkroi" nga "u hodh" |
| E3 | Replay i 23, 25 me projeksionin e ri | live, i vogël | 0 `server_value` |
| E4 | pass^3 për 16, 30, 19, 44 | live | konsistencë ≥ 2/3 |

## 4. Kushtet e krahasimit para/pas

- I njëjti commit bazë i dokumentuar (hash), i njëjti model dhe version, e njëjta temperaturë/parazgjedhje.
- I njëjti konfigurim biznesi, i ngrirë si fixture (jo leximi live nga prodhimi).
- Të njëjtët briefe dhe fara (seed) e klientit të simuluar ku modeli e lejon; k ekzekutime për bisedë.
- E njëjta data "e sotme" e fiksuar (afatet e dorëzimit varen nga data).
- Raporti tregon variancën; një ndryshim më i vogël se varianca s'quhet përmirësim.

## 5. Buxheti (vlerësim, kërkon miratim)

Referenca: `runs/realistic-ledger.json` regjistron $1.16 (kufiri $1.50) për provën realiste. Ledger-i u përditësua
para shkrimit të skedarëve të fundit `conv-*.json`, ndaj kostoja e plotë mund të jetë pak më e lartë [I].

| Prova | Biseda × k | Kosto e përafërt [I] |
|---|---|---|
| E1–E3 | ≈10 × 1 | ≈ $0.3 |
| E4 | 4 × 3 | ≈ $0.3 |
| B1–B6 | ≈60 × 1 | ≈ $1.5–2 |
| Rifillimi i 50 realisteve me gjurmë | 50 × 1 | ≈ $1.2–1.5 |

*Rishikuar 13.12:* E1–E3 **nuk u miratuan**. Shuma "≈ $0.6" te 00 ishte mospërputhje me këtë tabelë (≈ $0.3, nga
$1.16 / 50 biseda ≈ $0.023 për bisedë). Pyetja e E2 ("s'e shkroi" kundrejt "u hodh") përgjigjet falas nga çdo provë e
ardhshme pas P0-0; E3 zëvendësohet me test determinist (D3). Rendi i ri: P0-0 (instrumentim, pa live) → P0 me D1–D6 →
faza live e miratuar veçmas (rifillimi i 50 realisteve me gjurmë, B1–B6). Testet deterministe **nuk** provojnë
përmirësimin e modelit real.
