/**
 * The per-business switches a platform admin turns on at Bizneset → Lejet, each with what it does, where its results
 * show, what it costs and what it needs. Every switch is off by default and changes only through its admin-only SQL
 * function, which records the change (capability event) with the admin's id.
 */
export const featureSwitchIds = ["attention_findings", "proactive_actions", "action_continuations", "learning_reflection",
  "reference_context", "reference_vision", "message_corrections"] as const;
export type FeatureSwitch = typeof featureSwitchIds[number];
export const isFeatureSwitch = (value: unknown): value is FeatureSwitch => featureSwitchIds.includes(value as FeatureSwitch);

export type FeatureSwitchInfo = {
  group: "proactive" | "instagram";
  title: string;
  does: string;
  shows: string;
  cost: string;
  /** The scheduled job (Coolify) that does the work; null when it runs inside a request. */
  job: string | null;
  /** Another switch that must be on for this one to do anything. */
  requires: FeatureSwitch | null;
  /** When it is worth switching on. */
  when: string;
};

export const featureSwitchGroups: Record<FeatureSwitchInfo["group"], { title: string; description: string }> = {
  proactive: { title: "Agjenti proaktiv", description: "Çfarë vëren dhe propozon Agjenti vetë për pronarin. Asgjë nuk i dërgohet klientit pa miratimin e pronarit." },
  instagram: { title: "Instagram te agjenti i klientëve", description: "Si e kupton agjenti postimin, reklamën ose story-n që përmend klienti. Bisedat i tregojnë këto gjithsesi; çelësat ndryshojnë vetëm përgjigjet e agjentit." },
};

export const featureSwitches: Record<FeatureSwitch, FeatureSwitchInfo> = {
  attention_findings: {
    group: "proactive", title: "Zbulimet javore",
    does: "Një herë në javë lexon bisedat e klientëve dhe mban vetëm atë që përsëritet te disa klientë: pyetje pa përgjigje, ankesa, interes për një produkt. Çdo zbulim citon bisedat ku u pa.",
    shows: "Te Aktiviteti i pronarit.",
    cost: "Me AI, deri në $0.10 në ditë për biznes.",
    job: "attention-findings (çdo ditë 04:30 UTC; punon një herë në javë për biznes)",
    requires: null,
    when: "Kur biznesi ka shumë biseda reale. Vlerësimi sintetik nuk e kaloi pragun për bizneset pa të dhëna (zbulime të rreme \"nuk mbulohet\"), prandaj kontrollo zbulimet e para.",
  },
  proactive_actions: {
    group: "proactive", title: "Veprimet proaktive",
    does: "Kur një lexim (“Kupto rastin”) ose një zbulim rekomandon një veprim, përgatit propozimin konkret: një mesazh, një ndryshim njohurie ose porosie. Pronari e shqyrton dhe e miraton; pa miratim nuk ekzekutohet asgjë.",
    shows: "Te Aktiviteti, te rasti përkatës. Rezultati i çdo veprimi matet çdo ditë (action-outcomes).",
    cost: "Me AI, një thirrje për propozim, brenda kufirit ditor të biznesit.",
    job: "action-outcomes (çdo ditë 04:50 UTC, mat rezultatet, pa AI)",
    requires: null,
    when: "Kur “Kupto rastin” ose zbulimet janë ndezur dhe japin rekomandime; pa to nuk ka çfarë të propozojë.",
  },
  action_continuations: {
    group: "proactive", title: "Vazhdimi pas përgjigjes së pronarit",
    does: "Kur një propozim nuk mund të përgatitet sepse mungon diçka që vetëm pronari e di, i bën një pyetje. Kur pronari përgjigjet dhe e ruan si njohuri biznesi, propozimi përgatitet vetë.",
    shows: "Pyetja te Kreu / Mëso Agjentin; propozimi i rifilluar te Aktiviteti.",
    cost: "Me AI, vetëm kur rifillon një propozim.",
    job: null,
    requires: "proactive_actions",
    when: "Bashkë me Veprimet proaktive, kur pronari u përgjigjet pyetjeve të Agjentit.",
  },
  learning_reflection: {
    group: "proactive", title: "Reflektimi javor",
    does: "Një herë në javë shqyrton 90 ditët e fundit: cilat veprime funksionuan, cilat jo, njohuri të dyfishta ose nga burime që s'ekzistojnë më. Shkruan deri në 8 shënime dhe propozime; asgjë nuk aplikohet pa pronarin.",
    shows: "Te Aktiviteti, si shënime dhe propozime për pronarin.",
    cost: "Me AI, deri në $0.03 në ditë; pa thirrje kur nuk ka ndryshuar asgjë nga java e kaluar.",
    job: "learning-reflection (e hënë 05:10 UTC)",
    requires: null,
    when: "Pasi Veprimet proaktive të kenë disa rezultate të matura; me më pak se 2, çdo gjë del \"e pasigurt\".",
  },
  reference_context: {
    group: "instagram", title: "Postimi, reklama dhe story",
    does: "Agjenti e di cilin postim, reklamë ose story përmend klienti dhe produktin e lidhur me të. Një produkt që nuk përputhet me siguri mbahet derisa klienti ta konfirmojë.",
    shows: "Te përgjigjet e agjentit. Sugjerimet dhe Chat Lab e përdorin tashmë pa këtë çelës.",
    cost: "Pa thirrje shtesë me AI.",
    job: null,
    requires: null,
    when: "Kur agjenti u përgjigjet vetë klientëve (përgjigjja automatike e ndezur). Me përgjigjen automatike të fikur nuk ndryshon asgjë për klientin.",
  },
  reference_vision: {
    group: "instagram", title: "Leximi i fotos së postimit",
    does: "Kur postimi ose story nuk ka tekst që tregon produktin, e lexon foton me AI. Fotot e klientëve lexohen vetëm kur agjenti e kërkon për një rast, dhe njerëzit nuk përshkruhen kurrë.",
    shows: "Te përgjigjet e agjentit.",
    cost: "Me AI, vetëm kur nevojitet, deri në $0.20 në ditë.",
    job: null,
    requires: "reference_context",
    when: "Kur postimet dhe story-t e biznesit janë kryesisht pa tekst. Fikja e “Postimi, reklama dhe story” e fik edhe këtë.",
  },
  message_corrections: {
    group: "instagram", title: "Mesazhet e ndryshuara dhe të fshira",
    does: "Kur klienti ndryshon ose fshin një mesazh nga i cili porosia e hapur mori një të dhënë, agjenti e merr parasysh: e kupton ndryshimin ose e kërkon sërish të dhënën. Pas dërgimit te stafi, porosia nuk ndryshon vetë; stafi njoftohet.",
    shows: "Te porosia dhe te përgjigjet e agjentit. Bisedat e tregojnë ndryshimin gjithsesi.",
    cost: "Me AI, si një mesazh i zakonshëm i klientit.",
    job: null,
    requires: null,
    when: "Kur agjenti u përgjigjet vetë klientëve dhe merr porosi.",
  },
};
