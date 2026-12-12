# Agent Core: analiza e iteracionit të radhës (12 dhjetor 2026)

Baseline: main `22c0250c` (merge i `6f55410d`). Analizë statike e kodit, e prompt-eve dhe e konfigurimit në prodhim
(vetëm lexim). Asnjë ndryshim kodi dhe asnjë thirrje AI. Buxheti AI i mbetur: $0.58 (pa prekur).

## 0. Një korrigjim i raportit të mëparshëm

Raporti i 12 dhjetorit tha se te rasti 34 “pagesa me para në dorë është në konfigurim”. **Nuk është e vërtetë.** Te
barriera `payment_methods` është bosh, metoda e dërgesës (Postë Elite) nuk ka asnjë pagesë të lidhur, dhe asnjë nga
17 hyrjet e njohurive, udhëzimet e agjentit, kujtesa e trajnimit apo produkti nuk e përmend pagesën. Agjenti veproi
saktë kur e trajtoi pyetjen si informacion që mungon. Pika 3 më poshtë analizon pipeline-in në përgjithësi; gjeti një
problem të vërtetë, por jo atë të rastit 34.

## 1. Gjendja aktuale e arkitekturës (e lidhur me këto katër pika)

Një turn: `processConversation` (conversation.ts) → leximi (`interpretCustomer`, pa njohuritë) jep një `Observation`
të strukturuar (komandat, `escalation`, `staffNeed`, `needsClarification`) → serveri e kontrollon dhe e zbaton
(`transitionCustomer`, transition.ts) → politika e kalimit (handoff-policy.ts) → përgjigjja (`composeProcessReply`,
me njohuritë, profilin, `fulfillment`, katalogun) → `settleKnowledgeGap`. Kontrolli i bisedës: stafi që shkruan e
pauzon bisedën (business-echo.ts); rifillimi kalon nga RPC `resume_conversation_agent` →
`suspend_process_ownership` (në prodhim).

## 2. Problemet e konfirmuara, shkaqet dhe evidenca

### P1. Përshkallëzimi numëron mesazhe, s’e di nëse agjenti mund ta zgjidhë (sistemik)

- **Evidenca:** `decideEscalation` (handoff-policy.ts:57–68). Pakënaqësia e lehtë → `notify` herën e parë; e dyta radhazi
  → cilësimi i pronarit (`MILD_UNHAPPINESS_TURNS = 2`). Pragu nuk mbështetet në asnjë matje.
- **Shkaku:** vendimi merret nga leximi, i cili **nuk i sheh njohuritë** (sipas kontratës së prompt-it), ndaj nuk mund të
  gjykojë nëse shqetësimi zgjidhet me informacionin e biznesit. Përgjigjja, që i sheh, nuk jep asnjë sinjal për këtë.
  Serveri ka sinjale objektive kur agjenti ngec (lexime të refuzuara radhazi, pyetje në pritje te pronari), por vetëm
  njëri përdoret, dhe ai veçmas.
- **Pasojat:**
  - Pronari njoftohet për çdo padurim të parë, edhe kur agjenti e zgjidh në të njëjtin mesazh (rasti 35: “PSE S'I MORËT
    QË TANI?!” → njoftim, ndërsa agjenti thjesht vazhdoi me telefonin).
  - Dy mesazhe të padurueshme gjatë një porosie normale e ndalin agjentin.
  - Semantika e cilësimit ndryshoi pa u thënë: pronari që zgjodhi “Ia kalon stafit” merr tani “njoftim” herën e parë.
    UI-ja (capability-settings.tsx:182–186) premton akoma vendim të menjëhershëm.
- **Prek edhe:** rregullin e tre leximeve të refuzuara (po aq arbitrar) dhe njoftimin “Agjenti nuk po e ndihmon”
  (`not_helped`), që sot gjykohet vetëm nga ndjenja e klientit, jo nga fakti nëse agjenti dështoi.

### P2. Një mesazh me disa qëllime humbet të gjitha kur njëri është i paqartë (sistemik)

Leximi lejon disa komanda në një mesazh: fakte, korrigjim, nisje, anulim, ofertë, konfirmim. Kufizimet janë në tri pika:

