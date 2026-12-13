# 01. Arkitektura aktuale e Agent Core (AS-IS)

Data: 2026-12-13. Kodi: `main` `e0df2225` (pa ndryshime lokale në `src/`). Vetëm lexim: asnjë ndryshim kodi,
konfigurimi apo të dhënash. Leximet nga prodhimi janë vetëm `SELECT`.

**Etiketat** (përdoren në të gjitha dokumentet):
- **[V-kod]**: verifikuar në kod, te rreshti i cituar.
- **[V-transkript]**: verifikuar në transkriptet `runs/realistic/conv-NN.json`.
- **[V-të dhëna]**: lexim `SELECT` në prodhim.
- **[I]**: përfundim nga kodi, pa vëzhgim të drejtpërdrejtë.
- **[H]**: hipotezë. Mënyra e verifikimit jepet te 02 dhe 06.

## 1. Pamja e përgjithshme

Agjenti i klientit nuk është një "agent" me një model që zgjedh vetë veprimet. Është një **makinë gjendjesh
deterministe e drejtuar nga dy lexime të ndara të modelit**:

1. **Leximi** (`interpretCustomer`, prompt-i `kuptimi-i-mesazhit.md`): e kthen mesazhin në një `Observation` të
   strukturuar. Kjo përmban komanda mbi proceset (nisje, fakte, miratim, anulim…), `escalation`, `staffNeed`,
   `interest`, `closure` dhe `needsClarification`.
2. **Serveri** (`runProcessTurn` → `transitionCustomer`): e validon leximin (identitete, evidencë, skemë, revizion,
   autorizim) dhe e çon makinën e gjendjeve përpara. Rezultati janë njoftimet (`RuntimeNotice`): pyetja e radhës,
   përmbledhja, rezultati i veprimit, sqarimi, kalimi te stafi.
3. **Përgjigjja** (`composeProcessReply`, prompt-i `pergjigja-ndaj-klientit.md` + ~30 pjesë): shkruan mesazhin nga
   njoftimet, njohuritë, katalogu, profili dhe historiku. Ajo vendos edhe nëse një pyetje "nuk ka përgjigje në
   burime" (`unanswered`).
4. **Serveri** (`settleKnowledgeGap`, politika e kalimit): zbaton cilësimin e njohurisë që mungon (prit, njofto ose
   kaloje) dhe vendos kalimin te stafi. Pastaj ruan gjendjen dhe historikun.

Dy vendimet semantike (çfarë do klienti dhe çfarë i thuhet) merren nga **dy thirrje të ndryshme që nuk ndajnë
kuptimin**. Leximi nuk i sheh njohuritë. Përgjigjja nuk e sheh leximin: e rilexon vetë mesazhin [V-kod:
`conversation.ts:147-149`, `respond.ts:165-168`].

## 2. Diagrami i komponentëve (AS-IS)

```mermaid
flowchart TB
  subgraph Transport["Transporti (live) / Harness (test)"]
    IN[Mesazhi i klientit<br/>handle-inbound, workflow-queue]
    OUT[Dorëzimi / outbox<br/>workflow-reply]
  end
  subgraph Coordinator["processConversation (orchestration/conversation.ts)"]
    DEF[Përkufizimet e proceseve<br/>automatic-process, visual, version-store]
    CTX[Konteksti i biznesit<br/>readBusinessContext + rankBusinessContext]
    INT[Leximi LLM #1<br/>interpret.ts + kuptimi-i-mesazhit.md]
    SCR[Kontrolli i nisjeve të stafit<br/>handoff-policy.screenStaffStarts]
    TR[Makina e gjendjeve<br/>run-turn.ts + transition.ts]
    ESC[Politika e kalimit<br/>decideEscalation, refusedReadingsHandoff]
    RET[Dokumentet<br/>retrieveBusinessSources]
    REP[Përgjigjja LLM #2<br/>respond.ts + pergjigja-ndaj-klientit.md]
    GAP[settleKnowledgeGap<br/>knowledge-gap.ts]
    ST[(Snapshot<br/>instances, offers, history,<br/>simulatedKnowledgeRequests)]
  end
  subgraph Stores["Burimet (Supabase)"]
    KN[(knowledge_entries)]
    PR[(products + stock_settings)]
    FU[(fulfillment_methods / payments)]
    BEH[(businesses.agent_behavior)]
    KR[(knowledge_requests + conversations)]
  end
  IN --> DEF --> CTX
  KN & PR & FU --> CTX
  CTX -- "vetëm produkte (emra), shërbime,<br/>udhëzime, proces; PA njohuri" --> INT
  INT --> SCR --> TR
  TR -- notices --> ESC
  BEH --> ESC
  ESC --> REP
  CTX -- "njohuri, katalog, profil,<br/>fulfillment, trajnim" --> REP
  RET --> REP
  KR -- "openKnowledgeRequests" --> REP
  REP --> GAP
  BEH --> GAP
  GAP --> ST
  TR --> ST
  ST --> OUT
  GAP -- "knowledgeGap (pas commit)" --> KR
```

