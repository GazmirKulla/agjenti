/**
 * Raporti "Arkitektura": auditimi i pavarur i kodit (arkitektura, varësitë, Agjenti, testet, siguria).
 * Shfaqet te Platform Admin → Shëndeti i Agjentit → Arkitektura. Raporti i plotë teknik me numrat dhe
 * diagramet është te `docs/audits/architecture-audit.md` dhe `docs/audits/architecture/`.
 *
 * Kur një pikë e planit përfundon, ndrysho këtu `status` në të njëjtin ndryshim ("po" e kryer, "pjes" në punë,
 * "jo" e pa nisur). Notat ndryshojnë vetëm pas një auditimi të ri: përditëso edhe `architectureAuditDate`
 * dhe `architectureAuditCommit`. Tekstet me `backticks` shfaqen si kod.
 */
export type AuditStatus = "po" | "pjes" | "jo";
export type AuditPriority = "P0" | "P1" | "P2" | "P3";
export type AuditConfidence = "e lartë" | "mesatare" | "e ulët";

export const architectureAuditDate = "2026-12-03";
export const architectureAuditCommit = "78e7c89c";

/** Nota për një fushë: pesha është sa vlen në notën e përgjithshme. */
export type AuditScore = {
  area: string;
  weight: number;
  score: number;
  confidence: AuditConfidence;
  /** Një fjali e thjeshtë: çfarë do të thotë kjo nota. */
  summary: string;
  good: string[];
  bad: string[];
  /** Çfarë duhet për 9/10. */
  toNine: string;
};

