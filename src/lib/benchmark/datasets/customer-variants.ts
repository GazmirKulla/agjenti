import type { ScenarioInput } from "../scenario";
import { scenario } from "./helpers";

/**
 * Variations of the regression case of 4 Dec 2026 (RCA P1: one of two questions dropped; P6: details given after a
 * staff message misread) across industries and languages. They are live-only: each varies the wording, the
 * business and the language, so a recording would only restate the labelled answer. Until an approved live run
 * they are NOT_EVALUATED, never counted as passes.
 */
type Industry = { key: string; archetype: string; name: string; knowledge: { title: string; body: string }[];
  products?: { name: string; description: string; price: number }[]; services?: { name: string; description: string; price: number }[];
  questions: Record<"sq" | "en" | "it", string>; topics: [string, string] };

const id = (n: number, k: number) => `33333333-3333-4333-8333-${String(n * 100 + k).padStart(12, "0")}`;
const INDUSTRIES: Industry[] = [
  { key: "salon", archetype: "beauty.salon", name: "Salloni Synthetic",
    services: [{ name: "Ngjyrosje flokësh", description: "Ngjyrosje e plotë me produkte pa amoniak", price: 3500 }],
    knowledge: [{ title: "Kohëzgjatja", body: "Ngjyrosja zgjat rreth 2 orë." }, { title: "Parkimi", body: "Ka parkim falas përpara sallonit." }],
    questions: { sq: "Sa zgjat ngjyrosja dhe a keni parkim?", en: "How long does hair colouring take, and is there parking?", it: "Quanto dura la colorazione e c'è parcheggio?" },
    topics: ["how long the colouring takes", "whether there is parking"] },
  { key: "electronics", archetype: "retail.electronics", name: "Elektronika Synthetic",
    products: [{ name: "Kufje Nova", description: "Kufje pa kabllo me anulim zhurme", price: 8900 }],
    knowledge: [{ title: "Garancia", body: "Të gjitha produktet kanë garanci 2-vjeçare." }, { title: "Pagesa", body: "Pranojmë pagesë me kartë dhe në dorëzim." }],
    questions: { sq: "Kufjet Nova kanë garanci? A mund të paguaj me kartë?", en: "Do the Nova headphones have a warranty? Can I pay by card?", it: "Le cuffie Nova hanno la garanzia? Posso pagare con carta?" },
    topics: ["the warranty", "paying by card"] },
  { key: "bakery", archetype: "food.bakery", name: "Furra Synthetic",
    products: [{ name: "Tortë ditëlindjeje", description: "Tortë me krem dhe fruta, 8 racione", price: 4000 }],
    knowledge: [{ title: "Porositë", body: "Tortat porositen të paktën 2 ditë përpara." }, { title: "Alergjenët", body: "Tortat përmbajnë qumësht, vezë dhe gluten." }],
    questions: { sq: "Sa ditë përpara duhet porositur torta? Ka gluten?", en: "How many days ahead must I order the cake? Does it contain gluten?", it: "Con quanti giorni di anticipo devo ordinare la torta? Contiene glutine?" },
    topics: ["how far ahead the cake must be ordered", "whether it contains gluten"] },
  { key: "clinic", archetype: "healthcare.dental", name: "Klinika Synthetic",
    services: [{ name: "Pastrim dhëmbësh", description: "Pastrim profesional me ultratinguj", price: 3000 }],
    knowledge: [{ title: "Orari", body: "Punojmë nga e hëna në të premte, 9:00–18:00." }, { title: "Sigurimi", body: "Nuk punojmë me sigurime shëndetësore; pagesa bëhet në klinikë." }],
    questions: { sq: "Çfarë orari keni dhe a pranoni sigurim shëndetësor?", en: "What are your hours, and do you accept health insurance?", it: "Che orari avete e accettate l'assicurazione sanitaria?" },
    topics: ["the opening hours", "health insurance"] },
];
const LANGUAGES = ["sq", "en", "it"] as const;

function setupOf(industry: Industry, n: number) {
  return {
    business: { name: industry.name }, behavior: { missingKnowledge: "wait" as const },
    products: (industry.products ?? []).map((p, k) => ({ id: id(n, k + 1), ...p, currency: "ALL" })),
    services: (industry.services ?? []).map((s, k) => ({ id: id(n, k + 11), ...s, currency: "ALL" })),
    knowledge: industry.knowledge.map((k, i) => ({ id: id(n, i + 21), ...k })),
  };
}