## 3. Sekuenca e një mesazhi

```mermaid
sequenceDiagram
  autonumber
  participant C as Klienti
  participant Q as Radha (workflow-queue)
  participant K as processConversation
  participant M1 as LLM Leximi
  participant S as Serveri (transition)
  participant M2 as LLM Përgjigjja
  participant G as settleKnowledgeGap
  participant DB as Supabase

  C->>Q: mesazh (ose disa, bashkuar)
  Q->>K: turn me lease + revizion
  K->>DB: përkufizimet, moduli, konteksti, kërkesat e hapura te pronari
  K->>K: renditja e njohurive (LLM selection, fokusi = mesazhi aktual)
  K->>M1: mesazhi + requestMessages + historiku + proceset + fushat + katalogu (emra)
  M1-->>K: Observation (komanda, escalation, staffNeed, interest, closure)
  K->>K: screenStaffStarts (heq nisjet e stafit pa staffNeed me citim)
  K->>S: transitionCustomer
  alt leximi refuzohet (evidencë, identitet, revizion, ambiguous…)
    S-->>K: clarify pa instanceId, refusedReadings++
  else pranohet
    S-->>K: gjendje e re + notices (question / approval / effect / clarify)
    opt produkt i ri me pyetjet e veta
      K->>M1: rileximi i të njëjtit mesazh
    end
  end
  K->>K: decideEscalation + refusedReadingsHandoff (≥3) → notice handoff + pauseForHandoff
  K->>M2: mesazhi + historiku(12) + business{njohuri, katalog, profil, fulfillment} + notices + processes + openKnowledgeRequests
  M2-->>K: {answer, prompts[target], reviewLabels, unanswered?, answerEvidence?, disposition?}
  K->>K: respond.ts: answer mbahet vetëm nëse answerEvidence është nënvarg i saktë i mesazhit
  K->>G: settle: prit / njofto / kaloje; bosh → suspended ose empty_process_reply
  alt empty_process_reply dhe ka kohë
    K->>M2: ri-kompozim me "retry: empty"
  end
  K->>DB: checkpoint (revizion), outbox, capability events, knowledge request
  Q-->>C: përgjigjja (ose asgjë nëse suspended / noReply)
```

## 4. Komponentët: përgjegjësia, hyrjet, daljet, burimi i së vërtetës

