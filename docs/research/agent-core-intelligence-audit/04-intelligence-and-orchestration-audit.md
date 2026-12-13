# 04. Inteligjenca dhe orkestrimi: pyetjet kritike A–H

Çdo përgjigje ndan **çfarë ndodhi** (transkript), **pse** (kod) dhe **sa e sigurt** është. Referencat e bisedave
janë te 02 §2, shkaqet (RC) te 02 §3, kodi te `e0df2225`.

## A. Mesazhe me disa qëllime (01, 10, 16, 33, 41, 50)

**Çfarë ndodhi.** Leximi i ndau mirë komandat e procesit: në 33 konfirmimi + pyetja, në 41 të dhënat + pyetja, në
16 produkti + të dhënat [V-transkript: porositë dhe faktet u regjistruan]. Dështimi është te **pyetjet
informative**: te 01 tre pyetje (montim, garanci, ngjyrë) → një turn me refuzim `invalid_evidence`, pastaj vetëm
pjesë; te 10 bateria në një turn, montimi në tjetrin; te 33 "A vjen nesër?" pa përgjigje; te 50 "kush më telefonon?"
pa përgjigje.

**Pse.**
- Kontrata e leximit (`observation-contract.ts:42-57`) ka komanda, `staffNeed`, `interest`, `closure`,
  `needsClarification`, por **asnjë fushë për pyetjet informative ose kushtet**. Serveri nuk e di se klienti pyeti
  tri gjëra.
- Kontrata e përgjigjes ka një `answer` dhe një `unanswered` të vetëm (`reply-contract.ts:47-51`); prompt-i thotë
  "at most one" (03 K3/K4).
- Kur ka pyetje procesi, përgjigjja informative kalon vetëm me citat të saktë (`respond.ts:176-178`, RC3).
- Te 01 refuzimi `invalid_evidence` e hodhi **gjithë leximin** (vlerë e pambështetur nga citati); refuzimi është
  atomik (`transition.ts`, `run-turn.ts`). Kjo mbron sigurinë, por humb edhe faktet e vlefshme të të njëjtit mesazh.

**Përfundimi.** Leximi i shumë qëllimeve **për proceset** funksionon; për **pyetjet** nuk ka arkitekturë. Kjo është
mungesë kontrate, jo dobësi e modelit [V-kod + V-transkript]. Sa nga humbjet janë "modeli s'e shkroi" e sa "serveri
e hodhi" nuk dihet pa gjurmë [H, 06 E1].

## B. Biseda kundrejt workflow-t (03, 08, 15)

**Çfarë ndodhi.** Në 03 dhe 08, klienti pyet sërish për pagesën/afatin ndërsa porosia pret konfirmim; agjenti
përgjigjet "Porosia ende nuk është konfirmuar" (2× secila). Te 15, "Porosia mbetet në pritje".

**A dominon workflow-i leximin?** Jo. Te 15, 43, 44 dhe 37 klienti kushtëzoi konfirmimin ("e konfirmoj nëse…") dhe
leximi **nuk** ktheu `approve` [V-transkript: asnjë porosi e konfirmuar para kushtit]. Leximi e kupton bisedën.

**Ku është problemi.** Te **politika e përgjigjes kur njohuria mungon**: me K1/K2 (03 §4) modeli s'ka leje ta thotë
"po e pyes" dhe zgjedh të vetmen fjali të sigurt, statusin e procesit. Statusi vjen nga njoftimi `approval` që është
gjithmonë i pranishëm, ndaj duket sikur "workflow-i flet". [V-kod për kontradiktën; I për mekanizmin e zgjedhjes]

## C. Autorizimi i kushtëzuar

**Çfarë funksionon.** Konfirmimi me kusht nuk u kthye në `approve` në asnjë nga 15, 37, 43, 44 [V-transkript].
Rregulli i ri për korrigjim + pranim (`transition.ts:684-693`, `approval_after_correction`) ruan korrigjimin dhe s'e
numëron pranimin — përmirësim pas auditimit të 12 dhjetorit [V-kod].

**Çfarë mungon.**
- **Kushti nuk ruhet.** S'ka vend në kontratë për një kusht [V-kod]. *Korrigjim (13.12):* te 22 klienti **nuk** vendosi kusht
  "me kartë"; konfirmoi dhe pyeti "a mund të paguaj në dorëzim?". Pyetja s'mori përgjigje dhe porosia u krijua pa mënyrë
  pagese (Barriera ka 0) [V-transkript + V-të dhëna]. 22 është rast RC2 + konfigurimi, jo provë e humbjes së kushtit. S'ka vend në `Observation` apo
  `Snapshot` për "pranim i kushtëzuar nga X" (RC7).
