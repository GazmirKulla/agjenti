import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { composedSurface } from "@/lib/presentation/composition";
import { readStoredSurface } from "@/lib/presentation/validate";
import type { Dataset, Surface } from "@/lib/presentation/protocol";
import { blockCaption, blockText, MAX_BLOCKS_BYTES, PREFERRED_BLOCKS, NOTICE_RESERVE, parseBlocks, storableBlocks, type DataBlock, type MessageBlock, type MetricsBlock } from "./blocks";
import { currencyParts } from "./citations";
import { formatOwnerReply } from "./format-reply";
import { modelHistory } from "./persistence-model";
import { dispositionCounts, emitUnit, liveUnit, READ_DATA_HEADING, readDataSession, unitKey, withReadData, type ReadUnit } from "./read-data";

/** Progressive Verified Data, Stage 1: the pure module. Synthetic, deterministic fixtures only. */
const BUSINESS = "5e7e7e7e-0000-4000-8000-00000000d001", OTHER = "5e7e7e7e-0000-4000-8000-00000000d002";
const at = (partial = false, businessId = BUSINESS) => ({ reader: "analytics", businessId, generatedAt: "2026-12-16T12:00:00Z", timezone: "Europe/Tirane", partial });

const datasets = (): Record<string, Dataset> => ({
  an_orders: { shape: "scalar", provenance: at(), label: "Porosi këtë muaj", unit: "count", value: 57, previous: 49 },
  an_rev_all: { shape: "scalar", provenance: at(), label: "Të ardhura · ALL", unit: "money", currency: "ALL", value: 120000 },
  an_rev_eur: { shape: "scalar", provenance: at(true), label: "Të ardhura · EUR", unit: "money", currency: "EUR", value: 340 },
  an_units: { shape: "distribution", provenance: at(), label: "Njësi sipas produktit",
    parts: [{ key: "a", label: "Produkti A", tone: "accent", value: 61 }, { key: "b", label: "Produkti B", tone: "muted", value: 14 }] },
  an_other: { shape: "scalar", provenance: at(false, OTHER), label: "Biznes tjetër", unit: "count", value: 1 },
});
const unit = (ids: string[], atCall = 0): ReadUnit => ({ kind: "analytics", ids, at: atCall });
/** The answer's own surface, as composedSurface makes it: one metric bound to `id`. */
const answerSurface = (id: string, offer = datasets(), prose?: string): Surface => {
  const made = composedSurface({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: [...(prose ? ["p"] : []), "m"] },
    ...(prose ? [{ id: "p", type: "prose", text: prose }] : []), { id: "m", type: "metric", data: id, delta: false }] }, offer, BUSINESS);
  if (!made.ok) throw new Error(JSON.stringify(made.issues));
  return made.surface;
};
const sources: MetricsBlock = { type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Porositë këtë muaj", value: null, note: "Fakt i verifikuar" }] };
const input = (units: ReadUnit[], over: Partial<Parameters<typeof withReadData>[1]> = {}) =>
  ({ units, datasets: datasets(), businessId: BUSINESS, modelStarted: 2, language: "sq" as const, ...over });
const sectionOf = (blocks: MessageBlock[] | undefined) => blocks?.find(b => b.type === "surface" && b.root === "read_data") as Surface;

describe("live units", () => {
  it("one reading's datasets as a display-only surface: default components, no prose, controls or signed queries", () => {
    const made = liveUnit(["an_rev_eur", "an_rev_all"], datasets(), BUSINESS);
    if (!("unit" in made)) throw new Error(made.invalid);
    expect(made.unit).toBe("an_rev_all,an_rev_eur"); // sorted: the same identity however the reader ordered them
    expect(made.surface.root).toBe("read_unit");
    expect(made.surface.queries).toBeUndefined();
    expect(made.surface.narrative).toBeUndefined();
    expect(made.surface.components.map(c => c.type)).toEqual(["stack", "metric", "metric"]);
    expect(JSON.stringify(made.surface)).not.toMatch(/"(adjust|sort|filter|prose|calculator|form|heading)"/);
    // Every currency part travels together, each its own card; provenance and coverage are the reader's, untouched.
    expect(Object.keys(made.surface.data).sort()).toEqual(["an_rev_all", "an_rev_eur"]);
    expect(made.surface.data.an_rev_eur.provenance).toEqual(datasets().an_rev_eur.provenance);
    expect(readStoredSurface(made.surface).ok).toBe(true);
  });

  it("is refused, never sent, for another business, a shape outside the allowlist, or no data", () => {
    expect(liveUnit(["an_other"], datasets(), BUSINESS)).toEqual({ invalid: "tenant_mismatch" });
    expect(liveUnit(["calc"], { calc: { shape: "calculation" } as unknown as Dataset }, BUSINESS)).toEqual({ invalid: "shape" });
    expect(liveUnit([], datasets(), BUSINESS)).toEqual({ invalid: "size" });
    expect(liveUnit(["missing"], datasets(), BUSINESS)).toEqual({ invalid: "shape" });
  });

  it("emitUnit counts attempted, invalid, enqueued and dropped apart, and never throws", () => {
    const sent: string[] = [];
    const session = readDataSession(true, "sq", performance.now());
    session.emit = u => (sent.push(u), sent.length < 2);
    emitUnit(session, ["an_orders"], datasets(), BUSINESS);
    emitUnit(session, ["an_units"], datasets(), BUSINESS); // the writer refused it (closed, after the end, too large)
    emitUnit(session, ["an_other"], datasets(), BUSINESS); // never built: another business
    session.emit = () => { throw new Error("transport"); };
    expect(() => emitUnit(session, ["an_rev_all", "an_rev_eur"], datasets(), BUSINESS)).not.toThrow();
    expect(session.transport).toMatchObject({ attempted: 4, invalid: 1, enqueued: 1, dropped: 2 });
    expect(session.transport.firstEnqueuedMs).toBeGreaterThanOrEqual(0);
    expect(sent).toEqual(["an_orders", "an_units"]);
  });

  it("sends nothing when the switch does not admit the request or the response is not a stream", () => {
    const off = readDataSession(false, "sq"); off.emit = () => true;
    emitUnit(off, ["an_orders"], datasets(), BUSINESS);
    const json = readDataSession(true, "sq");
    emitUnit(json, ["an_orders"], datasets(), BUSINESS);
    expect(off.transport.attempted + json.transport.attempted).toBe(0);
  });
});

describe("the supplementary section: the answer is kept exactly", () => {
  const answerOf = (surface: Surface | null, extra: DataBlock[] = [sources], text = "Porositë u rritën këtë muaj.") =>
    formatOwnerReply(text, [...(surface ? [surface] : []), ...extra], BUSINESS);

  it("adds one closed section after Sources with only the unbound readings, and leaves message and blocks unchanged", () => {
    const answer = answerOf(answerSurface("an_orders"));
    const made = withReadData(answer, input([unit(["an_orders"]), unit(["an_rev_all", "an_rev_eur"]), unit(["an_units"], 1)]));
    expect(made.reply.message).toBe(answer.message);
    expect(made.reply.blocks!.slice(0, -1)).toEqual(answer.blocks);
    const section = sectionOf(made.reply.blocks);
    expect(section.root).toBe("read_data");
    expect(section.components[0]).toMatchObject({ type: "section", heading: "Të dhëna shtesë të lexuara", collapsed: true });
    expect(Object.keys(section.data).sort()).toEqual(["an_rev_all", "an_rev_eur", "an_units"]);
    expect(section.narrative).toBeUndefined();
    expect(section.queries).toBeUndefined();
    expect(JSON.stringify(section)).not.toMatch(/\[\d+\]|"prose"/); // no citation numbers, no model text
    expect(made.outcome.dispositions).toEqual({ an_orders: "bound", "an_rev_all,an_rev_eur": "sectioned", an_units: "sectioned" });
    expect(made.outcome.sectioned).toBe(3);
    expect(made.outcome.bytes).toBe(new TextEncoder().encode(JSON.stringify(made.reply.blocks)).length - new TextEncoder().encode(JSON.stringify(answer.blocks)).length);
    expect(dispositionCounts(made.outcome.dispositions)).toEqual({ bound: 1, sectioned: 2, notRetained: 0 });
  });

  it("heading in the request's language", () => {
    const made = withReadData(answerOf(null), input([unit(["an_orders"])], { language: "en" }));
    expect(sectionOf(made.reply.blocks).components[0]).toMatchObject({ heading: READ_DATA_HEADING.en });
  });

  it("leaves the reply unchanged when every reading is shown, and stores nothing for a reply without readings", () => {
    const answer = answerOf(answerSurface("an_orders"));
    expect(withReadData(answer, input([unit(["an_orders"])])).reply).toBe(answer);
    expect(withReadData(answer, input([])).reply).toBe(answer);
  });

  it("a text-only answer gains the section as its only block, its message unchanged", () => {
    const answer = formatOwnerReply("Porositë u rritën këtë muaj.", [], BUSINESS);
    expect(answer.blocks).toBeUndefined();
    const made = withReadData(answer, input([unit(["an_orders"])]));
    expect(made.reply.message).toBe(answer.message);
    expect(made.reply.blocks).toHaveLength(1);
  });

  it("never splits a reading: a partly shown reading is left out, never half below the answer", () => {
    const made = withReadData(answerOf(answerSurface("an_rev_all")), input([unit(["an_rev_all", "an_rev_eur"])]));
    expect(made.outcome.dispositions).toEqual({ "an_rev_all,an_rev_eur": "not_retained:partial_unit" });
    expect(made.reply.blocks).toHaveLength(2);
  });

  it("leaves out a reading collected after the last model request started (never sent to the planner)", () => {
    const made = withReadData(answerOf(null), input([unit(["an_orders"], 2)], { modelStarted: 2 }));
    expect(made.outcome.dispositions).toEqual({ an_orders: "not_retained:unsent" });
    expect(made.reply.blocks).toHaveLength(1);
  });

  it("counts a repeated reading once", () => {
    const made = withReadData(answerOf(null), input([unit(["an_orders"]), unit(["an_orders"], 1)]));
    expect(Object.keys(sectionOf(made.reply.blocks).data)).toEqual(["an_orders"]);
  });

  it("F1: with the block budget full the section is left out, the reply exactly as without it", () => {
    const table = (n: number): DataBlock => ({ type: "table", version: 1, title: `Tabela ${n}`, total: 1, partial: false,
      columns: [{ key: "name", label: "Emri" }], rows: [{ cells: { name: `Rreshti ${n}` } }] });
    const answer = answerOf(answerSurface("an_orders"), [table(1), table(2), sources]);
    expect(answer.blocks).toHaveLength(PREFERRED_BLOCKS);
    const made = withReadData(answer, input([unit(["an_units"])]));
    expect(made.reply).toBe(answer);
    expect(made.outcome.dispositions).toEqual({ an_units: "not_retained:blocks" });
  });

  it("F2/F3: drops whole readings from the end until the section validates and fits, then none", () => {
    const big = (key: string): Dataset => ({ shape: "records", provenance: at(), label: `Lista ${key}`, entity: "order", total: 60,
      fields: [{ key: "note", label: "Shënim", type: "text" }, { key: "more", label: "Më shumë", type: "text" }],
      // About 40 KB each: one fits the stored-blocks bound (64 KiB), two do not.
      rows: Array.from({ length: 60 }, (_, i) => ({ handle: `r${i + 1}`, id: `5e7e7e7e-0000-4000-8000-${key === "a" ? "a" : "b"}${String(i).padStart(11, "0")}`,
        values: { note: `${key} ${i} `.padEnd(290, "x"), more: `${key} ${i} `.padEnd(290, "y") } })) });
    const offer = { ...datasets(), an_big1: big("a"), an_big2: big("b") };
    const answer = answerOf(null);
    const made = withReadData(answer, input([unit(["an_orders"]), unit(["an_big1"]), unit(["an_big2"])], { datasets: offer }));
    // Each big list is valid on its own (it is shown alone below); together they pass the size bound.
    expect(withReadData(answer, input([unit(["an_big1"])], { datasets: offer })).outcome.dispositions).toEqual({ an_big1: "sectioned" });
    expect(made.outcome.dispositions.an_orders).toBe("sectioned");
    expect(made.outcome.dispositions.an_big1).toBe("sectioned");
    expect(made.outcome.dispositions.an_big2).toMatch(/^not_retained:(bytes|invalid)$/);
    expect(new TextEncoder().encode(JSON.stringify(made.reply.blocks)).length).toBeLessThanOrEqual(MAX_BLOCKS_BYTES);
    expect(made.reply.message).toBe(answer.message);
    // Nothing fits: the reply is unchanged.
    const none = withReadData(answer, input([unit(["an_big1", "an_big2"])], { datasets: offer }));
    expect(none.reply).toBe(answer);
    expect(none.outcome.dispositions["an_big1,an_big2"]).toMatch(/^not_retained:(bytes|invalid)$/);
  });

  it("never stores a dataset of another business", () => {
    const made = withReadData(answerOf(null), input([unit(["an_other"])]));
    expect(made.outcome.dispositions).toEqual({ an_other: "not_retained:invalid" });
  });
});

describe("text, history and copy are unchanged, wherever the section is placed", () => {
  const cases: [string, () => { message: string; blocks?: MessageBlock[] }][] = [
    ["surface and Sources", () => formatOwnerReply("Porositë u rritën.", [answerSurface("an_orders"), sources], BUSINESS)],
    ["narrative", () => { const s = answerSurface("an_orders", datasets(), "Porositë u rritën këtë muaj, sidomos në fundjavë."); return formatOwnerReply("Porositë u rritën këtë muaj, sidomos në fundjavë.", [s], BUSINESS); }],
    ["surface without Sources (a legitimate trailing surface)", () => formatOwnerReply("Porositë u rritën.", [answerSurface("an_orders")], BUSINESS)],
    ["Markdown caption and surface", () => formatOwnerReply("**Porositë** u rritën.", [answerSurface("an_orders")], BUSINESS)],
    ["shortened answer", () => formatOwnerReply("Përgjigjja e shkurtër.", [sources], BUSINESS, true)],
    ["text only", () => formatOwnerReply("Vetëm tekst.", [], BUSINESS)],
  ];
  for (const [name, make] of cases) it(name, () => {
    const answer = make();
    const made = withReadData(answer, input([unit(["an_units"])]));
    expect(made.reply.blocks!.length).toBe((answer.blocks?.length ?? 0) + 1);
    // The stored text, the model's history of it and what copy gives are the answer's own, byte for byte.
    expect(made.reply.message).toBe(answer.message);
    expect(modelHistory([{ role: "assistant", content: made.reply.message, kind: "reply" } as never])).toEqual(modelHistory([{ role: "assistant", content: answer.message, kind: "reply" } as never]));
    // The caption shown above the blocks is today's.
    expect(blockCaption(made.reply.message, parseBlocks(made.reply.blocks))).toBe(blockCaption(answer.message, parseBlocks(answer.blocks)));
    // Stored and read back: the section stays whole, in its place.
    const stored = storableBlocks(made.reply.blocks, BUSINESS);
    expect(stored).toEqual(made.reply.blocks);
    expect(sectionOf(stored).root).toBe("read_data");
  });

  it("renders the section closed, under its own heading, after the Sources block", () => {
    const made = withReadData(formatOwnerReply("Porositë u rritën.", [answerSurface("an_orders"), sources], BUSINESS), input([unit(["an_units"])]));
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: made.reply.message, blocks: made.reply.blocks, slug: "biz" }));
    expect(html.indexOf("Burimet")).toBeLessThan(html.indexOf("Të dhëna shtesë të lexuara"));
    expect(html).toMatch(/<details class="presentation-section presentation-collapsible"><summary><h3>Të dhëna shtesë të lexuara<\/h3>/);
    expect(html).not.toMatch(/<details[^>]* open/);
  });
});

