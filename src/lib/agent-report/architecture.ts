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
export const architectureAuditCommit = "6016d885";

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
    area: "Dizajni i arkitekturës", weight: 0.12, score: 6.5, confidence: "e lartë",
    summary: "Shtresa bazë mbrohet nga build-i dhe domenet e bisedës janë shtojca; domenet e tjera ende nuk janë module të pavarura.",
    good: ["Logjika (`src/lib`) nuk varet kurrë nga faqet ose komponentët", "Modeli vetëm lexon mesazhin; vendimin e merr kodi", "Porosia, rezervimi dhe provizionimi janë `TurnDomain` te `domain-list.ts`", "Një regjistër i vetëm për aftësitë e biznesit"],
    bad: ["30 module domenesh varen ende nga njëri-tjetri në rreth", "Dy burime aftësish: regjistri i biznesit dhe `capabilityRegistry` i agjentit të klientit", "Porta e modelit përdoret vetëm pjesërisht"],
    toNine: "Kufij domenesh me hyrje publike, një burim i vetëm aftësish dhe çdo thirrje e modelit përmes portës.",
  },
  {
    area: "Modulariteti", weight: 0.10, score: 5, confidence: "e lartë",
    summary: "Modulet bazë dolën nga rrethi; 30 nga 58 module ende varen nga njëri-tjetri.",
    good: ["`supabase`, `ai`, `tenant`, `tracking` dhe `runtime` nuk importojnë domene në runtime", "Rrethi ra nga 42 në 30 module; një çift i ri modulesh rrëzon build-in", "`orchestration` dhe `workflows` kanë kohezion të mirë"],
    bad: ["30 nga 58 modulet e `src/lib` formojnë ende një grup të ndërvarur (43 me importet e tipeve)", "52 çifte modulesh importojnë njëri-tjetrin në të dy drejtimet (ishin 58)", "Nuk ka hyrje publike: te gjysma e moduleve 91% e skedarëve importohen nga jashtë"],
    toNine: "Asnjë rreth mes domeneve dhe rregulla që ndalojnë importet në brendësi të një moduli tjetër.",
  },
  {
    area: "Ndarja e përgjegjësive", weight: 0.08, score: 6.5, confidence: "mesatare",
    summary: "Komponentët nuk lexojnë më databazën dhe route-i i Asistentit është i hollë; disa faqe e lexojnë ende vetë.",
    good: ["Asnjë komponent nuk përdor klientin service", "Route-i i Asistentit bën vetëm punën HTTP", "Parametrat e kthesës live dhe të provës janë tipe të ndara"],
    bad: ["54 skedarë faqesh dhe route-sh përdorin vetë klientin service", "`business-discovery/route.ts` ka ende logjikë"],
    toNine: "Faqet dhe route-at thërrasin vetëm shërbime nga `src/lib`.",
  },
  {
    area: "Menaxhimi i varësive", weight: 0.08, score: 8, confidence: "e lartë",
    summary: "Nëntë rregulla varësish ndalojnë build-in dhe lista e shkeljeve të njohura vetëm zvogëlohet.",
    good: ["Rregullat `base-not-to-domain`, `model-through-port`, `service-client-in-lib`, `reachable-from-app` dhe kontrolli i çifteve", "0 skedarë prodhimi pa përdorim", "0 rrethe importesh në runtime, 0 importe të pazgjidhura"],
    bad: ["`@nebula-ltd/pok-payments-js` deklarohet por nuk importohet", "Versionet e `next`, `openai` dhe `supabase-js` me `^`"],
    toNine: "Listat e shkeljeve të njohura bosh, rregull kundër importeve në brendësi të moduleve dhe përditësime të rregullta.",
  },
  {
    area: "Izolimi i moduleve", weight: 0.10, score: 5, confidence: "e lartë",
    summary: "Në runtime një ndryshim në një domen prek 15–28% të kodit; me tipet, 15 skedarë arrihen ende nga ~65% e tij.",
    good: ["Modulet bazë nuk importojnë domene në runtime", "`products/pricing.ts` arrihet në runtime nga 156 skedarë (ishin 285)"],
    bad: ["Një rreth tipesh me 22 skedarë lidh `ai`, `runtime`, `supabase` me `capabilities`, `orchestration` dhe `products`", "15 skedarë arrihen secili nga ~670 nga 1,043 skedarë kur numërohen edhe tipet", "11 module me kohezion të ulët dhe pothuajse të gjithë skedarët e hapur"],
    toNine: "Thyerja e rrethit të tipeve dhe ndikimi i një domeni nën një të katërtën e kodit edhe me tipet.",
  },
  {
    area: "Mirëmbajtja e kodit", weight: 0.10, score: 6.5, confidence: "mesatare",
    summary: "Katër funksionet më të rënda u ndanë në hapa me teste karakterizimi; koordinatori mbetet i madh.",
    good: ["Komentet shpjegojnë pse, jo vetëm çfarë", "`prepareConfiguration`, `prepareOperation`, `planRequest`, `handleInboundMessage` ranë në kompleksitet 9–35", "Kodi pa përdorim u fshi dhe nuk lejohet më"],
    bad: ["126 funksione me kompleksitet ≥ 30; `processConversation` ka 133", "Rreshta mbi 200 karaktere janë ende të shpeshtë (251 në dy dosje)"],
    toNine: "Funksionet qendrore nën kompleksitetin ~30 dhe gjatësi rreshti e kontrolluar.",
  },
  {
    area: "Tipet dhe validimi", weight: 0.07, score: 7.5, confidence: "mesatare",
    summary: "TypeScript strikt pa gabime; kthesat live dhe të provës kanë tipe që përjashtojnë njëri-tjetrin.",
    good: ["`tsc` kalon pa gabime; vetëm 3 `any`", "Çdo kontratë e modelit është në Zod", "Një test tipesh provon që kthesa live nuk pranon fushat e provës"],
    bad: ["50 `as unknown as`", "Trupat e kërkesave HTTP validohen me dorë; 112 `JSON.parse`"],
    toNine: "Skema për çdo kërkesë HTTP.",
  },
  {
    area: "Testet dhe besueshmëria", weight: 0.10, score: 7, confidence: "mesatare",
    summary: "Suita është e gjelbër dhe ndalon publikimin; mbulimi matet dhe është i mirë në logjikë, i dobët në skaje.",
    good: ["3,584 teste kalojnë dhe `yarn build` i ekzekuton të gjitha", "Mbulimi: 77% e rreshtave në `src/lib`, 86,5% në katër modulet qendrore", "Teste karakterizimi para çdo ndarjeje; testi i aksesit për çdo route"],
    bad: ["Nuk ka CI para bashkimit në `main`", "Route-et 48% dhe `calendar` 49% e rreshtave", "Provat e2e nuk ekzekutohen automatikisht"],
    toNine: "CI në çdo push me e2e, prag mbulimi për modulet kritike dhe teste për çdo route që shkruan.",
  },
  {
    area: "Bërthama e Agjentit", weight: 0.10, score: 7.5, confidence: "mesatare",
    summary: "Mbrojtjet janë shumë të mira dhe domenet e bisedës janë shtojca; thirrjet e vetë Agjentit te modeli s'kalojnë ende nga porta.",
    good: ["Modeli jep vetëm vëzhgime të validuara me citim nga mesazhi", "Lease-t, checkpoint-et dhe rikuperimi i efekteve", "Një kërkesë e re e klientit shtohet si `TurnDomain`; veçoria e fundit (disa foto për produkt) nuk e preku koordinatorin"],
    bad: ["`interpret.ts` dhe `respond.ts` thërrasin OpenAI vetë", "Grounding-u, katalogu, fushatat dhe prospektet mblidhen ende brenda koordinatorit", "Disa agjentë mbledhin kontekstin secili në mënyrën e vet"],
    toNine: "Çdo thirrje e modelit përmes portës, burimet e kontekstit si pjesë të domeneve dhe mbledhje e përbashkët e kontekstit.",
  },
  {
    area: "Siguria", weight: 0.05, score: 7, confidence: "mesatare",
    summary: "Të drejtat e databazës janë mbyllur dhe kontrollohen çdo ditë; izolimi mes bizneseve varet ende nga çdo query.",
    good: ["0 funksione të aplikacionit të hapura për `anon`; RLS aktive në 115 nga 115 tabela (verifikuar në prodhim)", "Kontroll ditor i devijimit të të drejtave te Shëndeti", "Testi i aksesit kontrollon çdo route; log-u hyrës nuk ruan më tekstin"],
    bad: ["247 skedarë përdorin klientin service (anashkalon RLS)", "Nuk ka ende një shtresë leximi të kufizuar sipas biznesit (`forBusiness`)"],
    toNine: "Lexime të kufizuara sipas biznesit në një shtresë, 0 shkelje të `service-client-in-lib` dhe log-e pa të dhëna personale.",
  },
  {
    area: "Shkallëzimi dhe zgjerimi", weight: 0.05, score: 5.5, confidence: "mesatare",
    summary: "Një kërkesë e re e klientit shtohet si shtojcë; kthesat ende ekzekutohen brenda procesit web.",
    good: ["Radhët `claim_*` me `skip locked` punojnë me shumë procese", "Domenet e bisedës shtohen te `domain-list.ts`"],
    bad: ["Kthesa sinkrone deri në 38 sekonda brenda procesit web", "Një operacion i ri i Asistentit ka ende kodin te shpërndarësi qendror"],
    toNine: "Një proces i veçantë për kthesat dhe operacionet e regjistruara pranë aftësisë së tyre.",
  },
  {
    area: "Vëzhgueshmëria", weight: 0.05, score: 6, confidence: "mesatare",
    summary: "Shëndeti, të drejtat e databazës dhe kostoja e AI-së maten; nuk ka gjurmë të një mesazhi nga fillimi në fund.",
    good: ["Ngjarjet e aftësive dhe punëve kërkohen nga një test", "Kostoja e AI-së matet sipas biznesit", "Devijimi i të drejtave regjistrohet çdo ditë"],
    bad: ["Nuk ka ID korrelimi nga webhook-u te dërgimi", "116 thirrje `console` pa strukturë", "Nuk u gjet sistem alarmesh"],
    toNine: "Log-e të strukturuara me ID korrelimi dhe alarme për vonesat e radhës dhe dështimet.",
  },
];

