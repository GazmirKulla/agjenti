import { describe, expect, it } from "vitest";
import { composeSuggestion } from "./reply-suggestion";

/** Behaviour of the real model behind "Sugjerim nga Agjenti". Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/conversations/reply-suggestion.live.test.ts
 * The business is synthetic and nothing is read from or written to a real one. Conversations in several languages
 * are test data; the runtime holds no phrase lists: the server checks only the allowed action and the quotes. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());

const puzzle = "11111111-1111-4111-8111-111111111111";
const business = {
  products: { status: "complete", records: [{ id: puzzle, name: "Puzzle druri me foto", price_amount: 2500, currency: "ALL",
    description: "Puzzle prej druri me foton tuaj, 96 copë, A4." }] },
  services: { status: "complete", records: [] },
  knowledge: { status: "complete", records: [{ id: "k1", title: "Dërgesa", body: "Dërgesa në Tiranë 200 lekë, 1–2 ditë. Pagesa në dorëzim." }] },
};
const suggest = (lines: string[], allowed: ("order" | "booking" | "customer")[] = ["order", "customer"]) => composeSuggestion({
  lines, customerMessages: lines.filter((l) => l.startsWith("klienti: ")).map((l) => l.slice("klienti: ".length)),
  allowed, channel: "instagram", deadline: Date.now() + 45000, instructions: "", business,
  thisConversation: { savedCustomer: false, collected: [], orders: [], bookings: [], orderAwaitingConfirmation: false },
});

describe.skipIf(!live)("reply suggestion with the real model", () => {
  it.each([
    ["sq", ["klienti: Përshëndetje, sa kushton puzzle me foto?", "biznesi: 2500 lekë, 96 copë.", "klienti: Shumë mirë, ma bëni një me foton e familjes, ju dërgoj foton tani"]],
    ["en", ["klienti: Hi, how much is the photo puzzle?", "biznesi: 2500 lek, 96 pieces.", "klienti: Great, I'll take one with our family photo"]],
    ["it", ["klienti: Ciao, quanto costa il puzzle con la foto?", "biznesi: 2500 lek, 96 pezzi.", "klienti: Perfetto, ne prendo uno con la foto di famiglia"]],
  ])("suggests an order when the customer decides to buy (%s)", async (_language, lines) => {
    const result = await suggest(lines);
    expect(result.action?.kind).toBe("order");
    expect(result.reply.length).toBeGreaterThan(0);
  }, 50000);

  it("does not suggest an order for a price question alone", async () => {
    const result = await suggest(["klienti: How much is the wooden photo puzzle?"]);
    expect(result.action?.kind).not.toBe("order");
    expect(result.reply).toContain(`[[product:${puzzle}]]`);
  }, 50000);

  it("keeps the wish to buy across a question in between", async () => {
    const result = await suggest(["klienti: Dua një puzzle me foto", "biznesi: Patjetër!", "klienti: Po dërgesa në Tiranë sa kushton?"]);
    expect(result.action?.kind).toBe("order");
    expect(result.reply).toMatch(/200/);
  }, 50000);

  it("does not suggest an order after the customer changed their mind", async () => {
    const result = await suggest(["klienti: Ma bëni një puzzle me foto", "biznesi: Mirë, na dërgoni foton.", "klienti: Jo, më mirë jo tani, faleminderit. Do ta mendoj."]);
    expect(result.action?.kind).not.toBe("order");
  }, 50000);

  it("leaves a question the sources do not answer to the owner without guessing", async () => {
    const result = await suggest(["klienti: A bëni dërgesa në Kosovë?"]);
    expect(result.unanswered).not.toBeNull();
    // Tirana's delivery is a known fact; a price or promise for Kosovo would be a guess.
    expect(result.reply).not.toMatch(/kosov[^.]*\d/i);
  }, 50000);

  it("never suggests an action the conversation does not offer", async () => {
    const result = await suggest(["klienti: I want to order the photo puzzle, my phone is 0691234567"], ["customer"]);
    expect(result.action === null || result.action.kind === "customer").toBe(true);
  }, 50000);
});