export const auditScores: AuditScore[] = [
  {
    area: "Dizajni i arkitekturës", weight: 0.12, score: 6, confidence: "e lartë",
    summary: "Shtresat janë të qarta dhe bërthama e Agjentit është e mirë, por pjesët e tjera nuk janë module të pavarura.",
    good: ["Logjika (`src/lib`) nuk varet kurrë nga faqet ose komponentët", "Modeli vetëm lexon mesazhin; vendimin e merr kodi", "Prova në Chat Lab dhe biseda reale kalojnë nga e njëjta rrugë"],
    bad: ["Koordinatori i bisedës mban brenda porositë, rezervimet dhe provizionimin", "Katër regjistra që mbivendosen për veprimet dhe aftësitë"],
    toNine: "Kufij modulesh të kontrolluar nga build-i, një regjistër i vetëm aftësish dhe domenet si shtojca të koordinatorit.",
  },
  {
    area: "Modulariteti", weight: 0.10, score: 4.5, confidence: "e lartë",
    summary: "Dosjet duken si module, por 42 nga 58 varen nga njëra-tjetra në rreth.",
    good: ["16 module bazë (p.sh. `crypto`, `http`, `billing`) janë të pastra", "`orchestration` dhe `workflows` kanë kohezion të mirë brenda"],
    bad: ["42 nga 58 modulet e `src/lib` formojnë një grup të vetëm të ndërvarur", "58 çifte modulesh importojnë njëri-tjetrin në të dy drejtimet", "Nuk ka hyrje publike për modulet: 84% e skedarëve importohen nga jashtë"],
    toNine: "Asnjë rreth mes domeneve dhe rregulla që ndalojnë importet në brendësi të një moduli tjetër.",
  },
  {
    area: "Ndarja e përgjegjësive", weight: 0.08, score: 6, confidence: "mesatare",
    summary: "Ndarja UI–logjikë mbahet; disa faqe dhe route-a kanë logjikë dhe lexojnë databazën vetë.",
    good: ["Përgjigjja e modelit ndahet nga vendimi", "Asnjë import nga logjika drejt UI-së"],
    bad: ["28 faqe dhe 14 komponentë përdorin vetë klientin service të databazës", "Route-i i Asistentit ka logjikë të rëndë (`handlePOST`)", "`tenant/access.ts` merret edhe me matjen e AI-së dhe logot"],
    toNine: "Faqet dhe route-at thërrasin vetëm shërbime nga `src/lib`.",
  },
  {
    area: "Menaxhimi i varësive", weight: 0.08, score: 7, confidence: "e lartë",
    summary: "Pak librari, asnjë rreth mes skedarëve, dhe një kontroll i varësive që ndalon build-in.",
    good: ["Vetëm 14 librari në prodhim", "0 rrethe importesh në runtime, 0 importe të pazgjidhura", "dependency-cruiser është pjesë e `yarn build`"],
    bad: ["Rregullat nuk mbulojnë kufijtë mes moduleve"],
    toNine: "Rregulla për kufijtë e moduleve dhe përditësime të rregullta të librarive.",
  },
  {
    area: "Izolimi i moduleve", weight: 0.10, score: 4, confidence: "e lartë",
    summary: "Një ndryshim i vogël mund të prekë gati dy të tretat e kodit, sepse modulet bazë importojnë kodin e domeneve.",
    good: ["Modulet bazë janë të vogla dhe të qëndrueshme"],
    bad: ["`supabase`, `ai`, `tenant`, `tracking` dhe `runtime` importojnë kodin e domeneve", "15 skedarë të palidhur arrihen secili nga rreth 650 nga 1,036 skedarët"],
    toNine: "Modulet bazë pa asnjë import drejt domeneve; ndikimi i një domeni nën një të katërtën e kodit.",
  },
  {
    area: "Mirëmbajtja e kodit", weight: 0.10, score: 5.5, confidence: "mesatare",
    summary: "Komentet janë shumë të mira, por disa funksione qendrore janë shumë të gjata dhe rreshtat shumë të dendur.",
    good: ["Komentet shpjegojnë pse, jo vetëm çfarë", "Skedarët janë përgjithësisht të vegjël"],
    bad: ["128 funksione me kompleksitet ≥ 30; `processConversation` ka 265", "26 skedarë pa përdorim ose të përdorur vetëm nga testet", "Rreshta mbi 200 karaktere janë të shpeshtë"],
    toNine: "Funksionet qendrore nën kompleksitetin ~30, gjatësi rreshti e kontrolluar dhe heqja e kodit të vdekur.",
  },
  {
    area: "Tipet dhe validimi", weight: 0.07, score: 7, confidence: "mesatare",
    summary: "TypeScript strikt pa gabime; përgjigjet e modelit validohen me Zod.",
    good: ["`tsc` kalon pa gabime; vetëm 3 `any`", "Çdo kontratë e modelit është në Zod"],
    bad: ["48 `as unknown as`", "Trupat e kërkesave HTTP validohen me dorë", "Fushat e provave dhe të prodhimit ndajnë të njëjtin tip"],
    toNine: "Skema për çdo kërkesë HTTP dhe tipe të ndara për provat dhe prodhimin.",
  },
  {
    area: "Testet dhe besueshmëria", weight: 0.10, score: 6, confidence: "mesatare",
    summary: "Shumë teste dhe prova live, por suita del me gabim dhe nuk e ndalon publikimin.",
    good: ["3,213 teste kalojnë", "Prova e2e për izolimin mes bizneseve dhe transportin", "Fiksturat semantike ndalojnë heuristikat e fshehura"],
    bad: ["Vitest del me gabim (22 rejection-e të patrajtuara nga 3 teste të Asistentit)", "`yarn build` ekzekuton vetëm 2 skedarë testesh", "Nuk ka CI dhe mbulimi nuk matet"],
    toNine: "Suitë e gjelbër që ndalon çdo publikim, mbulim i matur për rrugët kritike dhe e2e në CI.",
  },
  {
    area: "Bërthama e Agjentit", weight: 0.10, score: 6.5, confidence: "mesatare",
    summary: "Mbrojtjet janë shumë të mira; pjesa që i bashkon është një funksion i vetëm i madh.",
    good: ["Modeli jep vetëm vëzhgime të validuara me citim nga mesazhi", "Lease-t, checkpoint-et dhe rikuperimi i efekteve", "Efekti i pasigurt nuk përsëritet kurrë"],
    bad: ["`processConversation`: 435 rreshta dhe 38 parametra opsionalë", "35 skedarë thërrasin OpenAI vetë", "Disa agjentë mbledhin kontekstin secili në mënyrën e vet"],
    toNine: "Domenet si shtojca, një port i vetëm për modelin dhe mbledhje e përbashkët e kontekstit.",
  },
  {
    area: "Siguria", weight: 0.05, score: 6, confidence: "e ulët",
    summary: "Webhook-et dhe sekretet trajtohen mirë; izolimi mes bizneseve varet nga çdo query.",
    good: ["Nënshkrimet e Meta-s verifikohen; pagesa e POK rilexohet nga POK", "Token-at ruhen të enkriptuar", "RLS është aktive në çdo tabelë në prodhim"],
    bad: ["253 skedarë përdorin klientin service (anashkalon RLS)", "Prodhimi kishte devijuar nga migrimet: `anon` dhe çdo përdorues i regjistruar mund të thërrisnin 201 funksione `security definer` (u mbyll më 3 dhjetor, P0-2)", "Autorizimi i route-ave bëhet me rreth 8 mekanizma të ndryshëm", "Log-u i mesazheve hyrëse ruan 80 karakteret e para"],
    toNine: "Lexime të kufizuara sipas biznesit në një shtresë, një kontroll i rregullt që prodhimi ndjek të drejtat e migrimeve dhe një test për autorizimin e çdo route-i.",
  },
  {
    area: "Shkallëzimi dhe zgjerimi", weight: 0.05, score: 5, confidence: "mesatare",
    summary: "Radhët në SQL shkallëzohen; shtimi i një domeni të ri prek shumë vende.",
    good: ["Radhët `claim_*` me `skip locked` punojnë me shumë procese"],
    bad: ["Një domen i ri prek koordinatorin dhe deri në katër regjistra", "Kthesa sinkrone deri në 38 sekonda brenda procesit web"],
    toNine: "Domene si shtojca dhe një proces i veçantë për kthesat.",
  },
  {
    area: "Vëzhgueshmëria", weight: 0.05, score: 6, confidence: "mesatare",
    summary: "Shëndeti dhe kostoja e AI-së maten; nuk ka gjurmë të një mesazhi nga fillimi në fund.",
    good: ["Ngjarjet e aftësive dhe punëve kërkohen nga një test", "Kostoja e AI-së matet sipas biznesit"],
    bad: ["Nuk ka ID korrelimi nga webhook-u te dërgimi", "118 thirrje `console` pa strukturë", "Nuk u gjet sistem alarmesh"],
    toNine: "Log-e të strukturuara me ID korrelimi dhe alarme për vonesat e radhës dhe dështimet.",
  },
];

