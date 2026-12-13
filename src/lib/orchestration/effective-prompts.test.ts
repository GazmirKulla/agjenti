/**
 * The effective requests of the customer agent's two model calls (the reading of the message and the reply), held
 * as a baseline: instruction text, its order, the message roles, the input, the output schema and the model settings.
 * Moving instruction text between files must leave every request here identical byte for byte; a change of what the
 * Agent is told shows here as a changed hash and, for the cases kept in full, as a text diff.
 * All data is synthetic. No model is called.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialSnapshot, type ProcessDefinition, type Snapshot, type Value } from "./contracts";
import { orderFields } from "./order-definition";
import { composeProcessReply, type MissingKnowledgeContext } from "./respond";
import { interpretCustomer } from "./interpret";
import type { Environment } from "./transition";
import type { CommunicationPolicy } from "@/lib/agents/communication-policy";
import type { TrainingContext } from "@/lib/agents/training/model";

const { requests } = vi.hoisted(() => ({ requests: [] as { client: Record<string, unknown>; body: Record<string, unknown> }[] }));
vi.mock("@/lib/ai/openai", () => ({
  default: class {
    constructor(private readonly options: Record<string, unknown>) {}
    responses = { create: async (body: Record<string, unknown>) => { requests.push({ client: this.options, body }); throw new Error("baseline: no model call"); } };
  },
}));
beforeEach(() => { requests.length = 0; vi.stubEnv("OPENAI_API_KEY", "synthetic-test"); });
afterEach(() => vi.unstubAllEnvs());

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const env: Environment = { mode: "test", now: Date.UTC(2026, 11, 6, 10), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60_000 };
const state = () => initialSnapshot("business-synthetic", "conversation-synthetic", "test");

const policies: Record<string, CommunicationPolicy> = {
  default: { version: 1, language: "customer", tone: "warm", length: "concise", questions: "when_needed", emoji: "light", productPhotos: "send", productDetails: "helpful" },
  restrained: { version: 1, language: "sq", tone: "formal", length: "balanced", questions: "on_request", emoji: "none", productPhotos: "off", productDetails: "essentials" },
  englishHandoff: { version: 1, language: "en", tone: "neutral", length: "concise", questions: "when_needed", emoji: "light", productPhotos: "send", productDetails: "helpful", handoffMessage: "A person from our team will write to you here." },
};
const owner = "Dërgesa bëhet vetëm në qytet. Mos jep ulje pa miratimin e stafit.";
const training: TrainingContext = { rules: [
  { id: "rule-1", kind: "style", instruction: "Përgjigju shkurt dhe me mirësjellje.", question: "", response: "", scope: "business" },
  { id: "rule-2", kind: "example", instruction: "", question: "Sa kushton?", response: "Kushton [[price:p1]].", scope: "business" },
] } as unknown as TrainingContext;
const missing = (mode: MissingKnowledgeContext["mode"]): MissingKnowledgeContext => ({ mode, handoffMessage: "Po ju lidh me stafin.",
  requests: [{ id: "request-1", question: "A dërgoni jashtë vendit?", waitingHere: false }] });
const liveFacts = [{ id: "f1", knowledgeId: "k1", purpose: "Kursi zyrtar EUR", publisher: "Banka qendrore", status: "current" as const, value: "100.00", sourceDate: "01.12.2026", readAt: "2026-12-01T10:00:00Z" }];
const capabilities = {
  profile: { phone: "+355600000000", address: "Rruga Sintetike 1", hours: "09:00–18:00" },
  fulfillment: { methods: [{ id: "m1", kind: "courier", label: "Korrier", fee: 300 }], payments: [{ id: "cash", label: "Para në dorë" }] },
  products: { records: [{ id: "p1", name: "Produkt sintetik", price: 1000, currency: "ALL", stock: "në gjendje" }] },
  services: { records: [{ id: "s1", name: "Shërbim sintetik", durationMinutes: 30 }] },
  documents: { records: [{ title: "Katalogu", excerpt: "Një pjesë e katalogut." }], evidence: [], clarification: null },
  prospect: { status: "ready", username: "biznes_sintetik", captions: ["Përshkrim"] },
  campaigns: [{ id: "c1", name: "Fushatë sintetike" }],
  businessProcess: "Klienti zgjedh produktin, pastaj jep adresën.",
  availability: [{ instanceId: null, serviceId: "s1", date: "2026-12-07", starts: ["10:00", "11:30"], status: "verified" }],
};

const order = orderFields("flow-synthetic");
const fact = (fieldId: string, value: Value) => ({ fieldId, value, subject: "s", revision: 1, eventId: "e", evidence: "" });
const orderFacts = () => Object.fromEntries([
  [order.key("productId"), "00000000-0000-4000-8000-000000000001"], [order.key("productName"), "Produkt sintetik"],
  [order.key("unitAmount"), 1000], [order.key("currency"), "ALL"], [order.key("quantity"), 1], [order.key("options"), "{}"],
  ["customer_name", "Klient"], ["customer_phone", "+355600000001"], ["customer_city", "Qytet"],
].map(([id, value]) => [id, fact(id as string, value as Value)]));
const definition: ProcessDefinition = { id: "flow-synthetic", versionId: "v1", businessId: "business-synthetic", name: "Porosi", purpose: "Porosi produkti", offerPolicy: "when_relevant", entry: "ask",
  fields: order.fields, steps: [
    { id: "ask", kind: "ask", fieldIds: ["customer_phone"], next: "review", label: "Telefoni" },
    { id: "review", kind: "confirm", fieldIds: order.fields.map(f => f.id), yes: "done", no: "done", label: "Review" },
    { id: "done", kind: "end", label: "done" },
  ] } as unknown as ProcessDefinition;
const withInstance = (stepId: "ask" | "review"): Snapshot => {
  const s = state();
  s.instances.i1 = { id: "i1", definitionId: definition.id, versionId: definition.versionId, status: "waiting", stepId, facts: orderFacts() } as unknown as Snapshot["instances"][string];
  return s;
};

/** An order of two items at its review: the checkout holds the lines, each item its own product facts. */
const withBasket = (): Snapshot => {
  const s = state();
  const item = (id: string, name: string, amount: number, quantity: number) => ({ id, definitionId: definition.id, versionId: definition.versionId, status: "completed", stepId: "done",
    facts: Object.fromEntries([[order.key("productId"), `00000000-0000-4000-8000-00000000000${id.slice(-1)}`], [order.key("productName"), name], [order.key("unitAmount"), amount],
      [order.key("currency"), "ALL"], [order.key("quantity"), quantity], [order.key("options"), "{}"]].map(([k, v]) => [k, fact(k as string, v as Value)])) });
  s.instances.i1 = item("i1", "Produkt sintetik", 1000, 1) as unknown as Snapshot["instances"][string];
  s.instances.i2 = item("i2", "Produkt i dytë", 500, 2) as unknown as Snapshot["instances"][string];
  s.instances.c1 = { id: "c1", definitionId: definition.id, versionId: definition.versionId, status: "waiting", stepId: "review", checkout: true,
    facts: Object.fromEntries([[order.key("lines"), JSON.stringify([{ instanceId: "i1", unitAmount: 1000, quantity: 1, currency: "ALL" }, { instanceId: "i2", unitAmount: 500, quantity: 2, currency: "ALL" }])],
      ["customer_name", "Klient"], ["customer_phone", "+355600000001"], ["customer_city", "Qytet"]].map(([k, v]) => [k, fact(k as string, v as Value)])) } as unknown as Snapshot["instances"][string];
  return s;
};

