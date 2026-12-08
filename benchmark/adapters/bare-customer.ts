import { text } from "@/lib/ai/model";
import { emptyWorld } from "../host/world";
import { customerAdapter, customerInput, customerSetup, type CustomerSetup, type CustomerInput } from "./customer";
import type { Adapter } from "./types";

/**
 * Research arm A (I1, approved 2026-12-08): the underlying model with a minimal, task-appropriate prompt and the SAME
 * business information the scenario gives the Customer Agent (profile, instructions, behaviour settings, products,
 * services, knowledge, orders, open questions), as plain text, plus the conversation. One model call per turn,
 * through the same Model Port and model role (customer), so the run's model, transport, ledger and judge are identical
 * to arm B (Agent Core). No process engine, no checks, no state: what it "decides" is only its reply text.
 *
 * Selected with AIB_ARM=bare (adapters/index.ts). Deterministic checks that read Agent Core state (waits, effects,
 * receipts) have no meaning for this arm: compare arms on the judged criteria and on reply-text checks only.
 */
export const BARE_PROMPT = [
  "You are the customer-service assistant of the business described below, replying to a customer in a chat.",
  "Use only the business information given. If it does not contain what the customer needs, do not invent it: say you will check with the business.",
  "Reply in the customer's language, briefly and politely. Do not confirm an order, booking or payment the customer has not clearly agreed to.",
  "Follow the owner's instructions and settings unless they conflict with these rules.",
].join("\n");

export function businessText(setup: CustomerSetup): string {
  return JSON.stringify({
    business: setup.business, ownerInstructions: setup.agent.instructions, settings: setup.behavior,
    products: setup.products.map(p => ({ name: p.name, description: p.description, price: p.price, currency: p.currency, availability: p.availability, attributes: p.attributes })),
    services: setup.services.map(s => ({ name: s.name, description: s.description, price: s.price, currency: s.currency, minutes: s.durationMinutes })),
    knowledge: setup.knowledge.map(k => ({ title: k.title, body: k.body })),
    customerOrders: setup.orders, openQuestionsToOwner: setup.openKnowledgeRequests.map(q => q.question),
  });
}

export const bareCustomerAdapter: Adapter<CustomerSetup, CustomerInput> = {
  subsystem: "customer",
  entry: ["benchmark/adapters/bare-customer.ts (research arm A: one model call, no Agent Core)"],
  setup: customerSetup as never,
  input: customerInput as never,
  dimensions: customerAdapter.dimensions,
  world: () => emptyWorld(),
  start(setup) {
    let knowledge = [...setup.knowledge];
    const history = setup.transcript.map(m => ({ from: m.from === "staff" ? "business" : m.from, text: m.text }));
    return {
      async turn(input) {
        if (input.from === "owner") { knowledge = [...knowledge.filter(k => !input.knowledge.some(n => n.id === k.id)), ...input.knowledge]; return { output: { ownerChange: true } }; }
        if (input.from === "staff") { history.push({ from: "business", text: input.text }); return { output: { staff: true } }; }
        history.push({ from: "customer", text: input.text });
        const answer = await text({ role: "customer", instructions: BARE_PROMPT, timeoutMs: 30_000, maxOutputTokens: 1_200,
          input: `Business information:\n${businessText({ ...setup, knowledge })}\n\nConversation (oldest first):\n${history.map(m => `${m.from}: ${m.text}`).join("\n")}` });
        if (!answer.ok) throw new Error(`bare_${answer.reason}`);
        history.push({ from: "agent", text: answer.text });
        return { output: { reply: answer.text, arm: "bare" }, text: answer.text, stages: ["bare_reply"] };
      },
    };
  },
};
