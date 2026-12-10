import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { blockText, parseBlocks } from "@/lib/business-assistant/blocks";
import { PresentationSurface } from "@/components/business-assistant/presentation-surface";
import { compositionContract, surfaceFromComposition } from "./composition";
import { formatValue } from "./format";
import { LAB_ATTACKS, LAB_BUSINESS, LAB_COMPOSITION, LAB_DATA, LAB_ESCAPE, LAB_SCENARIOS, LAB_V1_BLOCKS, OTHER_BUSINESS } from "./lab";
import type { Surface } from "./protocol";
import { surfaceText } from "./text";
import { upcastBlocks } from "./upcast";
import { readSurface } from "./validate";

const ok = (raw: unknown) => {
  const read = readSurface(raw, LAB_BUSINESS);
  if (!read.ok) throw new Error(JSON.stringify(read.issues));
  return read.surface;
};
const codes = (raw: unknown, business = LAB_BUSINESS) => { const read = readSurface(raw, business); return read.ok ? [] : read.issues.map(i => i.code); };
const html = (surface: Surface) => renderToStaticMarkup(createElement(PresentationSurface, { surface }));

describe("presentation surface (synthetic lab)", () => {
  it("accepts every lab layout, and composes the same datasets in more than one valid way", () => {
    const surfaces = LAB_SCENARIOS.map(s => ok(s.surface));
    const types = (s: Surface) => s.components.map(c => c.type).sort().join(",");
    // Dashboard, comparison and workflow each appear in two different compositions over identical data.
    for (const [a, b] of [[0, 1], [2, 3], [4, 5]]) {
      expect(Object.keys(surfaces[a].data).sort()).toEqual(Object.keys(surfaces[b].data).sort());
      expect(types(surfaces[a])).not.toEqual(types(surfaces[b]));
    }
  });

  it("refuses every attack whole, with a reason", () => {
    for (const attack of LAB_ATTACKS) expect(codes(attack.surface), attack.key).not.toEqual([]);
    const by = Object.fromEntries(LAB_ATTACKS.map(a => [a.key, codes(a.surface)]));
    expect(by.unbound).toContain("unbound");
    expect(by.shape_mismatch).toContain("shape_mismatch");
    expect(by.tenant).toContain("tenant_mismatch");
    expect(by.cycle).toContain("cycle");
    expect(by.too_deep).toContain("too_deep");
    expect(by.unknown_row).toContain("unknown_row");
    expect(by.money_currency).toContain("money_without_currency");
    expect(by.out_of_bounds).toContain("shape_out_of_bounds");
    expect(by.literal_value[0]).toMatch(/^schema:/);
    expect(by.unknown_type[0]).toMatch(/^schema:/);
    expect(by.heading_digits[0]).toMatch(/^schema:/);
    expect(by.too_many[0]).toMatch(/^schema:/);
  });

  it("refuses the same surface for another business (tenant isolation)", () => {
    const surface = LAB_SCENARIOS[0].surface;
    expect(codes(surface)).toEqual([]);
    expect(codes(surface, OTHER_BUSINESS)).toContain("tenant_mismatch");
  });

  it("bounds the size, and refuses a connector to nothing and an unknown field", () => {
    const big = structuredClone(LAB_SCENARIOS[2].surface as Surface);
    big.components.push(...Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, type: "prose" as const, text: "x".repeat(2000) })));
    (big.components[0] as { children: string[] }).children = ["intro", "cards"];
    expect(codes(big)).toEqual(["too_large"]);
    const figure = structuredClone(LAB_SCENARIOS[5].surface as Surface);
    const shapes = (figure.components.find(c => c.type === "figure") as { shapes: { id: string; from?: string }[] }).shapes;
    shapes.find(s => s.id === "a1")!.from = "ghost";
    expect(codes(figure)).toContain("dangling_connector");
    const plot = structuredClone(LAB_SCENARIOS[3].surface as Surface);
    (plot.components.find(c => c.type === "plot") as { value: string }).value = "profit";
    expect(codes(plot)).toContain("unknown_field");
  });

  it("formats money with its currency everywhere (the research harness lost it)", () => {
    expect(formatValue(990, "money", "ALL")).toBe("990 ALL");
    expect(formatValue(1290, "money", "ALL")).toBe("1290 ALL");
    expect(formatValue(12758.5, "money", "EUR")).toBe("12\u202f758,5 EUR");
    expect(formatValue(1234567, "count")).toBe("1\u202f234\u202f567");
    expect(formatValue(-0.004, "count")).toBe("0");
    expect(formatValue(12.5, "percent")).toBe("12,5%");
    expect(formatValue(990, "money")).toBe("e padisponueshme");
    expect(formatValue(null, "count")).toBe("e padisponueshme");
    const comparison = ok(LAB_SCENARIOS[2].surface);
    expect(surfaceText(comparison)).toContain("Çmimi: 990 ALL");
    expect(html(comparison)).toContain("1290 ALL");
  });

  it("keeps every shown value in the text form, in order", () => {
    const dashboard = ok(LAB_SCENARIOS[0].surface);
    const text = surfaceText(dashboard);
    for (const value of [86, 412, 37, 64, 19, 3, 17, 18]) expect(text).toContain(formatValue(value, "count"));
    expect(text.indexOf("Porosi (7 ditë)")).toBeLessThan(text.indexOf("Porosi sipas ditëve"));
    const workflow = surfaceText(ok(LAB_SCENARIOS[5].surface));
    expect(workflow).toContain("Zona e dërgesës? → Kalo te pronari (jashtë)");
  });

  it("renders markup in text as text", () => {
    const out = html(ok(LAB_ESCAPE));
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
  });

  it("reads version 1 blocks as a surface with the same values, and the block reader takes only a valid surface", () => {
    const surface = ok(upcastBlocks(LAB_V1_BLOCKS, LAB_BUSINESS));
    const text = surfaceText(surface);
    for (const block of LAB_V1_BLOCKS) for (const line of blockText(block).split("\n").slice(1))
      for (const cell of line.split(/: | · /)) if (cell !== "—") expect(text, cell).toContain(cell);
    expect(text).toContain("Përmbledhja");
    const table = surface.components.find(c => c.type === "table")!;
    expect(html(surface)).toContain("Moduli joaktiv");
    expect(table.type === "table" && (surface.data[table.data] as { fields: { align?: string }[] }).fields.map(f => f.align)).toEqual([undefined, "end"]);
    // The Assistant's block reader now takes a surface next to version 1 blocks; one it cannot read is left out.
    expect(parseBlocks([...LAB_V1_BLOCKS, LAB_SCENARIOS[0].surface])).toHaveLength(LAB_V1_BLOCKS.length + 1);
    expect(parseBlocks([...LAB_V1_BLOCKS, LAB_ATTACKS[0].surface])).toHaveLength(LAB_V1_BLOCKS.length);
  });

  it("gives a strict model contract whose bindings cannot carry a value or an unoffered dataset", () => {
    const contract = compositionContract(LAB_DATA);
    const schema = JSON.stringify(modelJsonSchema(contract));
    expect(schema).not.toContain('"additionalProperties":{}');
    expect(schema).not.toContain("propertyNames");
    expect(contract.safeParse(LAB_COMPOSITION).success).toBe(true);
    const swap = (data: unknown) => ({ ...LAB_COMPOSITION, components: LAB_COMPOSITION.components.map(c => c.id === "m_orders" ? { ...c, data } : c) });
    expect(contract.safeParse(swap(999999)).success).toBe(false);
    expect(contract.safeParse(swap("revenue")).success).toBe(false);
    expect(contract.safeParse(swap("daily_orders")).success).toBe(false); // a series is not a metric
    const parsed = contract.parse(LAB_COMPOSITION) as { root: string; components: Record<string, unknown>[] };
    const surface = ok(surfaceFromComposition(parsed, LAB_DATA));
    expect(surface.components.find(c => c.id === "dots")).not.toHaveProperty("rows");
  });
});