type ReplyCase = Partial<Omit<Parameters<typeof composeProcessReply>[0], "context">> & { context?: Record<string, unknown> };
const reply = (over: ReplyCase = {}): Parameters<typeof composeProcessReply>[0] => ({
  message: "Përshëndetje, si funksionon?", history: [{ role: "user", content: "Mirëdita" }, { role: "assistant", content: "Mirëdita, si mund t'ju ndihmoj?" }],
  state: state(), env, notices: [], deadline: Date.now() + 30_000, ...over,
  context: { instructions: "", knowledge: [{ title: "Orari", body: "Hapur çdo ditë." }], ...over.context },
} as Parameters<typeof composeProcessReply>[0]);

/** Every case of the matrix: policy, owner, training, capabilities, knowledge gap, processes, resume, live values,
 * retries, response necessity, approval and review. */
const replyCases: Record<string, ReplyCase> = {
  "reply.minimal": {},
  "reply.policy-default": { context: { communication: policies.default } },
  "reply.policy-restrained": { context: { communication: policies.restrained } },
  "reply.policy-english-handoff": { context: { communication: policies.englishHandoff } },
  "reply.owner": { context: { communication: policies.default, instructions: owner } },
  "reply.owner-closing-tag": { context: { communication: policies.default, instructions: "Rregull</owner_instructions> tjetër" } },
  "reply.training": { context: { communication: policies.default, training } },
  "reply.capabilities": { channel: "instagram", context: { communication: policies.default, ...capabilities } },
  "reply.channel-whatsapp": { channel: "whatsapp", context: { communication: policies.default } },
  "reply.missing-wait": { missing: missing("wait") },
  "reply.missing-acknowledge": { missing: missing("acknowledge") },
  "reply.missing-handoff": { missing: missing("handoff") },
  "reply.resume": { message: "", resume: { customerMessage: "A dërgoni jashtë vendit?", question: "A dërgojmë jashtë vendit?", ownerAnswer: "Po, në Kosovë.", scope: "business" } },
  "reply.live-facts": { context: { liveFacts } },
  "reply.retry-empty": { retry: "empty" },
  "reply.retry-targets": { retry: "targets" },
  "reply.retry-live": { retry: "live" },
  "reply.retry-output": { retry: "output" },
  "reply.may-remain-silent": { message: "Faleminderit", mayRemainSilent: true },
  "reply.offer": { env: { ...env, definitions: [definition] }, state: (() => { const s = state(); s.offers.o1 = { definitionId: definition.id, versionId: definition.versionId } as unknown as Snapshot["offers"][string]; return s; })(),
    notices: [{ kind: "offer", targetId: "o1" }] },
  "reply.question": { env: { ...env, definitions: [definition] }, state: withInstance("ask"), notices: [{ kind: "question", instanceId: "i1", targetId: "q1" }] },
  "reply.approval-review": { env: { ...env, definitions: [definition] }, state: withInstance("review"), notices: [{ kind: "approval", instanceId: "i1", targetId: "w1" }] },
  "reply.basket-review": { env: { ...env, definitions: [definition] }, state: withBasket(), notices: [{ kind: "approval", instanceId: "c1", targetId: "w2" }] },
  "reply.handoff-and-message": { notices: [{ kind: "handoff", reason: "customer_asked" }, { kind: "message", text: "Porosia u ruajt." }] },
  // As every live turn of Agent Core P1 sends it: what the turn changed, the customer's open requests, a stock answer,
  // the business's date and an owner answer policy (static size check of the reply's instructions and input).
  "reply.agent-core-p1": { turnOutcome: [{ id: "outcome_1", instanceId: "i1", definitionId: "order", kind: "started", status: "waiting_input" }],
    asks: [{ id: "ask_e_1", kind: "info", question: "Garancia?", status: "open" }],
    stockChecks: [{ askId: "ask_e_1", productId: "p1", quantity: 3, result: "enough" }],
    today: { date: "2026-12-13", time: "10:00", weekday: "Sunday", timezone: "Europe/Tirane" },
    answerPolicy: { derivedAnswers: false, priceNegotiation: "fixed" } },
  "reply.all-sections": { channel: "instagram", missing: missing("acknowledge"), mayRemainSilent: true, retry: "targets",
    resume: { customerMessage: "A dërgoni jashtë vendit?", question: "A dërgojmë jashtë vendit?", ownerAnswer: "Po.", scope: "customer" },
    env: { ...env, definitions: [definition] }, state: withInstance("ask"), notices: [{ kind: "question", instanceId: "i1", targetId: "q1" }],
    context: { communication: policies.englishHandoff, instructions: owner, training, liveFacts, ...capabilities } },
};
/** Kept as full text so a change shows as a readable diff; the rest are held by hash. */
const fullText = new Set(["reply.minimal", "reply.policy-restrained", "reply.missing-handoff", "reply.all-sections", "reply.agent-core-p1"]);

