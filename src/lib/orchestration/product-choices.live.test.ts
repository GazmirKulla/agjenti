import { describe, expect, it } from "vitest";
import { initialSnapshot, type Field } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import type { GroundedProduct } from "@/lib/agents/business-grounding";

/** The real customer-reply model when the customer cannot answer a product's question: it says what there is to
 * choose from and does not send the same question again. Two invented businesses, one with a linked product and one
 * with a manual one; the messages are test data. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/product-choices.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const motifs = ["Deti", "Mali", "Hëna", "Dinozaurët", "Balonat", "Anijet", "Kuajt", "Robotët", "Zogjtë", "Pylli", "Trenat", "Yjet", "Macet", "Lulet"];
const ribbons = ["i kuq", "i bardhë", "jeshil"];
const cup: GroundedProduct = { id: "11111111-1111-4111-8111-111111111111", name: "Filxhan me Motiv", price_amount: 900, currency: "ALL", price_mode: "fixed",
  personalization: [{ label: "Motivi", type: "select", required: false, values: motifs }, { label: "Figura ose modeli", type: "text", required: true }] };
const bouquet: GroundedProduct = { id: "22222222-2222-4222-8222-222222222222", name: "Buqetë Pranvere", price_amount: 25, currency: "EUR", price_mode: "fixed",
  personalization: [{ label: "Shiriti", type: "select", required: true, values: ribbons }] };
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const ask = (product: GroundedProduct, field: Field, asked: string, message: string) => composeProcessReply({ message, env, channel: "instagram",
  history: [{ role: "user", content: `${product.name}, 1` }, { role: "assistant", content: asked }], state: initialSnapshot("business", "conversation", "test"),
  notices: [{ kind: "question", targetId: "q1", field, text: `${field.label}?` }], context: { instructions: "", products: { status: "complete", records: [product] }, knowledge: { status: "complete", records: [] } },
  deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] } });

describe.skipIf(!live)("a product's choices with the real model", () => {
  const figure: Field = { id: "figure", subject: "order_line", label: "Figura ose modeli", type: "text", required: true };
  const ribbon: Field = { id: "ribbon", subject: "order_line", label: "Shiriti", type: "choice", required: true, options: ribbons };
  it.each([
    ["sq", cup, figure, "Cilën figurë ose model dëshironi?", "s'kam zgjedhur, cilat modele keni?", motifs],
    ["sq, no preference", cup, figure, "Cilën figurë ose model dëshironi?", "Nuk kam ndonjë preferencë për figurën", motifs],
    ["en", cup, figure, "Which figure or model would you like?", "I can't pick without knowing what you have", motifs],
    ["it, manual product", bouquet, ribbon, "Che nastro desidera?", "Non saprei, quali avete?", null],
  ] as const)("helps the customer answer (%s)", async (_case, product, field, asked, message, values) => {
    const result = await ask(product, field, asked, message);
    console.info(`${message}\n→ ${result.reply}\n`);
    expect(result.unanswered).toBeUndefined();
    expect(plain(result.reply)).not.toBe(plain(asked));
    if (values) expect(values.filter(value => plain(result.reply).includes(plain(value).slice(0, 4))).length).toBeGreaterThan(1);
  }, 40000);
});
