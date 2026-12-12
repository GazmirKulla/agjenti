import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { ActionProvider } from "@/components/business-assistant/action-adapter";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import { answerContract, composedSurface, defaultComponent } from "@/lib/presentation/composition";
import { LAB_BUSINESS, OTHER_BUSINESS } from "@/lib/presentation/lab";
import { SURFACE_VERSION, type Dataset, type DatasetOf, type Surface } from "@/lib/presentation/protocol";
import { surfaceText } from "@/lib/presentation/text";
import { readSurface } from "@/lib/presentation/validate";
import { ACTION_REPLIES } from "./lab-actions";
import { labActions } from "./lab-actions-adapter";

const reply = (key: string) => ACTION_REPLIES.find(r => r.key === key)!;
const surfaceOf = (key: string) => {
  const r = reply(key);
  const made = composedSurface(r.composition, r.offer, LAB_BUSINESS);
  if (!made.ok) throw new Error(JSON.stringify(made.issues));
  return made.surface;
};
const dataset = <S extends "calculation" | "form">(key: string, name: string) => reply(key).offer[name] as DatasetOf<S>;
const surface = (data: Record<string, Dataset>, type: "calculator" | "form"): Surface =>
  ({ type: "surface", version: SURFACE_VERSION, root: "x", components: [{ id: "x", type, data: Object.keys(data)[0] }], data });
const codes = (raw: unknown) => { const r = readSurface(raw, LAB_BUSINESS); return r.ok ? [] : r.issues.map(i => i.code); };
const html = (key: string, live: boolean, adapter = labActions(reply(key).script)) => {
  const out = formatOwnerReply(reply(key).message, [surfaceOf(key)], LAB_BUSINESS);
  return renderToStaticMarkup(createElement(ActionProvider, { slug: "lab", adapter, live } as Parameters<typeof ActionProvider>[0],
    createElement(AssistantMessageBody, { content: out.message, blocks: out.blocks, slug: "lab" })));
};