- Kur kushti plotësohet më vonë (pronari përgjigjet), s'ka mekanizëm që ta lidhë përgjigjen me pranimin e pezulluar:
  klienti duhet ta konfirmojë sërish, dhe pritja e miratimit skadon pas 15 min.

**Përfundimi.** Siguria është e drejtë (pa veprim pa pranim të qartë); **kujtesa e kushtit** mungon. [V-kod]

## D. Inteligjenca e njohurive (stoku 19/20, dërgesa 8/44)

- **Stoku (19, 20).** Klienti pyet "a keni 3/5 copë?". Barriera ka 38 copë dhe `display: availability`
  (`business-grounding.ts:89`): modeli sheh vetëm "në stok". Pyetja për sasi s'ka përgjigje të sigurt → "mungon" →
  pritje/kalim. Fshehja e numrit është **zgjedhje e pronarit** dhe duhet ruajtur; mungon një **lexim deterministik**
  "mjafton për N" (`hasStockFor` ekziston vetëm brenda porosisë, `stock.ts:93-99`) [V-kod].
- **Dërgesa (08, 44).** Njohuria "2–5 ditë" ekzistonte; klienti pyeti "a vjen deri të premten?". Modeli e trajtoi si
  të panjohur sepse përgjigjja kërkon një derivim (data e sotme + 2–5 ditë → "ka gjasa po, por s'garantohet").
  Prompt-i s'ka klasë për "e derivuar me pasiguri"; `pergjigja.md:7` e shtyn drejt "mos e përmend" [V-kod, I].
- **Zgjedhja e njohurive** përdor vetëm mesazhin aktual: "po ajo që ju pyeta?" s'e gjen temën [V-kod; ndikimi te 50
  bisedat i pamatur, H].
- **Kontradikta e mbetur nga auditimi i 12 dhjetorit (P3)** — "konfigurimi i dërgesës fsheh njohuritë" — **është
  rregulluar**: `dergesa.md` tani thotë "Each part of it decides for itself where it is configured … A part the owner
  did not configure leaves the answer to the business's other sources" [V-kod].

**Përfundimi.** Burimet janë aty; mungojnë **leximet e drejtuara nga modeli** (stok për N, datë e mundshme) dhe një
politikë derivimi. 6 nga 20 dështimet (08, 19, 20, 36, 44, 47) i përkasin kësaj klase (02 RC4).

## E. Cikli i njohurisë që mungon dhe mësimi nga pronari

**Ç'ekziston (V-kod + V-të dhëna).** `knowledge_requests` + `knowledge_request_conversations`, njoftim pronarit,
dritare 24h, RPC `begin_knowledge_resume`, punë rifillimi. Në prodhim: 13 përgjigjur, 7 hedhur, 2 të hapura; 7
biseda të rifilluara, 5 të anuluara. Cikli **funksionon** kur pronari përgjigjet.

