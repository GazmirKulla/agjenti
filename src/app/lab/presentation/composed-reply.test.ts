import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import { parseBlocks } from "@/lib/business-assistant/blocks";
import { answerContract, composedSurface } from "@/lib/presentation/composition";
import { LAB_BUSINESS, OTHER_BUSINESS } from "@/lib/presentation/lab";
import { LAB_OFFER, LAB_REPLIES } from "./lab-compositions";
import type { Dataset, Surface } from "@/lib/presentation/protocol";
import { collectDatasets, describeOffer, findingSupportId } from "@/lib/business-assistant/reader-datasets";
import { matching, otherCurrencies } from "@/components/business-assistant/presentation-surface";

const reply = (key: string) => LAB_REPLIES.find(r => r.key === key)!;
const compose = (key: string) => { const r = reply(key); return composedSurface(r.composition, r.offer ?? LAB_OFFER, LAB_BUSINESS); };
const surfaceOf = (key: string) => { const made = compose(key); if (!made.ok) throw new Error(JSON.stringify(made.issues)); return made.surface; };
const render = (message: string, surface: Surface | null) => {
  const out = formatOwnerReply(message, surface ? [surface] : [], LAB_BUSINESS);
  return renderToStaticMarkup(createElement(AssistantMessageBody, { content: out.message, blocks: out.blocks, slug: "lab" }));
};

describe("composed replies (Generative UI, synthetic lab offer)", () => {
  it("presents the same offer in different valid ways, each bound only to the datasets it uses", () => {
    const composed = ["g2_metric", "g3_compare", "g4_ranking", "g5_table", "g6_mix", "g7_full", "g10_partial"].map(surfaceOf);
    const kinds = composed.map(s => s.components.map(c => c.type).filter(t => !["stack", "grid", "section"].includes(t)).sort().join(","));
    expect(new Set(kinds).size).toBe(composed.length);
    // The ranking, the table and the comparison bind one and the same records dataset.
    for (const key of ["g3_compare", "g4_ranking", "g5_table"]) expect(Object.keys(surfaceOf(key).data)).toEqual(["top_products"]);
    expect(Object.keys(surfaceOf("g6_mix").data).sort()).toEqual(["daily_orders", "month_customers", "month_orders"]);
    for (const s of composed) expect(s.narrative).toBe(true);
  });

  it("refuses what the contract does not offer, and the reply keeps its text", () => {
    expect(compose("g9_invalid")).toEqual({ ok: false, issues: [{ code: "contract" }] });
    const literal = { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["m"] }, { id: "m", type: "metric", data: 48, delta: true }] };
    expect(composedSurface(literal, LAB_OFFER, LAB_BUSINESS).ok).toBe(false);
    // A heading with a number of the model's own is dropped; the bound metric still shows.
    const digits = { root: "root", components: [{ id: "root", type: "section", heading: "Fitimi u rrit 40%", children: ["m"] }, { id: "m", type: "metric", data: "month_orders", delta: true }] };
    const kept = composedSurface(digits, LAB_OFFER, LAB_BUSINESS);
    expect(kept.ok && kept.surface.components.find(c => c.type === "section")).toEqual({ id: "root", type: "section", children: ["m"] });
    const html = render("Porositë janë rritur këtë muaj.", null);
    expect(html).toContain("Porositë janë rritur këtë muaj.");
    expect(html).not.toContain("presentation-surface");
  });

  it("refuses a composition over another business's data, and prose alone with nothing bound", () => {
    expect(composedSurface(reply("g2_metric").composition, LAB_OFFER, OTHER_BUSINESS)).toMatchObject({ ok: false, issues: expect.arrayContaining([{ code: "tenant_mismatch", at: "month_orders" }]) });
    const prose = { root: "p", components: [{ id: "p", type: "prose", text: "Vetëm tekst." }] };
    expect(composedSurface(prose, LAB_OFFER, LAB_BUSINESS)).toEqual({ ok: false, issues: [{ code: "no_data_bound" }] });
  });

  it("shows a narrative surface in place of the message, prose and data in reading order, and survives storage", () => {
    const surface = surfaceOf("g6_mix");
    const out = formatOwnerReply(reply("g6_mix").message, [surface], LAB_BUSINESS);
    // Stored and read back as history does: the surface is kept, with its narrative flag.
    const stored = parseBlocks(JSON.parse(JSON.stringify(out.blocks)));
    expect(stored).toContainEqual(expect.objectContaining({ type: "surface", narrative: true }));
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: out.message, blocks: stored, slug: "lab" }));
    const first = html.indexOf("Muaji ishte më i mirë"), metric = html.indexOf("Porosi këtë muaj"), second = html.indexOf("Java e fundit ishte më e forta"), chart = html.indexOf("Porosi sipas javëve");
    expect([first, metric, second, chart].every(i => i >= 0)).toBe(true);
    expect(first < metric && metric < second && second < chart).toBe(true);
    // The message text is the history's plain form; it is not shown twice.
    expect(html.split("klientët e rinj u ulën pak").length).toBe(2);
  });

  it("keeps a report surface built by code below its caption, as before", () => {
    const surface = { ...surfaceOf("g2_metric") };
    delete surface.narrative;
    const html = render("Përmbledhja e muajit.", surface);
    expect(html).toContain("Përmbledhja e muajit.");
  });

  it("says when the data is incomplete", () => {
    expect(render(reply("g10_partial").message, surfaceOf("g10_partial"))).toContain("Të dhëna të paplota");
    expect(render(reply("g10_partial").message, surfaceOf("g10_partial"))).toContain("të paktën");
  });

  it("describes the offer by ids, shapes, labels and bindable keys, without values", () => {
    const described = describeOffer(LAB_OFFER);
    expect(described).toContainEqual({ id: "top_products", shape: "records", label: "Produktet më të shitura këtë muaj", entity: "product", fields: ["name", "units", "orders", "price"], rows: ["r1", "r2", "r3", "r4"] });
    expect(JSON.stringify(described)).not.toContain("2200");
    expect(new TextEncoder().encode(JSON.stringify(modelJsonSchema(answerContract(LAB_OFFER)))).length).toBeLessThan(9000);
  });
});

