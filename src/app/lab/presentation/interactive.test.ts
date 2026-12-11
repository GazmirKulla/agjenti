import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import { parseBlocks } from "@/lib/business-assistant/blocks";
import { composedSurface } from "@/lib/presentation/composition";
import { LAB_BUSINESS } from "@/lib/presentation/lab";
import { readSurface } from "@/lib/presentation/validate";
import { surfaceText } from "@/lib/presentation/text";
import { INTERACTIVE_REPLIES, interactiveOffer } from "./lab-interactive";

const { offer, queries } = interactiveOffer();
const reply = (key: string) => INTERACTIVE_REPLIES.find(r => r.key === key)!;
const made = (key: string, withQueries = queries) => {
  const r = composedSurface(reply(key).composition, offer, LAB_BUSINESS, t => t, withQueries);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.surface;
};
const html = (key: string) => {
  const out = formatOwnerReply(reply(key).message, [made(key)], LAB_BUSINESS);
  return { out, markup: renderToStaticMarkup(createElement(AssistantMessageBody, { content: out.message, blocks: out.blocks, slug: "lab" })) };
};

describe("Phase 3 controls in the composition", () => {
  it("keeps a signed query only for a dataset a control reads again", () => {
    expect(Object.keys(made("i5_period").queries ?? {})).toEqual(["daily"]);
    expect(made("i4_switch").queries).toBeUndefined();
    expect(made("i2_sort").queries).toBeUndefined();
  });

  it("drops a control that would read again when the server holds no query for its dataset", () => {
    const s = made("i5_period", {});
    expect(s.components.find(c => c.type === "chart")).not.toHaveProperty("adjust");
    expect(s.queries).toBeUndefined();
  });

  it("refuses a stored surface whose control has no query, or a query no component binds", () => {
    const s = made("i5_period");
    expect(readSurface({ ...s, queries: undefined }, LAB_BUSINESS)).toMatchObject({ ok: false, issues: [{ code: "adjust_without_query" }] });
    expect(readSurface({ ...s, queries: { ...s.queries, ghost: s.queries!.daily } }, LAB_BUSINESS)).toMatchObject({ ok: false });
  });

  it("refuses a control that is not in the contract, and a model-written query", () => {
    const raw = reply("i5_period").composition;
    const extra = { ...raw, components: raw.components.map(c => c.id === "ch" ? { ...c, adjust: ["period", "delete"] } : c) };
    expect(composedSurface(extra, offer, LAB_BUSINESS, t => t, queries).ok).toBe(false);
    const forged = { ...raw, queries: { daily: { reader: "analytics", args: { metric: "orders.value" }, signature: "0".repeat(64) } } };
    const out = composedSurface(forged, offer, LAB_BUSINESS, t => t, {});
    expect(out.ok && out.surface.queries).toBeFalsy();
  });
});

describe("Phase 3 query descriptors stay on the server's side of the text", () => {
  it("never puts a signed query or its arguments in the text that history, copying and the model read", () => {
    const s = made("i5_period");
    const signature = s.queries!.daily.signature;
    const text = surfaceText(s as Parameters<typeof surfaceText>[0]);
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain(signature);
    expect(text).not.toContain("orders.count");
    expect(text).not.toContain("analytics");
  });
});

describe("Phase 3 controls in the panel", () => {
  it("shows a collapsed section closed under its heading", () => {
    const { markup } = html("i1_expand");
    expect(markup).toMatch(/<details class="presentation-section presentation-collapsible"><summary><h3>Si llogaritet<\/h3><\/summary>/);
    expect(markup).not.toMatch(/<details[^>]*open/);
  });

  it("offers sort and filter on the rows read, and says the filter covers only those rows", () => {
    const { markup } = html("i3_filter");
    expect(markup).toContain('type="search"');
    expect(markup).toContain("Rendit sipas");
    expect(markup).toMatch(/Filtron vetëm 5 rreshtat që u lexuan, jo të gjitha 8/);
    expect(markup).toContain("5 nga 8");
  });

  it("offers the period and comparison controls only where the reply holds a signed query", () => {
    expect(html("i5_period").markup).toContain('aria-label="Ndrysho të dhënat"');
    expect(html("i4_switch").markup).not.toContain('aria-label="Ndrysho të dhënat"');
  });

  it("stores the original answer: history, copy and reload are the reply as written, not a changed view", () => {
    const { out } = html("i5_period");
    const stored = parseBlocks(JSON.parse(JSON.stringify(out.blocks)));
    expect(stored).toContainEqual(expect.objectContaining({ type: "surface", queries: expect.objectContaining({ daily: expect.any(Object) }) }));
    // The text form (copy, history, other channels) carries the data as read, never the query or its signature.
    expect(out.message).toContain("Porosi të bëra");
    expect(out.message).not.toContain("signature");
    expect(out.message).not.toContain("0000000000");
  });

  it("renders an older surface without controls exactly as before", () => {
    const old = made("i4_switch");
    const markup = renderToStaticMarkup(createElement(AssistantMessageBody, { content: "x", blocks: [old], slug: "lab" }));
    expect(markup).not.toContain("presentation-controls");
  });
});