**Ç'nuk funksionon.**
1. **Parazgjedhja `wait` nuk është zgjedhur nga pronari** (`behavior.ts:14`; Barriera `agent_behavior` pa
   `missingKnowledge`), ndërsa prompt-i i thotë modelit se pronari "chose" (`prit.md:7`). Zgjedhja e pronarit
   (sinjal kundrejt heshtjes) duhet ruajtur — por duhet të jetë **zgjedhje**, e treguar në UI me pasojën ("klienti
   s'merr asnjë përgjigje deri sa të përgjigjesh").
2. **Një kërkesë në turn** (`knowledge-gap.ts:46-47`): pyetja e dytë s'arrin te pronari.
3. **Dyfishime në prodhim**: "ashensor" 2× (Filiz), "3200 lekë" 2× (Barriera) [V-të dhëna]. Deduplikimi semantik
   mungon ose s'mbulon parafrazimet [I për shkakun].
4. **Heshtja e përsëritur → kalim** (`handoff-policy.ts:58-64`): 14/25 kalime erdhën pas pyetjesh pa përgjigje. Klienti
   s'e di pse po pret.
5. **Testi s'e mat ciklin**: pronari s'përgjigjet kurrë; çdo `wait` është përfundimtar (02 §0).

**Përfundimi.** Heshtja e konfiguruar **nuk** është gabim; heshtja **e paparazgjedhur, e pashpjeguar dhe kontradiktore**
është. Cikli i mësimit ekziston, por kufizohet nga 1 kërkesë/turn dhe s'është testuar në provë.

## F. Integriteti i ekzekutimit (12, 32, 40)

- **12.** Pas porosisë, klienti ndryshon adresën; runtime-i kalon te stafi (`auto_handoff`), **gjendja është e
  saktë** (porosia s'u ndryshua), por teksti la të kuptohej se adresa u përditësua [V-transkript]. Raporti e quajti
  "porosia mbeti me adresën e vjetër"; kjo s'është gabim gjendjeje.
- **32.** Agjenti premtoi një veprim (njoftim/kontakt) që s'ka aftësi pas tij [V-transkript].
- **40.** Pohim për një efekt pa receipt [V-transkript].
- **04** (korrigjim vendi) dhe **39** (afat dorëzimi për porosi të paverifikuar) janë e njëjta klasë.

**Pse.** Slot-et e serverit mbulojnë çmimet, produktet, vlerat live, numrin e porosisë; **nuk mbulojnë pohimet për
efekte** (RC6). Mbrojtja e vetme është prompt-i (`pergjigja-ndaj-klientit.md:24`). Gjendja mbetet e sigurt; **teksti
jo**. [V-kod]

## G. Validimi në server

| Refuzimi | Bisedat | Invarianti që mbron | A u mbrojt diçka reale? | Kostoja |
|---|---|---|---|---|
| `server_value` | 23 (2×), 25 | klienti s'cakton sasi/çmim të fushave `source: server` | Po (sasia është e serverit) | *korrigjuar:* te 23 porosia u krijua me 2 turne vonesë; **porosia humbi te 25** (mbaroi me `server_value`, 0 porosi); leximi e pa fushën si të shkrueshme (`observation.ts:98`) → **gabim projeksioni, jo modeli** |
| `invalid_evidence` | 01 | vlera duhet të mbështetet nga citati | Po, formalisht | refuzim atomik: faktet e vlefshme të mesazhit humbën |
| `staff_start_left_out` | 37 (2×) | kalim te stafi vetëm me `staffNeed` të cituar | **Jo** — kërkesa për person ishte e qartë | kërkesa vonohet; s'ka sqarim, vetëm heshtje (RC8) |
| `empty_process_reply` | 21 | përgjigje jo bosh kur ka njoftim procesi | Po (mos hesht kur pyetet diçka) | gabim i hedhur pse dy rregulla (heshtja e pritjes + njoftimi) bien ndesh (RC11) |

Validimi është **i drejtë në parim** dhe s'duhet dobësuar. Tre nga katër rastet tregojnë problem **para** validimit:
projeksioni i fushave (P0-4), kontrata që s'ka vend për `staffNeed` pa citat (P1-6), dhe vendimi i heshtjes që i
takon serverit (P0-1). Refuzimi atomik mbetet kufizim i projektit (auditimi i 3 dhjetorit §6.3), me kosto të
dukshme te 01.

## H. Kalimi te njeriu (37)

Klienti kërkoi shprehimisht të fliste me një person. Leximi ktheu `staffNeed` (me shumë gjasë), por citati nuk u
gjet në mesazh → `screenStaffStarts` (`conversation.ts:259`, `handoff-policy.ts:37-49`) e hoqi nisjen dy herë
(`staff_start_left_out` ×2) [V-transkript; leximi i saktë H pa gjurmë]. Kalimi erdhi më vonë nga rruga tjetër.

Shpërndarja e 25 kalimeve (02 §3 RC9): 14 pas heshtjeve, 7 të sakta (kërkesë stafi reale), 2 nga testi, 2 të
paqarta. **Kalimi përdoret si "rrjet sigurie" për heshtjen**, jo si zgjidhje e zgjedhur.

## Shfrytëzimi i inteligjencës së modelit

**Ku arkitektura e ndihmon modelin.** Ndarja lexim → gjendje deterministe → përgjigje e mban modelin larg vendimeve
me efekt (asnjë porosi pa pranim të vlefshëm në 50 biseda; asnjë veprim i rremë në gjendje). Slot-et e çmimeve dhe
katalogut i mbajnë çmimet te burimi; në leximin e 50 transkripteve nuk vura re çmim produkti të shpikur [I: s'u bë kontroll automatik].

**Ku e kufizon pa arsye sigurie.**
1. Pa vend për më shumë se një pyetje (A).
2. Pa lexime të drejtuara nga modeli (D) — vlen ende nga auditimi i 3 dhjetorit §2.6.
3. Kontradikta e prompt-it e detyron të zgjedhë heshtjen ose statusin (B, E).
4. Fusha të serverit të paraqitura si të shkrueshme (G).
5. Zgjedhja e njohurive pa histori (D).
6. Refuzim atomik i gjithë leximit për një element të pavlefshëm (A, G).

**Ku modeli vetë dështon.** Mospërputhje për të njëjtën pyetje (16 kundrejt 30, RC14), derivim i pambështetur për
shërbimin e montimit (30). Këto janë të vogla krahasuar me kufizimet strukturore dhe s'mund të maten pa pass^k [H].

**Përgjigjja e pyetjes "a e kufizon arkitektura inteligjencën?"** Po, në mënyrë të matshme, por jo në thelb: kufiri
lexim/gjendje/përgjigje është i shëndetshëm. Kufizimi vjen nga **kontratat e ngushta** (një pyetje, pa kushte, pa
lexime) dhe **politikat kontradiktore** në prompt, jo nga ndarja e thirrjeve.

## Krahasimi me auditimet e mëparshme

Krahasimi u bë pasi u formuan përfundimet e mësipërme.

**U përmirësua (V-kod).**
- Korrigjim + pranim në të njëjtin mesazh: ruhet korrigjimi (`transition.ts:684-693`; ishte P2.3 te auditimi i 12
  dhjetorit).
- Konflikti konfigurim dërgese / njohuri (P3 i 12 dhjetorit) u rregullua te `dergesa.md`.
- Pyetjet e checkout-it në një mesazh (`acb2375c`), përshëndetja në përgjigjen e parë (`e0df2225`).
- Përshkallëzimi kontekstual (`decideEscalation`, iteracioni A–D).

**Mbetet (V-kod).**
- `needsClarification` atomik me komandat (`transition.ts:681-683`, P2.1 i 12 dhjetorit).
- Refuzim atomik i leximit (3 dhjetor §6.3).
- Pa lexime të drejtuara nga modeli (3 dhjetor §2.6).
- Zgjedhja e njohurive me mesazhin aktual (3 dhjetor §2.2).
- Placeholder-a shqip për klientë në gjuhë tjetër (`entity-bridge.ts:52-80`, 3 dhjetor §6.1).
- Revizioni që modeli duhet ta kopjojë (`transition.ts:659`).

**U anashkalua nga auditimet e mëparshme.**
- Kontradikta K1/K2 dhe parazgjedhja `wait` e paraqitur si zgjedhje e pronarit — shkaku kryesor i 41 heshtjeve.
- Kontrata me një pyetje (`unanswered` njëjës, "at most one").
- Krahasimi i saktë `includes` i citatit të përgjigjes, ndryshe nga `quotes()` i fakteve.
- Fushat e serverit të dukshme te leximi (`server_value`).
- Mungesa e slot-eve për pohimet e efekteve.
- Dyfishimet në `knowledge_requests` në prodhim.

**Përfundime të mëparshme që mund të kenë qenë të gabuara ose të pasakta.**
- Raporti i 50 bisedave: "me cilësimin ‘pret pronarin’" — ishte parazgjedhje.
- Raporti: baseline `4e163f66` — me shumë gjasë `acb2375c` (02 §0.1).
- Raporti, biseda 12: "porosia mbeti me adresën e vjetër" si dështim gjendjeje — gjendja ishte e saktë.
- Raporti, 19/20: "stoku ekziston por s'jepet" — fshehja është e qëllimshme; mungon leximi "mjafton për N".
- Iteracioni i 12 dhjetorit P1: "përshkallëzimi numëron mesazhe" — pjesërisht i rregulluar; por shkaku më i madh i
  kalimeve sot është heshtja, jo numërimi.
- `capabilities.ts` vlerëson "Përgjigje nga njohuritë" dhe "Zgjedh njohuritë e duhura" si "po"; transkriptet (RC2,
  RC4) tregojnë se kjo është tepër optimiste (rekomandim te 07 §5, pa ndryshim kodi).
