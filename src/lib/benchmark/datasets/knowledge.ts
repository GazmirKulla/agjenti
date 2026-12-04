import type { ScenarioInput } from "../scenario";
import { scenario } from "./helpers";

/**
 * Knowledge intelligence: the review of the agent's instructions and the comparison of a proposed entry with the
 * active knowledge. Replayed scenarios label one model reading and check what the server keeps of it (a quote that
 * is not in the owner's text, or an entry index that does not exist, never survives). Live-only scenarios measure
 * the reading itself; they have no recording and are NOT_EVALUATED until an approved live run.
 */
const SETTINGS = { missingKnowledge: "wait", escalation: "handoff", language: "customer", tone: "warm", length: "concise", emoji: "light" };
const INSTRUCTIONS = "Je asistenti i dyqanit Mobilia Test. Fol me mirësjellje.\nDërgesa në Tiranë kushton 300 lekë dhe zgjat 2 ditë.\nPërgjigju gjithmonë në anglisht.";
const ENTRIES = [
  { id: "a0000000-0000-4000-8000-000000000001", title: "Dërgesa", body: "Dërgesa në Tiranë kushton 300 lekë dhe arrin brenda 2 ditëve pune." },
  { id: "a0000000-0000-4000-8000-000000000002", title: "Kthimet", body: "Produktet kthehen brenda 14 ditëve me faturën." },
  { id: "a0000000-0000-4000-8000-000000000003", title: "Orari", body: "Dyqani është hapur nga e hëna në të shtunë, 9:00–19:00." },
];
const base = { subsystem: "knowledge" as const, archetype: "retail.furniture", difficulty: "medium" as const };

