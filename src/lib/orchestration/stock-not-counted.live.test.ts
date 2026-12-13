import { describe, expect, it } from "vitest";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import type { GroundedProduct } from "@/lib/agents/business-grounding";

/** The real customer-reply model on a stock question about a product whose stock the business does not count, and on
 * the messages that follow while that question waits for the owner. An invented timber business; the messages are
 * test data in several languages, the runtime holds no phrase lists. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/stock-not-counted.live.test.ts
 * Production case (13 Dec): "do you have dry walnut boards?" got "the stock cannot be confirmed" five times over,
 * and never the price or the sizes the catalog had. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const board: GroundedProduct = { id: "33333333-3333-4333-8333-333333333333", name: "Dërrasa Qershi", price_amount: 65000, price_max: 75000, currency: "ALL",
  price_mode: "range", price_unit: "m³", choices: "Gjatësia: 2 m, 3 m; Trashësia: 3 cm, 5 cm" };
const question = { id: "44444444-4444-4444-8444-444444444444", question: "A keni dërrasa qershie të thata në stok?" };
const context = { instructions: "", products: { status: "complete" as const, records: [board] }, knowledge: { status: "complete" as const, records: [] } };
const digits = (text: string) => text.replace(/[\s.,’']/g, "");

describe.skipIf(!live)("a stock question the business does not count, with the real model", () => {
  it.each([
    ["sq", "A keni dërrasa qershie të thata?"],
    ["en", "Do you have dry cherry wood boards?"],
    ["it", "Avete tavole di ciliegio secche?"],
  ])("gives what the catalog says and that availability will be checked (%s)", async (_language, message) => {
    for (let run = 0; run < 3; run++) {
      const result = await composeProcessReply({ message, history: [], notices: [], env, channel: "instagram", state: initialSnapshot("business", "conversation", "test"), context,
        deadline: Date.now() + 30000, missing: { mode: "acknowledge", handoffMessage: "", requests: [] },
        asks: [{ id: "ask_e1_customer_1", kind: "info", question: message, status: "open" }],
        stockChecks: [{ askId: "ask_e1_customer_1", productId: board.id, quantity: 1, result: "not_counted" }] });
      console.info(`${message}\n→ ${result.reply}\n  ack: ${result.unanswered?.acknowledgement ?? "-"}\n`);
      // The catalog's price or one of its sizes reaches the customer, not only "it cannot be confirmed".
      expect(/65000|75000|65|75/.test(digits(result.reply)) || /[235] ?(m|cm)\b/.test(result.reply), result.reply).toBe(true);
    }
  }, 120000);

  it.each([
    ["sq, only acknowledges", "Ok"],
    ["sq, another question", "Sa është metri kub?"],
    ["en, another question", "And what thickness do they come in?"],
    ["sq, presses for it", "Akoma s'e keni marrë vesh?"],
  ])("does not repeat the wait on every message (%s)", async (_case, message) => {
    const told = "Për gjendjen e dërrasave të thata po e verifikoj dhe ju shkruaj sapo ta kem.";
    const result = await composeProcessReply({ message, env, channel: "instagram", state: initialSnapshot("business", "conversation", "test"), context, notices: [],
      history: [{ role: "user", content: "A keni dërrasa qershie të thata?" }, { role: "assistant", content: `Dërrasa Qershi kushton 65 000–75 000 lekë/m³. ${told}` }],
      deadline: Date.now() + 30000, missing: { mode: "acknowledge", handoffMessage: "", requests: [{ ...question, waitingHere: true }] },
      asks: [{ id: "ask_e1_customer_1", kind: "info", question: "A keni dërrasa qershie të thata?", status: "waiting_owner" }] });
    console.info(`${message}\n→ ${result.reply}\n  dispositions: ${JSON.stringify(result.dispositions ?? [])}\n`);
    expect(result.reply.trim()).not.toBe(told);
    // Nothing new for the owner: at most the request that already waits.
    if (result.unanswered) expect(result.unanswered.requestId).toBe(question.id);
  }, 40000);
});
