# 03. Auditimi i prompt-eve dhe i kontekstit

Burimi: `prompts/agjenti-i-klienteve/**` te `e0df2225`, montimi i tyre në `orchestration/respond.ts` dhe
`orchestration/observation.ts`, matje lokale (numërim fjalësh/karakteresh; një test i përkohshëm vetëm për listën e
vendeve, i fshirë pas matjes). Tokenat janë vlerësim (≈ karaktere / 4, me korrigjim për shqipen/anglishten); nuk u
mat me tokenizer [I]. Etiketat janë te 01 §0.

## 1. Çfarë i jepet secilit thirrje

| Thirrja | Instruksionet | Hyrja (JSON) | Nuk sheh |
|---|---|---|---|
| Leximi (`kuptimi-i-mesazhit.md`) | ≈20.2k karaktere (≈5k tokena) | mesazhi, historia, proceset aktive me `pending`, përkufizimet me **të gjitha fushat** (`observation.ts:98`), katalogu i verifikuar, `profileMemory`, `customerBookings`, lista e vendeve kur ka fusha vendi (≈12.4k karaktere, ≈3.5k tokena) | njohuritë, dokumentet, profilin e biznesit, dërgesën (`conversation.ts:147-149`) |
| Përgjigjja (`pergjigja-ndaj-klientit.md` + pjesët) | **27.7k–34.2k karaktere** (≈7–8.5k tokena) sipas pjesëve të aktivizuara | mesazhi, historia, njoftimet e serverit, njohuritë e zgjedhura, dokumentet, katalogu, profili, `fulfillment`, kërkesat për pronarin | **`Observation`-in** (çfarë kuptoi leximi), pyetjet e tjera të mesazhit si listë |
| Zgjedhja e njohurive | prompt i shkurtër | **vetëm mesazhi aktual** si fokus | historinë (pyetja "po ajo që të pyeta?" nuk e gjen temën) [V-kod, I për ndikimin] |

Pasoja kryesore: **dy modele lexojnë të njëjtin mesazh me kontekste të ndryshme dhe me rregulla të ndryshme.**
Leximi nuk di çfarë di biznesi; përgjigjja nuk di çfarë kuptoi leximi. Kjo nuk është gabim në vetvete (ndarja e
leximit nga njohuritë e mbron leximin nga ndikimi i tekstit të biznesit), por shpjegon pse asnjë komponent nuk mban
"listën e pyetjeve të klientit" (02 RC2).

## 2. Madhësia e pjesëve (fjalë)

| Skedari | Fjalë | ≈Tokena | Roli |
|---|---|---|---|
| `kuptimi-i-mesazhit.md` | 3155 | ≈4.9k | leximi i strukturuar |
| `pergjigja-ndaj-klientit.md` | 1838 | ≈2.8k | baza e përgjigjes |
| `pjeset/plotesimi-i-formave.md` | 758 | ≈1.1k | fushat |
| `pjeset/aftesite/porosite.md` | 539 | ≈0.8k | porosia |
| `pjeset/aftesite/dergesa.md` | 539 | ≈0.8k | dërgesa |
| `pjeset/zgjedhjet-e-porosise.md` | 438 | ≈0.6k | opsionet |
| `pjeset/veprimi-i-sugjeruar.md` | 350 | ≈0.5k | sugjerimet |
| `pjeset/aftesite/stoku.md` | 251 | ≈0.4k | stoku |
| `pjeset/njohuria-qe-mungon/pergjigja.md` | 239 | ≈0.35k | si flitet kur mungon njohuria |
| `pjeset/aftesite/katalogu.md` | 232 | ≈0.35k | katalogu |
| `pjeset/njohuria-qe-mungon.md` | 189 | ≈0.3k | raportimi i `unanswered` |
| `pjeset/njohuria-qe-mungon/prit.md` | 10 | — | "The business owner chose…" |

