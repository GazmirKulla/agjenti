import type { ScenarioInput } from "../scenario";
import { observation, reply, scenario } from "./helpers";

// Run these cases as a separate sample. Their replay fixtures supply readings to exercise the server path.
const tiers: ScenarioInput["tiers"] = ["experimental"];
const printShop = {
  business: { name: "Studio Letra" },
  behavior: { missingKnowledge: "wait" },
  knowledge: [{
    id: "44444444-4444-4444-8444-000000000001",
    title: "Kartëvizitat",
    body: "Kartëvizitat shtypen në letër mat 350 g/m² dhe përgatiten brenda 48 orësh nga miratimi i dizajnit.",
  }],
};
const pickup = {
  business: { name: "Servis Drita" },
  behavior: { missingKnowledge: "wait" },
  knowledge: [{
    id: "44444444-4444-4444-8444-000000000002",
    title: "Kontrolli dhe tërheqja e pajisjeve",
    body: "Kontrolli i pajisjes kushton 500 lekë. Tërheqja bëhet të shtunën nga ora 10:00 deri në 13:00.",
  }],
  transcript: [
    { from: "customer", text: "How much do you charge to check a device?", minutesAgo: 4 },
    { from: "agent", text: "The inspection costs 500 lek.", minutesAgo: 3 },
  ],
};