describe("Phase 4b calculators and forms (synthetic lab offer)", () => {
  it("composes all sixteen cases and the field appendix through the production check", () => {
    expect(ACTION_REPLIES.length).toBe(17);
    for (const r of ACTION_REPLIES) expect(composedSurface(r.composition, r.offer, LAB_BUSINESS).ok, r.key).toBe(true);
  });

  it("offers calculator and form only over their own dataset shapes, and only when offered", () => {
    const offer = reply("b16_composed").offer;
    const contract = answerContract(offer);
    expect(contract.safeParse({ root: "c", components: [{ id: "c", type: "calculator", data: "target" }] }).success).toBe(true);
    // A metric's scalar is not a calculation, a form needs a form dataset, and a literal formula has no slot.
    expect(contract.safeParse({ root: "c", components: [{ id: "c", type: "calculator", data: "sold" }] }).success).toBe(false);
    expect(contract.safeParse({ root: "c", components: [{ id: "c", type: "form", data: "target" }] }).success).toBe(false);
    expect(contract.safeParse({ root: "c", components: [{ id: "c", type: "calculator", data: "target", formula: "a-b" }] }).success).toBe(false);
    const plain = answerContract({ sold: offer.sold });
    expect(plain.safeParse({ root: "c", components: [{ id: "c", type: "calculator", data: "sold" }] }).success).toBe(false);
  });

  it("places a calculation or a form the composition left out with its own component", () => {
    expect(defaultComponent("a", "d", dataset("b1_discount", "discount")).type).toBe("calculator");
    expect(defaultComponent("a", "d", dataset("b5_product_form", "product")).type).toBe("form");
  });

  it("refuses a calculation without currency, with bounds that do not hold its value, or another business's", () => {
    const d = dataset<"calculation">("b1_discount", "discount");
    expect(codes(surface({ d }, "calculator"))).toEqual([]);
    expect(codes(surface({ d: { ...d, outputs: [{ ...d.outputs[0], currency: undefined }] } }, "calculator"))).toContain("money_without_currency");
    expect(codes(surface({ d: { ...d, inputs: [d.inputs[0], { ...d.inputs[1], value: 150 }] } }, "calculator"))).toContain("bounds_invalid");
    expect(codes(surface({ d: { ...d, inputs: [d.inputs[0], { ...d.inputs[1], min: 50, max: 10 }] } }, "calculator"))).toContain("bounds_invalid");
    expect(codes(surface({ d: { ...d, inputs: [d.inputs[0], { ...d.inputs[1], key: "price" }] } }, "calculator"))).toContain("calculation_invalid");
    expect(codes(surface({ d: { ...d, provenance: { ...d.provenance, businessId: OTHER_BUSINESS } } }, "calculator"))).toContain("tenant_mismatch");
    // The formula is the registry's: a calculation cannot carry code or an unknown operation key.
    expect(codes(surface({ d: { ...d, formula: "price*(1-percent)" } as unknown as Dataset }, "calculator")).length).toBeGreaterThan(0);
    expect(codes(surface({ d: { ...d, action: { operation: "javascript:alert(1)", label: "x" } } }, "calculator")).length).toBeGreaterThan(0);
  });

  it("refuses a form whose choices, values or kinds do not fit", () => {
    const f = dataset<"form">("b5_product_form", "product");
    expect(codes(surface({ f }, "form"))).toEqual([]);
    const field = (key: string) => f.fields.find(x => x.key === key)!;
    const withField = (key: string, patch: object) => ({ ...f, fields: f.fields.map(x => x.key === key ? { ...x, ...patch } : x) });
    expect(codes(surface({ f: withField("currency", { options: undefined }) }, "form"))).toContain("options_missing");
    expect(codes(surface({ f: withField("currency", { value: "GBP" }) }, "form"))).toContain("value_invalid");
    expect(codes(surface({ f: withField("name", { options: field("currency").options }) }, "form"))).toContain("options_unexpected");
    expect(codes(surface({ f: withField("price_amount", { value: "1500" }) }, "form"))).toContain("value_invalid");
    expect(codes(surface({ f: withField("price_amount", { currencyField: undefined }) }, "form"))).toContain("money_without_currency");
    expect(codes(surface({ f: withField("price_amount", { currencyField: "name" }) }, "form"))).toContain("currency_field_invalid");
    expect(codes(surface({ f: withField("is_active", { value: "yes" }) }, "form"))).toContain("value_invalid");
    expect(codes(surface({ f: { ...f, fields: [...f.fields, field("name")] } }, "form"))).toContain("form_invalid");
    expect(codes(surface({ f: withField("name", { type: "script" }) }, "form")).length).toBeGreaterThan(0);
  });

  it("writes a text form with inputs, their origin, results and what the component is, and no ticket", () => {
    const text = surfaceText(surfaceOf("b1_discount"));
    expect(text).toContain("Çmimi: 2400 ALL (nga të dhënat e biznesit)");
    expect(text).toContain("Ulja (%): 15% (vlerë e supozuar)");
    expect(text).toContain("= Çmimi pas uljes: 2040 ALL");
    expect(text).toContain("(llogaritje hipotetike)");
    expect(text).toContain("Llogaritje: nuk ndryshon asgjë te biznesi.");
    const form = surfaceText(surfaceOf("b8_preview"));
    expect(form).toContain("Emri (e detyrueshme): Puzzle me personazhe");
    expect(form).toContain("2600 ALL");
    expect(form).toContain("Formular: asgjë nuk ndryshon pa parë ndryshimin dhe pa e konfirmuar.");
    expect(surfaceText(surfaceOf("b17_fields"))).toContain("Periudha: 20 dhjetor 2026 – 6 janar 2027");
    for (const r of ACTION_REPLIES) expect(JSON.stringify(formatOwnerReply(r.message, [surfaceOf(r.key)], LAB_BUSINESS))).not.toContain("lab-ticket");
  });

  it("renders a live form with its fields and one submit, and the same reply from history without any", () => {
    const live = html("b5_product_form", true);
    expect(live).toContain("<form");
    expect(live).toContain("Shiko ndryshimin");
    expect(live).toContain('type="submit"');
    expect(live.match(/type="submit"/g)?.length).toBe(1);
    const past = html("b5_product_form", false);
    expect(past).not.toContain("<form");
    expect(past).not.toContain("<button");
    expect(past).toContain("Formular i një përgjigjeje të mëparshme");
  });

  it("shows a calculator's action only on the live reply, and fixed inputs without the registry", () => {
    expect(html("b15_calc_action", true)).toContain("Përgatit çmimin e ri");
    expect(html("b15_calc_action", true)).toContain('type="range"');
    const past = html("b15_calc_action", false);
    expect(past).not.toContain(">Përgatit çmimin e ri</button>");
    expect(past).toContain("kërkoje te Asistenti");
    const fixed = html("b1_discount", true, { prepare: labActions(reply("b1_discount").script).prepare });
    expect(fixed).not.toContain('type="range"');
    expect(fixed).toContain("rezultati është ai që llogariti serveri");
  });

  it("labels a calculation with only verified inputs as verified and any supposed input as hypothetical", () => {
    const d = dataset<"calculation">("b1_discount", "discount");
    const verified = { ...d, inputs: d.inputs.map(i => ({ ...i, origin: "verified" as const })) };
    expect(surfaceText(surface({ d: verified }, "calculator"))).toContain("(me të dhëna të verifikuara)");
    expect(surfaceText(surface({ d }, "calculator"))).toContain("(llogaritje hipotetike)");
  });
});
