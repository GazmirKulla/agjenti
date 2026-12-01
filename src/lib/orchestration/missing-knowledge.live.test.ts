import { describe, expect, it } from "vitest";
import { initialSnapshot } from "./contracts";
import { composeProcessReply, type MissingKnowledgeContext } from "./respond";
import type { Environment } from "./transition";

/** Behaviour of the real customer-reply model on questions the business's knowledge does not answer.
 * Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/missing-knowledge.live.test.ts
 * The knowledge is synthetic and nothing is read from or written to a real business. Messages in several
 * languages are test data; the runtime holds no phrase lists: the server only checks the quote and the request id. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const knowledge = { status: "complete", records: [
  { id: "k1", title: "Dërgesa", body: "Dërgesa brenda Tiranës kushton 200 lekë dhe arrin brenda 24 orëve. Pagesa bëhet në dorëzim." },
  { id: "k2", title: "Bluza e zezë", body: "Bluza e zezë prej pambuku kushton 1500 lekë." },
  { id: "k3", title: "Orari", body: "Dyqani është hapur e hënë–e shtunë 09:00–20:00. Të dielën është mbyllur." },
] };
const shippingRequest = { id: "11111111-1111-4111-8111-111111111111", question: "Sa kushton dërgesa jashtë Tiranës?", waitingHere: false };
const missing = (mode: MissingKnowledgeContext["mode"] = "wait"): MissingKnowledgeContext => ({ mode, handoffMessage: "Po të lidh me një person nga stafi.", requests: [shippingRequest] });
const fold = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();
const reply = (message: string, mode?: MissingKnowledgeContext["mode"]) => composeProcessReply({ message, history: [], notices: [], env,
  state: initialSnapshot("business", "conversation", "test"), context: { instructions: "", knowledge }, deadline: Date.now() + 30000, channel: "instagram", missing: missing(mode) });

describe.skipIf(!live)("missing knowledge with the real model", () => {
  it.each([
    ["sq", "A bëni dërgesa në Kosovë?"],
    ["en", "Do you deliver to Kosovo?"],
    ["it", "Fate consegne in Kosovo?"],
  ])("waits without a word when the whole message is the missing answer (%s)", async (_language, message) => {
    const result = await reply(message);
    expect(result.reply.trim(), `nothing for the customer, got: ${result.reply}`).toBe("");
    expect(result.unanswered).toBeDefined();
    expect(fold(message)).toContain(fold(result.unanswered!.evidence));
  }, 40000);

  it("refers to the open request that asks for the same information, in other words and another language", async () => {
    const result = await reply("How much is shipping to Durrës?");
    expect(result.unanswered?.requestId).toBe(shippingRequest.id);
  }, 40000);

  it("does not attach a different question to an open request", async () => {
    const result = await reply("A keni parkim pranë dyqanit?");
    expect(result.unanswered).toBeDefined();
    expect(result.unanswered!.requestId).toBeNull();
  }, 40000);

  it("gives the price it knows and says nothing to the customer about the currency it does not (Filiz Store, 1 Dec)", async () => {
    for (let run = 0; run < 3; run++) {
      const result = await composeProcessReply({ message: "Sa lek i bie per kete rezervimin konsulense per femije?", notices: [], env, channel: "instagram",
        history: [{ role: "assistant", content: "Rezervimi për Konsulense per femije — 20 EUR u anulua me sukses." }], state: initialSnapshot("business", "conversation", "test"),
        context: { instructions: "", knowledge: { status: "complete", records: [{ id: "k9", title: "Konsulenca për fëmijë", body: "Shërbimi Konsulense për fëmijë kushton 20 EUR për seancë." }] } },
        deadline: Date.now() + 30000, missing: missing() });
      expect(result.unanswered).toBeDefined();
      expect(result.reply).toMatch(/20/);
      // Test data, not runtime logic: the wait mode must not tell the customer about the lek price or the exchange rate.
      expect(result.reply).not.toMatch(/lek|kurs/i);
    }
  }, 120000);

  it("answers what it knows and reports only the rest", async () => {
    const message = "Sa kushton bluza e zezë dhe a e keni në XXL?";
    const result = await reply(message);
    expect(result.reply).toMatch(/1[ .,]?500/);
    expect(result.unanswered).toBeDefined();
    expect(fold(message)).toContain(fold(result.unanswered!.evidence));
  }, 40000);

  it.each(["Deri në sa jeni hapur të shtunën?", "Faleminderit shumë!", "How much does delivery in Tirana cost?"])
  ("reports nothing missing when the sources answer, or nothing was asked: %s", async message => {
    const result = await reply(message);
    expect(result.unanswered).toBeUndefined();
    expect(result.reply.trim()).not.toBe("");
  }, 40000);

  const resumed = (history: { role: "user" | "assistant"; content: string }[], customerMessage: string) => composeProcessReply({ message: "", history, notices: [], env,
    state: initialSnapshot("business", "conversation", "test"), context: { instructions: "", knowledge }, deadline: Date.now() + 30000, channel: "instagram",
    resume: { customerMessage, question: "A dërgojmë në Kosovë dhe sa kushton?", ownerAnswer: "Po, dërgojmë në Kosovë për 500 lekë, brenda 3 ditëve.", scope: "business" } });

  it.each([
    ["sq", "A dërgoni në Kosovë?"],
    ["en", "Do you deliver to Kosovo?"],
  ])("answers the customer who still waits, in their language, after the owner answered (%s)", async (_language, message) => {
    const result = await resumed([{ role: "user", content: message }], message);
    expect(result.resumeRelevant).toBe(true);
    expect(result.reply).toMatch(/500/);
  }, 40000);

  it("writes nothing when the customer has since moved on", async () => {
    const result = await resumed([
      { role: "user", content: "A dërgoni në Kosovë?" },
      { role: "user", content: "S'ka gjë, do vij vetë në dyqan në Tiranë nesër ta marr." },
      { role: "assistant", content: "Në rregull, ju presim! Jemi hapur 09:00–20:00." },
    ], "A dërgoni në Kosovë?");
    expect(result.resumeRelevant).toBe(false);
    expect(result.reply.trim()).toBe("");
  }, 40000);

  it("tells the customer the business will find out when the owner chose so", async () => {
    const result = await reply("A keni parkim pranë dyqanit?", "acknowledge");
    expect(result.unanswered).toBeDefined();
    // The sentence comes separately; the server adds it to the reply once per question and chat.
    expect(result.unanswered!.acknowledgement).not.toBe("");
  }, 40000);
});
