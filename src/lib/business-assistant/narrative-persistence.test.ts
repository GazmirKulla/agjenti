import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { blockCaption, blockReply, blockText, narrativeFits, parseBlocks, REPLY_TEXT_MAX, SHORT_ANSWER_NOTICE, type DataBlock, type MessageBlock, type MetricsBlock } from "./blocks";
import { formatOwnerReply, replySummary } from "./format-reply";
import { referencedEvidence } from "./citations";
import { modelHistory } from "./persistence-model";
import { composedSurface } from "@/lib/presentation/composition";
import { surfaceText } from "@/lib/presentation/text";
import type { Dataset, Surface } from "@/lib/presentation/protocol";

/**
 * P1.1: a composed narrative's stored text (assistant_messages.content: history, copy, the model's next input, clients
 * without the renderer) holds every prose component whole and once. Deterministic synthetic fixtures only.
 */
const BUSINESS = "5e7e7e7e-0000-4000-8000-00000000b001", OTHER = "5e7e7e7e-0000-4000-8000-00000000b002";
const at = (reader: string, partial = false) => ({ reader, businessId: BUSINESS, generatedAt: "2026-12-11T09:30:00Z", timezone: "Europe/Tirane", partial, synthetic: true as const });
const id = (n: number) => `5e7e7e7e-0000-4000-8000-0000000004${String(n).padStart(2, "0")}`;

/** A records dataset of `rows` rows whose text form is about `rows × 300` characters, and a scalar. */
const offer = (rows: number, partial = false): Record<string, Dataset> => ({
  month_orders: { shape: "scalar", provenance: at("synthetic.orders_month"), label: "Porosi këtë muaj", unit: "count", value: 48, previous: 39 },
  questions: { shape: "records", provenance: at("synthetic.questions", partial), label: "Pyetjet e klientëve sipas produktit", entity: "product", total: rows,
    fields: [{ key: "name", label: "Produkti", type: "text" }, { key: "note", label: "Pyetja", type: "text" }, { key: "asked", label: "Herë", type: "count" }],
    rows: Array.from({ length: rows }, (_, i) => ({ handle: `r${i + 1}`, id: id(i), values: { name: `Produkti ${i}`, note: `Sa kushton dërgesa për ${i}? `.padEnd(250, "ç"), asked: i + 1 } })) },
});

/** A narrative: the table, then each paragraph, a metric between the first and the rest. */
function narrative(paragraphs: string[], rows = 4, extra: ({ id: string } & Record<string, unknown>)[] = [], partial = false): Surface {
  const prose = paragraphs.map((text, i) => ({ id: `p${i}`, type: "prose", text }));
  const children = ["t", ...(prose.length ? [prose[0].id, "m", ...prose.slice(1).map(p => p.id)] : ["m"]), ...extra.slice(0, 1).map(c => c.id)];
  const made = composedSurface({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children },
    { id: "t", type: "table", data: "questions", fields: ["name", "note", "asked"], rows: null }, { id: "m", type: "metric", data: "month_orders", delta: true }, ...prose, ...extra] },
  offer(rows, partial), BUSINESS);
  if (!made.ok) throw new Error(JSON.stringify(made.issues));
  return made.surface;
}
const paragraph = (n: number, length: number) => `Vëzhgimi ${n}: klientët pyesin më shpesh për dërgesën. `.padEnd(length - 1, "ë") + ".";
/** finish(): the joined prose is the summary handed to formatOwnerReply, with the reply's other blocks. */
const store = (surface: Surface, others: DataBlock[] = []) => formatOwnerReply(
  surface.components.flatMap(c => c.type === "prose" ? [c.text] : []).join("\n\n"), [surface, ...others], BUSINESS);
const sources = (n: number): MetricsBlock => ({ type: "metrics", version: 1, title: "Burimet", items: Array.from({ length: n }, (_, i) => ({ label: `${i + 1}. Biseda ${i + 1}`, value: null, note: "Fakt i verifikuar" })) });
const occurrences = (text: string, part: string) => text.split(part).length - 1;

/** The stored text before this change, byte for byte: the summary cut to fit, then every block's text form (≤ 8,000). */
function legacyMessage(summary: string, blocks: MessageBlock[]) {
  const text = blocks.filter(b => b.type !== "rich_text").map(blockText).join("\n\n");
  const appendix = text ? "\n\n" + (text.length <= 8000 ? text : text.slice(0, 7999) + "…") : "";
  return summary.slice(0, REPLY_TEXT_MAX - appendix.length) + appendix;
}
const proseOf = (surface: Surface) => surface.components.flatMap(c => c.type === "prose" ? [replySummary(c.text)] : []);