1. **`needsClarification` është një flamur i vetëm për gjithë mesazhin.** transition.ts:638–640: nëse leximi e vendos
   dhe ka komanda, gjithë leximi refuzohet (`ambiguous_commands`). Prompt-i (kuptimi-i-mesazhit.md:24) e kërkon
   shprehimisht: *“When references or values are ambiguous, return needsClarification true and no commands.”*
   Një referencë e paqartë (p.sh. “atë të kuqe”) fshin emrin, telefonin dhe adresën e të njëjtit mesazh. Ky është i
   njëjti model “gjithçka ose asgjë” që u rregullua për vlerat e pavlefshme.
2. **Konfirmimi me pyetje.** Prompt-i thotë *“Navigation without agreement, negation, hypotheticals and questions are
   not approvals.”* Fjalia nuk dallon “një pyetje vetëm” nga “pranim + pyetje”, as konfirmimin e kushtëzuar (“po,
   nëse paguaj cash”) nga ai i pakushtëzuar (“po, krejt saktë. Pagesa si bëhet?”). Te rasti 34 leximi ktheu
   `commands: []` dhe `needsClarification: false` (runs/after-replay-34-trace). Modeli e la konfirmimin me vetëdije,
   pa paqartësi. Kjo e bën fjalinë e prompt-it shkakun më të mundshëm. **E paverifikuar me model.**
3. **Korrigjim + konfirmim i të njëjtit proces refuzon gjithë leximin.** transition.ts:643–644
   (`approval_with_fact_changes`). Rregulli i sigurisë është i drejtë: korrigjimi kërkon përmbledhje të re. Por zbatimi
   hedh edhe korrigjimin. Mjafton të ruhet korrigjimi, të injorohet konfirmimi dhe serveri të tregojë përmbledhjen e re.

Kombinimet e tjera janë në rregull në kod (renditja sipas komandave, një komandë kontrolli për çdo proces):
- anulim + kërkesë e re;
- veprim + pyetje;
- disa fakte njëherësh;
- ndryshim vendimi (decline).

Mbrojtja nga dyfishimi (`conflicting_instance_commands`, digest-i i fakteve, `approval.eventId`) nuk preket.

### P3. Kur ka konfigurim dërgese, mungesa e një fushe aty fsheh njohuritë (sistemik, jo shkaku i rastit 34)

- **Evidenca:** pjeset/aftesite/dergesa.md: *“Answer questions about delivery, its cost, time and payment only from
  it … A place, method, fee or payment it does not contain is unknown.”* Autoriteti i jepet gjithë objektit
  `fulfillment`, jo secilës fushë.
- **Pasoja:** një biznes me metodë dërgese, por pa pagesë të konfiguruar, mund të ketë “paguhet cash në dorëzim” te
  njohuritë ose te udhëzimet. Agjenti e trajton megjithatë si të panjohur dhe e pyet pronarin. Barriera është pikërisht
  në këtë gjendje: 1 metodë, 0 pagesa.
- **Ndikimi:** pyetje të panevojshme te pronari, edhe kur informacioni është në platformë.
- **Burimet e tjera:**
  - Profili ka rregull të qartë: fusha që mungon është e panjohur.
  - Katalogu, njohuritë, dokumentet dhe vlerat live hyjnë te përgjigjja.
  - Leximi nuk merr njohuritë, me qëllim.
  - Kujtesa e klientit (`profileMemory`) përdoret vetëm për të dhënat e tij.
- **Mungon:** një rregull i përgjithshëm për konfliktin mes konfigurimit dhe njohurive. Rregulli duhet: konfigurimi
  është autoritativ për atë që deklaron; ajo që nuk e deklaron nuk e mohon një burim tjetër të biznesit.
- **Nuk gjeta** burim që platforma e ka dhe agjenti nuk e merr fare. Nuk ka evidencë që justifikon ristrukturim.

### P4. Cikli agjent → staf → agjent: garancitë mbahen; dy boshllëqe

Garancitë që mbahen (verifikuar në kod dhe në funksionin e prodhimit):
- **Stafi kontrollon bisedën:** mesazhi i stafit e pauzon bisedën dhe agjenti nuk përgjigjet
  (`agentDeclines`, handle-inbound.ts:211).
