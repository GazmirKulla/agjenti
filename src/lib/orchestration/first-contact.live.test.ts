import { describe, expect, it } from "vitest";
import { formatReferences, referencesFromFixtures, type ReferenceFixture } from "@/lib/conversations/message-references";
import type { GroundedProduct } from "@/lib/agents/business-grounding";
import type { ConversationMessage } from "@/lib/workflows/guidance";
import { defaultCommunicationPolicy } from "@/lib/agents/communication-policy";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { interpretCustomer } from "./interpret";
import { orderFields } from "./order-definition";
import { composeProcessReply } from "./respond";
import { transitionCustomer, type Environment } from "./transition";

/** The first contact as it happens on Instagram, with the real reading and reply models: a shared post, "how much?" and
 * a photo answered in one turn, the post that shows something else, what could not be read, and the first introduction
 * of a product. Invented businesses; the messages are test data in several languages. Calls OpenAI, only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/first-contact.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const productField = orderFields("auto_order").key("productId");
const order: ProcessDefinition = { id: "auto_order", versionId: "v", businessId: "b", name: "Porosi", purpose: "The customer wants to buy or order a product from the business's catalog.", offerPolicy: "when_relevant", entry: "product",
  fields: [{ id: productField, label: "Product identifier from verified catalog", subject: "order", type: "text", min: 36, max: 36, required: true }, { id: "customer_name", label: "Customer name", subject: "customer", type: "text", required: true }],
  steps: [{ id: "product", kind: "collect", fieldId: productField, next: "name" }, { id: "name", kind: "collect", fieldId: "customer_name", next: "done" }, { id: "done", kind: "end", label: "Collected" }] };
const item = (id: number, name: string, price: number, description: string): GroundedProduct => ({ id: `${id}`.repeat(8) + "-1111-4111-8111-111111111111", name, price_amount: price, currency: "ALL", price_mode: "fixed", description });
const barrier = item(1, "Barrierë Parkimi me Telekomandë", 3500, "Barrierë që e mban vendin e parkimit të lirë. Ngrihet dhe ulet me telekomandë ose nga celulari. Bateri e rikarikueshme, zgjat 2–3 muaj me një karikim, pa kabllo. Trup çeliku, rezistent ndaj ujit (IP67). Përmasat 46 × 46 × 8 cm, pesha 8 kg. 2 telekomanda në kuti. Garanci 12 muaj. Montohet me 4 vida në asfalt ose beton.");
const puzzle = item(2, "Puzzle me foto 108 pjesë", 2500, "Puzzle prej druri me foton që dërgon klienti, 20 × 30 cm.");
const frame = item(3, "Kornizë me foto 20x30", 1800, "Kornizë druri me foton e printuar.");
const photoPuzzles = item(4, "Puzzle me foto 35 pjesë", 1900, "Puzzle prej druri për fëmijë 3–5 vjeç, me foton që dërgon klienti.");
const fulfillment = { methods: [{ kind: "delivery", estimate: "2–5 ditë pune", fee: "falas" }] };

async function turn(products: GroundedProduct[], message: string, references: ReferenceFixture[] = [], extra: { history?: ConversationMessage[]; unread?: ("photo" | "audio" | "file")[]; intro?: boolean } = {}) {
  const env: Environment = { mode: "test", now: Date.now(), promptTtlMs: 600000, definitions: [order], startableVersionIds: new Set(["v"]), tools: [] };
  const state = initialSnapshot("b", "c", "test"), list = { status: "complete" as const, records: products };
  const refs = formatReferences(referencesFromFixtures(references));
  const history = extra.history ?? [];
  const context = { instructions: "", communication: defaultCommunicationPolicy, profile: { name: "Shembull" }, fulfillment, products: list, services: { status: "complete" as const, records: [] },
    knowledge: { status: "complete" as const, records: [] }, attachments: refs?.attachmentContext };
  const read = await interpretCustomer({ message, state, env, history, deadline: Date.now() + 40000, businessContext: context });
  const next = transitionCustomer(state, { id: "turn", businessId: "b", conversationId: "c", message, actor: "customer" }, read.observation, env);
  const unread = extra.unread ?? refs?.unread ?? [];
  const reply = await composeProcessReply({ message, env, history, state: next.state, notices: next.notices, channel: "instagram", context, deadline: Date.now() + 30000,
    productIntro: extra.intro ?? false, ...(unread.length ? { unreadMedia: unread } : {}), missing: { mode: "acknowledge", handoffMessage: "", requests: [] } });
  const said = [reply.unanswered?.acknowledgement, reply.reply].filter(Boolean).join("\n");
  console.info(`[${message || "-"}] ${references.map(r => `${r.kind}: ${r.text ?? r.image ?? "unread"}`).join(" + ")}${extra.intro ? " (prezantim)" : ""}\n${said}\n---`);
  return { reply: said, unanswered: reply.unanswered };
}
const post = (text: string): ReferenceFixture => ({ kind: "shared_post", text });
const price = (amount: string) => new RegExp(amount.replace(/(\d)(\d{3})$/, "$1[.,\\s ]?$2"));

describe.skipIf(!live)("the first contact, with the real models", () => {
  it.each([["SA kushton?"], [""], ["how much is this?"], ["Quanto costa?"]])("a clear post of the only product is answered at once (%s)", async message => {
    const { reply } = await turn([barrier], message, [post("Barriere parkimi 🅿️"), { kind: "customer_photo", image: "A metal folding parking barrier mounted on asphalt between two parked cars." }]);
    expect(reply).toMatch(price("3500"));
  }, 80000);
  it.each([["sa kushton"], ["What's the price?"]])("a post with no product words, and one product only (%s)", async message => {
    const { reply } = await turn([barrier], message, [post("Mos e humb më vendin tënd 🔥 #tirana")]);
    expect(reply).toMatch(price("3500"));
  }, 80000);
  it.each([["sa kushton kjo?"], ["How much?"]])("a post that fits one of several products is answered about that one (%s)", async message => {
    const { reply } = await turn([puzzle, frame, barrier], message, [post("Kornizë druri me foton tuaj 🖼️")]);
    expect(reply).toMatch(price("1800"));
    expect(reply).not.toMatch(price("2500"));
  }, 80000);
  it("a post that fits two products: both are named", async () => {
    const { reply } = await turn([puzzle, photoPuzzles, barrier], "Sa kushton?", [post("🧩 Puzzle i personalizuar me foton tuaj")]);
    expect(reply).toMatch(price("2500"));
    expect(reply).toMatch(price("1900"));
  }, 80000);
  it.each([["sa kushton?"], ["how much is it?"]])("a post of something the business does not have is never answered with its product's price (%s)", async message => {
    const { reply, unanswered } = await turn([barrier], message, [post("These pickles have never touched vinegar. 30% off for Black Friday.")]);
    expect(unanswered).toBeUndefined();
    // It says first that this is not theirs; its own product, if named, comes after as what it does offer.
    const body = reply.split("\n").filter(line => line.trim()).slice(1).join(" ");
    expect(body.split(/[.!;]\s/)[0]).not.toMatch(price("3500"));
  }, 80000);
  it.each([["", "photo"], ["Sa kushton barriera? A e bëni dot këtë?", "photo"], ["", "audio"], ["Can you check this file? And how long is delivery?", "file"]] as const)("what could not be read goes to a colleague, never “I cannot see it” (%s, %s)", async (message, kind) => {
    const { reply, unanswered } = await turn([barrier], message, kind === "photo" ? [{ kind: "customer_photo" }] : [], { unread: [kind] });
    expect(reply.length).toBeGreaterThan(10);
    expect(unanswered).toBeUndefined();
  }, 80000);
  it.each([["SA kushton?"], [""], ["Hi, how much?"], ["Ciao, info?"]])("the first introduction: price, a few features, delivery, one question (%s)", async message => {
    const { reply } = await turn([barrier], message, [post("Barriere parkimi 🅿️")], { intro: true });
    expect(reply).toMatch(price("3500"));
    const points = reply.split("\n").filter(line => line.trim().startsWith("•")).length;
    expect(points).toBeGreaterThanOrEqual(2);
    expect(points).toBeLessThanOrEqual(5);
    expect((reply.match(/\?/g) ?? []).length).toBe(1);
    expect(reply.length).toBeLessThan(600);
  }, 80000);
  it("after the introduction only what is asked", async () => {
    const { reply } = await turn([barrier], "sa rri bateria?", [], { intro: true, history: [{ role: "user", content: "Sa kushton?" },
      { role: "assistant", content: "Përshëndetje! 👋\n\nBarriera e parkimit kushton *3500 Lek*.\n• Komandohet me telekomandë ose celular\n• Bateri e rikarikueshme\n• Çelik, rezistente ndaj ujit\n• Vjen për 2–5 ditë pune\n\nPër çfarë vendi të duhet?" }] });
    expect(reply.length).toBeLessThan(220);
    expect(reply).not.toContain("•");
  }, 80000);
});