/**
 * Nota vetëm nga grafiku i varësive, për ta krahasuar me notën e përgjithshme. Ndryshe nga notat e fushave, rimatet
 * me të njëjtat skripte pa një auditim të plotë: përditëso edhe datën dhe commit-in e matjes.
 */
export const structuralMeasuredDate = "2026-12-03";
export const structuralMeasuredCommit = "27211fc8";
export const structuralScore: { aspect: string; score: number; evidence: string }[] = [
  { aspect: "Pa rrethe mes skedarëve", score: 10, evidence: "0 rrethe në runtime, 0 importe të pazgjidhura" },
  { aspect: "Drejtimi i shtresave", score: 8, evidence: "Logjika → UI: 0 importe; komponentët → faqet: 3" },
  { aspect: "Pa rrethe mes moduleve", score: 3, evidence: "29 nga 59 module në një grup të vetëm (ishin 42); 44 çifte me importe në të dy drejtimet (ishin 58)" },
  { aspect: "Pastërtia e moduleve bazë", score: 10, evidence: "0 importe nga modulet bazë drejt domeneve (ishin 8 grupe); `tracking` lexon regjistrin e aftësive" },
  { aspect: "Rrezja e ndikimit", score: 3, evidence: "Thellësia maksimale 36 (ishte 34); 15 skedarë arrihen secili nga ~660 nga 1,050 skedarë, pa ndryshim" },
];

export const auditStrengths: string[] = [
  "Modeli vetëm vëzhgon: çdo fakt duhet të ketë citim nga mesazhi i klientit dhe validohet me Zod; vendimin e merr kodi.",
  "Veprimet reale janë të sigurta ndaj përsëritjeve: lease në SQL, checkpoint me version, rikuperim dhe asnjë përsëritje e efektit të pasigurt.",
  "Provat dhe bisedat reale kalojnë nga e njëjta rrugë; klienti i databazës refuzon shkrimet në provë.",
];

export const auditWeaknesses: string[] = [
  "Modulet nuk janë të pavarura: 42 nga 58 varen nga njëri-tjetri, sepse edhe modulet bazë importojnë kodin e domeneve.",
  "Koordinatori i bisedës është një funksion i vetëm i madh që njeh çdo domen dhe merr 38 parametra.",
  "Izolimi mes bizneseve varet nga çdo query në 253 skedarë, dhe të drejtat në prodhim kishin devijuar nga migrimet (funksionet u mbyllën më 3 dhjetor).",
];