describe("Step 1a reader datasets", () => {
  const ORDER = "5e7e7e7e-0000-4000-8000-000000000201";
  const cite = { type: "order", id: ORDER, label: "Porosia #1060" };
  it("builds an order's items, total and path from the reader's own facts, labelled by the server", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("order_detail", { status: "read", complete: true, facts: [
      { class: "verified", at: null, cite, values: { number: 1060, items: [{ name: "Foto në Puzzle", quantity: 1 }], total: 2200, currency: "ALL", createdAt: "2026-12-10T09:12:00Z",
        websiteStatus: { label: "Në printim", at: "2026-12-10T16:59:00Z" } } },
      { class: "verified", at: "2026-12-10T11:40:00Z", cite, values: { change: "applied", by: "owner", fields: ["notes"] } },
      { class: "verified", at: "2026-12-11T08:00:00Z", cite, values: { courierEvent: "Marrë nga korrieri" } }] }, LAB_BUSINESS, offer);
    expect(offer.order1060_items).toMatchObject({ shape: "records", label: "Porosia #1060 · artikujt", rows: [{ handle: "r1", id: ORDER, values: { product: "Foto në Puzzle", quantity: 1 } }] });
    expect(offer.order1060_total).toMatchObject({ shape: "scalar", unit: "money", currency: "ALL", value: 2200 });
    const steps = (offer.order1060_timeline as Extract<Dataset, { shape: "steps" }>).steps;
    expect(steps.map(s => s.label.split(" · ")[0].split(":")[0])).toEqual(["Krijuar", "Ndryshim nga ti", "Në faqen e biznesit", "Korrieri"]);
    expect(steps.map(s => s.state)).toEqual(["done", "done", "done", "current"]);
  });

  it("keeps the order's state as now when a change was recorded after it: history first in time order, the current state last", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("order_detail", { status: "read", complete: true, facts: [
      { class: "verified", at: null, cite, values: { number: 1060, items: [], createdAt: "2026-12-10T16:58:00Z", websiteStatus: { label: "Në printim", at: "2026-12-10T16:59:00Z" } } },
      { class: "verified", at: "2026-12-10T18:32:00Z", cite, values: { change: "accepted", by: "website", fields: [] } }] }, LAB_BUSINESS, offer);
    const steps = (offer.order1060_timeline as Extract<Dataset, { shape: "steps" }>).steps;
    // B11 (2026-12-12): the change recorded after the status was shown below the current step, as if it came later.
    expect(steps.map(s => [s.label.split(" · ")[0], s.state])).toEqual([["Krijuar", "done"], ["Ndryshim nga faqja e biznesit", "done"], ["Në faqen e biznesit: Në printim", "current"]]);
    expect(Object.values(offer).every(d => d.provenance.businessId === LAB_BUSINESS && !d.provenance.partial)).toBe(true);
  });

  it("builds nothing from a refused or empty read, and never more than the dataset limit", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("order_detail", { status: "denied", complete: true, facts: [] }, LAB_BUSINESS, offer);
    collectDatasets("lesson", { status: "read", complete: true, facts: [{ class: "lesson", at: null }] }, LAB_BUSINESS, offer);
    expect(offer).toEqual({});
  });

  it("groups follow-ups by their kind's server label, and gives a finding's support as one count with its bound", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("follow_up", { status: "read", complete: false, facts: [
      { class: "verified", at: null, cite: { type: "follow_up", id: "a", label: "Porosia #1002" }, values: { kind: "stalled_order" } },
      { class: "verified", at: null, cite: { type: "follow_up", id: "b", label: "Porosia #1011" }, values: { kind: "stalled_order" } },
      { class: "verified", at: null, cite: { type: "follow_up", id: "c", label: "Klient pa përgjigje" }, values: { kind: "unanswered_customer" } }] }, LAB_BUSINESS, offer);
    expect(offer.follow_ups).toMatchObject({ shape: "distribution", provenance: { partial: true },
      parts: [{ label: "Porosi pa ndryshim", value: 2 }, { label: "Klient pa përgjigje", value: 1 }] });
    collectDatasets("discovery", { status: "read", complete: true, facts: [
      { class: "recurring_observation", at: null, cite: { type: "finding", id: "f", label: "Zbulim nga bisedat · 5 dhjetor 2026" }, values: { support: { customers: 3, ofCustomers: 23, contradictingQuotes: 9 } } }] }, LAB_BUSINESS, offer);
    // One count of supporters, never a split of the customers read: quotes against are not customers, and a count not
    // marked exact is a lower bound, said in the label.
    expect(offer[findingSupportId("f")]).toMatchObject({ shape: "scalar", label: "Zbulim nga bisedat · 5 dhjetor 2026 · klientë që e mbështesin, të paktën", value: 3,
      provenance: { partial: true, evidence: "ai_interpretation" } });
    expect((offer[findingSupportId("f")] as { note?: string }).note).toContain("Klientë që shkruan në atë lexim: 23. Citime kundër: 9.");
  });
});

