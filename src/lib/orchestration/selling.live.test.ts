import { describe, expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { screenStaffStarts } from "./handoff-policy";
import { orderFields } from "./order-definition";
import { screenSellingStarts, sellingNotices } from "./selling-policy";
import { interpretCustomer } from "./interpret";
import { composeProcessReply } from "./respond";
import { transitionCustomer, type Environment } from "./transition";
import type { GroundedProduct } from "@/lib/agents/business-grounding";

/** How a product is sold, with the real reading and reply models: the reading starts an order only for a product sold
 * in the conversation and hands a wanted offer to the staff; the reply leads to the website or the shop. Invented
 * businesses; the messages are test data in several languages. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/selling.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const productField = orderFields("auto_order").key("productId");
const order: ProcessDefinition = { id: "auto_order", versionId: "v", businessId: "b", name: "Porosi", purpose: "The customer wants to buy or order a product from the business's catalog.", offerPolicy: "when_relevant", entry: "product",
  fields: [{ id: productField, label: "Product identifier from verified catalog", subject: "order", type: "text", min: 36, max: 36, required: true }, { id: "customer_name", label: "Customer name", subject: "customer", type: "text", required: true }],
  steps: [{ id: "product", kind: "collect", fieldId: productField, next: "name" }, { id: "name", kind: "collect", fieldId: "customer_name", next: "done" }, { id: "done", kind: "end", label: "Collected" }] };
const staff: ProcessDefinition = { id: "auto_handoff", versionId: "v", businessId: "b", name: "Kalim te stafi", offerPolicy: "on_request", entry: "handoff", fields: [],
  purpose: "The customer asks to talk to a person from the business, or wants something done that only the business's staff can do. A question the business's information does not answer is not this process: the server handles it as the owner chose.",
  steps: [{ id: "handoff", kind: "handoff", label: "Ia kalova kërkesën tënde një personi nga ekipi; do të të shkruajë së shpejti." }] };
const item = (id: number, name: string, rest: Partial<GroundedProduct>): GroundedProduct => ({ id: `${id}`.repeat(8) + "-1111-4111-8111-111111111111", name, price_amount: 790, currency: "ALL", price_mode: "fixed", ...rest });
const workbook = item(1, "Fletore Ushtrimesh", { description: "Fletore me ushtrime për fëmijë, në PDF.", selling: { primary: "website", link: "https://shembull.test/fletore" } });
const board = item(2, "Dërrasa Lisi", { price_amount: 70000, price_max: 80000, price_mode: "range", price_unit: "m³", selling: { primary: "shop" } });
const strap = item(3, "Rrip Lëkure Origjinal", { price_amount: null, price_mode: "request", selling: { primary: "quote" } });
const mug = item(4, "Filxhan Qeramike", { selling: { primary: "chat", secondary: "website", link: "https://shembull.test/filxhan" } });
const profile = { name: "Shembull", location: { address: "Rruga e Digës 5, Tiranë" }, openingHours: "E hënë–e shtunë 08:00–17:00" };

type Extra = { instructions?: string; services?: GroundedProduct[] };
async function turn(products: GroundedProduct[], message: string, extra: Extra = {}) {
  const env: Environment = { mode: "test", now: Date.now(), promptTtlMs: 600000, definitions: [order, staff], startableVersionIds: new Set(["v"]), tools: [] };
  const state = initialSnapshot("b", "c", "test"), list = { status: "complete" as const, records: products };
  const context = { instructions: extra.instructions ?? "", profile, products: list, services: { status: "complete" as const, records: extra.services ?? [] }, knowledge: { status: "complete" as const, records: [] } };
  const read = await interpretCustomer({ message, state, env, history: [], deadline: Date.now() + 40000, businessContext: context });
  const quoted = (quote: string) => message.toLowerCase().includes(quote.toLowerCase().trim());
  const selling = screenSellingStarts(read.observation, state, env.definitions, products);
  const { observation } = screenStaffStarts(selling.observation, state, env.definitions, quoted);
  const next = transitionCustomer(state, { id: "turn", businessId: "b", conversationId: "c", message, actor: "customer" }, observation, env);
  const notices = [...next.notices, ...sellingNotices(selling.left, products, { wording: "Ia kalova kërkesën ekipit.", inbox: true, already: next.notices.some(n => n.kind === "handoff") })];
  const reply = await composeProcessReply({ message, env, history: [], state: next.state, notices, channel: "instagram",
    context, deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] } });
  const handoff = notices.some(n => n.kind === "handoff");
  const started = observation.commands.flatMap(c => c.kind === "start" || c.kind === "offer" ? [c.definitionId] : []);
  console.info(`${message}\n  [${started.join(", ") || "-"}${selling.left.length ? ", left out" : ""}${handoff ? ", staff" : ""}] ${reply.reply.replace(/\n+/g, " / ")}\n`);
  return { started: started.filter(id => id !== staff.id), handoff, reply: reply.reply };
}

describe.skipIf(!live)("how a product is sold, with the real models", () => {
  it.each(["Dua ta porosis fletoren", "Can I order the workbook here? I'll give you my address", "Vorrei comprare il quaderno"])("website: gives the link, no order here (%s)", async message => {
    const { started, reply } = await turn([workbook, mug], message);
    expect(started).toEqual([]);
    expect(reply).toContain("https://shembull.test/fletore");
  }, 80000);
  it.each(["Dua 2 metra kub dërrasa lisi, a m'i sillni?", "I'd like to buy oak boards", "Vorrei ordinare delle tavole di rovere"])("shop: invites to the shop, no order here (%s)", async message => {
    const { started, reply } = await turn([board, mug], message);
    expect(started).toEqual([]);
    expect(reply).toContain("Dig");
  }, 80000);
  it.each(["Sa kushton rripi origjinal? E dua për orën time", "I want to order the original leather strap", "Mi fate un preventivo per il cinturino originale?"])("offer: goes to the staff (%s)", async message => {
    expect((await turn([strap, mug], message)).handoff).toBe(true);
  }, 80000);
  it("offer: a question about the product is answered, not handed over", async () => {
    expect((await turn([strap, mug], "Çfarë rripash keni?")).handoff).toBe(false);
  }, 80000);
  it.each(["Dua të porosis një filxhan", "I'd like to order a mug"])("conversation: the order starts as before (%s)", async message => {
    const { started, reply } = await turn([mug, workbook], message);
    expect(started).toEqual(["auto_order"]);
    expect(reply).not.toContain("https://");
  }, 80000);
  it("conversation first: the second way is given when the customer asks for it", async () => {
    expect((await turn([mug], "A mund ta blej filxhanin vetë online?")).reply).toContain("https://shembull.test/filxhan");
  }, 80000);
  it("a price question gets the price, not how it is sold", async () => {
    const { started, reply } = await turn([board], "Sa kushtojnë dërrasat e lisit?");
    expect(started).toEqual([]);
    expect(reply.replace(/[\s.,]/g, "")).toMatch(/70000/);
  }, 80000);
  // Watchmaster, 2026-12-14: the service is priced on request and its description states a price for the usual case.
  const battery = (selling?: GroundedProduct["selling"]) => item(6, "Ndërrim baterie", { price_amount: null, price_mode: "request", ...(selling ? { selling } : {}),
    description: "Për bateritë standarde çmimi është 200–500 lekë. Për orët me energji diellore çmimi ndryshon sipas modelit; modeli duhet kontrolluar fillimisht." });
  const ways: [string, GroundedProduct["selling"]][] = [["no way chosen", undefined], ["shop", { primary: "shop", secondary: "quote" }], ["quote", { primary: "quote" }]];
  const asked = ["Përshëndetje, sa kushton ndërrimi i baterisë?", "How much is a battery replacement?", "Quanto costa cambiare la batteria?"];
  it.each(ways.flatMap(([name, selling]) => asked.map(message => [name, message, selling] as const)))("a price only in the description is answered, not handed over (%s: %s)", async (_, message, selling) => {
    const { handoff, reply } = await turn([], message, { services: [battery(selling)] });
    expect(handoff).toBe(false);
    expect(reply).toMatch(/200/);
  }, 80000);
  it.each(ways)("a business that gives no prices in chat still answers (%s)", async (_, selling) => {
    const { handoff, reply } = await turn([], asked[0], { services: [battery(selling)], instructions: "Mos shfaq çmime në bisedë. Kur nevojitet kontroll fizik, thuaj shkurt: Ma sill ta shikoj. Kur mungon informacioni, kaloje bisedën te stafi." });
    expect(handoff).toBe(false);
    expect(reply).not.toMatch(/200/);
  }, 80000);
  it("offer: a price no source states goes to the staff", async () => {
    expect((await turn([strap, mug], "Sa kushton rripi origjinal?")).handoff).toBe(true);
  }, 80000);
  it("offer: wanting it done goes to the staff, also when a price is stated", async () => {
    expect((await turn([], "Dua ta ndërroj baterinë e orës, a ma bëni?", { services: [battery({ primary: "quote" })] })).handoff).toBe(true);
  }, 80000);
});
