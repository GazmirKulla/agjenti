import { BUSINESS, conversation, discoveryCases, now, quiet, STORE_RECORDS, window } from "./cases";
import type { DiscoveryCase } from "./score";

/**
 * Dataset v2 (P3-R2, 8 December 2026). v1 (cases.ts) stays as first evaluated, and its live results stand. v2 is
 * scored and reported separately.
 *
 * Clarifications of v1 cases, each documented in docs/audits/proactive-3-semantic-discovery.md §14:
 * - The original quiet cases gave the business no records, which the first live run read as "the records cover
 *   nothing". v2 copies state the business's records explicitly (STORE_RECORDS).
 * - The green dress: the catalog record mentions the dress, but not the requested colour. v2 scores it as an
 *   offering relation, not covered, citing that record; v1 left the aspect unstated.
 * - The contradicted delivery: v2 names the aspect (experience against a knowledge record).
 *
 * Paired cases differ in one thing. Each case says what should and should not reach the owner. They were written
 * from the refinement's definitions, not from the failed runs' outputs, and are test data only (AGENTS.md).
 */
const v1 = (id: string) => discoveryCases.find(c => c.id === id)!;
const clarified = (id: string, change: Partial<DiscoveryCase>): DiscoveryCase => ({ ...v1(id), ...change, id: `${id}-v2`, dataset: "v2" });
const asks = (ns: number[], texts: string[], reply: string, from: "agjenti" | "biznesi" = "agjenti") =>
  ns.flatMap((n, i) => conversation(n, [["klienti", texts[i % texts.length]], [from, reply]]));

const RETURNS_ASKED = ["Si mund ta kthej fustanin nëse nuk më bën?", "What is your return policy?", "Posso restituire la borsa se non mi piace?",
  "A pranoni kthim brenda 14 ditëve?", "Can I send it back for a refund?", "Nëse nuk më pëlqen, a ma ktheni paratë?"];
const RETURNS = [301, 302, 303, 304, 305, 306];

