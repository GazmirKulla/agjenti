import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import { parseBlocks } from "@/lib/business-assistant/blocks";
import { answerContract, completeParts, composedSurface } from "@/lib/presentation/composition";
import { checklistProgress, entityPath, safeImage, withMeasures } from "@/lib/presentation/fields";
import { formatValue } from "@/lib/presentation/format";
import { LAB_BUSINESS, OTHER_BUSINESS, LAB_SCENARIOS } from "@/lib/presentation/lab";
import { SURFACE_VERSION, type Component, type Dataset, type DatasetOf, type Surface } from "@/lib/presentation/protocol";
import { surfaceText } from "@/lib/presentation/text";
import { readSurface } from "@/lib/presentation/validate";
import { READINESS_OFFER, READINESS_REPLIES, RICH_OFFER, RICH_REPLIES } from "./lab-rich";

const all = [...RICH_REPLIES, ...READINESS_REPLIES];
const reply = (key: string) => all.find(r => r.key === key)!;
const compose = (key: string) => { const r = reply(key); return composedSurface(r.composition, r.offer!, LAB_BUSINESS); };
const surfaceOf = (key: string) => { const made = compose(key); if (!made.ok) throw new Error(JSON.stringify(made.issues)); return made.surface; };
const one = (data: Record<string, Dataset>, components: Component[]): Surface =>
  ({ type: "surface", version: SURFACE_VERSION, root: components[0].id, components, data });
const render = (message: string, surface: Surface | null) => {
  const out = formatOwnerReply(message, surface ? [surface] : [], LAB_BUSINESS);
  return { out, html: renderToStaticMarkup(createElement(AssistantMessageBody, { content: out.message, blocks: out.blocks, slug: "lab" })) };
};
const records = (key: string) => RICH_OFFER[key] as DatasetOf<"records">;

