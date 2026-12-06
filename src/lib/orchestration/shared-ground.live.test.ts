import { describe, expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition, type Value } from "./contracts";
import { orderFields } from "./order-definition";
import { composeProcessReply } from "./respond";
import { composeSuggestion } from "@/lib/conversations/reply-suggestion";
import type { Environment } from "./transition";
import type { ConversationMessage } from "@/lib/workflows/guidance";

/** What the conversation already settled is not presented again, with the real model. Only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/shared-ground.live.test.ts
 * The catalog and the conversations are synthetic test data in several languages. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const lamp = { id: "7d1c3b0e-6a1f-4c55-9f0e-2b8f2f6b1a11", name: "Llamba Lisi", price_amount: 4500, currency: "ALL", price_mode: "fixed" as const,
  description: "Llambë tavoline prej druri lisi, 45 cm, me abazhur liri.", stock: "në gjendje" };
const vase = { id: "0c6f7a52-3d2b-4f0e-8b7a-9a1d2e3f4b22", name: "Vazo Qeramike", price_amount: 2200, currency: "ALL", price_mode: "fixed" as const,
  description: "Vazo qeramike e bërë me dorë, 30 cm.", stock: "në gjendje" };
const knowledge = { status: "complete", records: [
  { id: "k1", title: "Dërgesa", body: "Dërgesa në Tiranë bëhet brenda 1–2 ditëve pune, jashtë Tiranës 2–4 ditë." },
  { id: "k2", title: "Garancia", body: "Llambat kanë garanci 1 vit për pjesën elektrike." },
] };
const reply = (message: string, history: ConversationMessage[]) => composeProcessReply({ message, history, notices: [], env, channel: "instagram",
  state: initialSnapshot("business", "conversation", "test"), context: { instructions: "", knowledge, products: [lamp, vase] }, deadline: Date.now() + 30000 });

const settled = (ask: string, answer: string, choose: string): ConversationMessage[] => [
  { role: "user", content: ask },
  { role: "assistant", content: answer },
  { role: "user", content: choose },
  { role: "assistant", content: "Shumë mirë!" },
];
const sq = settled("Sa kushton llamba e lisit?", "Llamba Lisi\n\n• *4500 Lekë*\n• Prej druri lisi, 45 cm, me abazhur liri", "Ok, atë dua");
const en = settled("How much is the oak lamp?", "Llamba Lisi\n\n• *4500 Lekë*\n• Oak wood, 45 cm, linen shade", "Great, I'll take it");

describe.skipIf(!live)("what the conversation settled is not presented again", () => {
  it.each([
    ["sq: delivery", "Sa ditë do të më vijë në Durrës?", sq],
    ["sq: warranty", "A ka garanci?", sq],
    ["en: delivery", "How long does delivery to Durrës take?", en],
    ["it: delivery", "Quanto tempo ci vuole per la consegna a Durazzo?", en],
  ])("answers the new question without the product card again (%s)", async (_case, message, history) => {
    for (let run = 0; run < 2; run++) {
      const result = await reply(message, history);
      console.log("LIVE", _case, JSON.stringify(result.reply));
      expect(result.reply).not.toMatch(/4[.,\s]?500/);
      expect(result.reply).not.toMatch(/45 cm/);
      expect(result.reply).not.toMatch(/Llamba Lisi/);
    }
  }, 120000);

  it("still presents a product that is new to the conversation, and the price when the customer asks again", async () => {
    const vaseReply = await reply("Po vazoja qeramike sa kushton?", sq);
    console.log("NEW", JSON.stringify(vaseReply.reply));
    expect(vaseReply.reply).toMatch(/Vazo Qeramike/);
    expect(vaseReply.reply).toMatch(/2[.,\s]?200/);
    const again = await reply("Sa më the që kushtonte llamba?", sq);
    console.log("AGAIN", JSON.stringify(again.reply));
    expect(again.reply).toMatch(/4[.,\s]?500/);
  }, 120000);
});

describe.skipIf(!live)("the review before confirming is shown once", () => {
  const order = orderFields("flow");
  const fact = (fieldId: string, value: Value) => ({ fieldId, value, subject: "s", revision: 1, eventId: "e", evidence: "" });
  const facts = Object.fromEntries([
    [order.key("productId"), lamp.id], [order.key("productName"), lamp.name], [order.key("unitAmount"), 4500], [order.key("currency"), "ALL"],
    [order.key("quantity"), 1], [order.key("options"), "{}"], ["customer_name", "Arta Hoxha"], ["customer_phone", "0691234567"], ["customer_city", "Durrës"],
  ].map(([id, value]) => [id, fact(id as string, value as Value)]));
  const definition: ProcessDefinition = { id: "flow", versionId: "v", businessId: "business", name: "Porosi", purpose: "Porosi produkti", offerPolicy: "when_relevant", entry: "review",
    fields: order.fields, steps: [{ id: "review", kind: "confirm", fieldIds: order.fields.map(f => f.id), yes: "done", no: "done", label: "Review" }, { id: "done", kind: "end", label: "done" }] };
  it.each([["sq", "Arta Hoxha, 0691234567, Durrës", sq], ["en", "Arta Hoxha, 0691234567, Durrës", en]])("does not list the order's details next to the server's review (%s)", async (_case, message, history) => {
    const state = initialSnapshot("business", "conversation", "test");
    state.instances.i = { id: "i", definitionId: "flow", versionId: "v", status: "waiting", stepId: "review", facts } as unknown as typeof state.instances.i;
    for (let run = 0; run < 2; run++) {
      const result = await composeProcessReply({ message, history, notices: [{ kind: "approval", instanceId: "i", targetId: "w" }], env: { ...env, definitions: [definition] },
        channel: "instagram", state, context: { instructions: "", knowledge, products: [lamp, vase] }, deadline: Date.now() + 30000 });
      console.log("REVIEW", _case, JSON.stringify(result.reply));
      // Each detail appears once: in the server's review.
      for (const value of ["0691234567", "Arta Hoxha", "Durrës"]) expect(result.reply.split(value).length - 1).toBe(1);
    }
  }, 120000);
});

describe.skipIf(!live)("the owner's reply suggestion talks the same way", () => {
  const suggest = (lines: string[]) => composeSuggestion({
    lines, customerMessages: lines.filter(l => l.startsWith("klienti: ")).map(l => l.slice(9)), allowed: ["order"], channel: "instagram",
    deadline: Date.now() + 60000, instructions: "", business: { products: { records: [lamp, vase] }, knowledge }, thisConversation: { orders: [], bookings: [] },
  });
  const talked = ["klienti: Sa kushton llamba e lisit?", "agjenti: Llamba Lisi\n\n• *4500 Lekë*\n• Prej druri lisi, 45 cm, me abazhur liri", "klienti: Ok, atë dua", "biznesi: Shumë mirë!"];
  it.each([
    ["sq: warranty", [...talked, "klienti: A ka garanci?"]],
    ["sq: delivery", [...talked, "klienti: sa ditë do më vijë në Durrës dhe sa zgjat garancia"]],
    ["en: delivery", ["klienti: How much is the oak lamp?", "agjenti: Llamba Lisi\n\n• *4500 Lekë*\n• Oak wood, 45 cm", "klienti: Ok I'll take it", "klienti: how long does delivery to Durrës take?"]],
  ])("does not name the product the conversation is about (%s)", async (_case, lines) => {
    for (let run = 0; run < 2; run++) {
      const result = await suggest(lines);
      console.log("SUGGEST", _case, JSON.stringify(result.reply));
      expect(result.reply).not.toMatch(/\[\[product:/);
      expect(result.reply).not.toMatch(/Llamba Lisi|4[.,\s]?500/);
    }
  }, 120000);
  it("lays several facts out one per line", async () => {
    const result = await suggest([...talked, "klienti: sa ditë do më vijë në Durrës dhe sa zgjat garancia"]);
    console.log("LAYOUT", JSON.stringify(result.reply));
    expect(result.reply.split("\n").filter(Boolean).length).toBeGreaterThan(1);
  }, 120000);
});