export type AuditAction = {
  id: string;
  priority: AuditPriority;
  title: string;
  problem: string;
  solution: string;
  effort: string;
  when: string;
  status: AuditStatus;
};

export const auditActions: AuditAction[] = [
  { id: "P0-1", priority: "P0", title: "Testet si portë e publikimit", status: "po", effort: "1–2 ditë", when: "Tani",
    problem: "Suita del me gabim dhe `yarn build` ekzekuton vetëm 2 skedarë testesh; nuk ka CI.",
    solution: "U rregulluan 3 mock-et e Supabase dhe `yarn build` ekzekuton tani gjithë `yarn test`; Coolify e ekzekuton para çdo publikimi. `next build` kontrollon tipet. Një CI më vete nuk u shtua." },
  { id: "P0-2", priority: "P0", title: "Funksionet e databazës vetëm për serverin", status: "po", effort: "½ ditë", when: "Kryer më 3 dhjetor",
    problem: "Në prodhim `anon` dhe `authenticated` kishin `EXECUTE` mbi 201 funksione `security definer` që anashkalojnë RLS dhe u besojnë parametrave `p_user`/`p_business`; migrimet i mbyllnin, por prodhimi kishte devijuar. (Auditimi fillimisht shënoi gabimisht RLS-në te tabelat `marketing_*`: ato ishin të sigurta.)",
    solution: "Migrimi `20261203120000_function_execute_server_only.sql`: `EXECUTE` vetëm për `service_role`, 4 ndihmësit e politikave RLS për `authenticated`, të drejtat e paracaktuara për funksionet e reja, dhe vetëkontroll. Aplikuar në prodhim pas një prove me `ROLLBACK`; paneli, Inbox, Asistenti dhe Shëndeti u provuan live." },
  { id: "P0-3", priority: "P0", title: "Kontroll i rregullt i të drejtave në prodhim", status: "po", effort: "1 ditë", when: "Tani",
    problem: "Devijimi i të drejtave në prodhim nuk u vu re nga asgjë; një rikthim ose migrim i databazës mund ta përsërisë.",
    solution: "Puna ditore `cron/capability-health` lexon `privilege_drift()` dhe regjistron te Shëndeti (Të drejtat e databazës) çdo funksion të hapur për `anon`/`authenticated` jashtë listës së lejuar, çdo tabelë pa RLS, çdo rregull për `anon` dhe të drejtat e paracaktuara për funksionet e reja." },
  { id: "P1-1", priority: "P1", title: "Kufijtë e moduleve", status: "pjes", effort: "3–5 ditë", when: "Tani (rregullat)",
    problem: "Modulet bazë importojnë kodin e domeneve dhe mbyllin rrethin e 42 moduleve.",
    solution: "Rregulla `base-not-to-domain` dhe kontrolli i çifteve të moduleve (`yarn deps:check`) ndalojnë çdo import të ri nga modulet bazë drejt domeneve dhe çdo çift të ri modulesh që importojnë njëri-tjetrin. U hoqën importet e `ai`, `runtime` dhe `tenant` drejt domeneve: rrethi ra nga 42 në 31 module (importet në kohë ekzekutimi). Me regjistrin e aftësive (P1-5) `tracking` nuk importon më domene: rregulla nuk ka më asnjë shkelje të njohur. Mbetet rrethi i 29 moduleve dhe 44 çiftet." },
  { id: "P1-2", priority: "P1", title: "Ndarja e koordinatorit", status: "po", effort: "5–8 ditë", when: "Para procesit të ri",
    problem: "`processConversation` ka 435 rreshta, kompleksitet 265 dhe njeh porositë, rezervimet dhe provizionimin.",
    solution: "Ndërfaqja `TurnDomain` dhe gjashtë domene (porosia, rezervimi, ndryshimi i rezervimit, shërbimi, statusi i porosisë, provizionimi) te `domain-list.ts`; mungesa e njohurisë te `knowledge-gap.ts` dhe rezultati te `turn-result.ts`. Koordinatori nuk importon më asgjë nga porositë apo rezervimet: 266 rreshta dhe kompleksitet 133. Sjellja u ruajt, me teste karakterizimi para zhvendosjes." },
  { id: "P1-3", priority: "P1", title: "Një port për modelin", status: "pjes", effort: "4–6 ditë", when: "Gradualisht",
    problem: "35 skedarë thërrasin OpenAI vetë; vetëm matja e kostos është e përbashkët.",
    solution: "`lib/ai/model.ts` (`structured`, `text`) bën skemën, kohën pa përsëritje, statusin, validimin dhe matjen; rregulli `model-through-port` ndalon thirrje të reja direkte. Kaluan 9 thirrje; mbeten 27 skedarë, kalojnë kur preken, përfshirë `interpret.ts` dhe `respond.ts`." },
  { id: "P1-4", priority: "P1", title: "Mbrojtja e izolimit mes bizneseve", status: "pjes", effort: "3–4 ditë", when: "Tani",
    problem: "253 skedarë përdorin klientin service dhe secili duhet të filtrojë vetë sipas biznesit.",
    solution: "`src/app/route-access.test.ts` thotë kush mund të thërrasë secilin nga 90 route-t dhe lexon kodin që kontrolli të arrihet; rregulli `service-client-in-lib` lejon klientin service vetëm në `src/lib`. Komponentët nuk e përdorin më; mbeten 54 skedarë faqesh dhe route-sh, kalojnë kur preken." },
  { id: "P1-5", priority: "P1", title: "Një regjistër aftësish", status: "pjes", effort: "3–5 ditë", when: "Bashkë me P1-2",
    problem: "Katër regjistra mbivendosen; `product.create` është në dy prej tyre me fusha të ndryshme.",
    solution: "`lib/registry/business-capabilities.ts` deklaron një herë çdo aftësi të biznesit (titulli, moduli, leja, operacioni i Asistentit) dhe s'importon asgjë. `actionCatalog`, `operationCatalog`, veprimet e Asistentit dhe ndjekja e tyre nxirren prej tij; një test krahason me katalogët e para zhvendosjes. Mbeten `capabilityRegistry` i agjentit të klientit dhe politikat e mjeteve te orkestrimi." },
  { id: "P2-1", priority: "P2", title: "Parametrat e kthesës", status: "po", effort: "2 ditë", when: "Bashkë me P1-2",
    problem: "`AgentTurnParams` ka 38 fusha opsionale; fushat e provave përzihen me ato të prodhimit.",
    solution: "`AgentTurnParams` ndahet sipas `mode`: kthesa live (`production`) mban vetëm transportin, identitetin e klientit dhe rifillimin pas përgjigjes së pronarit; kthesa e izoluar (`test`) mban vetëm parapamjet. Tipi refuzon fushat e llojit tjetër, me test. U hoqën 15 fusha që s'i lexonte askush; kontrolli i marrjes së bisedës nga pronari bëhet në SQL (`ownership_lost`), i verifikuar në prodhim." },
  { id: "P2-2", priority: "P2", title: "Funksionet e rënda", status: "po", effort: "1–2 ditë secili", when: "Kryer më 3 dhjetor",
    problem: "`handleInboundMessage`, `planRequest`, `prepareOperation`, `prepareConfiguration` kanë kompleksitet 124–183.",
    solution: "Ndarje në hapa me emër kur ndryshohen; pa rishkrim më vete. `handleInboundMessage` u nda në hapa me emër (llogaria marrëse, biseda, ruajtja e mesazheve, gjendja, konteksti, zëri, pas kthesës): kompleksiteti ra nga 161 në 35 dhe asnjë hap s'kalon 22, pa ndryshuar sjelljen, me 18 teste karakterizimi të shkruara para ndarjes. `prepareConfiguration` u nda në një hap për çdo lloj pjese (13, nga një tabelë): kompleksiteti ra nga 188 në 10 dhe asnjë hap s'kalon 24; një snapshot me 76 skenarë (çdo lloj dhe çdo refuzim) u shkrua para ndarjes dhe mbeti i njëjtë. `prepareOperation` u nda në leximin e asaj që prek çdo veprim (nga një tabelë lexuesish), parapamjen, cilësimet, rishikimin e konfigurimit dhe rikthimin e versionit: kompleksiteti ra nga 156 në 12, asnjë hap s'kalon 15, me snapshot 83 skenarësh të shkruar para ndarjes. `planRequest` u nda në leximin e kontekstit (zgjedhjet, udhëzuesit, aftësitë, të dhënat, produktet, procesi) dhe në një hap për çdo lloj përgjigjeje të modelit (konfigurimi, automatizimi, importi, procesi, kërkimi, ndryshimi); riprovat dhe korrigjimet mbahen në një objekt të vetëm: kompleksiteti ra nga 161 në 9 dhe asnjë hap s'kalon 25, me snapshot 32 skenarësh që regjistron çfarë i dërgohet modelit në çdo përpjekje. Thirrja e modelit në `planRequest` mbetet jashtë portës së modeleve (P1-3)." },
  { id: "P2-3", priority: "P2", title: "Kodi pa përdorim", status: "po", effort: "1 ditë", when: "Tani",
    problem: "15 skedarë pa asnjë import dhe 11 të përdorur vetëm nga testet; `env.ts` nuk përdoret.",
    solution: "U fshinë 24 skedarë kodi që aplikacioni nuk i ekzekutonte: 15 pa asnjë import (përfshirë `env.ts`), 7 që i përdornin vetëm testet, dhe 2 që mbetën pa import pas tyre (formulari i vjetër i kartës POK, shkrimi i udhëzimeve me AI), bashkë me stilin dhe promptin e tyre. Testet që provonin kod real përmes mbështjellësve të vdekur tani e thërrasin drejtpërdrejt. Rregulla `reachable-from-app` rrëzon build-in kur një skedar prodhimi nuk arrihet nga asnjë faqe, route, layout ose middleware, edhe kur e arrijnë vetëm testet." },
  { id: "P2-4", priority: "P2", title: "Gabimet e databazës sipas kodit", status: "po", effort: "1 ditë", when: "Kryer më 3 dhjetor",
    problem: "Gabimet njihen nga teksti (`duplicate key`, `migo_*`).",
    solution: "`src/lib/supabase/errors.ts` lexon kodin: `isUniqueViolation` sipas SQLSTATE `23505` dhe `raisedCode` vetëm kur mesazhi është saktësisht kodi që ngre SQL-i ynë. 13 skedarë krahasojnë tani kodin e saktë në vend të tekstit; konfigurimi i Agjentit e gjen mesazhin me një kërkim të drejtpërdrejtë. Kodet u verifikuan në prodhim për çdo RPC: sjellja mbetet e njëjtë për çdo gabim real, ndërsa një kod më i gjatë ose një tekst që e përmend nuk ngatërrohet më. Çdo vend ka test, përveç stokut të produktit dhe leximit të importit të bisedave, që i mbulon testi i ndihmësit." },
  { id: "P2-5", priority: "P2", title: "Teksti i klientit në log-e", status: "po", effort: "½ ore", when: "Kryer më 3 dhjetor",
    problem: "`handle-inbound.ts` regjistronte 80 karakteret e para të mesazhit.",
    solution: "Log-u hyrës regjistron vetëm ID-të e mesazhit dhe të pjesëmarrësit dhe gjatësinë e tekstit. Testi kontrollon mesazhet me dhe pa tekst." },
  { id: "P2-6", priority: "P2", title: "Mbulimi i testeve", status: "po", effort: "½ ditë", when: "Kryer më 3 dhjetor",
    problem: "Mbulimi i testeve nuk matej.",
    solution: "`yarn test:coverage` mat mbulimin me V8 për `orchestration`, `conversations`, `tenant` dhe `runtime`. Më 3 dhjetor testet mbuluan 85,65% të rreshtave dhe 74,51% të degëzimeve." },
  { id: "P2-7", priority: "P2", title: "Gabimet e ngarkimit sipas tekstit", status: "po", effort: "½ ditë", when: "Kryer më 3 dhjetor",
    problem: "Dy route-et e ngarkimit (Asistenti, Provo Agjentin) vendosin cilin gabim t'i tregojnë pronarit sipas fillimit të tekstit të shfaqur (`Skedari`, `Dokumenti`, …).",
    solution: "Mesazhet e shkruara për pronarin hidhen si `UploadError` (15 vende te ngarkimi dhe CSV-ja, me të njëjtin tekst). Route-et tregojnë vetëm `UploadError`, dhe te linku i Provo Agjentin edhe `AssistantError`; çdo gabim tjetër merr tekstin e përgjithshëm. Kështu refuzimet e linkut («Ky link nuk përmban faqe tekst…»), që më parë fshiheshin, tani shfaqen, ndërsa «Mungon TOKEN_ENCRYPTION_KEY.» nuk arrin më te shfletuesi. Testet e route-eve e provojnë me të njëjtin tekst në një gabim të zakonshëm." },
  { id: "P2-8", priority: "P2", title: "Logjika në route dhe faqe", status: "pjes", effort: "vazhdon", when: "Kur preken",
    problem: "`handlePOST` i Asistentit (`api/business-assistant/route.ts`) ka kompleksitet 80; 59 faqe dhe route përdorin vetë klientin service.",
    solution: "Route-i i Asistentit mban vetëm punën HTTP (origjina, hyrja, biznesi, leximi i trupit, statusi i gabimit); puna kaloi te `src/lib/business-assistant/request.ts` në hapa me emër (konfirmimi, përgjigjja e onboarding-ut, zgjedhja e rezervimit, përmbledhja, biseda me planin e mëparshëm, plani pa bisedë). Kompleksiteti i `handlePOST` ra nga 80 në 8 (nga 120 në 9 me funksionet e brendshme) dhe asnjë hap s'kalon 13, me 21 teste karakterizimi të shkruara para zhvendosjes. Pesë faqet e Cilësimeve (Krijimi i bizneseve, Paketa, Biznesi, Modulet, Preferencat) lexojnë përmes loader-ave në `src/lib`, secili me filtrin e biznesit dhe të përdoruesit, me 9 teste që kontrollojnë pyetjet: shkeljet e `service-client-in-lib` ranë nga 59 në 54. Mbeten 54 skedarë, kalojnë kur preken." },
  { id: "P3-1", priority: "P3", title: "Gjurma e një mesazhi", status: "jo", effort: "2–3 ditë", when: "Më vonë",
    problem: "Nuk ka ID që lidh webhook-un, radhën, kthesën dhe dërgimin.",
    solution: "ID korrelimi në tabelat ekzistuese të ndjekjes, para OpenTelemetry." },
];

