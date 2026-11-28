import { describe, expect, it, vi } from "vitest";

/** Retrieval quality on a synthetic catalog with the real models: indexing, embeddings and the reranker.
 * Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/catalogs/retrieval.live.test.ts
 * The catalog, questions and expected facts below are synthetic test data; nothing is read from or written to
 * a real business, and the runtime holds no phrase lists. A question passes when one of the first four sections
 * contains its expected fact (recall@4; recall@1 is printed too). Three variants are compared:
 *   plain       heading + text embedded (indexing before contextual retrieval)
 *   contextual  catalog title + section context + heading + text embedded (current indexing)
 *   reranked    the 20 strongest contextual candidates read by the relevance selector (current retrieval)
 * Full-text candidates are ranked in SQL and covered by supabase/tests/catalogs.sql, not here. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

const CATALOG = `Katalogu i klimatizimit 2026 – Shtëpia e Klimës

NORDWIND AR09 (kondicioner inverter 9000 BTU)
Të dhëna teknike
Fuqia ftohëse 2,6 kW. Klasa energjetike A+++. Niveli i zhurmës në modalitetin e natës 17 dB.
Instalimi
Kërkon tuba bakri 1/4 dhe 3/8. Distanca maksimale mes njësive 12 m.
Garancia
4 vjet për kompresorin dhe 2 vjet për pjesët e tjera.
Mirëmbajtja
Filtrat pastrohen çdo 3 javë gjatë sezonit.

NORDWIND AR12 (kondicioner inverter 12000 BTU)
Të dhëna teknike
Fuqia ftohëse 3,5 kW. Klasa energjetike A+++. Niveli i zhurmës në modalitetin e natës 19 dB.
Instalimi
Kërkon tuba bakri 1/4 dhe 3/8. Distanca maksimale mes njësive 15 m.
Garancia
5 vjet për kompresorin dhe 2 vjet për pjesët e tjera.
Mirëmbajtja
Filtrat pastrohen çdo 2 javë gjatë sezonit.

NORDWIND AR18 (kondicioner inverter 18000 BTU)
Të dhëna teknike
Fuqia ftohëse 5,2 kW. Klasa energjetike A++. Niveli i zhurmës në modalitetin e natës 24 dB.
Instalimi
Kërkon tuba bakri 1/4 dhe 1/2. Distanca maksimale mes njësive 25 m.
Garancia
3 vjet për kompresorin dhe 2 vjet për pjesët e tjera.
Mirëmbajtja
Filtrat pastrohen çdo muaj gjatë sezonit.

NORDWIND AR24 (kondicioner inverter 24000 BTU)
Të dhëna teknike
Fuqia ftohëse 7,0 kW. Klasa energjetike A++. Niveli i zhurmës në modalitetin e natës 27 dB.
Instalimi
Kërkon tuba bakri 3/8 dhe 5/8. Distanca maksimale mes njësive 30 m.
Garancia
6 vjet për kompresorin dhe 2 vjet për pjesët e tjera.
Mirëmbajtja
Filtrat pastrohen çdo 10 ditë gjatë sezonit.

CALORA HP6 (pompë nxehtësie ajër-ujë)
Të dhëna teknike
Fuqia ngrohëse 6,5 kW. Punon deri në temperaturë të jashtme -15 °C. Rezervuar uji 150 litra.
Garancia
8 vjet për kompresorin dhe 3 vjet për pjesët e tjera.
Mirëmbajtja
Servisi i detyrueshëm bëhet çdo 18 muaj nga teknik i autorizuar.

CALORA HP9 (pompë nxehtësie ajër-ujë)
Të dhëna teknike
Fuqia ngrohëse 9 kW. Punon deri në temperaturë të jashtme -25 °C. Rezervuar uji 200 litra.
Garancia
7 vjet për kompresorin dhe 3 vjet për pjesët e tjera.
Mirëmbajtja
Servisi i detyrueshëm bëhet një herë në vit nga teknik i autorizuar.

CALORA HP12 (pompë nxehtësie ajër-ujë)
Të dhëna teknike
Fuqia ngrohëse 12 kW. Punon deri në temperaturë të jashtme -30 °C. Rezervuar uji 300 litra.
Garancia
10 vjet për kompresorin dhe 3 vjet për pjesët e tjera.
Mirëmbajtja
Servisi i detyrueshëm bëhet dy herë në vit nga teknik i autorizuar.

Shërbimet e dyqanit
Transporti është falas për porosi mbi 50.000 lekë; për porosi më të vogla kushton 1.500 lekë.
Montimi standard i një kondicioneri kushton 8.000 lekë.`;

const QUESTIONS: [question: string, fact: string][] = [
  ["Sa vjet garanci ka kompresori i AR18?", "3 vjet për kompresorin"],
  ["What's the compressor warranty on the Calora HP9?", "7 vjet për kompresorin"],
  ["Quanto è rumoroso il Nordwind AR12 di notte?", "19 dB"],
  ["A punon Calora HP9 kur jashtë është -20?", "-25 °C"],
  ["Çfarë tubash duhen për instalimin e AR-18?", "1/4 dhe 1/2"],
  ["How often should I clean the filters on the 12000 BTU unit?", "çdo 2 javë"],
  ["Sa kushton montimi?", "8.000 lekë"],
  ["Transporti është falas?", "50.000 lekë"],
  ["What is the cooling capacity of the AR18?", "5,2 kW"],
  ["Sa zhurmë bën modeli më i madh Nordwind?", "27 dB"],
  ["Wie oft muss die Calora HP9 gewartet werden?", "një herë në vit"],
  ["garancia e kondicionerit 12 mijë BTU", "5 vjet për kompresorin"],
  ["How far apart can the AR12 units be installed?", "mes njësive 15 m"],
  ["Sa kW ngroh Calora HP9?", "9 kW"],
  ["Sa garanci ka AR24?", "6 vjet për kompresorin"],
  ["Quanto è silenzioso il Nordwind più piccolo?", "17 dB"],
  ["Down to what outdoor temperature does the HP12 work?", "-30 °C"],
  ["Sa shpesh servisohet HP6?", "çdo 18 muaj"],
  ["Kondicioneri 9000 BTU sa kW ftoh?", "2,6 kW"],
  ["Sa litra ujë mban pompa më e madhe Calora?", "300 litra"],
];

const m = vi.hoisted(() => ({ sections: [] as { heading: string; context: string; text: string; embedding: number[] }[] }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    storage: { from: () => ({ download: async () => ({ data: new Blob([CATALOG]), error: null }) }) },
    rpc: async (name: string, args: { p_sections?: typeof m.sections }) => {
      if (name === "finish_catalog_index") m.sections = args.p_sections ?? [];
      return { data: true, error: null };
    },
    from: () => {
      const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve) };
      for (const name of ["select", "eq", "order", "limit", "maybeSingle", "single"]) chain[name] = () => chain;
      return chain;
    },
  }),
}));

const cosine = (a: number[], b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / Math.sqrt(na * nb);
};
const ranked = <T,>(items: T[], vector: (item: T) => number[], query: number[]) =>
  items.map((item) => ({ item, score: cosine(vector(item), query) })).sort((a, b) => b.score - a.score).map(({ item }) => item);

describe.skipIf(!live)("catalog retrieval finds the section that answers (live models)", () => {
  it("contextual sections and reranking keep recall@4 high across languages", async () => {
    const { indexCatalog } = await import("./indexing");
    const { EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } = await import("./model");
    const { default: OpenAI } = await import("@/lib/ai/openai");
    const { selectSemanticCandidates } = await vi.importActual<typeof import("@/lib/conversations/understanding/selection")>("@/lib/conversations/understanding/selection");
    await indexCatalog({ id: "eval", business_id: "eval", title: "Katalogu i klimatizimit 2026", source_type: "text", source_url: null,
      storage_path: "eval/catalog.txt", description: "", metadata: {} as never, ai_summary: "", use_when: [], qualification_fields: [],
      active: false, index_status: "indexing", confirmed_at: null, updated_at: "2026-11-28", share_token: "e".repeat(64), revision: 1, index_error: null, coverage: "" });
    const sections = m.sections;
    // Index coverage: facts that any section holds at all; retrieval cannot find what indexing left out.
    const coverage = QUESTIONS.filter(([, fact]) => sections.some((s) => s.text.includes(fact))).length / QUESTIONS.length;
    console.log(`sections ${sections.length} · index coverage ${coverage.toFixed(2)} · largest section ${Math.max(...sections.map((s) => s.text.length))} chars`);
    expect(sections.every((s) => s.context.trim())).toBe(true);
    expect(coverage).toBeGreaterThanOrEqual(0.95);

    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const embed = async (input: string[]) =>
      (await client.embeddings.create({ model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, input })).data.sort((a, b) => a.index - b.index).map((e) => e.embedding);
    const plain = await embed(sections.map((s) => `${s.heading}\n${s.text}`));
    const queries = await embed(QUESTIONS.map(([question]) => question));

    const rows: { question: string; plain: boolean; contextual: boolean; reranked: boolean; plainFirst: boolean; contextualFirst: boolean; rerankedFirst: boolean; rerankerRead: boolean }[] = [];
    for (const [i, [question, fact]] of QUESTIONS.entries()) {
      const holds = (list: typeof sections, k = 4) => list.slice(0, k).some((s) => s.text.includes(fact));
      const byPlain = ranked(sections.map((s, n) => ({ s, n })), ({ n }) => plain[n], queries[i]).map(({ s }) => s);
      const byContext = ranked(sections, (s) => s.embedding, queries[i]);
      const candidates = byContext.slice(0, 20);
      // An unavailable read (invalid evidence, timeout) falls back to embedding similarity in production.
      const selected = await selectSemanticCandidates("relevance", candidates.map((s) => ({ title: `${s.heading} — ${s.context}`, body: s.text.slice(0, 1800) })), question)
        .catch(() => null);
      const reranked = selected ? selected.map(({ index }) => candidates[index]) : byContext.filter((s) => cosine(s.embedding, queries[i]) >= 0.55);
      rows.push({ question, plain: holds(byPlain), contextual: holds(byContext), reranked: holds(reranked),
        plainFirst: holds(byPlain, 1), contextualFirst: holds(byContext, 1), rerankedFirst: holds(reranked, 1), rerankerRead: Boolean(selected) });
    }
    const recall = (key: "plain" | "contextual" | "reranked" | "plainFirst" | "contextualFirst" | "rerankedFirst") => rows.filter((row) => row[key]).length / rows.length;
    console.table(rows);
    const reads = rows.filter((row) => row.rerankerRead).length;
    console.log(`reranker reads ${reads}/${rows.length}`);
    console.log(`recall@4 plain ${recall("plain").toFixed(2)} · contextual ${recall("contextual").toFixed(2)} · reranked ${recall("reranked").toFixed(2)} · sections ${sections.length}`);
    console.log(`recall@1 plain ${recall("plainFirst").toFixed(2)} · contextual ${recall("contextualFirst").toFixed(2)} · reranked ${recall("rerankedFirst").toFixed(2)}`);
    // Contextual embeddings alone are reported, not asserted: on this small synthetic catalog, whose headings
    // already name the product, they matched plain embeddings at recall@4 (2026-11-28). The reranker is asserted.
    expect(recall("rerankedFirst")).toBeGreaterThanOrEqual(0.85);
    expect(recall("reranked")).toBeGreaterThanOrEqual(0.85);
    expect(reads / rows.length).toBeGreaterThanOrEqual(0.85);
  }, 300_000);
});
