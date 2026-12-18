import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

/** The product and country the real model reads for "Krijo porosi" when products share words of their name.
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/conversations/form-prefill-product.live.test.ts
 * Synthetic catalog and conversations in several languages; nothing is read from a real business. The model tells
 * the products apart by their description and declared choices; the server checks only ids and the country list. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

vi.mock("./context", () => ({
  fieldPresentation: () => ({ label: null, missing: null }),
  loadConversationContext: async () => ({ processes: [], contact: {}, forms: { order: { productId: null, quantity: 1, productName: null, optionalCustomer: [] }, booking: { services: [] } } }),
}));
vi.mock("@/lib/products/order-products", () => ({ loadOrderProducts: async () => [] }));
const { prefillForm } = await import("./form-prefill");

const photo = "11111111-1111-4111-8111-111111111111", characters = "22222222-2222-4222-8222-222222222222";
const catalog = [
  { id: photo, name: "Foto në Puzzle", price_amount: 2200, currency: "ALL", description: "Puzzle druri me foton tuaj: të fëmijës, të familjes ose të një njeriu të dashur.",
    external_spec: { options: [{ key: "theme", label: "Tema", values: [{ id: "f", name: "Foto Familjare" }] }] } },
  { id: characters, name: "Puzzle me Personazhe", price_amount: 2200, currency: "ALL", description: "Puzzle druri ku fëmija juaj del në të njëjtën skenë me personazhin e preferuar. Na dërgoni një foto të qartë dhe zgjidhni temën.",
    external_spec: { options: [{ key: "theme", label: "Tema", values: ["Frozen", "Sportists", "Spiderman", "Peppa Pig"].map((name) => ({ id: name, name })) }] } },
];
const speakers = { klienti: "customer", biznesi: "staff", agjenti: "agent" } as const;
function db(lines: string[]) {
  const messages = lines.map((l) => { const [who, ...rest] = l.split(": "); return { source: speakers[who as keyof typeof speakers], body: rest.join(": "), created_at: "" }; }).reverse();
  return { from: (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "not", "in", "order", "limit", "is"]) q[m] = () => q;
    q.maybeSingle = async () => ({ data: { timezone: "Europe/Tirane" }, error: null });
    q.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === "messages" ? messages : table === "products" ? catalog : [], error: null });
    return q;
  } } as unknown as SupabaseClient;
}
const read = async (lines: string[]) => {
  const result = await prefillForm(db(lines), "business", "conversation", "order");
  console.log("LIVE", result?.fields.product_id?.value, result?.fields.country?.value);
  return result;
};

describe.skipIf(!live)("which product and country, with the real model", () => {
  it.each([
    ["sq footballer with the child", ["klienti: Dua një puzzle me foton e djalit", "biznesi: Po, na e dërgoni foton", "klienti: E do me Neymarin bashkë me të", "klienti: 21 dhjetori, Tiranë"], characters],
    ["en family photo", ["klienti: I'd like a puzzle made from our family photo", "biznesi: Sure, send it over", "klienti: Here it is, delivery to Prishtina please"], photo],
    ["it cartoon", ["klienti: Vorrei un puzzle con mia figlia insieme a Peppa Pig", "biznesi: Certo, ci mandi una foto"], characters],
  ])("tells the products apart (%s)", async (_case, lines, product) => {
    expect((await read(lines))?.fields.product_id?.value).toBe(product);
  }, 90000);

  it.each([
    ["city in Albania", ["klienti: Dua puzzle me foto familjare, adresa: Rruga e Kavajës, Tiranë"], "AL"],
    ["country named", ["klienti: I want the family photo puzzle sent to Germany, Berlin"], "DE"],
  ])("reads the country when it is clear (%s)", async (_case, lines, country) => {
    expect((await read(lines))?.fields.country?.value).toBe(country);
  }, 90000);

  it("leaves the country empty when nothing says it", async () => {
    expect((await read(["klienti: Sa kushton puzzle me foto familjare?", "biznesi: 2200 lekë", "klienti: Dua një"]))?.fields.country).toBeUndefined();
  }, 90000);
});