describe("Step 1b analytics datasets in the same composition pipeline", () => {
  it("composes the analytics builder's ranking and period series, bound by their ids, with their provenance", () => {
    const s = surfaceOf("g11_analytics");
    const shapes = Object.values(s.data).map(d => d.shape).sort();
    expect(shapes).toEqual(["records", "series"]);
    expect(Object.values(s.data).every(d => d.provenance.businessId === LAB_BUSINESS && d.provenance.reader.length > 0)).toBe(true);
    expect(s.narrative).toBe(true);
  });
});

describe("layout ids and placement as a model writes them (live check at Zana Store, 2026-12-11)", () => {
  it("accepts ids outside the protocol's form and a child placed twice, and keeps every binding", () => {
    const raw = { root: "Root", components: [
      { id: "Root", type: "stack", direction: "vertical", children: ["intro-text", "kpi-row", "m-orders"] },
      { id: "intro-text", type: "prose", text: "Porositë u rritën." },
      { id: "kpi-row", type: "grid", columns: 2, children: ["m-orders", "m 2"] },
      { id: "m-orders", type: "metric", data: "month_orders", delta: true },
      { id: "m 2", type: "metric", data: "month_customers", delta: true }] };
    const made = composedSurface(raw, LAB_OFFER, LAB_BUSINESS);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.surface.components.every(c => /^[a-z][a-z0-9_]{0,47}$/.test(c.id))).toBe(true);
    // The metric placed under both the root and the row stays where it was placed first (the row), once.
    const parents = made.surface.components.filter(c => "children" in c && c.children.some(id => id === made.surface.components.find(x => x.type === "metric" && x.data === "month_orders")!.id));
    expect(parents).toHaveLength(1);
    expect(Object.keys(made.surface.data).sort()).toEqual(["month_customers", "month_orders"]);
  });
});