| # | Komponenti | Kodi | Përgjegjësia | Hyrjet | Daljet | Burimi i së vërtetës |
|---|---|---|---|---|---|---|
| 1 | Marrja e mesazhit | `conversations/handle-inbound.ts`, `message-batch.ts`, `workflow-queue.ts` | Ruajtja, bashkimi i mesazheve, lease, radha | Webhook Meta/WhatsApp | Job me `processTransport` | `messages`, `workflow_jobs` |
| 2 | Hyrja e vetme | `process-agent-turn.ts:139` → `process-conversation-message.ts:8` | Ndan live/test; test → `runIsolated` | `AgentTurnParams` | `AgentTurnResult` | — |
| 3 | Koordinatori | `orchestration/conversation.ts:56-439` | Rendit të gjithë turnin | Gjendja, mesazhi | Përgjigjja, gjendja, ngjarjet | `Snapshot` (revizion) |
| 4 | Përkufizimet e proceseve | `automatic-process.ts`, `version-store.ts`, `order-definition.ts`, `visual-definition.ts` | Procesi i porosisë/rezervimit/stafit nga cilësimet; procesi vizual i pronarit | Produktet, cilësimet, grafi | `ProcessDefinition[]` | Versionet e proceseve |
| 5 | Ndërtimi i kontekstit | `business-context.ts:30,122`, `agents/business-grounding.ts`, `grounding-context.ts` | Lexon dhe rendit njohuritë, produktet, shërbimet, profilin | `focus` = mesazhi aktual + groundingHint | `sources` | `knowledge_entries`, `products`, `businesses` |
| 6 | Historiku | `conversation.ts:182-186`, `transition.ts:111-120` | Kopja e inbox-it (live) ose e snapshot-it; kufiri i kërkesës (`closed`) | `recentMessages` | `history` (16), `requestMessages` (≤6, 24 h) | Inbox (live), snapshot (test) |
| 7 | Kujtesa e klientit | `profileMemory`, `contact` te `readBusinessContext` | Kontakti i ruajtur, vetëm live me identitet | Identiteti i kanalit | `profileMemory` | `customers`, porositë |
| 8 | Prompt-et dinamike | `respond.ts:164`, `observation.ts:117`, pjesët `pjeset/*` | Ndërtimi i instruksioneve sipas turnit | Politika, trajnimi, mungesa, rifillimi, gjuha | String-u i instruksioneve | Skedarët `prompts/` |
| 9 | Kuptimi i qëllimit | `interpret.ts`, `observation-contract.ts:42-57` | Komandat mbi proceset dhe sinjalet | Konteksti i leximit (pa njohuri) | `Observation` | Modeli (i paverifikuar) |
| 10 | Njohuritë dhe grounding | `rankBusinessContext`, `retrieveBusinessSources` (`conversation.ts:316`) | Zgjedhja e njohurive (me LLM) dhe e seksioneve të dokumenteve (me historik) | Mesazhi | `knowledge.records`, `documents` | `knowledge_entries`, katalogët |
| 11 | Produktet dhe stoku | `business-grounding.ts:88-124`, `products/stock.ts:93-99` | Projeksioni i produktit për agjentin; stoku si fjali e lejuar nga pronari | Produkti, variantet, `stock_settings` | `stock: "në gjendje"` etj. | `products.stock_quantity` (i fshehur nga agjenti) |
| 12 | Aftësitë | `capabilities/enforcement.ts`, `turn-domains.ts`, `tools` | Cilat module/procese lejohen | Modulet e biznesit | `definitions`, `tools` | `business_modules` |
| 13 | Zgjedhja dhe ekzekutimi i procesit | `run-turn.ts`, `transition.ts` (1002 rreshta) | Nisja, faktet, hapat, pritjet, miratimi, efekti | Observation + gjendja | Gjendja + notices + actions | `Snapshot.instances` |
| 14 | Gjendja e bisedës | `contracts.ts` (`Snapshot`) | Proceset, ofertat, fokusi, `refusedReadings`, `handoffRequested`, `simulatedKnowledgeRequests` | — | — | `conversation_states.collected` |
| 15 | Orkestrimi | `conversation.ts` | Renditja e hapave, ri-kompozimi, afati 50 s | — | — | Kodi |
| 16 | Thirrja e veglave | `adapters` (`order.create`, `order_status`…) | Efektet reale ose të simuluara | Veprimi i miratuar | Fatura (`receipt`) | Outbox + `orders` |
| 17 | Validimi i serverit | `transition.ts` (`evidence`, `writeFacts`, `withoutServerValues`, `validateApproval`), `screenStaffStarts` | Prejardhja, skema, identitetet, autoriteti i fushave | Observation | Pranim / refuzim i plotë / lënie jashtë e një vlere | Kodi |
| 18 | Refuzimi dhe riparimi | `run-turn.ts:112-117`, `conversation.ts:372-377` | Leximi i refuzuar → `clarify` + numërues; përgjigjja e refuzuar → një ri-kompozim | Gabimet | Notice për përgjigjen | `refusedReadings` |
| 19 | Përbërja e përgjigjes | `respond.ts:112-214`, `reply-contract.ts` | `answer` + `prompts[target]` + etiketat + `unanswered` | Notices, burimet, historiku | Teksti; slot-et e çmimeve/katalogut/vlerave live mbushen nga serveri | Modeli + serveri (slot-et) |
| 20 | Kalimi te njeriu | `handoff-policy.ts`, procesi `auto_handoff` | Ankesë/serioze/not_helped → cilësimi; kërkesë për person → procesi i stafit; 3 lexime të refuzuara → kalim | `escalation`, `staffNeed`, `refusedReadings` | Notice `handoff`, proceset pezullohen | `agent_behavior.escalation` |
| 21 | Njohuria që mungon | `knowledge-gap.ts`, `respond.ts:76-82`, `knowledge-requests.ts` | Përgjigjja raporton një pyetje pa përgjigje; serveri vendos heshtje/pranim/kalim | `unanswered` | `knowledgeGap`, `suspended` | `agent_behavior.missingKnowledge` (parazgjedhje `wait`) |
| 22 | Mësimi nga pronari | `knowledge-requests.ts`, RPC `begin_knowledge_resume`, migrimet `20261201*` | Kërkesa → njoftim → përgjigje → hyrje njohurie → rifillim | Përgjigjja e pronarit | `knowledge_entries`, job-i i rifillimit | `knowledge_requests` |
| 23 | Pezullimi dhe rifillimi | `pauseForHandoff`, `suspend`/`resume`, `knowledge-resume.ts` | Pezullon proceset te kalimi; rifillon pas pronarit | — | `suspendedStatus` | Snapshot |
| 24 | Komunikimi pas veprimit | Notices `effect` + rregullat e prompt-it | Përgjigjja thotë rezultatin e faturës | `receipt` | Teksti | Prompt-i (pa kontroll serveri) |