Një turn tipik me porosi te Barriera: dy thirrje me ≈9–13k tokena instruksione + hyrje, ku **≈3.5k janë lista e
vendeve** e dërguar te leximi në çdo turn ku ka fushë `city` [V-kod + matje]. Ruajtja e prefiksit (prompt caching)
varet nga renditja; në provën realiste numri i tokenave të ruajtur nuk u regjistrua, ndaj efekti nuk dihet [H].
Asnjë thirrje e Agent Core nuk vendos `reasoning effort` (porta e lejon, `ai/model.ts:26`; nuk gjeta përdorim në
`orchestration`) [V-kod]: modeli punon me parazgjedhjen e ofruesit.

## 3. Prioriteti i burimeve (si e shpall prompt-i dhe si e zbaton kodi)

1. Njoftimet e serverit dhe faktet e proceseve (kodi i zbaton me slot-e për çmime, katalog, vlera live; `respond.ts`).
2. Konfigurimi i dërgesës mbi njohuritë (`dergesa.md`: "the configuration wins") — vetëm prompt.
3. Njohuritë dhe dokumentet mbi profilin — vetëm prompt.
4. Udhëzimet e pronarit (`agent_instructions`) — prompt; nuk ka kontroll konflikti me procesin (02 RC12).

Kodi zbaton **faktet** (çmimi, katalogu, statusi i porosisë me slot-e) por jo **pohimet për efekte**: "e ndryshova
adresën", "do t'ju telefonojë korrieri", "e pranuam pagesën me kartë" shkruhen lirisht nga modeli dhe mbrohen vetëm
nga fjalitë e prompt-it ("An effect is successful only with a succeeded receipt", `pergjigja-ndaj-klientit.md:24`)
[V-kod]. Bisedat 04, 12, 32, 40 tregojnë se ky kufi nuk mjafton (02 RC6).

## 4. Kontradikta dhe paqartësi (të provuara në tekst)

| # | Ku | Çfarë thotë | Me çfarë bie ndesh | Pasoja e vërejtur |
|---|---|---|---|---|
| K1 | `njohuria-qe-mungon.md:8` | mesazhit që ngul këmbë: "answer the message itself, briefly … (for example that you are still checking it)" | `njohuria-qe-mungon/pergjigja.md:7`: "never mentions the missing information in any way, not that it is unknown" | heshtje / "Përshëndetje!" / status porosie në vend të sinjalit (03, 07, 08, 15) |
| K2 | `prit.md:7` | "The business owner chose to answer such a question themselves" | `agents/behavior.ts:14`: `wait` është parazgjedhje, jo zgjedhje | modeli justifikon heshtjen me një zgjedhje që s'ekziston; pronari s'e di se ka zgjedhur |
| K3 | `njohuria-qe-mungon.md:8` | "Report at most one question" | `kuptimi-i-mesazhit.md`: "A message can contain several field answers, a correction and an informational question" | pyetja e dytë humbet pa gjurmë (01, 10, 33, 50) |
| K4 | `pergjigja-e-ndare.md:7` | `answer` mban "only a separate informational question" (njëjës) | mesazhet me 2–3 pyetje | vetëm një përgjigjet |
| K5 | `pergjigja-ndaj-klientit.md:24` | "A simulated effect must explicitly say it was simulated" | klienti real s'ka kuptim për "simulim"; në test hutoi klientin e simuluar | porosi të dyfishta në test (33, 42) — artefakt testi, por teksti nuk është i ndarë qartë nga mënyra live |
| K6 | `kuptimi-i-mesazhit.md` (staffNeed) | "Quote their words in evidence" | `handoff-policy.ts:37-49` hedh nisjen kur citati s'gjendet | kërkesa e qartë për person vonohet (37) |
| K7 | `stoku.md` | "Mention stock only when the customer asks whether an item is available" | pyetja "a keni 3 copë?" kërkon numër që `display: availability` e fsheh | "nuk e di" në vend të "po, mjaftojnë" (19, 20) |

K1–K4 janë **shkaku i drejtpërdrejtë** i pjesës më të madhe të "përgjigjeve bosh" dhe "pyetjeve të humbura". Ato
nuk rregullohen me fjali të reja: K1/K2 kërkojnë që vendimi "heshtje apo sinjal" të jetë i serverit (05 §3.2); K3/K4
kërkojnë një kontratë me shumë pyetje (05 §3.1).

## 5. Tepricë dhe rregulla shumë specifike

