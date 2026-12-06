import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

/** The offer the real model reads for "Krijo porosi". Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/conversations/form-prefill-discount.live.test.ts
 * The business and conversations are synthetic test data in several languages; nothing is read from a real one.
 * The runtime holds no phrase lists: the server checks only the kind, the range, the product and that the quote is in the conversation. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

vi.mock("./context", () => ({
  fieldPresentation: () => ({ label: null, missing: null }),
  loadConversationContext: async () => ({ processes: [], contact: {}, forms: { order: { productId: null, quantity: 1, productName: null, optionalCustomer: [] }, booking: { services: [] } } }),
}));
vi.mock("@/lib/products/order-products", () => ({ loadOrderProducts: async () => [] }));
const { prefillForm } = await import("./form-prefill");

const puzzle = "11111111-1111-4111-8111-111111111111", frame = "22222222-2222-4222-8222-222222222222";
const catalog = [{ id: puzzle, name: "Puzzle druri me foto", price_amount: 2500, currency: "ALL" }, { id: frame, name: "Kornizë druri", price_amount: 1800, currency: "ALL" }];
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
  console.log("LIVE", JSON.stringify(result?.discount), result?.fields.product_id?.value, result?.fields.quantity?.value);
  return result;
};

describe.skipIf(!live)("the offer made in the conversation, with the real model", () => {
  it.each([
    ["sq per item", ["klienti: Sa kushton puzzle me foto?", "biznesi: 2500 lekë, por për ty do marrësh 200 lekë minus për copë", "klienti: Super, dua 2 copë"], "per_item", 200],
    ["sq new price", ["klienti: Sa kushton puzzle me foto?", "biznesi: Zakonisht 2500, por për ju e lë 2000 lekë copën", "klienti: Ok, marr një"], "per_item", 500],
    ["en order", ["klienti: How much is the photo puzzle?", "biznesi: 2500 lek. If you order today I'll take 300 lek off the whole order", "klienti: Deal, one please"], "order", 300],
    ["it percent", ["klienti: Quanto costa il puzzle con la foto?", "biznesi: 2500 lek, e per te uno sconto del 10%", "klienti: Perfetto, ne prendo due"], "percent", 10],
  ])("recognises the offer the customer accepted (%s)", async (_case, lines, kind, value) => {
    const result = await read(lines as string[]);
    expect(result?.discount).toMatchObject({ kind, value });
  }, 90000);

  it.each([
    ["no offer", ["klienti: Sa kushton puzzle me foto?", "biznesi: 2500 lekë", "klienti: Dua një"]],
    ["asked, not granted", ["klienti: Sa kushton puzzle me foto?", "biznesi: 2500 lekë", "klienti: Ma bëni 2000?", "biznesi: Më vjen keq, çmimi është fiks", "klienti: Ok, dua një"]],
    ["withdrawn", ["klienti: How much is the photo puzzle?", "biznesi: 2500, and 200 off for you", "biznesi: Sorry, I was wrong, that offer ended yesterday — it's 2500", "klienti: Fine, one please"]],
    ["another product", ["klienti: Sa kushton puzzle me foto? Po korniza?", "biznesi: Puzzle 2500 lekë. Kornizën ta lë 300 lekë më lirë", "klienti: Dua vetëm puzzle-n"]],
  ])("finds no discount (%s)", async (_case, lines) => {
    const result = await read(lines);
    expect(result?.discount ?? null).toBeNull();
  }, 90000);
});