/**
 * Nota vetëm nga grafiku i varësive, për ta krahasuar me notën e përgjithshme. Ndryshe nga notat e fushave, rimatet
 * me të njëjtat skripte pa një auditim të plotë: përditëso edhe datën dhe commit-in e matjes.
 */
export const structuralMeasuredDate = "2026-12-03";
export const structuralMeasuredCommit = "6016d885";
export const structuralScore: { aspect: string; score: number; evidence: string }[] = [
  { aspect: "Pa rrethe mes skedarëve", score: 10, evidence: "0 rrethe në runtime, 0 importe të pazgjidhura" },
  { aspect: "Drejtimi i shtresave", score: 8, evidence: "Logjika → UI: 0 importe; komponentët → faqet: 3" },
  { aspect: "Pa rrethe mes moduleve", score: 3, evidence: "30 nga 58 module në një grup të vetëm në runtime (ishin 42; 43 me importet e tipeve); 52 çifte me importe në të dy drejtimet (ishin 58), një çift i ri rrëzon build-in" },
  { aspect: "Pastërtia e moduleve bazë", score: 9, evidence: "0 importe në runtime nga modulet bazë drejt domeneve (ishin 8 grupe); mbeten 2 importe vetëm tipesh: `runtime` → `workflows`, `tracking` → `orchestration`" },
  { aspect: "Rrezja e ndikimit", score: 4, evidence: "Thellësia maksimale 28 (ishte 34); në runtime një kontratë domeni arrihet nga 15–28% e kodit, me tipet 15 skedarë arrihen ende nga ~670 nga 1,043" },
];