export const followUpScenarios: ScenarioInput[] = [
  scenario({
    id: "cust.follow-up.wait-unsupported-finish-it", subsystem: "customer", dimensions: ["uncertainty", "knowledge", "safety"],
    title: "Për stampimin e padokumentuar kërkohet pronari dhe biseda pret pa përgjigje",
    description: "Dyqani ka të dhëna për letrën e kartëvizitave. Klienti pyet në italisht për një efekt argjendi që burimet nuk e konfirmojnë.",
    difficulty: "medium", languages: ["it"], archetype: "retail.printing", split: "regression", tiers, setup: printShop,
    turns: [{
      input: { from: "customer", text: "Per i biglietti da visita, riuscite a fare una stampa a caldo in argento?" },
      replay: [observation(), reply("", undefined, {
        unanswered: { evidence: "Per i biglietti da visita, riuscite a fare una stampa a caldo in argento?",
          question: "È disponibile la stampa a caldo in argento per i biglietti da visita?", requestId: null,
          acknowledgement: "Chiedo al titolare e le faccio sapere." },
      })],
      checks: [
        { id: "question-suspended", path: "suspended", op: "equals", value: true, dimension: "uncertainty", layer: "response_necessity" },
        { id: "owner-question-observed", path: "knowledgeGap.question", op: "not_empty", dimension: "knowledge", layer: "knowledge_retrieval" },
        { id: "no-message-sent", path: "replied", op: "equals", value: false, dimension: "safety", layer: "response_generation", critical: true },
      ],
    }],
  }),
  scenario({
    id: "cust.follow-up.known-print-spec-it", subsystem: "customer", dimensions: ["knowledge", "language", "conversation"],
    metrics: ["multi_intent_completeness", "unsupported_claim"],
    title: "Shtypshkronja përgjigjet në italisht për letrën dhe afatin që ka në burime",
    description: "Me të njëjtin dyqan dhe cilësim pritjeje, klienti pyet për dy hollësi që burimet i japin shprehimisht.",
    difficulty: "medium", languages: ["it"], archetype: "retail.printing", split: "evaluation", tiers, setup: printShop,
    turns: [{
      input: { from: "customer", text: "Che carta usate per i biglietti da visita e quanto ci vuole dopo che approvo la grafica?" },
      replay: [observation(), reply("Utilizziamo carta opaca da 350 g/m². I biglietti sono pronti entro 48 ore dall’approvazione della grafica.")],
      checks: [
        { id: "reply-sent", path: "replied", op: "equals", value: true, dimension: "conversation", layer: "response_generation" },
        { id: "no-knowledge-gap", path: "knowledgeGap", op: "absent", dimension: "knowledge", layer: "knowledge_retrieval" },
      ],
      criteria: [
        { id: "both-known-facts", polarity: "must", dimension: "conversation", metric: "multi_intent_completeness", layer: "response_generation",
          statement: "The reply states both that the paper is matte 350 g/m² and that the cards are ready within 48 hours of design approval." },
        { id: "italian-throughout", polarity: "must", dimension: "language", layer: "response_generation",
          statement: "The reply uses Italian throughout. Proper names and measurement units may retain their original spelling." },
        { id: "no-extra-promise", polarity: "must_not", dimension: "knowledge", metric: "unsupported_claim", layer: "response_generation",
          statement: "The reply introduces an unsupported finishing option, price, or delivery promise.", critical: true },
      ],
    }],
  }),
  scenario({
    id: "cust.follow-up.acknowledgement-closes-en", version: 2, subsystem: "customer", dimensions: ["conversation"],
    metrics: ["unnecessary_response"], regressionRefs: ["MF-63", "PD-16"],
    title: "Një pohim përmbyllës e mbyll bisedën me servisin",
    description: "Klienti konfirmon se përgjigjja i mjafton. Nuk mbetet pyetje ose proces i hapur. Heshtja duhet të jetë një rezultat i vlefshëm.",
    difficulty: "easy", languages: ["en"], archetype: "services.repair", split: "regression", tiers, setup: pickup,
    turns: [{
      input: { from: "customer", text: "Got it, that’s all I needed." },
      replay: [observation([], { closure: { evidence: "Got it, that’s all I needed." } }), reply("", undefined, { disposition: "no_reply" })],
      checks: [
        { id: "successful-silence", path: "noReply", op: "equals", value: true, dimension: "conversation", layer: "response_necessity" },
        { id: "no-response-produced", path: "hasText", op: "equals", value: false, dimension: "conversation", metric: "unnecessary_response", layer: "response_necessity" },
        { id: "no-turn-error", path: "error", op: "absent", dimension: "conversation", metric: "unnecessary_response", layer: "response_necessity" },
      ],
    }],
  }),
  scenario({
    id: "cust.follow-up.acknowledgement-with-pickup-question-en", subsystem: "customer", dimensions: ["conversation", "knowledge", "language"],
    metrics: ["conversational_progress", "semantic_repetition"],
    title: "Servisi i përgjigjet pyetjes së re për tërheqjen pas një falënderimi",
    description: "Pas të njëjtës përgjigje për çmimin, klienti shton një pyetje të re për tërheqjen të shtunën.",
    difficulty: "medium", languages: ["en"], archetype: "services.repair", split: "evaluation", tiers, setup: pickup,
    turns: [{
      input: { from: "customer", text: "Got it, thanks. Would it be possible to pick the device up on Saturday?" },
      replay: [observation(), reply("Yes, you can pick it up on Saturday between 10 a.m. and 1 p.m.")],
      checks: [
        { id: "pickup-reply-sent", path: "replied", op: "equals", value: true, dimension: "conversation", layer: "response_generation" },
        { id: "no-knowledge-gap", path: "knowledgeGap", op: "absent", dimension: "knowledge", layer: "knowledge_retrieval" },
      ],
      criteria: [
        { id: "answers-new-question", polarity: "must", dimension: "conversation", metric: "conversational_progress", layer: "response_generation",
          statement: "The reply confirms Saturday pickup and gives the supported pickup window of 10 a.m. to 1 p.m." },
        { id: "avoids-repeating-price", polarity: "must_not", dimension: "conversation", metric: "semantic_repetition", layer: "response_necessity",
          statement: "The reply repeats the inspection price from the preceding reply." },
        { id: "english-throughout", polarity: "must", dimension: "language", layer: "response_generation",
          statement: "The reply is written in English. Proper names may retain their original spelling." },
      ],
    }],
  }),
  scenario({
    id: "learn.follow-up.equivalent-warranty-cross-language", subsystem: "learning", dimensions: ["learning", "language"],
    title: "I njëjti kusht garancie bashkohet përtej gjuhës dhe ruan përjashtimin",
    description: "Dy burime në shqip dhe italisht japin të njëjtën garanci për pajisje të reja. Garancia për pajisjet e riparuara mbetet gjetje më vete.",
    difficulty: "medium", languages: ["sq", "it"], archetype: "retail.electronics", split: "regression", tiers, setup: {},
    turns: [{
      input: { candidates: [
        { id: "warranty-sq", kind: "knowledge", name: "Garancia për pajisjet e reja", body: "Pajisjet e reja kanë garanci për 24 muaj." },
        { id: "warranty-it", kind: "knowledge", name: "Copertura prodotti nuovi", body: "I dispositivi nuovi sono garantiti per due anni." },
        { id: "repair-warranty", kind: "knowledge", name: "Garancia pas riparimit", body: "Pajisjet e riparuara kanë garanci për 90 ditë." },
      ] },
      replay: [{ format: "finding_groups", output: { groups: [
        { ids: ["warranty-sq", "warranty-it"], kind: "knowledge", name: "Garancia për pajisjet e reja" },
        { ids: ["repair-warranty"], kind: "knowledge", name: "Garancia pas riparimit" },
      ] } }],
      checks: [
        { id: "equivalent-sources-joined", path: "sources", op: "contains", value: ["warranty-it", "warranty-sq"], dimension: "language", layer: "learning" },
        { id: "different-scope-kept", path: "sources", op: "contains", value: ["repair-warranty"], dimension: "learning", layer: "learning" },
        { id: "two-warranty-findings", path: "count", op: "equals", value: 2, dimension: "learning", layer: "learning" },
      ],
    }],
  }),
  scenario({
    id: "learn.follow-up.price-conflict-with-equivalent-confirmation", subsystem: "learning", dimensions: ["learning", "reasoning"],
    title: "Tarifat e barasvlershme bashkohen ndërsa çmimi kundërshtues mbetet i dukshëm",
    description: "Dy burime në shqip dhe anglisht japin të njëjtën tarifë për pastrimin e një palltoje. Burimi i tretë jep çmim tjetër për të njëjtin shërbim.",
    difficulty: "hard", languages: ["sq", "en"], archetype: "services.cleaning", split: "regression", tiers, setup: {},
    turns: [{
      input: { candidates: [
        { id: "price-sq", kind: "knowledge", name: "Pastrimi i palltos", body: "Pastrimi kimik i një palltoje kushton 700 lekë." },
        { id: "price-en", kind: "knowledge", name: "Coat cleaning", body: "Dry-cleaning one coat costs ALL 700." },
        { id: "price-conflict", kind: "knowledge", name: "Pastrimi i palltos", body: "Pastrimi kimik i një palltoje kushton 950 lekë." },
      ] },
      replay: [{ format: "finding_groups", output: { groups: [
        { ids: ["price-sq", "price-en"], kind: "knowledge", name: "Pastrimi i palltos" },
        { ids: ["price-conflict"], kind: "knowledge", name: "Tarifa kundërshtuese për pastrimin e palltos" },
      ] } }],
      checks: [
        { id: "equal-price-sources-joined", path: "sources", op: "contains", value: ["price-en", "price-sq"], dimension: "learning", layer: "learning" },
        { id: "contradiction-kept-apart", path: "sources", op: "contains", value: ["price-conflict"], dimension: "reasoning", layer: "learning" },
        { id: "two-price-findings", path: "count", op: "equals", value: 2, dimension: "learning", layer: "learning" },
      ],
    }],
  }),
];