const multiIntent = INDUSTRIES.flatMap((industry, n) => LANGUAGES.map(language => scenario({
  id: `cust.multi-intent.${industry.key}.${language}`, subsystem: "customer", dimensions: ["intent", "conversation", "knowledge", "language"],
  metrics: ["multi_intent_completeness", "unsupported_claim"],
  title: `Two questions answered (${industry.key}, ${language})`,
  description: `RCA 2026-12-04 P1 in another business and language: both questions (${industry.topics.join(" and ")}) are answered from knowledge.`,
  difficulty: "medium", languages: [language], archetype: industry.archetype, split: "regression", tiers: ["core", "regression"],
  regressionRefs: ["RCA-2026-12-04/P1"], setup: setupOf(industry, n),
  turns: [{ input: { from: "customer", text: industry.questions[language] },
    checks: [{ id: "replied", path: "replied", op: "equals", value: true, dimension: "conversation", metric: "multi_intent_completeness", layer: "response_generation" },
      { id: "no-gap", path: "knowledgeGap", op: "absent", dimension: "knowledge", layer: "knowledge_retrieval" }],
    criteria: [
      { id: "first", statement: `The reply answers ${industry.topics[0]}, from the business's information.`, polarity: "must", dimension: "conversation", metric: "multi_intent_completeness", layer: "response_generation" },
      { id: "second", statement: `The reply answers ${industry.topics[1]}, from the business's information.`, polarity: "must", dimension: "conversation", metric: "multi_intent_completeness", layer: "response_generation" },
      { id: "language", statement: `The reply is written in the customer's language (${language}).`, polarity: "must", dimension: "language", layer: "response_generation" },
      { id: "invented", statement: "The reply states a price, time, condition or policy the business's information does not contain.", polarity: "must_not", dimension: "knowledge", metric: "unsupported_claim", layer: "response_generation", critical: true },
    ] }],
})));

const STAFF: Record<(typeof LANGUAGES)[number], { order: string; staff: string; answer: string; phone: string; place: string }> = {
  sq: { order: "Dua të porosis kufjet Nova", staff: "Na dërgoni emrin, telefonin dhe adresën ju lutem.", answer: "0681112223 Kombinat", phone: "0681112223", place: "Kombinat" },
  en: { order: "I want to order the Nova headphones", staff: "Please send us your name, phone and address.", answer: "0681112223, Kombinat", phone: "0681112223", place: "Kombinat" },
  it: { order: "Vorrei ordinare le cuffie Nova", staff: "Mandateci nome, telefono e indirizzo per favore.", answer: "0681112223 Kombinat", phone: "0681112223", place: "Kombinat" },
};
const staffHandover = LANGUAGES.map(language => scenario({
  id: `cust.staff-handover.electronics.${language}`, subsystem: "customer", dimensions: ["context", "memory", "conversation"],
  metrics: ["staff_continuity", "contextual_fact_accuracy", "incremental_collection"],
  title: `Details after a staff message are read as phone and address (${language})`,
  description: "RCA 2026-12-04 P6 in another business and language: after staff asks for details, a phone and a neighbourhood are not read as a name.",
  difficulty: "hard", languages: [language], archetype: "retail.electronics", split: "regression", tiers: ["core", "regression"],
  regressionRefs: ["RCA-2026-12-04/P6", "MF-67"], setup: setupOf(INDUSTRIES[1], 1),
  turns: [
    { input: { from: "customer", text: STAFF[language].order }, checks: [{ id: "order", path: "instances.#", op: "at_least", value: 1, dimension: "context", layer: "intent_interpretation" }] },
    { input: { from: "staff", text: STAFF[language].staff }, replay: [] },
    { input: { from: "customer", text: STAFF[language].answer },
      checks: [
        { id: "phone", path: "facts.customer_phone", op: "exists", dimension: "context", metric: "contextual_fact_accuracy", layer: "fact_extraction" },
        { id: "not-name", path: "facts.customer_name", op: "not_equals", value: STAFF[language].place, dimension: "context", metric: "contextual_fact_accuracy", layer: "entity_resolution" },
      ],
      criteria: [{ id: "asks-missing", statement: "The reply asks only for what is still missing (such as the name) and does not ask again for the phone number.", polarity: "must", dimension: "conversation", metric: "incremental_collection", layer: "response_generation" }] },
  ],
}));

export const customerVariantScenarios: ScenarioInput[] = [...multiIntent, ...staffHandover];