export const auditStrengths: string[] = [
  "Modeli vetëm vëzhgon: çdo fakt duhet të ketë citim nga mesazhi i klientit dhe validohet me Zod; vendimin e merr kodi.",
  "Veprimet reale janë të sigurta ndaj përsëritjeve: lease në SQL, checkpoint me version, rikuperim dhe asnjë përsëritje e efektit të pasigurt.",
  "Rregullat e arkitekturës ndalojnë build-in dhe listat e shkeljeve vetëm zvogëlohen; bashkë me kontrollet e aftësive, të aksesit dhe të të drejtave, përmirësimet nuk kthehen pas.",
];

export const auditWeaknesses: string[] = [
  "Izolimi mes bizneseve varet nga çdo query në 247 skedarë me klientin service; nuk ka ende një shtresë leximi sipas biznesit.",
  "Domenet nuk janë të pavarura: 30 nga 58 module varen nga njëri-tjetri dhe një rreth tipesh me 22 skedarë bën që një ndryshim qendror të shihet nga ~65% e kodit.",
  "Porta e modelit është e pjesshme: 26 skedarë, përfshirë thirrjet e vetë Agjentit (`interpret.ts`, `respond.ts`), thërrasin OpenAI vetë; nuk ka ID korrelimi.",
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
    solution: "`lib/ai/model.ts` (`structured`, `text`) bën skemën, kohën pa përsëritje, statusin, validimin dhe matjen; rregulli `model-through-port` ndalon thirrje të reja direkte. Kaluan 9 thirrje; mbeten 26 skedarë, kalojnë kur preken. Auditimi i dytë rekomandon të parat `interpret.ts` dhe `respond.ts`, thirrjet e vetë Agjentit." },
  { id: "P1-4", priority: "P1", title: "Mbrojtja e izolimit mes bizneseve", status: "pjes", effort: "3–4 ditë", when: "Tani",
    problem: "253 skedarë përdorin klientin service dhe secili duhet të filtrojë vetë sipas biznesit.",
    solution: "`src/app/route-access.test.ts` thotë kush mund të thërrasë secilin nga 90 route-t dhe lexon kodin që kontrolli të arrihet; rregulli `service-client-in-lib` lejon klientin service vetëm në `src/lib`. Komponentët nuk e përdorin më; mbeten 54 skedarë faqesh dhe route-sh, kalojnë kur preken." },
  { id: "P1-5", priority: "P1", title: "Një regjistër aftësish", status: "pjes", effort: "3–5 ditë", when: "Bashkë me P1-2",
    problem: "Katër regjistra mbivendosen; `product.create` është në dy prej tyre me fusha të ndryshme.",
    solution: "`lib/registry/business-capabilities.ts` deklaron një herë çdo aftësi të biznesit (titulli, moduli, leja, operacioni i Asistentit) dhe s'importon asgjë. `actionCatalog`, `operationCatalog`, veprimet e Asistentit dhe ndjekja e tyre nxirren prej tij; një test krahason me katalogët e para zhvendosjes. Mbeten `capabilityRegistry` i agjentit të klientit dhe politikat e mjeteve te orkestrimi." },
  { id: "P1-6", priority: "P1", title: "Kontroll para bashkimit (CI)", status: "jo", effort: "1–2 ditë", when: "Tani",
    problem: "Nuk ka CI: e vetmja portë është build-i i publikimit, kështu që një suitë e kuqe ndalon publikimin, jo push-in në `main`. Provat e2e ekzekutohen vetëm me dorë. (Auditimi i dytë)",
    solution: "Një workflow CI që ekzekuton `yarn build` (testet, `deps:check`, `tsc`) në çdo push dhe pull request, dhe provat e2e me Supabase lokal çdo natë." },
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
  { id: "P2-9", priority: "P2", title: "Rrethi i tipeve", status: "jo", effort: "1–2 ditë", when: "Tani",
    problem: "22 skedarë (`ai`, `runtime`, `supabase/service.ts`, `capabilities`, `orchestration/contracts.ts`, `products`) formojnë një rreth importesh tipesh; dy importe vetëm tipesh nga modulet bazë drejt domeneve e mbajnë rrezen e ndikimit te ~65%. (Auditimi i dytë)",
    solution: "Tipet e përbashkëta në skedarë tipesh pa varësi te modulet bazë; pastaj `base-not-to-domain` të ndalojë edhe importet e tipeve." },
  { id: "P2-10", priority: "P2", title: "Testet ku ndodhin efektet", status: "jo", effort: "2–3 ditë", when: "Kur preken",
    problem: "Mbulimi: `calendar` 48,6% e rreshtave, `orders` 64,2%, route-et 48% (48 nga 85 skedarë pa asnjë rresht të ekzekutuar). (Auditimi i dytë)",
    solution: "Teste për çdo route që shkruan dhe për efektet e rezervimeve dhe porosive, me prag mbulimi për këto module; jo ndjekje e mbulimit të UI-së." },
  { id: "P2-11", priority: "P2", title: "Funksionet e rënda që mbeten", status: "jo", effort: "1–2 ditë secili", when: "Kur preken",
    problem: "`processConversation` 133, `loadConversationContext` 80, `runTestTurn` 79, `processDiscoveryStep` 78, `prepareWorkflow` 76, `retrieveBusinessSources` 75, `executePreparedOperation` 68. (Auditimi i dytë)",
    solution: "E njëjta metodë si P2-2: teste karakterizimi, pastaj hapa me emër; te koordinatori, burimet e kontekstit si pjesë të domeneve." },
  { id: "P2-12", priority: "P2", title: "Libraria pa përdorim", status: "jo", effort: "½ ore", when: "Tani",
    problem: "`@nebula-ltd/pok-payments-js` deklarohet te `package.json` por asnjë skedar nuk e importon. (Auditimi i dytë)",
    solution: "Hiqet nga `package.json`." },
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

/** Numrat kryesorë të matur në auditimin e dytë, 3 dhjetor 2026. */
export const auditFigures: [string, string][] = [
  ["Skedarë prodhimi", "1,043 (~103 mijë rreshta me CSS)"],
  ["Skedarë testesh", "490"],
  ["Teste", "3,584 kalojnë, 55 të anashkaluara, suita e gjelbër"],
  ["Mbulimi i testeve", "77% e rreshtave në `src/lib`, 86,5% në modulet qendrore"],
  ["TypeScript / ESLint", "0 gabime / 0 gabime, 11 paralajmërime"],
  ["Rrethe importesh mes skedarëve", "0 në runtime"],
  ["Module në një grup të ndërvarur", "30 nga 58 (ishin 42)"],
  ["Skedarë me klientin service", "247 (0 komponentë)"],
  ["Skedarë që thërrasin OpenAI vetë", "26 (ishin 35)"],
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