describe("progressive continuity: an answer without a visual of its own keeps the readings open, in its place", () => {
  const table: DataBlock = { type: "table", version: 1, title: "Produktet", total: 1, partial: false, columns: [{ key: "n", label: "Emri" }], rows: [{ cells: { n: "A" } }] };
  const render = (reply: { message: string; blocks?: MessageBlock[] }) =>
    renderToStaticMarkup(createElement(AssistantMessageBody, { content: reply.message, blocks: reply.blocks, slug: "biz" }));

  it("text and Sources: open, after the text and before Sources; caption, message and history unchanged; nothing repeated", () => {
    const answer = formatOwnerReply("Porositë u rritën këtë muaj.", [sources], BUSINESS);
    const made = withReadData(answer, input([unit(["an_orders"]), unit(["an_units"])]));
    const blocks = made.reply.blocks!;
    expect(blocks.map(b => b.type === "surface" ? b.root : b.type)).toEqual([...(answer.blocks ?? []).filter(b => b.type !== "metrics").map(b => b.type), "read_data", "metrics"]);
    expect(sectionOf(blocks).components[0]).toEqual({ id: "read_data", type: "section", heading: "Të dhëna shtesë të lexuara", children: ["rd_1", "rd_2"] });
    expect(made.reply.message).toBe(answer.message);
    expect(blockCaption(made.reply.message, parseBlocks(blocks))).toBe(blockCaption(answer.message, parseBlocks(answer.blocks)));
    const html = render(made.reply);
    expect(html).not.toContain("<details");
    expect(html.indexOf("Të dhëna shtesë të lexuara")).toBeLessThan(html.indexOf("Burimet"));
    // Each reading once: the caption text above is the answer's own, never the section's text form.
    expect(html.split("Porosi këtë muaj").length - 1).toBe(1);
    expect(storableBlocks(blocks, BUSINESS)).toEqual(blocks);
  });

  it("currency values and Sources stay together after it; a reading the values show whole is not repeated", () => {
    const parts: MetricsBlock = { type: "metrics", version: 1, title: "Vlerat", items: [{ label: "Të ardhura · ALL", value: 120000 }] };
    const answer = formatOwnerReply("Të ardhurat sipas monedhës.", [parts, sources], BUSINESS);
    const made = withReadData(answer, input([unit(["an_rev_all", "an_rev_eur"]), unit(["an_units"])], { shown: ["an_rev_all", "an_rev_eur"] }));
    expect(made.outcome.dispositions).toEqual({ "an_rev_all,an_rev_eur": "bound", an_units: "sectioned" });
    expect(made.reply.blocks!.slice(-3).map(b => b.type === "surface" ? b.root : (b as MetricsBlock).title)).toEqual(["read_data", "Vlerat", "Burimet"]);
    expect(blockCaption(made.reply.message, parseBlocks(made.reply.blocks))).toBe(blockCaption(answer.message, parseBlocks(answer.blocks)));
  });

  it("an answer with a visual of its own (a table) keeps today's closed section after Sources", () => {
    const answer = formatOwnerReply("Produktet.", [table, sources], BUSINESS);
    const made = withReadData(answer, input([unit(["an_orders"])]));
    expect(made.reply.blocks!.slice(0, -1)).toEqual(answer.blocks);
    expect(sectionOf(made.reply.blocks).components[0]).toMatchObject({ collapsed: true });
    expect(render(made.reply)).toMatch(/<details class="presentation-section presentation-collapsible">/);
  });

  it("nothing admitted, nothing placed: a reading of another business or one never sent leaves the reply as it was", () => {
    const answer = formatOwnerReply("Porositë.", [sources], BUSINESS);
    expect(withReadData(answer, input([unit(["an_other"])])).reply).toBe(answer);
    expect(withReadData(answer, input([unit(["an_orders"], 2)], { modelStarted: 2 })).reply).toBe(answer);
  });

  it("a historical reply (section last, closed) still shows today's caption", () => {
    const answer = formatOwnerReply("Porositë.", [sources], BUSINESS);
    const closed = withReadData(formatOwnerReply("Porositë.", [table, sources], BUSINESS), input([unit(["an_orders"])])).reply.blocks!.at(-1)!;
    const stored = { message: answer.message, blocks: [...answer.blocks!, closed] };
    expect(blockCaption(stored.message, parseBlocks(stored.blocks))).toBe(blockCaption(answer.message, parseBlocks(answer.blocks)));
  });
});