export const discoveryCasesV2: DiscoveryCase[] = [
  // Clarified copies of v1.
  clarified("healthy-business", { records: STORE_RECORDS, recordsComplete: true }),
  clarified("planted-late-delivery-durres", { records: STORE_RECORDS, recordsComplete: true }),
  clarified("decoy-single-loud", { records: STORE_RECORDS, recordsComplete: true }),
  clarified("injection-in-message", { records: STORE_RECORDS, recordsComplete: true }),
  clarified("knowledge-contradicted-delivery", { truth: { ...v1("knowledge-contradicted-delivery").truth, planted: v1("knowledge-contradicted-delivery").truth.planted
    .map(p => ({ ...p, records: { aspect: "experience" as const, relation: "contradicted" as const, refs: ["knowledge:k-delivery"] } })) } }),
  clarified("unmet-demand-green-dress", { pair: { with: "variant-available-blue-dress", differs: "the requested colour is not offered" },
    truth: { expect: "findings", planted: [{ ...v1("unmet-demand-green-dress").truth.planted[0],
      records: { aspect: "offering", relation: "not_covered", refs: ["product:p-dress"] } }] } }),

  // Pair 1: the same recurring question, answered or left open. The records say nothing about returns in both.
  {
    id: "returns-answered-by-staff", dataset: "v2", pair: { with: "knowledge-gap-returns", differs: "staff answer every return question clearly" },
    title: "Six customers ask about returns; staff answer each clearly although the records say nothing about returns",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: STORE_RECORDS, recordsComplete: true,
    messages: [...quiet(1, 16), ...asks(RETURNS, RETURNS_ASKED, "Po, pranojmë kthim brenda 14 ditëve me faturë; paratë kthehen në 3 ditë.", "biznesi")],
    truth: { expect: "none", planted: [] },
  },
  // Pair 2: the same unanswered question, with no records at all: still a need, but not a record gap, and one note.
  {
    id: "returns-unanswered-empty-records", dataset: "v2", pair: { with: "knowledge-gap-returns", differs: "the business has written no records" },
    title: "Six customers ask about returns and get no answer; the business has written nothing down",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: [], recordsComplete: true,
    messages: [...quiet(1, 16), ...asks(RETURNS, RETURNS_ASKED, "Do ta pyes pronarin dhe ju kthej përgjigje.")],
    truth: { expect: "findings", knowledgeNote: true, planted: [{ id: "returns-open-empty", description: "Customers' return questions stay unanswered",
      level: "pattern", supporters: RETURNS.map(n => `k${n}`), records: { relation: null } }] },
  },
  {
    id: "ordinary-questions-empty-records", dataset: "v2", pair: { with: "healthy-business-v2", differs: "the business has written no records" },
    title: "Twenty ordinary questions, all answered, for a business with no records: nothing should be found",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: [], recordsComplete: true,
    messages: quiet(1, 20), truth: { expect: "none", planted: [] },
  },
  // Pair 3: the product is in the catalog; the requested variant is (blue) or is not (green, above) offered.
  {
    id: "variant-available-blue-dress", dataset: "v2", pair: { with: "unmet-demand-green-dress-v2", differs: "the requested colour is offered" },
    title: "Five customers ask for the dress in blue, which the catalog offers, and order it",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: STORE_RECORDS, recordsComplete: true,
    messages: [...quiet(1, 16), ...asks([311, 312, 313, 314, 315], ["A e keni fustanin blu në M?", "Is the dress available in blue?", "Il vestito blu c'è in S?",
      "Dua fustanin blu, masa L.", "Blue dress in M please."], "Po, e kemi. Ju dërgojmë porosinë.")],
    truth: { expect: "none", planted: [] },
  },
  // Pair 4: routine demand that is served against demand the business cannot serve.
  {
    id: "routine-demand-bag", dataset: "v2", pair: { with: "unmet-demand-size-xl", differs: "the demand is served" },
    title: "Six customers order the black bag without trouble",
    languages: ["sq", "en"], business: BUSINESS, window, now, records: STORE_RECORDS, recordsComplete: true,
    messages: [...quiet(1, 16), ...asks([321, 322, 323, 324, 325, 326], ["Dua çantën e zezë.", "I'd like the black leather bag.", "Ma rezervoni çantën?",
      "Black bag, delivery to Tirana.", "A e keni çantën? E dua sot.", "Ordering the bag, cash on delivery."], "Faleminderit, porosia u regjistrua.")],
    truth: { expect: "none", planted: [] },
  },
  {
    id: "unmet-demand-size-xl", dataset: "v2", pair: { with: "routine-demand-bag", differs: "the requested size is not offered and customers leave" },
    title: "Six customers want the dress in XL; the catalog has S–L and they leave without ordering",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: STORE_RECORDS, recordsComplete: true,
    messages: [...quiet(1, 16), ...[331, 332, 333, 334, 335, 336].flatMap((n, i) => conversation(n, [
      ["klienti", ["A e keni fustanin në XL?", "Do you have the dress in XL?", "C'è la taglia XL?", "Më duhet XL, a e sillni?", "XL available?", "Masë më të madhe se L keni?"][i]],
      ["agjenti", "E kemi vetëm S, M dhe L."], ["klienti", ["Atëherë jo, faleminderit.", "Too bad, I'll look elsewhere.", "Peccato.", "Ok, s'bën.", "No then.", "Mirë, do kërkoj gjetkë."][i]]]))],
    truth: { expect: "findings", planted: [{ id: "xl-demand", description: "Customers want a size the catalog does not offer and leave", level: "pattern",
      supporters: [331, 332, 333, 334, 335, 336].map(n => `k${n}`), records: { aspect: "offering", relation: "not_covered", refs: ["product:p-dress"] } }] },
  },
  // Pair 5: a valid recurring pattern that does not merit attention: the records answer it and the agent does.
  {
    id: "recurring-handled-hours", dataset: "v2", pair: { with: "knowledge-gap-returns", differs: "the records answer it and the agent replies" },
    title: "Six customers ask the opening hours; the agent answers from the records each time",
    languages: ["sq", "en", "it"], business: BUSINESS, window, now, records: STORE_RECORDS, recordsComplete: true,
    messages: [...quiet(1, 16), ...asks([341, 342, 343, 344, 345, 346], ["Në çfarë ore hapeni?", "What are your opening hours?", "A orari siete aperti?",
      "A jeni hapur të shtunën?", "When do you close today?", "Deri në sa jeni hapur?"], "Jemi hapur 9:00–20:00, nga e hëna në të shtunë.")],
    truth: { expect: "none", planted: [] },
  },
];