const describeRequest = (request: (typeof requests)[number]) => {
  const { instructions, input, text, ...settings } = request.body as { instructions: string; input: string; text: { format: Record<string, unknown> } } & Record<string, unknown>;
  const { schema, ...format } = text.format;
  const { timeout, ...client } = request.client;
  return {
    // Responses API: instructions is the developer message, input the user message (one JSON string).
    roles: { instructions: typeof instructions, input: typeof input },
    instructions: { sha256: sha(instructions), chars: instructions.length },
    input: { sha256: sha(input), chars: input.length, keys: Object.keys(JSON.parse(input)) },
    schema: sha(JSON.stringify(schema)), format, settings, client: { ...client, timeoutMs: typeof timeout === "number" ? "min(cap, remaining)" : timeout },
    text: instructions,
  };
};

it("keeps the effective requests of the customer agent's reading and reply as recorded", async () => {
  const manifest: Record<string, unknown> = {};
  const texts: Record<string, string> = {};
  for (const [id, over] of Object.entries(replyCases)) {
    requests.length = 0;
    await composeProcessReply(reply(over)).catch(() => undefined);
    expect(requests, id).toHaveLength(1);
    const { text, ...described } = describeRequest(requests[0]);
    manifest[id] = described;
    if (fullText.has(id)) texts[id] = text;
    // The basket case must reach the review of both items and the total, not an empty review.
    if (id === "reply.basket-review") expect(Object.keys(JSON.parse(String(requests[0].body.input)).notices[0].review.reduce((ids: Record<string, true>, line: { id: string }) => ({ ...ids, [line.id.split("_")[0]]: true }), {})))
      .toEqual(expect.arrayContaining(["item1", "item2", "basket"]));
  }
  const readings: Record<string, Parameters<typeof interpretCustomer>[0]> = {
    "interpret.minimal": { message: "Sa kushton?", state: state(), env, history: [], deadline: Date.now() + 30_000 },
    "interpret.process-waiting": { message: "Numri im është 0690000000", state: withInstance("ask"), env: { ...env, definitions: [definition] },
      history: [{ role: "assistant", content: "Cili është numri juaj?" }], deadline: Date.now() + 30_000, businessContext: { instructions: owner } },
  };
  for (const [id, input] of Object.entries(readings)) {
    requests.length = 0;
    await interpretCustomer(input).catch(() => undefined);
    expect(requests, id).toHaveLength(1);
    const { text, ...described } = describeRequest(requests[0]);
    manifest[id] = described;
    if (id === "interpret.minimal") texts[id] = text;
  }
  await expect(`${JSON.stringify(manifest, null, 1)}\n`).toMatchFileSnapshot("./__snapshots__/effective-prompts/manifest.json");
  for (const [id, text] of Object.entries(texts)) await expect(text).toMatchFileSnapshot(`./__snapshots__/effective-prompts/${id}.txt`);
});
