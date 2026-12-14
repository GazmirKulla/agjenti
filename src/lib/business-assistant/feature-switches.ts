/**
 * Every per-business Agent feature a platform admin controls at Bizneset → Lejet, with what it does, where it shows,
 * what it costs and what it needs. All are off by default and change only through admin-only SQL functions, which
 * record each change (capability event) with the admin's id.
 */

/** The on/off switches saved through /features (one SQL function each). */
export const featureSwitchIds = ["attention_findings", "proactive_actions", "action_continuations", "learning_reflection",
  "reference_context", "reference_vision", "message_corrections", "product_intro", "assistant_surfaces", "assistant_analytics"] as const;
export type FeatureSwitch = typeof featureSwitchIds[number];
export const isFeatureSwitch = (value: unknown): value is FeatureSwitch => featureSwitchIds.includes(value as FeatureSwitch);

/** Every feature shown, including the three attention controls that keep their own routes. */
export type AgentFeature = FeatureSwitch | "attention_detectors" | "attention_understanding" | "attention_auto_reading";

export type FeatureGroup = "notices" | "understands" | "acts" | "replies" | "instagram" | "assistant";
export type FeatureInfo = {
  group: FeatureGroup;
  /** `kinds`: chosen per kind of case (the three detectors) instead of on/off. */
  control: "switch" | "kinds";
  title: string;
  /** One sentence for the card. */
  summary: string;
  does: string;
  shows: string;
  /** Short label for the cost chip, and whether a model is called. */
  price: string; paid: boolean;
  cost: string;
  /** Short label for the schedule chip; null when it works inside a request. */
  schedule: string | null;
  job: string | null;
  requires: AgentFeature | null;
  when: string;
};

export const featureGroups: Record<FeatureGroup, { title: string; description: string }> = {
  notices: { title: "Vëren", description: "Gjen çfarë kërkon vëmendjen e pronarit." },
  understands: { title: "Kupton", description: "Shpjegon rastin me AI, duke cituar bisedat dhe porositë." },
  acts: { title: "Propozon dhe mëson", description: "Përgatit veprime për pronarin dhe mëson nga rezultatet. Asgjë nuk ekzekutohet pa miratim." },
  assistant: { title: "Asistenti i biznesit", description: "Si i tregon Asistenti pronarit të dhënat e biznesit në panel. Nuk ndryshon asgjë për klientët." },
  replies: { title: "Përgjigjet e agjentit te klientët", description: "Si i shkruan agjenti klientit, në çdo kanal." },
  instagram: { title: "Instagram te agjenti i klientëve", description: "Bisedat i tregojnë gjithmonë postimin, reklamën dhe story-n; këta çelësa ndryshojnë vetëm përgjigjet e agjentit." },
};

