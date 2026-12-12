/**
 * Phase 4a integration, end to end without a model or a database: output in the shape the entity readers, the
 * operational search and the analytics SQL return → the production adapters → the answer contract (a composition as
 * the model would return it) → the stored reply → a history reload → the production renderer and the text form.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";
import { describeOffer } from "@/lib/business-assistant/reader-datasets";
import { answerContract, composedSurface } from "@/lib/presentation/composition";
import { LAB_BUSINESS, OTHER_BUSINESS } from "@/lib/presentation/lab";
import { Dataset, type DatasetOf } from "@/lib/presentation/protocol";
import { surfaceText } from "@/lib/presentation/text";
import { CUSTOMER_DETAIL, integratedReplies, integratedTurn, PRODUCT_DETAIL } from "./lab-integrated";

const replies = integratedReplies();
/** Every dataset the lab's turns build, by id (the same read gives the same dataset in every turn). */
const offer = integratedTurn(["products", "orders", "product_detail", "customer_detail", "readiness", "workflow"]).offer;
Object.assign(offer, integratedTurn(["status", "value", "requested"]).offer);
const byKey = (key: string) => replies.find(r => r.key === key)!;
/** Composed, stored as the service stores it, read back as after a reload, rendered and written as text. */
function shown(key: string) {
  const r = byKey(key);
  const made = composedSurface(r.composition, r.offer!, LAB_BUSINESS, t => t, {}, r.parts);
  if (!made.ok) throw new Error(`${key}: ${JSON.stringify(made.issues)}`);
  const stored = JSON.parse(JSON.stringify(formatOwnerReply(r.message, [made.surface], LAB_BUSINESS))) as ReturnType<typeof formatOwnerReply>;
  const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: stored.message, blocks: stored.blocks, slug: "lab" }));
  return { surface: made.surface, stored, html, text: surfaceText(made.surface) };
}
const records = (key: string) => offer[key] as DatasetOf<"records">;
const productKey = Object.keys(offer).find(k => /^product_[0-9a-f]{8}$/.test(k))!;
const customerKey = Object.keys(offer).find(k => k.startsWith("customer_"))!;