describe("section identification: position decides only the caption form, and never changes a reply without a section", () => {
  /** Today's blockCaption (a72e2604), rebuilt from exported parts as the reference: a narrative's stored text is what
   * blockReply stores for those blocks (formatOwnerReply with a plain summary); otherwise the two appendix forms. */
  const legacy = (content: string, blocks: MessageBlock[]) => {
    const data = blocks.filter(block => block.type !== "rich_text") as DataBlock[];
    if (data.some(b => b.type === "surface" && b.narrative)) return content === formatOwnerReply("x", data, BUSINESS).message ? "" : content;
    const text = data.map(blockText).join("\n\n");
    const appendix = (max: number) => text ? "\n\n" + (text.length <= max ? text : text.slice(0, max - 1) + "…") : "";
    for (const a of [appendix(8000), appendix(8000 - NOTICE_RESERVE)]) if (a && content.endsWith(a)) return content.slice(0, -a.length);
    return content;
  };
  const twoSurfaces = () => {
    const a = answerSurface("an_orders"), b = answerSurface("an_rev_all");
    return formatOwnerReply("Dy pamje.", [a, b], BUSINESS);
  };
  /** A model composition whose ids are the server's own (read_data, read_unit, rd_1): accepted as today, treated as today. */
  const modelIds = () => {
    const made = composedSurface({ root: "read_data", components: [{ id: "read_data", type: "section", heading: "Të dhëna shtesë të lexuara", collapsed: true, children: ["rd_1"] },
      { id: "rd_1", type: "metric", data: "an_orders", delta: false }] }, datasets(), BUSINESS);
    if (!made.ok) throw new Error(JSON.stringify(made.issues));
    return formatOwnerReply("Pamja e modelit.", [made.surface], BUSINESS);
  };
  const historical = () => ({ message: "Një përgjigje e vjetër pa shtojcë teksti.", blocks: storableBlocks([answerSurface("an_orders")], BUSINESS) });
  const replies: [string, () => { message: string; blocks?: MessageBlock[] }][] = [
    ["switch-off, surface then Sources", () => formatOwnerReply("Porositë.", [answerSurface("an_orders"), sources], BUSINESS)],
    ["no Sources: a legitimate trailing non-narrative surface", () => formatOwnerReply("Porositë.", [answerSurface("an_orders")], BUSINESS)],
    ["table then surface, no Sources", () => formatOwnerReply("Porositë.", [{ type: "table", version: 1, title: "T", total: 1, partial: false, columns: [{ key: "n", label: "N" }], rows: [{ cells: { n: "1" } }] }, answerSurface("an_orders")], BUSINESS)],
    ["two surfaces", twoSurfaces],
    ["model-generated ids equal to the server's", modelIds],
    ["historical reply whose text has no appendix", historical],
    ["narrative", () => formatOwnerReply("x", [answerSurface("an_orders", datasets(), "Porositë u rritën këtë muaj.")], BUSINESS)],
    ["shortened answer with Sources", () => formatOwnerReply("Përgjigjja e shkurtër.", [answerSurface("an_orders"), sources], BUSINESS, true)],
  ];
  for (const [name, make] of replies) it(name, () => {
    const reply = make();
    const blocks = parseBlocks(reply.blocks);
    // Today's caption form matches first whenever it matched before, so the second form never applies to these replies.
    expect(blockCaption(reply.message, blocks)).toBe(legacy(reply.message, blocks));
    // No block is relabelled: the panel renders exactly the stored blocks, with no text added by position.
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: reply.message, blocks: reply.blocks, slug: "biz" }));
    expect(html).not.toContain("nuk shfaqet në përgjigjen kryesore");
    if (name.startsWith("model")) expect(withReadData(reply, input([unit(["an_orders"])])).outcome.dispositions).toEqual({ an_orders: "bound" });
  });

  it("unitKey is order-independent", () => expect(unitKey(["b", "a"])).toBe(unitKey(["a", "b"])));
});

describe("currencyParts: the readings the currency block shows whole (review F1)", () => {
  const reading = (n: number, ids: string[]) => ({ ids, label: `R${n}`, complete: true,
    totals: Array.from({ length: n }, (_, i) => ({ currency: `C${i}`, value: i })) });

  it("lists a reading's dataset ids only when every one of its totals is an item; never a reading the surface binds", () => {
    const turn = { readings: [reading(2, ["a1", "a2"]), reading(5, ["b1", "b2"]), reading(2, ["c1", "c2"]), reading(2, ["d1", "d2"])] };
    const out = currencyParts(turn, new Set(["a1", "a2"]));
    // b (5 items) and c (2) fit in the 8 items; d's totals are cut, so d is not shown whole and stays unbound.
    expect(out.block!.items).toHaveLength(8);
    expect(out.listed).toEqual(["b1", "b2", "c1", "c2"]);
    expect(currencyParts({ readings: [reading(2, ["a1", "a2"])] }, new Set(["a1", "a2"]))).toEqual({ block: null, listed: [] });
  });
});