## 5. Hierarkia e instruksioneve

Në përgjigje [V-kod: `respond.ts:164`] renditja e instruksioneve është:

1. Kontrata e platformës (`pergjigja-ndaj-klientit.md` me 12 pjesë aftësish, ~27.7 mijë shenja).
2. Politika e komunikimit e pronarit (`communicationPolicyInstructions`).
3. Trajnimi i miratuar.
4. Seksioni i njohurisë që mungon (sipas cilësimit).
5. Rifillimi, vlerat live.
6. Udhëzimet e pronarit (`<owner_instructions>`), nën kontratë.
7. Pjesë sipas turnit: përgjigja e ndarë, heshtja, gjuha, përpjekja e dytë.

Gjithçka tjetër (njohuritë, katalogu, profili, mesazhi, historiku) shkon te `input` si të dhëna. Ndarja është e
qëndrueshme dhe e mbrojtur nga injektimi [V-kod]. Megjithatë, një hyrje njohurie që përshkruan sjellje ("Kur klienti
dëshiron të porosisë, kërko vetëm…") lejohet shprehimisht të udhëheqë përgjigjen [V-kod:
`kuptimi-i-mesazhit.md:20`, "Business knowledge that describes the steps of ordering… guides the reply"]. Kështu
njohuritë bëhen burim i dytë rregullash procesi (shih 03 §4).

## 6. Si merret vendimi (kush vendos çfarë)