- **Rifillimi** (`suspend_process_ownership`, në prodhim):
  - faktet ruhen;
  - pritjet dhe konfirmimet hiqen, ndaj një konfirmim i vjetër nuk autorizon asgjë;
  - veprimi me rezultat të paditur kalon në `waiting_effect` dhe nuk përsëritet;
  - veprimi i përgatitur kthehet te hapi i konfirmimit;
  - ofertat dhe fokusi pastrohen.
- **Konfirmimi kontrollohet sërish te serveri:** pritja duhet të jetë paraqitur dhe të mos ketë skaduar (15 min),
  digest-i i fakteve duhet të përputhet, dhe nëse kushtet e biznesit ndryshuan përmbledhja shfaqet sërish.
- **Proceset e publikuara nga pronari** kalojnë nga i njëjti runtime dhe i njëjti funksion rifillimi, pra kanë të
  njëjtat garanci.

Boshllëqet:

- **B1. Porosia e bërë nga stafi gjatë pauzës nuk dihet nga runtime-i.** Rifillimi e lë porosinë e pezulluar me faktet.
  Nëse klienti vazhdon, agjenti tregon përmbledhjen e re dhe një “po” krijon porosi të dytë. Asgjë nuk e lidh porosinë
  manuale me procesin. Leximi i statusit të porosisë niset vetëm me kërkesë të klientit. **Rrezik i arsyetuar nga
  kodi, i paprovuar.**
- **B2. Ndryshimet e stafit në bisedë (një çmim, sasi ose datë e rënë dakord me shkrim) nuk hyjnë te faktet.** Kjo
  është me qëllim (fjalët e stafit nuk janë komanda). Pasoja: përmbledhja pas rifillimit tregon vlerat e vjetra dhe
  klienti duhet t'i korrigjojë vetë.

## 3. Zgjidhjet e propozuara, sipas prioritetit

| # | Zgjidhja | Kompleksiteti | Rreziku | Kosto AI |
|---|---|---|---|---|
| A | P2.2 + P2.3: konfirmimi me qëllime të tjera | i vogël | i ulët | ≈ $0.05 |
| B | P1: përshkallëzim sipas kontekstit, pa numërues | mesatar | mesatar | ≈ $0.15 |
| C | P3: autoriteti i konfigurimit për fushë | i vogël | i ulët | ≈ $0.05 |
| D | P4-B1: porosia e stafit dhe procesi i pezulluar | mesatar | i ulët | $0 |
| E | P2.1: paqartësia për objektin, jo për mesazhin | mesatar–i madh | mesatar | ≈ $0.10 |

**A. Konfirmimi me qëllime të tjera.**
- Prompt: rishkruaj fjalinë e paqartë. Një pranim i qartë i përmbledhjes së paraqitur bashkë me një pyetje informative
  është `approve` plus pyetje. Pranimi që varet nga përgjigjja e pyetjes nuk është `approve`. Pyetja vetëm nuk është.
  Rregull kuptimi në çdo gjuhë, pa fraza.
- Server: `approval_with_fact_changes` nuk e refuzon më gjithë leximin. Ruan korrigjimin, hedh konfirmimin dhe
  përmbledhja e re shfaqet.
- Verifikimi:
  - teste deterministe për të gjitha kombinimet e P2;
  - provë e leximit me modelin real për rastin 34 dhe 6 parafrazime në 3 gjuhë (≈ 20 thirrje leximi).

**B. Përshkallëzim sipas kontekstit.**
- Hiqet `MILD_UNHAPPINESS_TURNS` dhe njoftimi për pakënaqësinë e lehtë.
- Vendimi bëhet nga:
  - leximi (ankesa / nevoja për staf / pakënaqësia serioze, të gjykuara me historikun që leximi e merr tashmë;
    përsëritja është kontekst, jo kusht);
  - sinjalet objektive të serverit që agjenti nuk po ecën (lexime të refuzuara radhazi, pyetje e klientit në pritje te
    pronari, e njëjta pyetje e procesit e paraqitur pa përparim). Këto i bashkon një funksion i vetëm, në vend të
    rregullit të veçantë 3-lexime.