it("takes the one uncontained component as the root when the named root is missing, or stacks several", () => {
  const one = composedSurface({ root: "missing", components: [{ id: "m", type: "metric", data: "month_orders", delta: true }] }, LAB_OFFER, LAB_BUSINESS);
  expect(one.ok && one.surface.root).toBe("m");
  const two = composedSurface({ root: "missing", components: [{ id: "p", type: "prose", text: "Muaji." }, { id: "m", type: "metric", data: "month_orders", delta: true }] }, LAB_OFFER, LAB_BUSINESS);
  expect(two.ok && two.surface.components[0]).toEqual({ id: "root_stack", type: "stack", direction: "vertical", children: ["p", "m"] });
});

describe("acceptance remediation (2026-12-12): every part of a result, order path and labels", () => {
  const scalar = (currency: string, value: number): Dataset => ({ shape: "scalar", provenance: { reader: "assistant.reader.analytics", businessId: LAB_BUSINESS, generatedAt: "2026-12-12T00:39:00Z", timezone: "Europe/Tirane", partial: false },
    label: "Vlera e porosive, 1 dhjetor 2026 – 12 dhjetor 2026", unit: "money", currency, value });
  const ranking = (currency: string): Dataset => ({ shape: "records", provenance: { reader: "assistant.reader.analytics", businessId: LAB_BUSINESS, generatedAt: "2026-12-12T00:39:00Z", partial: false },
    label: "Vlera e produkteve", entity: "product", total: 2, fields: [{ key: "name", label: "Produkti", type: "text" }, { key: "value", label: "Vlera", type: "money", currency }],
    rows: [1, 2].map(n => ({ handle: `r${n}`, id: `5e7e7e7e-0000-4000-8000-0000000003${currency === "ALL" ? 1 : 2}${n}`, values: { name: n === 1 ? "A" : "B", value: 15 - 5 * n } })) });
  const offer = { an_all: scalar("ALL", 56950), an_eur: scalar("EUR", 363), rk_all: ranking("ALL"), rk_eur: ranking("EUR") };
  const parts = { an_all: ["an_eur"], an_eur: ["an_all"], rk_all: ["rk_eur"], rk_eur: ["rk_all"] };
  const composition = (root: string, components: Record<string, unknown>[]) => ({ root, components });

  it("a metric bound alone at the root becomes a stack of every part; the result says which were added", () => {
    const made = composedSurface(composition("v", [{ id: "v", type: "metric", data: "an_all", delta: false }]), offer, LAB_BUSINESS, t => t, {}, parts);
    if (!made.ok) throw new Error(JSON.stringify(made.issues));
    expect(Object.keys(made.surface.data).sort()).toEqual(["an_all", "an_eur"]);
    expect(made.completed).toEqual(["an_eur"]);
    expect(made.surface.components.find(c => c.id === made.surface.root)).toMatchObject({ type: "stack" });
  });

  it("a ranking of one currency gets the other's ranking with its own rows, never the first one's handles", () => {
    const made = composedSurface(composition("root", [{ id: "root", type: "stack", direction: "vertical", children: ["t"] },
      { id: "t", type: "comparison", data: "rk_all", rows: ["r1", "r2"], fields: ["value"] }]), offer, LAB_BUSINESS, t => t, {}, parts);
    if (!made.ok) throw new Error(JSON.stringify(made.issues));
    const copy = made.surface.components.find(c => "data" in c && c.data === "rk_eur") as { type: string; rows: string[] };
    expect(copy).toMatchObject({ type: "comparison", rows: ["r1", "r2"] });
    expect(made.surface.data.rk_eur).toBeDefined();
  });

  it("with no room beside it, the bound part and the added one share one stack in its place", () => {
    const children = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const made = composedSurface(composition("root", [{ id: "root", type: "stack", direction: "vertical", children: [...children.slice(0, 11), "v"] },
      ...children.slice(0, 11).map(id => ({ id, type: "prose", text: "Tekst." })), { id: "v", type: "metric", data: "an_eur", delta: false }]), offer, LAB_BUSINESS, t => t, {}, parts);
    if (!made.ok) throw new Error(JSON.stringify(made.issues));
    const root = made.surface.components.find(c => c.id === "root") as { children: string[] };
    expect(root.children).toHaveLength(12);
    expect(made.surface.components.find(c => c.id === root.children[11])).toMatchObject({ type: "stack", children: ["v", expect.any(String)] });
    expect(Object.keys(made.surface.data).sort()).toEqual(["an_all", "an_eur"]);
  });

  it("history and copy text keep every part, the coverage notes and the incomplete mark", () => {
    const uncovered: Dataset = { ...scalar("ALL", 56950), previousNote: "Pa krahasim: periudha e mëparshme nuk mbulohet nga të dhënat (e panjohur, jo zero).",
      note: "Të dhënat nisin brenda periudhës.", provenance: { ...scalar("ALL", 0).provenance, partial: true } } as Dataset;
    const made = composedSurface(composition("v", [{ id: "v", type: "metric", data: "an_all", delta: true }]), { ...offer, an_all: uncovered }, LAB_BUSINESS, t => t, {}, parts);
    if (!made.ok) throw new Error(JSON.stringify(made.issues));
    const stored = parseBlocks(JSON.parse(JSON.stringify([made.surface])));
    expect(stored).toHaveLength(1);
    const text = formatOwnerReply("Vlera.", stored as Parameters<typeof formatOwnerReply>[1], LAB_BUSINESS).message;
    expect(text).toMatch(/56[^\n]*ALL[^\n]*nisin brenda periudhës[^\n]*Pa krahasim/);
    expect(text).toMatch(/363[^\n]*EUR/);
    expect(text).toContain("Të dhëna të paplota.");
  });

  it("a changed period read again shows every currency of the new read, never one as the whole", () => {
    const read = [scalar("ALL", 1), scalar("EUR", 2), scalar("USD", 3), ranking("EUR")];
    expect(matching(offer.an_all, read)).toBe(read[0]);
    expect(otherCurrencies(offer.an_all, read)).toEqual([read[1], read[2]]);
    expect(otherCurrencies({ ...offer.an_all, currency: undefined } as Dataset, read)).toEqual([]);
  });

  it("offers the parts of one analytics reading together or not at all, and records them", () => {
    const into: Record<string, Dataset> = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`x${i}`, scalar("ALL", i)]));
    const turn = { parts: {} as Record<string, string[]> };
    const read = { status: "read" as const, complete: true, facts: [{ class: "verified" as const, at: null }], datasets: { an_all: offer.an_all, an_eur: offer.an_eur } };
    collectDatasets("analytics", read, LAB_BUSINESS, into, undefined, turn);
    expect(Object.keys(into)).toHaveLength(7); // one more would fit, two do not: neither is offered alone
    const room: Record<string, Dataset> = {};
    collectDatasets("analytics", read, LAB_BUSINESS, room, undefined, turn);
    expect(Object.keys(room).sort()).toEqual(["an_all", "an_eur"]);
    expect(turn.parts).toEqual({ an_all: ["an_eur"], an_eur: ["an_all"] });
    expect(describeOffer(room, new Set(), turn.parts)).toEqual([expect.objectContaining({ id: "an_all", currency: "ALL", partsWith: ["an_eur"] }), expect.objectContaining({ id: "an_eur", currency: "EUR", partsWith: ["an_all"] })]);
  });

  it("orders the path by the moment itself, whatever its written form, and dates it in the business's zone (B11)", () => {
    const cite = { type: "order", id: "5e7e7e7e-0000-4000-8000-000000000207", label: "Porosia #7" };
    const offer: Record<string, Dataset> = {};
    collectDatasets("order_detail", { status: "read", complete: true, facts: [
      // Created late on 10 December in Tirana (23:30 UTC is 00:30 on the 11th there); the change is written as PostgreSQL writes it.
      { class: "verified", at: null, cite, values: { number: 7, items: [], createdAt: "2026-12-10T23:30:00Z", websiteStatus: { label: "Në printim", at: "2026-12-11T09:00:00+00:00" } } },
      { class: "verified", at: "2026-12-11 08:00:00+00", cite, values: { change: "accepted", by: "website", fields: [] } }] }, LAB_BUSINESS, offer, undefined, { timezone: "Europe/Tirane" });
    const timeline = offer.order7_timeline as Extract<Dataset, { shape: "steps" }>;
    expect(timeline.steps.map(s => [s.label, s.state])).toEqual([["Krijuar · 11 dhjetor 2026", "done"], [expect.stringContaining("Ndryshim nga faqja e biznesit"), "done"],
      [expect.stringContaining("Në printim"), "current"]]);
    expect(timeline.provenance.timezone).toBe("Europe/Tirane");
  });
});