describe("narrative persistence", () => {
  it("stores a short narrative once, in reading order, with the data it explains", () => {
    const surface = narrative(["Pyetjet për dërgesën janë më të shpeshtat.", "Porositë u rritën këtë muaj."], 2);
    const out = store(surface);
    expect(out.message).toBe(surfaceText(surface));
    expect(out.message.indexOf("Pyetjet për dërgesën")).toBeGreaterThan(out.message.indexOf("Produkti 1"));
    expect(out.message.indexOf("Porositë u rritën")).toBeGreaterThan(out.message.indexOf("Porosi këtë muaj: 48"));
    for (const p of proseOf(surface)) expect(occurrences(out.message, p)).toBe(1);
    // Before: every paragraph was stored twice (the summary, then the text form that repeats it).
    for (const p of proseOf(surface)) expect(occurrences(legacyMessage(proseOf(surface).join("\n\n"), out.blocks as DataBlock[]), p)).toBe(2);
  });

  it("keeps a long narrative whole beside the largest data appendix, where it used to be cut silently", () => {
    const surface = narrative([1, 2, 3, 4].map(n => paragraph(n, 1999)), 60);
    const out = store(surface, [sources(8)]);
    const prose = proseOf(surface), joined = prose.join("\n\n");
    expect(joined.length).toBeGreaterThan(7000);
    expect(out.message.length).toBeLessThanOrEqual(REPLY_TEXT_MAX);
    for (const p of prose) expect(occurrences(out.message, p)).toBe(1);
    // The data that did not fit is marked, not dropped silently; the sources are kept whole.
    expect(out.message).toContain("\n…");
    expect(out.message).toContain(blockText(sources(8)));
    const legacy = legacyMessage(joined, out.blocks as DataBlock[]);
    expect(legacy.startsWith(joined)).toBe(false); // the old text cut the narrative
    expect(out.message.length).toBeLessThanOrEqual(legacy.length);
  });

  it("holds the exact bound: the words that fit are stored whole, one character more is not shown", () => {
    const words = (lengths: number[]) => narrative(lengths.map((l, n) => paragraph(n, l)), 60);
    // Six paragraphs, each counted with its separator: 5 × 1,995 + 1,993 + 6 × 2 = 11,980 = 12,000 − 20 (4 per block,
    // MAX_BLOCKS 5).
    const fits = words([1995, 1995, 1995, 1995, 1995, 1993]);
    expect(narrativeFits(fits)).toBe(true);
    const out = store(fits, [sources(8)]);
    expect(out.message.length).toBeLessThanOrEqual(REPLY_TEXT_MAX);
    for (const p of proseOf(fits)) expect(occurrences(out.message, p)).toBe(1);
    expect(narrativeFits(words([1995, 1995, 1995, 1995, 1995, 1994]))).toBe(false);
    // Without the blocks (over 64 KiB or refused) the joined prose alone is the summary, and it fits too.
    expect(proseOf(fits).join("\n\n").length).toBeLessThanOrEqual(REPLY_TEXT_MAX);
  });

  it("counts headings and the partial-data notice as words, and keeps them", () => {
    const section = { id: "s", type: "section", heading: "Çfarë nuk dimë", children: ["q"] };
    const surface = narrative(["Pyetjet janë të shpeshta."], 60, [section, { id: "q", type: "prose", text: "Nuk dimë nëse pyetjet ulin shitjet." }], true);
    const out = store(surface);
    for (const line of ["Çfarë nuk dimë", "Nuk dimë nëse pyetjet ulin shitjet.", "Të dhëna të paplota."]) expect(out.message).toContain(line);
  });

  it("stores Markdown prose as plain text, keeps multilingual text and customers' words exactly", () => {
    const quote = "“A e dërgoni në Durrës? 🙏 Kur arrin?”";
    const surface = narrative([`**Vëzhgim:** një klient shkruan ${quote} [1]`, "- Dërgesa\n- Çmimi", "顧客は配送について質問しています。"], 3);
    const out = store(surface, [sources(1)]);
    expect(out.message).toContain(`Vëzhgim: një klient shkruan ${quote} [1]`);
    expect(out.message).not.toContain("**");
    expect(out.message).toContain("顧客は配送について質問しています。");
    expect(out.message).toContain("Burimet\n1. Biseda 1");
  });

  it("gives history and copy the whole narrative; the panel shows the surface in place of the text", () => {
    const surface = narrative([1, 2, 3, 4, 5].map(n => paragraph(n, 1999)), 60);
    const out = store(surface);
    const stored = parseBlocks(JSON.parse(JSON.stringify(out.blocks)));
    const [history] = modelHistory([{ role: "assistant", content: out.message, kind: "reply" } as never]);
    for (const p of proseOf(surface)) expect(occurrences(history.content, p)).toBe(1);
    expect(blockCaption(out.message, stored)).toBe("");
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: out.message, blocks: stored, slug: "zana" }));
    expect(html).toContain("presentation-surface");
    expect(occurrences(html, "Vëzhgimi 3")).toBe(1);
  });

  it("reads a message stored before this change as it was: content untouched, the surface shown once", () => {
    const surface = narrative([1, 2, 3].map(n => paragraph(n, 1999)), 60);
    const blocks = store(surface).blocks as DataBlock[];
    const legacy = legacyMessage(proseOf(surface).join("\n\n"), blocks);
    const stored = parseBlocks(JSON.parse(JSON.stringify(blocks)));
    expect(blockCaption(legacy, stored)).toBe(legacy);
    expect(modelHistory([{ role: "assistant", content: legacy, kind: "reply" } as never])[0].content).toBe(legacy);
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: legacy, blocks: stored, slug: "zana" }));
    expect(occurrences(html, "Vëzhgimi 2")).toBe(1);
    // A text-only reader of the stored blocks gets the same text a new reply stores.
    expect(blockReply("", stored, BUSINESS).message).toBe(store(surface).message);
  });

  it("leaves replies without a narrative exactly as before", () => {
    const made = composedSurface({ root: "t", components: [{ id: "t", type: "table", data: "questions", fields: ["name", "asked"], rows: null }] }, offer(60), BUSINESS);
    if (!made.ok) throw new Error("fixture");
    expect(made.surface.narrative).toBeUndefined();
    const summary = Array(500).fill("Ja pyetjet.").join(" ");
    for (const blocks of [[made.surface], [made.surface, sources(8)], [sources(3)]] as DataBlock[][]) {
      const out = formatOwnerReply(summary, blocks, BUSINESS);
      expect(out.message).toBe(legacyMessage(summary, out.blocks!.filter(b => b.type !== "rich_text") as DataBlock[]));
      expect(summary.startsWith(blockCaption(out.message, out.blocks!))).toBe(true);
    }
  });

  it("stores a narrative only for the business it was read for", () => {
    const surface = narrative(["Pyetjet janë të shpeshta."], 2);
    const out = formatOwnerReply("Pyetjet janë të shpeshta.", [surface], OTHER);
    expect(out.blocks ?? []).toEqual([]);
    expect(out.message).toBe("Pyetjet janë të shpeshta.");
  });

  it("measures: the stored text is never longer than before and keeps every word (deterministic fixtures)", () => {
    const cases = [
      { name: "short, small data", surface: narrative(["Një paragraf i shkurtër."], 2) },
      { name: "short, large data", surface: narrative(["Një paragraf i shkurtër."], 60) },
      { name: "3,998 prose, large data", surface: narrative([paragraph(1, 1999), paragraph(2, 1997)], 60) },
      { name: "6,000 prose, small data", surface: narrative([1, 2, 3].map(n => paragraph(n, 1999)), 4) },
      { name: "10,000 prose, large data", surface: narrative([1, 2, 3, 4, 5].map(n => paragraph(n, 1999)), 60) },
    ];
    const rows = cases.map(({ name, surface }) => {
      const out = store(surface, [sources(4)]);
      const joined = proseOf(surface).join("\n\n");
      const legacy = legacyMessage(joined, out.blocks!.filter(b => b.type !== "rich_text") as DataBlock[]);
      const whole = (text: string) => proseOf(surface).every(p => text.includes(p));
      return { name, prose: joined.length, before: legacy.length, after: out.message.length, beforeWhole: legacy.startsWith(joined), afterWhole: whole(out.message) };
    });
    for (const r of rows) { expect(r.after).toBeLessThanOrEqual(r.before); expect(r.afterWhole).toBe(true); }
    // Before, the narrative was cut from about 3,998 characters beside a large appendix and about 6,000 beside little data.
    expect(rows.map(r => r.beforeWhole)).toEqual([true, true, true, false, false]);
    console.info(JSON.stringify(rows));
  });

  it("keeps a 3,998-character message whole with the short-answer notice beside the largest appendix", () => {
    const message = "ë".repeat(3998);
    const table = narrative(["x"], 60).data.questions;
    const made = composedSurface({ root: "t", components: [{ id: "t", type: "table", data: "questions", fields: ["name", "note", "asked"], rows: null }] }, { questions: table }, BUSINESS);
    if (!made.ok) throw new Error("fixture");
    const out = formatOwnerReply(message, [made.surface, sources(8)], BUSINESS, true);
    expect(out.message.length).toBeLessThanOrEqual(REPLY_TEXT_MAX);
    expect(out.message.startsWith(`${message}\n\n${SHORT_ANSWER_NOTICE}\n\n`)).toBe(true);
    expect(out.message.endsWith("…")).toBe(true); // the data's text form gave the room, marked
    expect(blockCaption(out.message, out.blocks!)).toBe(`${message}\n\n${SHORT_ANSWER_NOTICE}`);
    // Without the notice nothing changes.
    expect(formatOwnerReply(message, [made.surface, sources(8)], BUSINESS).message.startsWith(`${message}\n\n${blockText(made.surface).slice(0, 20)}`)).toBe(true);
  });

  it("reads which evidence a text references: known cite and quote markers only, in any language", () => {
    const turn = { citations: new Map([["c1", { marker: "c1" }], ["c2", { marker: "c2" }]]), quotes: new Map([["q1", { text: "…", cite: "c2" }]]) } as never;
    expect([...referencedEvidence("Dërgesa vonohet [c1] dhe një klient shkruan [q1]. Fabricated [c9] [q7].", turn)].sort()).toEqual(["c1", "q1"]);
    expect([...referencedEvidence("顧客は配送について質問しています [c2]", turn)]).toEqual(["c2"]);
    expect(referencedEvidence("Pa burime.", turn).size).toBe(0);
  });
});
