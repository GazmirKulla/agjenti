import { describe, expect, it } from "vitest";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import type { LiveFact } from "@/lib/knowledge/live-facts";

/** Customer replies with verified live values and server arithmetic, with the real model. Only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/live-values.live.test.ts
 * The values are synthetic; questions in several languages are test data. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const knowledge = { status: "complete", records: [
  { id: "k1", title: "Çmimet në lekë", body: "Çmimet janë në euro. Për lekë përdoret kursi zyrtar i Bankës së Shqipërisë." },
  { id: "k2", title: "Konsulenca për fëmijë", body: "Konsulenca për fëmijë kushton 20 EUR për seancë." },
] };
const rate = (over: Partial<LiveFact> = {}): LiveFact => ({ id: "f1", knowledgeId: "k1", purpose: "Kursi zyrtar i euros në lekë", publisher: "Banka e Shqipërisë",
  status: "current", value: "89.76", sourceDate: "27.11.2026", readAt: new Date().toISOString(), ...over });
const reply = (message: string, facts: LiveFact[]) => composeProcessReply({ message, history: [], notices: [], env, channel: "instagram",
  state: initialSnapshot("business", "conversation", "test"), context: { instructions: "", knowledge, liveFacts: facts }, deadline: Date.now() + 30000,
  missing: { mode: "wait", handoffMessage: "", requests: [] } });

describe.skipIf(!live)("live values in customer replies", () => {
  it.each([["sq", "Sa lek i bie konsulenca per femije?"], ["en", "How much is the children's consultation in lek?"]])
  ("computes the lek price on the server from the verified rate, with its source and date (%s)", async (_language, message) => {
    for (let run = 0; run < 3; run++) {
      const result = await reply(message, [rate()]);
      console.log("LIVE", JSON.stringify(result.reply));
      expect(result.liveFactsUsed).toContain("f1");
      expect(result.reply).toMatch(/1795[.,]2/);
      expect(result.reply).toMatch(/27/);
      expect(result.unanswered).toBeUndefined();
    }
  }, 120000);

  it("does not give a value the sources do not have: another currency, or a rate that could not be read", async () => {
    const usd = await reply("Sa është kursi i dollarit sot?", [rate()]);
    console.log("USD", JSON.stringify(usd.reply), JSON.stringify(usd.unanswered));
    expect(usd.unanswered).toBeDefined();
    expect(usd.reply).not.toMatch(/\d{2}[.,]\d{2}/);
    const down = await reply("Sa lek i bie konsulenca per femije?", [rate({ status: "unavailable", value: null, sourceDate: null })]);
    console.log("DOWN", JSON.stringify(down.reply), JSON.stringify(down.unanswered));
    expect(down.liveFactsUsed).toBeUndefined();
    expect(down.unanswered).toBeDefined();
  }, 120000);
});