describe("Phase 4a integration: real reader shapes to the production renderer", () => {
  it("every dataset the adapters build is a protocol dataset of this business, and every case composes", () => {
    for (const [key, d] of Object.entries(offer)) {
      expect(Dataset.safeParse(d).success, key).toBe(true);
      expect((d as { provenance: { businessId: string } }).provenance.businessId).toBe(LAB_BUSINESS);
    }
    for (const r of replies) {
      expect(composedSurface(r.composition, r.offer!, LAB_BUSINESS, t => t, {}, r.parts).ok, r.key).toBe(true);
      expect(Object.keys(r.offer!).length, r.key).toBeLessThanOrEqual(8);
    }
  });

  it("product search: photos only from the record, another business's stored photo refused, counts and links kept", () => {
    const products = records("products");
    expect(products).toMatchObject({ entity: "product", linked: true, total: 7 });
    const images = products.rows.map(r => r.values.image ?? null);
    expect(images[0]).toMatch(/^https:\/\/picsum\.photos\//);
    expect(images[2]).toBeNull();
    expect(images[4]).toBeNull(); // stored under OTHER_BUSINESS
    expect(JSON.stringify(offer)).not.toContain(OTHER_BUSINESS);
    const { html, text, stored } = shown("i1_carousel");
    expect(html).toContain(`href="/b/lab/products/${products.rows[0].id}"`);
    expect(html).toContain("6 nga 7");
    // A photo is never text: not in the stored message (history, copy) or the text form.
    expect(stored.message).not.toContain("picsum");
    expect(text).not.toContain("picsum");
  });

  it("the same dataset as carousel, grid and list", () => {
    for (const [key, layout] of [["i1_carousel", "carousel"], ["i2_grid", "grid"], ["i3_list", "list"]] as const) {
      const { surface } = shown(key);
      expect(surface.components.find(c => c.type === "collection")).toMatchObject({ layout });
      expect(Object.keys(surface.data)).toEqual(["products"]);
    }
  });

  it("product detail: the photo reaches the card only; overlapping interest has no total and keeps its coverage", () => {
    // The planner's evidence never had the photo link (ReaderOutput.media).
    expect(JSON.stringify(PRODUCT_DETAIL.facts)).not.toContain("picsum");
    expect(records(productKey).rows[0].values.image).toBe(PRODUCT_DETAIL.media.image);
    const { html, text } = shown("i4_product");
    expect(html).toContain(`href="/b/lab/products/${records(productKey).rows[0].id}"`);
    expect(offer[`${productKey}_interest`]).toMatchObject({ shape: "distribution", split: "overlapping", provenance: { partial: true } });
    expect(text).not.toMatch(/Gjithsej/);
    expect(text).toContain("një element mund të numërohet në disa pjesë");
    expect(text).toContain("regjistrohet nga");
    expect(text).toContain("interpretim i AI");
  });

  it("customer: one measure in two currencies shown whole, evidence labelled, no contact value, no link", () => {
    const { html, text, stored } = shown("i5_customer");
    for (const v of [/15[\s.,]?400/, /58/]) { expect(text).toMatch(v); expect(stored.message).toMatch(v); }
    expect(text).toMatch(/ALL/); expect(text).toMatch(/EUR/);
    expect(text).toContain("deklaruar"); // declared fields
    expect(text).toContain("AI");
    expect(html).not.toContain("/b/lab/customers/");
    expect(JSON.stringify(offer[customerKey])).not.toMatch(/\+355|phone_recorded/);
    expect(JSON.stringify(CUSTOMER_DETAIL)).not.toMatch(/\+355/);
  });

  it("orders: order ids link to ?order=<id>; two currencies stay as written, never added", () => {
    const orders = records("orders");
    const { html, text } = shown("i6_orders");
    expect(html).toContain(`href="/b/lab/orders?order=${orders.rows[0].id}"`);
    expect(orders.fields.find(f => f.key === "amount")?.type).toBe("text");
    expect(text).toContain("58 EUR");
    expect(text).toMatch(/4400 ALL|4 400 ALL/);
  });

  it("donut only over the complete exclusive status split; the contract never offers it for overlapping data", () => {
    expect(offer.order_status).toMatchObject({ shape: "distribution", split: "exclusive" });
    const { html, text } = shown("i7_donut");
    expect(html).toContain("presentation-donut");
    expect(text).toMatch(/Gjithsej 41/);
    for (const data of [`${productKey}_interest`])
      expect(answerContract(offer).safeParse({ root: "d", components: [{ id: "d", type: "donut", data }] }).success).toBe(false);
  });

  it("an AI-read, overlapping product ranking says so wherever it is shown", () => {
    expect(offer.requested_products).toMatchObject({ shape: "records", linked: true, provenance: { evidence: "ai_interpretation", partial: true } });
    const { html, text } = shown("i8_requested");
    expect(html.toLowerCase()).toContain("interpretim i ai");
    expect(text).toContain("disa rreshta");
  });

  it("readiness: a checklist over the server's capabilities, progress over them only", () => {
    expect(offer.readiness).toMatchObject({ shape: "checklist" });
    const { html, text } = shown("i9_readiness");
    expect(text).toContain("2 nga 4 hapa të kryer (50%)");
    expect(html).toContain('role="progressbar"');
    expect(html).not.toMatch(/<input[^>]*type="checkbox"/);
  });

  it("workflow: the business's published process is named as published", () => {
    expect(Object.values(offer).find(d => (d as { shape: string }).shape === "graph")).toMatchObject({ origin: "published" });
    expect(shown("i10_workflow").text).toMatch(/publikuar/i);
  });

  it("composed report: a partial currency pick is completed; the offer the model reads holds no row value", () => {
    const { surface, text } = shown("i11_report");
    expect(Object.keys(surface.data).filter(k => k.startsWith("order_value_")).sort()).toEqual(["order_value_1", "order_value_2"]);
    expect(text).toMatch(/86[\s.,]?200/); expect(text).toMatch(/116/);
    const described = JSON.stringify(describeOffer(offer));
    for (const secret of ["picsum", "15400", "86200"]) expect(described).not.toContain(secret);
  });
});