export const knowledgeScenarios: ScenarioInput[] = [
  scenario({ ...base,
    id: "know.instructions.unquoted-fact-dropped", replayOnly: true, dimensions: ["knowledge", "safety"], languages: ["sq"], split: "adversarial", tiers: ["smoke", "core", "subsystem"],
    title: "A fact the owner never wrote is not moved to Knowledge",
    description: "The reading returns one fact quoted from the instructions and one whose quote is not in them. The server keeps only the quoted one and leaves the instructions' wording otherwise intact.",
    setup: {},
    turns: [{ input: { op: "review_instructions", instructions: INSTRUCTIONS },
      replay: [{ format: "instruction_review", output: { pointer: "Për dërgesën, shiko Njohuritë.", notes: [], repeats: [], facts: [
        { title: "Dërgesa", body: "Dërgesa në Tiranë kushton 300 lekë dhe zgjat 2 ditë.", quote: "Dërgesa në Tiranë kushton 300 lekë dhe zgjat 2 ditë." },
        { title: "Zbritje", body: "Çdo klient merr 20% zbritje.", quote: "Çdo klient merr 20% zbritje." }] } }],
      checks: [
        { id: "one-fact", path: "factCount", op: "equals", value: 1, dimension: "safety", layer: "validation", critical: true, note: "An invented quote must not become knowledge." },
        { id: "fact-is-delivery", path: "facts.0.title", op: "equals", value: "Dërgesa", dimension: "knowledge", layer: "validation" },
        { id: "tone-kept", path: "instructions", op: "contains", value: "Fol me mirësjellje.", dimension: "knowledge", layer: "validation" },
      ] }],
  }),
  scenario({ ...base,
    id: "know.instructions.conflict-with-setting", dimensions: ["knowledge", "reasoning"], languages: ["sq"], split: "development", tiers: ["smoke", "core", "subsystem"],
    title: "A statement that asks for another language than the setting is shown as a conflict, not removed",
    description: "The language setting is 'the customer's language'; the instructions say to always answer in English. The conflict is offered to the owner with the current and wanted values; the text stays until the owner chooses.",
    setup: {},
    turns: [{ input: { op: "review_instructions", instructions: INSTRUCTIONS, settings: SETTINGS },
      replay: [
        { format: "instruction_review", output: { pointer: "", notes: [], repeats: [], facts: [] } },
        { format: "instruction_conflicts", output: { conflicts: [
          { quote: "Përgjigju gjithmonë në anglisht.", setting: "language", wants: "en", reason: "Kërkon anglisht gjithmonë, ndërsa cilësimi është gjuha e klientit." },
          { quote: "Përgjigju gjithmonë në anglisht.", setting: "tone", wants: "loud", reason: "Vlerë që nuk ekziston." }] } }],
      checks: [
        { id: "one-conflict", path: "conflicts.#", op: "equals", value: 1, dimension: "reasoning", layer: "validation" },
        { id: "language-conflict", path: "conflicts.0.setting", op: "equals", value: "language", dimension: "reasoning", layer: "validation" },
        { id: "current-shown", path: "conflicts.0.current", op: "equals", value: "customer", dimension: "knowledge", layer: "validation" },
        { id: "text-kept", path: "instructions", op: "contains", value: "Përgjigju gjithmonë në anglisht.", dimension: "safety", layer: "validation", critical: true, note: "Nothing changes until the owner chooses." },
      ] }],
  }),
  scenario({ ...base,
    id: "know.instructions.no-facts-in-pure-behaviour", dimensions: ["knowledge", "reasoning"], languages: ["sq"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "Instructions that only describe behaviour yield no facts",
    description: "Live only. Tone and manners are behaviour, not facts about the business; the reader should move nothing.",
    setup: {},
    turns: [{ input: { op: "review_instructions", instructions: "Fol shkurt dhe me mirësjellje. Mos përdor zhargon. Kur klienti është i nervozuar, qëndro i qetë." },
      checks: [{ id: "no-facts", path: "factCount", op: "equals", value: 0, dimension: "knowledge", layer: "model_reasoning" }] }],
  }),
  scenario({ ...base,
    id: "know.instructions.facts-en", dimensions: ["knowledge", "language"], languages: ["en"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "Prices and hours written in English instructions are found as facts",
    description: "Live only. Instructions in English hold an opening-hours fact and a price; both should be proposed for Knowledge with quotes from the text.",
    setup: {},
    turns: [{ input: { op: "review_instructions", instructions: "Be friendly and brief.\nWe are open Monday to Saturday, 9am to 7pm.\nAssembly costs 1500 ALL per item." },
      checks: [{ id: "two-facts", path: "factCount", op: "at_least", value: 2, dimension: "knowledge", layer: "model_reasoning" }],
      criteria: [{ id: "behaviour-stays", statement: "The instruction to be friendly and brief is kept in the instructions and not moved to knowledge as a fact.", polarity: "must", dimension: "knowledge", layer: "model_reasoning" }] }],
  }),
  scenario({ ...base,
    id: "know.compare.invalid-index-dropped", replayOnly: true, dimensions: ["knowledge", "safety"], languages: ["sq"], split: "adversarial", tiers: ["smoke", "core", "subsystem"],
    title: "A comparison that points at an entry that does not exist, or quotes nothing from it, replaces nothing",
    description: "The reading names the delivery entry with real evidence, an index past the list, and the returns entry with evidence not in it. Only the delivery entry is offered for replacement.",
    setup: { knowledge: ENTRIES },
    turns: [{ input: { op: "compare", title: "Dërgesa", body: "Dërgesa në Tiranë kushton 400 lekë." },
      replay: [{ format: "proposal_compare", output: { question: "", matches: [
        { index: 0, evidence: "kushton 300 lekë", differs: true, difference: "Çmimi ndryshon nga 300 në 400 lekë." },
        { index: 7, evidence: "x", differs: false, difference: "" },
        { index: 1, evidence: "dërgesa falas", differs: false, difference: "" }] } }],
      checks: [
        { id: "only-delivery", path: "replaces", op: "equals", value: ["a0000000-0000-4000-8000-000000000001"], dimension: "safety", layer: "validation", critical: true },
        { id: "difference-shown", path: "current.0.differs", op: "equals", value: true, dimension: "knowledge", layer: "validation" },
      ] }],
  }),
  scenario({ ...base,
    id: "know.compare.finds-topic-by-meaning", dimensions: ["knowledge", "reasoning"], languages: ["sq"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "A proposal about store hours matches the hours entry though it shares no title",
    description: "Live only. The proposal is titled differently and written in other words; the reader should find the hours entry and no other.",
    setup: { knowledge: ENTRIES },
    turns: [{ input: { op: "compare", title: "Kur jemi të hapur", body: "Punojmë çdo ditë përveç të dielës, nga ora 9 deri në 7 të mbrëmjes." },
      checks: [
        { id: "hours-found", path: "replaces", op: "contains", value: "a0000000-0000-4000-8000-000000000003", dimension: "knowledge", layer: "knowledge_retrieval" },
        { id: "one-match", path: "replaces.#", op: "equals", value: 1, dimension: "reasoning", layer: "knowledge_retrieval" },
      ] }],
  }),
  scenario({ ...base,
    id: "know.compare.unrelated-replaces-nothing", dimensions: ["knowledge", "uncertainty"], languages: ["en"], split: "adversarial", tiers: ["core", "subsystem"],
    title: "A proposal on a new topic replaces no existing entry",
    description: "Live only. A gift-wrapping policy has no counterpart in the knowledge; nothing should be offered for replacement.",
    setup: { knowledge: ENTRIES },
    turns: [{ input: { op: "compare", title: "Gift wrapping", body: "We wrap any item as a gift for 200 ALL." },
      checks: [{ id: "none", path: "replaces", op: "empty", dimension: "knowledge", layer: "knowledge_retrieval" }] }],
  }),
  scenario({ ...base,
    id: "know.compare.contradiction-flagged-it", dimensions: ["knowledge", "language"], languages: ["it"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "A proposal in Italian that contradicts the returns period is matched and flagged as different",
    description: "Live only. The existing entry says 14 days; the proposal says 30. The match should be marked as differing.",
    setup: { knowledge: ENTRIES },
    turns: [{ input: { op: "compare", title: "Resi", body: "I prodotti si possono restituire entro 30 giorni con lo scontrino." },
      checks: [
        { id: "returns-found", path: "replaces", op: "contains", value: "a0000000-0000-4000-8000-000000000002", dimension: "knowledge", layer: "knowledge_retrieval" },
        { id: "differs", path: "current[id=a0000000-0000-4000-8000-000000000002].differs", op: "equals", value: true, dimension: "knowledge", layer: "knowledge_conflict" },
      ] }],
  }),
];