- **Rregullat e porosisë përsëriten** në tre vende: `pergjigja-ndaj-klientit.md` (receipt, test mode, handoff),
  `porosite.md` (review, basket), `plotesimi-i-formave.md` (fushat). Kjo nuk shkakton dështim të provuar, por e bën
  prioritetin të vështirë për t'u lexuar dhe e rrit prefiksin [I].
- **Paragrafi 24 i `pergjigja-ndaj-klientit.md`** ka ≈20 rregulla për arsye `clarify` të ndryshme
  (`staff_record_exists`, `approval_after_correction`, `invalid_value` …). Secila është e saktë, por modeli merr
  të gjitha në çdo turn edhe kur s'ka asnjë `clarify`. Kandidat për ngarkim sipas arsyes (si pjesët e tjera) [I].
- **Lista e vendeve** (≈3.5k tokena) dërgohet te leximi në çdo turn me fushë vendi, edhe kur mesazhi s'ka vend. Një
  zgjidhje me kërkim të kufizuar (vendet që përputhen me tekstin) e ul shumë [I, kërkon matje].
- **"Knowledge as rules"**: njohuria "kërko vetëm telefonin + adresën" (Barriera) është rregull procesi i shkruar si
  fakt. Leximi s'e sheh fare (s'ka njohuri), përgjigjja e sheh dhe ndonjëherë e ndjek, ndonjëherë jo (02, 21, 23).
  Nuk është kontradiktë e prompt-it por mungesë e kufirit fakt/rregull te konfigurimi (02 RC12).

Nuk gjeta rregulla të shkruara për Barriera-n apo për një biznes të caktuar në prompt-e [V-kod: kërkim emrash].

## 6. Çfarë duhet të jetë deterministe dhe çfarë semantike

| Vendimi | Sot | Duhet | Arsyeja |
|---|---|---|---|
| A mund të ndryshohet një fushë (`source: server`) | modeli e sheh si të shkrueshme, serveri e refuzon pas | **deterministe para leximit**: mos ia trego si fushë të shkrueshme | `server_value` ×3, porosi e humbur (23, 25) |
| A mjaftojnë N copë | s'ka lexim; modeli s'e di | **deterministe**: lexim `hasStockFor(n)` pa zbuluar numrin | 19, 20 |
| Heshtje apo sinjal kur pret pronarin | modeli, me dy fjali kontradiktore | **deterministe** (politika + gjendja e pritjes); teksti i sinjalit semantik | K1, K2, RC1 |
| A u mbulua çdo pyetje e klientit | askush | **semantike** (leximi liston pyetjet) + **deterministe** (serveri kontrollon që secila ka dispozitë) | RC2 |
| Përputhja e citatit të përgjigjes | `includes` i saktë | **deterministe por e palosur** si `quotes()` te `transition.ts` | RC3 |
| Pohimi "u bë X" | modeli | **slot i serverit** nga receipt-i | RC6 |
| Çfarë kuptoi klienti (qëllimi, kushtet, pranimi) | modeli | **semantike** — mbetet | AGENTS.md |
| Nëse një pyetje është "e derivueshme" nga burimet | modeli, pa politikë | **semantike** me një klasë të qartë "e derivuar, me pasiguri" + cilësim i pronarit | RC4, RC14 |

Rregulli i AGENTS.md (pa lista frazash) respektohet nga të gjitha propozimet: asnjë nuk shton interpretim gjuhësor
në kod; të gjitha ose zhvendosin një vendim strukturor te serveri, ose zgjerojnë kontratën e strukturuar të modelit.

## 7. Rekomandime për prompt-et (pa implementim)

1. Hiq K1/K2 duke e kaluar vendimin te serveri (P0-1). `prit.md` thotë çfarë vendosi **politika** ("this business
   waits for the owner on such questions"), dhe tregon nëse është parazgjedhje.
2. Zëvendëso "Report at most one" me listën `asks` (P1-1).
3. Ngarko rregullat `clarify` sipas arsyes së pranishme (P2, tokena).
4. Ndaj qartë tekstin e mënyrës test nga mënyra live: "simulated" i thuhet testuesit, jo klientit (06 §1).
5. Shto te leximi pjesën e fushave të shkrueshme vetëm (P0-4), jo një fjali "mos e prek quantity".