export const features: Record<AgentFeature, FeatureInfo> = {
  attention_detectors: {
    group: "notices", control: "kinds", title: "Ndjekja e rasteve",
    summary: "Çdo ditë gjen klientë pa përgjigje, të interesuar pa vazhdim dhe porosi të ngecura.",
    does: "Çdo ditë kontrollon bisedat dhe porositë dhe ia tregon pronarit rastet që kërkojnë vëmendje, deri në 5 në ditë. Zgjidh cilat lloje rastesh ndiqen.",
    shows: "Te Kreu dhe Aktiviteti i pronarit.",
    price: "Pa AI", paid: false, cost: "Pa kosto: rregulla të përcaktuara, pa model.",
    schedule: "Çdo ditë 07:00", job: "business-attention",
    requires: null,
    when: "Gjithmonë kur pronari e përdor Aktivitetin. Është baza për leximin dhe veprimet.",
  },
  attention_findings: {
    group: "notices", control: "switch", title: "Zbulimet javore",
    summary: "Gjen atë që përsëritet te disa klientë: pyetje, ankesa, interes për një produkt.",
    does: "Një herë në javë lexon bisedat e klientëve dhe mban vetëm atë që përsëritet te disa klientë. Çdo zbulim citon bisedat ku u pa.",
    shows: "Te Aktiviteti i pronarit.",
    price: "≤ $0.10/ditë", paid: true, cost: "Me AI, deri në $0.10 në ditë për biznes.",
    schedule: "Një herë në javë", job: "attention-findings (çdo ditë 04:30 UTC; punon një herë në javë për biznes)",
    requires: null,
    when: "Kur biznesi ka shumë biseda reale. Vlerësimi sintetik nuk e kaloi pragun për bizneset pa të dhëna (zbulime të rreme \"nuk mbulohet\"), prandaj kontrollo zbulimet e para.",
  },
  attention_understanding: {
    group: "understands", control: "switch", title: "Kupto rastin",
    summary: "Pronari klikon një rast dhe AI shpjegon çfarë po ndodh dhe çfarë mund të bëjë.",
    does: "Te një rast i ndjekjes, pronari klikon “Kupto rastin” dhe AI shpjegon gjendjen dhe hapin e mundshëm, duke cituar bisedat dhe porositë.",
    shows: "Te Aktiviteti, brenda rastit.",
    price: "≤ $0.20/ditë", paid: true, cost: "Me AI, brenda kufirit ditor të biznesit ($0.20 si parazgjedhje).",
    schedule: null, job: null,
    requires: "attention_detectors",
    when: "Kur pronari i hap rastet dhe do të dijë çfarë të bëjë.",
  },
  attention_auto_reading: {
    group: "understands", control: "kinds", title: "Leximi automatik",
    summary: "I njëjti lexim, i bërë para se pronari ta hapë rastin.",
    does: "Lexon vetë rastet e llojeve të zgjedhura, deri në 5 në ditë, që shpjegimi të jetë gati kur pronari e hap rastin.",
    shows: "Te Aktiviteti, brenda rastit.",
    price: "≤ $0.20/ditë", paid: true, cost: "Me AI, brenda të njëjtit kufi ditor si “Kupto rastin”.",
    schedule: "Çdo orë", job: "attention-reasoning",
    requires: "attention_understanding",
    when: "Kur pronari i shikon rastet rregullisht dhe pritja për leximin e ngadalëson.",
  },
  proactive_actions: {
    group: "acts", control: "switch", title: "Veprimet proaktive",
    summary: "Nga një lexim ose zbulim përgatit propozimin konkret që pronari e miraton.",
    does: "Kur një lexim ose zbulim rekomandon një veprim, përgatit propozimin: një mesazh, një ndryshim njohurie ose porosie. Pronari e shqyrton dhe e miraton; pa miratim nuk ekzekutohet asgjë.",
    shows: "Te Aktiviteti, te rasti përkatës. Rezultati i çdo veprimi matet çdo ditë.",
    price: "Me AI", paid: true, cost: "Me AI, një thirrje për propozim, brenda kufirit ditor të biznesit.",
    schedule: "Matje çdo ditë 04:50", job: "action-outcomes (mat rezultatet, pa AI)",
    requires: null,
    when: "Kur “Kupto rastin” ose zbulimet japin rekomandime; pa to nuk ka çfarë të propozojë.",
  },
  action_continuations: {
    group: "acts", control: "switch", title: "Vazhdimi pas përgjigjes",
    summary: "Kur i mungon një njohuri, pyet pronarin dhe vazhdon pasi ai përgjigjet.",
    does: "Kur një propozim nuk mund të përgatitet sepse mungon diçka që vetëm pronari e di, i bën një pyetje. Kur pronari përgjigjet dhe e ruan si njohuri biznesi, propozimi përgatitet vetë.",
    shows: "Pyetja te Kreu dhe Mëso Agjentin; propozimi i rifilluar te Aktiviteti.",
    price: "Me AI", paid: true, cost: "Me AI, vetëm kur rifillon një propozim.",
    schedule: null, job: null,
    requires: "proactive_actions",
    when: "Kur pronari u përgjigjet pyetjeve të Agjentit.",
  },
  learning_reflection: {
    group: "acts", control: "switch", title: "Reflektimi javor",
    summary: "Shqyrton çfarë funksionoi dhe çfarë jo, dhe i propozon pronarit përmirësime.",
    does: "Një herë në javë shqyrton 90 ditët e fundit: cilat veprime funksionuan, cilat jo, njohuri të dyfishta ose nga burime që s'ekzistojnë më. Shkruan deri në 8 shënime dhe propozime; asgjë nuk aplikohet pa pronarin.",
    shows: "Te Aktiviteti, si shënime dhe propozime.",
    price: "≤ $0.03/ditë", paid: true, cost: "Me AI, deri në $0.03 në ditë; pa thirrje kur nuk ka ndryshuar asgjë nga java e kaluar.",
    schedule: "E hënë 05:10", job: "learning-reflection",
    requires: null,
    when: "Pasi veprimet proaktive të kenë disa rezultate të matura; me më pak se 2, çdo gjë del \"e pasigurt\".",
  },
  product_intro: {
    group: "replies", control: "switch", title: "Prezantimi i parë i produktit",
    summary: "Herën e parë që biseda vjen te një produkt, agjenti jep çmimin, 2–4 veçori kryesore, dërgesën dhe një pyetje ndihmuese.",
    does: "I ndezur (ndihmues): herën e parë për çdo produkt, agjenti shkruan një prezantim të shkurtër: çmimin, 2–4 veçori që i duhen blerësit, dërgesën dhe një pyetje që e ndihmon të zgjedhë. Pastaj përgjigjet shkurt vetëm për çfarë pyetet. I fikur (i shkurtër): vetëm për çfarë pyeti klienti.",
    shows: "Te përgjigjet e agjentit, sugjerimet dhe testet.",
    price: "Pa AI shtesë", paid: false, cost: "Pa thirrje shtesë me AI.",
    schedule: null, job: null,
    requires: null,
    when: "Kur klientët pyesin një nga një për çmimin, veçoritë dhe dërgesën. Krahaso bisedat para dhe pas ndezjes.",
  },
  reference_context: {
    group: "instagram", control: "switch", title: "Postimi, reklama dhe story",
    summary: "Agjenti e di cilin postim, reklamë ose story përmend klienti dhe produktin e tij.",
    does: "Agjenti e di cilin postim, reklamë ose story përmend klienti dhe produktin e lidhur me të. Kur postimi tregon qartë një produkt, agjenti përgjigjet menjëherë për të; konfirmimi kërkohet vetëm para porosisë.",
    shows: "Te përgjigjet e agjentit. Sugjerimet dhe Chat Lab e përdorin tashmë pa këtë çelës.",
    price: "Pa AI shtesë", paid: false, cost: "Pa thirrje shtesë me AI.",
    schedule: null, job: null,
    requires: null,
    when: "Kur agjenti u përgjigjet vetë klientëve. Me përgjigjen automatike të fikur nuk ndryshon asgjë për klientin.",
  },
  reference_vision: {
    group: "instagram", control: "switch", title: "Leximi i fotos",
    summary: "I lexon gjithmonë fotot e klientit dhe postimet pa tekst, para se të përgjigjet.",
    does: "E lexon me AI çdo foto që dërgon klienti dhe çdo postim ose story pa tekst, para se agjenti të përgjigjet. Njerëzit nuk përshkruhen kurrë dhe leximi i fotos së klientit nuk ruhet. Çfarë nuk lexohet i kalon stafit.",
    shows: "Te përgjigjet e agjentit.",
    price: "≤ $0.20/ditë", paid: true, cost: "Me AI për çdo foto ose postim pa tekst, deri në $0.20 në ditë.",
    schedule: null, job: null,
    requires: "reference_context",
    when: "Kur klientët dërgojnë foto, ose postimet dhe story-t e biznesit janë pa tekst. Fikja e “Postimi, reklama dhe story” e fik edhe këtë.",
  },
  message_corrections: {
    group: "instagram", control: "switch", title: "Mesazhet e ndryshuara",
    summary: "Kur klienti ndryshon ose fshin një mesazh, porosia e hapur e merr parasysh.",
    does: "Kur klienti ndryshon ose fshin një mesazh nga i cili porosia e hapur mori një të dhënë, agjenti e kupton ndryshimin ose e kërkon sërish të dhënën. Pas dërgimit te stafi, porosia nuk ndryshon vetë; stafi njoftohet.",
    shows: "Te porosia dhe te përgjigjet e agjentit. Bisedat e tregojnë ndryshimin gjithsesi.",
    price: "Me AI", paid: true, cost: "Me AI, si një mesazh i zakonshëm i klientit.",
    schedule: null, job: null,
    requires: null,
    when: "Kur agjenti u përgjigjet vetë klientëve dhe merr porosi.",
  },
  assistant_surfaces: {
    group: "assistant", control: "switch", title: "Raporti i përbërë",
    summary: "Grafiku i porosive te Asistenti tregon edhe totalet me ndryshimin nga periudha e mëparshme.",
    does: "Kur pronari kërkon grafikun e porosive, Asistenti tregon porositë, mesazhet hyrëse dhe klientët e rinj të periudhës, secilin me ndryshimin nga periudha e mëparshme, pastaj grafikun. Të gjitha vlerat vijnë nga i njëjti raport; faqosjen e zgjedh serveri.",
    shows: "Te Asistenti, në përgjigjen e grafikut të porosive. Me çelësin të fikur mbetet vetëm grafiku.",
    price: "Pa AI shtesë", paid: false, cost: "Pa thirrje shtesë me AI; lexon të njëjtin raport.",
    schedule: null, job: null,
    requires: null,
    when: "Kur pronari i kërkon raportet te Asistenti dhe do ta shohë periudhën krahasuar me atë të mëparshme.",
  },
  assistant_analytics: {
    group: "assistant", control: "switch", title: "Analitika e Asistentit",
    summary: "Asistenti përgjigjet për numrat e biznesit në çdo periudhë: porosi, vlera sipas monedhës, produkte, klientë, mesazhe, krahasime.",
    does: "Kur pronari pyet sa, sa vlerë, cilat produkte ose klientë, ose si krahasohet një periudhë me një tjetër, Asistenti zgjedh një metrikë nga katalogu dhe serveri e llogarit saktë nga të gjitha të dhënat, në zonën kohore të biznesit. Vlera e porosive nuk paraqitet si pagesë e arkëtuar; monedhat nuk mblidhen bashkë.",
    shows: "Te Asistenti, në përgjigje me burimin e llogaritjes. Me çelësin të fikur Asistenti nuk ka këtë burim.",
    price: "Pa AI shtesë", paid: false, cost: "Pa thirrje shtesë me AI; një lexim në bazën e të dhënave për çdo pyetje.",
    schedule: null, job: null,
    requires: null,
    when: "Kur pronari do t’i pyesë Asistentit për numrat e biznesit sipas periudhës dhe për krahasime.",
  },
};
export const featureIds = Object.keys(features) as AgentFeature[];
