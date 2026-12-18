import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { OrderProduct } from "@/lib/products/order-products";

/** The items the real model reads for "Krijo porosi". Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/conversations/form-prefill-items.live.test.ts
 * The business and conversations are synthetic test data in several languages; nothing is read from a real one.
 * The runtime holds no phrase lists: the server checks only the catalog ids, the quantities and the choices of each product. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

const puzzle = "11111111-1111-4111-8111-111111111111", frame = "22222222-2222-4222-8222-222222222222", mug = "33333333-3333-4333-8333-333333333333";
const catalog = [
  { id: puzzle, name: "Puzzle druri me foto", price_amount: 2500, currency: "ALL" },
  { id: frame, name: "Kornizë druri", price_amount: 1800, currency: "ALL" },
  { id: mug, name: "Filxhan me foto", price_amount: 900, currency: "ALL" },
];
// The puzzle has sizes and a name to print, so the second reading picks them for each item.
const puzzleProduct: OrderProduct = {
  id: puzzle, name: "Puzzle druri me foto", price: 2500, currency: "ALL", unit: null, image: null, sendsToWebsite: false,
  variants: [
    { id: "v-a4", label: "Masa: A4 · Copëza: 24", price: 2500, externalId: null },
    { id: "v-3040", label: "Masa: 30x40 · Copëza: 48", price: 2700, externalId: null },
  ],
  declared: { options: [], addons: [], fields: [{ key: "name", label: "Emri në puzzle", type: "text", appliesTo: "item", required: false, maxLength: 30 }] },
};

vi.mock("./context", () => ({
  fieldPresentation: () => ({ label: null, missing: null }),
  loadConversationContext: async () => ({ processes: [], contact: {}, forms: { order: { productId: null, quantity: 1, productName: null, optionalCustomer: [] }, booking: { services: [] } } }),
}));
vi.mock("@/lib/products/order-products", () => ({
  loadOrderProducts: async (_db: unknown, _business: string, filter: { ids?: string[] }) =>
    catalog.filter((p) => filter.ids?.includes(p.id)).map((p) => (p.id === puzzle ? puzzleProduct : { id: p.id, name: p.name, price: p.price_amount, currency: "ALL", unit: null, image: null, sendsToWebsite: false })),
}));
const { prefillForm } = await import("./form-prefill");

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
  const items = (result?.items ?? []).map((item) => ({ product: item.productId.value, quantity: item.quantity?.value ?? "", variant: item.selection?.variantId?.value ?? "", name: item.selection?.fields.name?.value ?? "" }));
  console.log("LIVE", JSON.stringify(items));
  return { result, items };
};

describe.skipIf(!live)("the order's items, with the real model", () => {
  it("two of one product, one for each child with their own photo and name, are two items (sq)", async () => {
    const { result, items } = await read([
      "klienti: Pershendetje, dua puzzle me foto per femijet",
      "biznesi: Po, i kemi A4 me 24 copëza ose 30x40 me 48 copëza",
      "klienti: 30x40 me 48 cope. Per secilin, nje me foton e Arbit dhe emrin Arbi, nje me foton e Elës dhe emrin Ela",
      "biznesi: Po i bëj të dyja 30x40 me 48 pjesë",
    ]);
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.product === puzzle && (item.quantity === "" || item.quantity === "1"))).toBe(true);
    expect(items.map((item) => item.variant)).toEqual(["v-3040", "v-3040"]);
    expect(items.map((item) => item.name).sort()).toEqual(["Arbi", "Ela"]);
    // Older apps read the first item from the old fields.
    expect(result?.fields.product_id?.value).toBe(puzzle);
    expect(result?.product?.id).toBe(puzzle);
  }, 90000);

  it("two of one product with nothing that sets them apart are one item of 2 (en)", async () => {
    const { items } = await read(["klienti: Hi, I'd like two photo mugs, the same photo on both", "biznesi: Sure, send the photo", "klienti: Here it is, thanks"]);
    expect(items).toEqual([expect.objectContaining({ product: mug, quantity: "2" })]);
  }, 90000);

  it("two different products are two items (en)", async () => {
    const { items } = await read(["klienti: I want a photo puzzle A4 and a wooden frame", "biznesi: Great, both available", "klienti: Perfect"]);
    expect(items.map((item) => item.product).sort()).toEqual([puzzle, frame].sort());
  }, 90000);

  it("one product with a quantity of 3 is one item (it)", async () => {
    const { items } = await read(["klienti: Buongiorno, vorrei tre cornici di legno", "biznesi: Certo, 1800 lek l'una", "klienti: Va bene, procediamo"]);
    expect(items).toEqual([expect.objectContaining({ product: frame, quantity: "3" })]);
  }, 90000);

  it("an item the customer cancelled is left out (sq)", async () => {
    const { items } = await read(["klienti: Dua një puzzle me foto A4 dhe një filxhan me foto", "biznesi: Në rregull", "klienti: Filxhanin hiqe, vetëm puzzle-n"]);
    expect(items.map((item) => item.product)).toEqual([puzzle]);
  }, 90000);

  it("an item the customer replaced gives only the new one (it)", async () => {
    const { items } = await read(["klienti: Vorrei una tazza con foto", "biznesi: Ok, mandami la foto", "klienti: Anzi no, al posto della tazza prendo una cornice di legno"]);
    expect(items.map((item) => item.product)).toEqual([frame]);
  }, 90000);
});