- Pakënaqësia e lehtë ia lë përgjigjes ta trajtojë. Përgjigjja e sheh mesazhin dhe njohuritë dhe nuk ka nevojë për
  fushë të re.
- Cilësimi i pronarit kthehet në kuptimin që i shfaqet në UI: kur kalimi vendoset, vlen menjëherë.
- Kufiri: asnjë sinjal i ri nga përgjigjja. Thirrje shtesë AI: asnjë.
- Rreziku: një pakënaqësi reale e përsëritur që modeli e lexon gjithmonë “e lehtë” nuk kalon më vetë. Zbutet nga
  sinjalet e serverit dhe nga `not_helped` i gjykuar me historikun.
- Verifikimi:
  - teste deterministe të politikës;
  - replay i rasteve 1, 5, 15, 35, 48;
  - 2–3 biseda adaptive ku pakënaqësia rritet gradualisht.

**C. Autoriteti i konfigurimit për fushë.** Rregulli te dergesa.md (dhe i njëjti parim te bërthama): konfigurimi
vendos për atë që deklaron. Kur një fushë nuk është konfiguruar (p.sh. asnjë pagesë), përgjigjen e jep një burim tjetër
i biznesit (njohuritë, udhëzimet). Vetëm nëse nuk e ka asnjë burim, është e panjohur. Kur dy burime e thonë ndryshe,
fiton konfigurimi. Asnjë kopje në Knowledge dhe asnjë rast i veçantë për pagesën.
- Verifikimi:
  - test me kontekst sintetik: metodë pa pagesa + njohuri “cash në dorëzim” → përgjigje pa pyetje te pronari;
    konflikt tarifë konfigurim/njohuri → tarifa e konfigurimit;
  - provë me model ≈ 10 thirrje.

**D. Porosia e stafit dhe procesi i pezulluar.** Mundësia më e vogël: kur stafi rifillon agjentin, një porosi e
pezulluar që s'ka arritur te veprimi shënohet si e mbyllur nga stafi nëse biseda ka porosi të krijuar me dorë pas
pezullimit. Kontroll determinist në server ose në RPC, me lidhjen porosi–bisedë që ekziston. Pa model.
- Verifikimi: test integrimi i rifillimit dhe test i funksionit SQL vetëm për lexim.

**E. Paqartësia për objektin, jo për mesazhin.** `needsClarification` bëhet listë me objektin e paqartë (procesi, fusha
ose referenca). Serveri refuzon vetëm komandat për atë objekt; flamuri global mbetet vetëm kur gjithë mesazhi është i
paqartë. Prek kontratën, transition.ts, prompt-in dhe snapshot-et.
- Para implementimit propozoj ta mas: sa shpesh në prodhim leximi kthen `needsClarification` në një mesazh me të dhëna
  të qarta. Nëse rasti është i rrallë, nuk ia vlen kompleksiteti.

## 4. Kriteret e matshme të suksesit

- **P1:**
  - 0 njoftime te pronari dhe 0 kalime te stafi për shqetësim para blerjes ose padurim të vetëm, në replay-t e
    rasteve 1, 5, 15, 35, 48;
  - 100% kalim te stafi për ankesë për produktin e marrë, rimbursim, kërkesë për person dhe ngecje të agjentit
    (teste + 2 biseda reale).
- **P2:**
  - rasti 34 dhe parafrazimet: konfirmimi i pakushtëzuar + pyetja → porosi e krijuar dhe pyetja e përgjigjur, ≥ 90%;
  - konfirmimi i kushtëzuar → asnjë porosi, 100%;
  - korrigjim + konfirmim → korrigjimi ruhet, përmbledhje e re, 0 porosi me të dhëna të vjetra.
- **P3:** pyetje për pagesë/dërgesë që e ka një burim i biznesit → 0 pyetje te pronari; konflikt → vlera e
  konfigurimit, 100%.
- **P4:** 0 porosi të dyfishta pas rifillimit në testet e integrimit; konfirmimi para pauzës nuk autorizon pas
  rifillimit (test ekzistues i funksionit + test i ri).
- **Kudo:** suita e plotë pa regres; asnjë heuristikë gjuhësore e re.

Kosto totale e pritshme e verifikimit me AI për A–E: ≈ $0.35 nga $0.58.