| Vendimi | Kush | Kontrolli |
|---|---|---|
| Çfarë kërkon klienti (procesi) | LLM #1 | Serveri: identitete, evidencë si nënvarg i mesazhit (pas palosjes së shkronjave), fusha, revizion |
| Çfarë pyet klienti (informacion) | **Askush në mënyrë eksplicite.** LLM #2 e rilexon mesazhin | Asnjë kontroll mbulimi |
| Nëse mungon njohuria | LLM #2 (`unanswered`, **një në turn**) | Serveri: citati në mesazh, id e kërkesës e ofruar |
| Çfarë i thuhet klientit | LLM #2 | Slot-et e çmimeve, katalogut dhe vlerave live i shkruan serveri. Pretendimet për efekte **nuk** kontrollohen |
| Miratimi i veprimit | LLM #1 (`approve`) + serveri | Pritje e paraqitur, e pa-skaduar, digest i fakteve, pa korrigjim në të njëjtin lexim |
| Kushti i klientit për miratimin | LLM #1 në atë turn | Nuk ruhet si gjendje |
| Kalimi te stafi | LLM #1 (sinjali) + serveri (cilësimi, citati) | `screenStaffStarts`, `decideEscalation` |
| Heshtja | LLM #2 (përgjigje bosh) + serveri (`quiet`, `stillWaiting`) | `settleKnowledgeGap` |

## 7. Gjendja e procesit kundrejt gjendjes së bisedës

- **Gjendja e procesit** është e pasur dhe deterministe: hapat, pritjet, faktet me evidencë dhe revizion, shporta,
  checkout-i, pezullimi me `suspendedStatus`, faturat e efekteve.
- **Gjendja e bisedës** është e hollë: historiku (16 mesazhe), `refusedReadings`, `handoffRequested`,
  `catalogPresentation`, dhe në test `simulatedKnowledgeRequests`. **Nuk ka asnjë regjistër të kërkesave
  informative të klientit**: pyetjet e bëra, cilat morën përgjigje, kushtet që vendosi për blerjen, premtimet e dhëna.
  I vetmi gjurmues i një pyetjeje është `knowledge_requests`, dhe vetëm kur përgjigjja vendos që njohuria mungon.

Ky është dallimi më i rëndësishëm arkitekturor që del nga auditi (shih 04 §A).

## 8. Thirrjet e modelit në një turn

| Thirrja | Kur | Prompt-i | Madhësia statike e instruksioneve |
|---|---|---|---|
| Zgjedhja e njohurive/produkteve | Kur burimet duhen renditur | `zgjedhja-e-njohurive.md`, `njohja-e-produktit.md` | i vogël |
| Leximi | Çdo turn me mesazh | `kuptimi-i-mesazhit.md` | 20 213 shenja (≈5 000 tokenë) [V-kod: manifest] |
| Lista e vendeve | Kur procesi ka fushë `place` | `placesForModel()` | 12 406 shenja (≈3 500 tokenë), çdo turn [V-kod: matur lokalisht] |
| Leximi i dytë | Produkt i ri me pyetjet e veta | i njëjti | i njëjti |
| Leximi i figurës | Vetëm me çelësin vizual | `leximi-i-figures.md` | — |
| Dokumentet | Kur ka katalog dokumentesh | ekstraktim + embedding | — |
| Përgjigjja | Çdo turn | `pergjigja-ndaj-klientit.md` + pjesët | 27 741–34 182 shenja (≈7 000–8 500 tokenë) [V-kod: manifest] |
| Ri-kompozimi | Përgjigje e refuzuar, ose kalim me pyetje procesi | i njëjti + `perpjekja-e-dyte` | +~400 shenja |

Bazë: **2 thirrje** për turn. Deri në **5–6** në rastin më të keq. Para dhe pas këtij auditi, asnjë thirrje nuk
përdor `reasoning effort` të caktuar [V-kod: `respond.ts:162-163`].

## 9. Mënyra test kundrejt live

`mode: "test"` (`isolated-run.ts`): efektet simulohen (`order.create` → `simulated`), pyetjet për pronarin ruhen te
`Snapshot.simulatedKnowledgeRequests` dhe **pronari nuk përgjigjet kurrë**. Kalimi te stafi regjistrohet si
`SIMULATED`. Leximi i porosive të klientit (`order_status`) simulohet. Kujtesa e klientit (`contact`) mungon, sepse
nuk ka identitet kanali. Pasojat për vlefshmërinë e 50 bisedave janë te 02 §6 dhe 06 §1.