describe("Phase 4a rich components (synthetic lab offer)", () => {
  it("composes every lab case through the production check, except the refused donut", () => {
    for (const r of all) {
      const made = compose(r.key);
      if (r.key === "r7b_overlap_refused") expect(made).toEqual({ ok: false, issues: [{ code: "contract" }] });
      else expect(made.ok, r.key).toBe(true);
    }
  });

  it("presents one records dataset as a carousel, a grid, a list, a ranking and a detail card without copying it", () => {
    const layouts = ["r1_carousel", "r2_grid", "r3_list"].map(k => surfaceOf(k).components.find(c => c.type === "collection")!);
    expect(layouts.map(c => c.type === "collection" && c.layout)).toEqual(["carousel", "grid", "list"]);
    for (const k of ["r1_carousel", "r2_grid", "r3_list"]) expect(Object.keys(surfaceOf(k).data)).toEqual(["products"]);
    const report = surfaceOf("r8_report");
    expect(report.components.filter(c => "data" in c && c.data === "products").map(c => c.type).sort()).toEqual(["collection", "plot"]);
  });

  it("allows slices only over a distribution its reader marked exclusive", () => {
    // The contract does not even offer a donut for overlapping or legacy distributions.
    const offer = { interest: RICH_OFFER.interest, legacy: { ...RICH_OFFER.order_status, split: undefined } as Dataset };
    for (const data of ["interest", "legacy"])
      expect(answerContract(offer).safeParse({ root: "d", components: [{ id: "d", type: "donut", data }] }).success).toBe(false);
    // A stored or hand-written surface is refused by the validator as well.
    for (const data of [RICH_OFFER.interest, { ...RICH_OFFER.order_status, split: undefined } as Dataset]) {
      const read = readSurface(one({ d: data }, [{ id: "d", type: "donut", data: "d" }]), LAB_BUSINESS);
      expect(read.ok ? [] : read.issues.map(i => i.code)).toEqual(["donut_not_whole"]);
    }
    expect(readSurface(one({ d: RICH_OFFER.order_status }, [{ id: "d", type: "donut", data: "d" }]), LAB_BUSINESS).ok).toBe(true);
  });

  it("never adds overlapping parts into a total, in the panel or in the text", () => {
    const s = surfaceOf("r7_overlap");
    const text = surfaceText(s);
    expect(text).toContain("Interesi i klientëve sipas produktit (interpretim i AI-së): Puzzle me personazhe 18 · Foto në puzzle 12 · Kupë me foto 7 (një element mund të numërohet në disa pjesë)");
    expect(text).not.toMatch(/37/);
    const { html } = render("x", s);
    expect(html).not.toContain(">37<");
    expect(html).toContain("Interpretim i AI-së");
    expect(html).toContain("një klient mund të ketë disa interesa");
    // An exclusive split keeps its total and shares in the text.
    expect(surfaceText(surfaceOf("r6_donut"))).toContain("Dorëzuar 21 (36,2%) · Anuluar 3 (5,2%) · Gjithsej 58");
  });

  it("shows every currency of a money measure wherever one of them is picked", () => {
    const customer = records("customer");
    expect(withMeasures(customer, ["value_all"]).map(f => f.key)).toEqual(["value_all", "value_eur"]);
    const s = surfaceOf("r9_currency");
    // Numbers carry the formatter's own thousands space, hence the pattern.
    expect(surfaceText(s)).toMatch(/Vlera e porosive: 11\s200 ALL · Vlera e porosive: 45 EUR/);
    const { out, html } = render(reply("r9_currency").message, s);
    expect(out.message).toContain("45 EUR");
    expect(html).toContain("45 EUR");
    // The detail card and its stored text carry both as well.
    expect(surfaceText(surfaceOf("r4_customer"))).toMatch(/11\s200 ALL[\s\S]*45 EUR/);
  });

  it("refuses measures that are not money or repeat a currency", () => {
    const bad = (change: (f: DatasetOf<"records">["fields"][number]) => object) => {
      const d = { ...records("customer"), fields: records("customer").fields.map(f => f.key === "value_eur" ? { ...f, ...change(f) } : f) };
      const read = readSurface(one({ c: d }, [{ id: "e", type: "entity", data: "c", row: "r1" }]), LAB_BUSINESS);
      return read.ok ? [] : read.issues.map(i => i.code);
    };
    expect(bad(() => ({ currency: "ALL" }))).toContain("measure_invalid");
    expect(bad(() => ({ type: "count", currency: undefined }))).toContain("measure_invalid");
  });

  it("labels what the customer declared and what the Agent interpreted, in the card and in the stored text", () => {
    const s = surfaceOf("r4_customer");
    const text = surfaceText(s);
    expect(text).toContain("Qyteti i dërgesës (deklaruar nga klienti): Durrës");
    expect(text).toContain("Interes i lexuar (interpretim i AI-së): Puzzle me foto familjare (dy biseda)");
    const { html } = render("x", s);
    expect(html).toContain('data-evidence="declared"');
    expect(html).toContain('data-evidence="ai_interpretation"');
    // Sections are closed under their headings; nothing is dropped from the text.
    expect(html).toContain("<details");
    expect(text).toContain("Porosia e parë: 24 nëntor 2026");
  });

  it("names a whole dataset's evidence on every value, unless a field names its own", () => {
    const ai = { ...records("products"), provenance: { ...records("products").provenance, evidence: "ai_interpretation" as const } };
    const s = one({ p: ai }, [{ id: "t", type: "table", data: "p", fields: ["name", "sold"] }]);
    expect(surfaceText(s)).toContain("Produkti (interpretim i AI-së): Puzzle me personazhe · Shitur (30 ditë) (interpretim i AI-së): 32");
    expect(render("x", s).html).toContain("Shitur (30 ditë) (interpretim i AI-së)");
  });

  it("links only rows the reader vouched for, through a fixed table of pages", () => {
    expect(entityPath("product", "5e7e7e7e-0000-4000-8000-000000000201")).toBe("products/5e7e7e7e-0000-4000-8000-000000000201");
    expect(entityPath("order", "a/../b?x")).toBe("orders?order=a%2F..%2Fb%3Fx");
    expect(entityPath("customer", "5e7e7e7e-0000-4000-8000-000000000201")).toBeNull();
    const linked = render("x", surfaceOf("r5_order")).html;
    expect(linked).toContain('href="/b/lab/orders?order=5e7e7e7e-0000-4000-8000-000000000230"');
    // The same rows without the reader's mark are names, not links.
    const unlinked = { ...RICH_OFFER, order: { ...records("order"), linked: undefined } as Dataset };
    const made = composedSurface(reply("r5_order").composition, unlinked, LAB_BUSINESS);
    expect(made.ok && render("x", made.surface).html).not.toContain("/orders?order=");
    // A customer has no page of its own: no link, even when marked.
    expect(render("x", surfaceOf("r4_customer")).html).not.toContain("/customers");
  });

  it("loads only https images the reader read; anything else shows the fallback or is refused", () => {
    expect(safeImage("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
    for (const bad of ["http://cdn.example.com/a.jpg", "javascript:alert(1)", "data:image/png;base64,AAAA", "/local.png", 42, null]) expect(safeImage(bad)).toBeNull();
    const withBad = { ...records("products"), rows: records("products").rows.map(r => r.handle === "r1" ? { ...r, values: { ...r.values, photo: "javascript:alert(1)" } } : r) };
    const read = readSurface(one({ p: withBad }, [{ id: "c", type: "collection", data: "p", layout: "grid" }]), LAB_BUSINESS);
    expect(read.ok ? [] : read.issues.map(i => i.code)).toEqual(["image_invalid"]);
    // A row without a photo renders its initials; no image link is ever printed as text.
    const s = surfaceOf("r2_grid");
    const { html } = render("x", s);
    expect(html).toContain("presentation-monogram");
    expect(surfaceText(s)).not.toContain("picsum");
  });

  it("counts the rows a collection leaves out and keeps the dataset's own limit", () => {
    expect(surfaceText(surfaceOf("r1_carousel"))).toContain("(6 nga 14)");
    expect(surfaceText(surfaceOf("r3_list"))).toContain("(2 nga 14)");
    const tooMany = { root: "c", components: [{ id: "c", type: "collection", data: "products", layout: "grid", rows: Array.from({ length: 25 }, () => "r1"), fields: null }] };
    expect(composedSurface(tooMany, RICH_OFFER, LAB_BUSINESS).ok).toBe(false);
  });

  it("measures progress over defined steps only: suggestions excluded, unknown named", () => {
    const d = READINESS_OFFER.readiness as DatasetOf<"checklist">;
    expect(checklistProgress(d)).toEqual({ done: 2, pending: 2, unknown: 1, suggested: 1, steps: 5, percent: 40 });
    const text = surfaceText(surfaceOf("r10_checklist"));
    expect(text).toContain("Gatishmëria e Agjentit: 2 nga 5 hapa të kryer (40%); 1 me gjendje të panjohur");
    expect(text).toContain("＋ Shto përgjigje për kohën e printimit (sugjerim i AI-së, jo hap)");
    expect(checklistProgress({ ...d, items: d.items.filter(i => i.state === "suggested") }).percent).toBeNull();
    // Nothing in the rendered checklist can be submitted or ticked.
    const { html } = render("x", surfaceOf("r10_checklist"));
    expect(html).not.toMatch(/<input|<form/);
    expect(html).toContain('role="progressbar"');
  });

  it("says what a diagram is and keeps every step in its text", () => {
    const text = surfaceText(surfaceOf("r11_workflow"));
    expect(text).toContain("Procesi i porosisë (procesi i publikuar i biznesit)");
    expect(text).toContain("Si lëviz një porosi (shpjegim ilustrues, jo konfigurimi i biznesit)");
    expect(text).toContain("Brenda zonës? → Kalo te pronari (jo)");
    const lonely = { ...READINESS_OFFER.flow, nodes: [...(READINESS_OFFER.flow as DatasetOf<"graph">).nodes, { key: "note", label: "Hap pa lidhje", kind: "step" as const }] } as Dataset;
    expect(surfaceText(one({ g: lonely }, [{ id: "g", type: "diagram", data: "g" }]))).toContain("Hap pa lidhje");
  });

  it("shows a date as the business's day", () => {
    expect(formatValue("2026-12-11T23:30:00Z", "date", undefined, "Europe/Tirane")).toBe("12 dhjetor 2026");
    expect(formatValue("not a date", "date")).toBe("e padisponueshme");
    const bad = { ...records("order"), rows: records("order").rows.map(r => ({ ...r, values: { ...r.values, created: "dje" } })) };
    const read = readSurface(one({ o: bad }, [{ id: "e", type: "entity", data: "o", row: "r1" }]), LAB_BUSINESS);
    expect(read.ok ? [] : read.issues.map(i => i.code)).toEqual(["date_invalid"]);
  });

  it("refuses entity data read for another business and rows that do not exist", () => {
    const foreign = { ...records("customer"), provenance: { ...records("customer").provenance, businessId: OTHER_BUSINESS } };
    const read = readSurface(one({ c: foreign }, [{ id: "e", type: "entity", data: "c", row: "r1" }]), LAB_BUSINESS);
    expect(read.ok ? [] : read.issues.map(i => i.code)).toEqual(["tenant_mismatch"]);
    const missing = readSurface(one({ c: records("customer") }, [{ id: "e", type: "entity", data: "c", row: "r9" }]), LAB_BUSINESS);
    expect(missing.ok ? [] : missing.issues.map(i => i.code)).toEqual(["unknown_row.e.r9".split(".")[0]]);
  });

  it("keeps a part of a result split by currency beside a collection or an entity card", () => {
    const eur = { ...records("products"), label: "Produktet (EUR)", fields: records("products").fields.map(f => f.key === "price" ? { ...f, currency: "EUR" } : f) } as Dataset;
    const offer = { all: RICH_OFFER.products, eur };
    const done = completeParts("root", [{ id: "root", type: "stack", direction: "vertical", children: ["c"] }, { id: "c", type: "collection", data: "all", layout: "grid", rows: ["r1"] }],
      offer, { all: ["eur"], eur: ["all"] });
    expect(done.added).toEqual(["eur"]);
    const copy = done.components.find(c => "data" in c && c.data === "eur")!;
    expect(copy.type === "collection" && copy.rows).toBeFalsy();
  });

  it("stores and reloads a rich reply unchanged: blocks parse back and the text keeps every value", () => {
    for (const key of ["r4_customer", "r8_report", "r10_checklist"]) {
      const { out } = render(reply(key).message, surfaceOf(key));
      const stored = JSON.parse(JSON.stringify(out));
      const blocks = parseBlocks(stored.blocks);
      expect(blocks.length, key).toBe(out.blocks!.length);
      expect(stored.message).toBe(out.message);
    }
    expect(render(reply("r8_report").message, surfaceOf("r8_report")).out.message).toContain("• Puzzle me personazhe · Puzzle [Në shitje] — Çmimi: 2200 ALL · Shitur (30 ditë): 32");
  });

  it("leaves surfaces stored before Phase 4a as they were", () => {
    for (const s of LAB_SCENARIOS) {
      const read = readSurface(s.surface, LAB_BUSINESS);
      expect(read.ok, s.key).toBe(true);
    }
    // A distribution without a split shows as before: one bar and its total.
    const legacy = { ...RICH_OFFER.order_status, split: undefined } as Dataset;
    const s = one({ d: legacy }, [{ id: "d", type: "status", data: "d" }]);
    expect(surfaceText(s)).toBe("Porositë sipas statusit: Të reja 9 · Në printim 14 · Dërguar 11 · Dorëzuar 21 · Anuluar 3");
    expect(render("x", s).html).toContain("presentation-bar");
  });
});