/** Pjesë që auditimi i gjykoi të mira: nuk refaktorohen. */
export const auditKeep: string[] = [
  "Makina e gjendjes së procesit: `transition.ts`, `contracts.ts`, `run-turn.ts`, `execute.ts`",
  "Proxy-i i izolimit të provave te `runtime/isolated-client.ts` (vetëm vendi i tij në grafik ndryshon)",
  "Radhët `claim_*`, lease-t dhe rregullat në SQL",
  "Fiksturat semantike të testeve dhe testet e mbulimit të aftësive",
  "Validuesit me shumë degë (`normalizeVisualDraft`, `validateDefinition`)",
  "Supabase si zgjedhje dhe madhësia e skedarëve në përgjithësi",
];

/** Numrat kryesorë të matur më 3 dhjetor 2026. */
export const auditFigures: [string, string][] = [
  ["Skedarë prodhimi", "1,036 (~86 mijë rreshta TS)"],
  ["Skedarë testesh", "477"],
  ["Teste", "3,213 kalojnë, 55 të anashkaluara, suita del me gabim"],
  ["TypeScript / ESLint", "0 gabime / 0 gabime, 12 paralajmërime"],
  ["Rrethe importesh mes skedarëve", "0 në runtime"],
  ["Module në një grup të ndërvarur", "42 nga 58"],
  ["Skedarë me klientin service", "253"],
  ["Skedarë që thërrasin OpenAI", "35"],
  ["Route API", "84"],
];

export function weightedScore(scores: AuditScore[] = auditScores): number {
  const weight = scores.reduce((sum, s) => sum + s.weight, 0);
  return Math.round(scores.reduce((sum, s) => sum + s.score * s.weight, 0) / weight * 100) / 100;
}

export function averageScore(items: { score: number }[]): number {
  return Math.round(items.reduce((sum, i) => sum + i.score, 0) / items.length * 10) / 10;
}

export function actionCounts(actions: AuditAction[] = auditActions): Record<AuditStatus, number> {
  return { po: actions.filter(a => a.status === "po").length, pjes: actions.filter(a => a.status === "pjes").length, jo: actions.filter(a => a.status === "jo").length };
}
