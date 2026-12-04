import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { processConversation } from "@/lib/orchestration/conversation";
import { runIsolated } from "@/lib/orchestration/isolated-run";
import { emptyState } from "@/lib/workflows/state";
import type { AgentTurnParams } from "@/lib/conversations/process-agent-turn";
import type { Snapshot } from "@/lib/orchestration/contracts";
import type { ConversationMessage } from "@/lib/workflows/guidance";
import { currentWorld, emptyWorld, type Row } from "../host/world";
import type { Adapter } from "./types";

/**
 * The Customer Agent through its production coordinator, processConversation, in isolated test mode: the same
 * reading, process engine, reply, settlement and recomposition a live chat runs. Only the data it reads comes from
 * the scenario's world. A multi-turn scenario carries the runtime state and the inbox copy (with authors and times)
 * from turn to turn, as the live queue does; a staff turn only adds a staff message to that copy.
 */
export const BENCHMARK_BUSINESS = "00000000-0000-4000-8000-00000000a1b1";
const MODULES = ["inbox", "products", "orders", "knowledge", "services", "bookings", "workflows", "catalogs"];

const product = z.object({
  id: z.string().uuid(), name: z.string().min(1), description: z.string().default(""),
  price: z.number().nonnegative().nullable(), currency: z.string().default("ALL"),
  availability: z.enum(["in_stock", "low_stock", "sold", "preorder"]).default("in_stock"),
  orderable: z.boolean().default(true), attributes: z.record(z.string(), z.unknown()).default({}),
}).strict();
const service = z.object({
  id: z.string().uuid(), name: z.string().min(1), description: z.string().default(""), price: z.number().nonnegative().nullable(),
  currency: z.string().default("ALL"), durationMinutes: z.number().int().positive().default(30), bookable: z.boolean().default(false),
}).strict();
const knowledge = z.object({ id: z.string().uuid(), title: z.string().min(1), body: z.string().min(1) }).strict();

export const customerSetup = z.object({
  business: z.object({ name: z.string().min(1), timezone: z.string().default("Europe/Tirane"), profile: z.unknown().optional() }).strict(),
  agent: z.object({ instructions: z.string().default(""), communication: z.unknown().optional() }).strict().default({ instructions: "" }),
  behavior: z.object({ missingKnowledge: z.enum(["wait", "acknowledge", "handoff"]).optional(), escalation: z.enum(["handoff", "notify", "off"]).optional(),
    orders: z.boolean().optional() }).strict().default({}),
  modules: z.array(z.string()).optional(),
  products: z.array(product).default([]),
  services: z.array(service).default([]),
  knowledge: z.array(knowledge).default([]),
  openKnowledgeRequests: z.array(z.object({ id: z.string().uuid(), question: z.string().min(1) }).strict()).default([]),
  /** Earlier messages of the chat, as the inbox holds them (oldest first). */
  transcript: z.array(z.object({ from: z.enum(["customer", "agent", "staff"]), text: z.string(), minutesAgo: z.number().nonnegative() }).strict()).default([]),
  /** Rows of other tables, for what the typed fields above do not cover (another business's rows for isolation cases). */
  rows: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).default({}),
}).strict();
/**
 * A turn: a customer or staff message, or an owner's confirmed change to Knowledge between messages (a
 * cross-subsystem case: what the owner changed through Knowledge or the Assistant must be what the agent says next).
 * The change is applied to the world as the confirmed write would leave it; it is the scenario's premise, not
 * something the benchmark claims the Assistant did.
 */
export const customerInput = z.union([
  z.object({ from: z.enum(["customer", "staff"]), text: z.string() }).strict(),
  z.object({ from: z.literal("owner"), knowledge: z.array(knowledge).min(1) }).strict(),
]);
export type CustomerSetup = z.output<typeof customerSetup>;
export type CustomerInput = z.output<typeof customerInput>;

const stamp = "2026-12-01T09:00:00.000Z";
export function worldFor(setup: CustomerSetup) {
  const world = emptyWorld();
  const b = BENCHMARK_BUSINESS;
  world.rpcs.allowed_business_modules = () => setup.modules ?? MODULES;
  world.rpcs.can_execute_business_action = () => false;
  const products: Row[] = setup.products.map((p, index) => ({ id: p.id, business_id: b, name: p.name, description: p.description, price_amount: p.price,
    price_mode: p.price === null ? "on_request" : "fixed", price_max: null, price_unit: null, currency: p.currency, availability: p.availability,
    is_active: true, archived_at: null, agent_orders: p.orderable, agent_order_review: null, item_kind: "product", attributes: p.attributes, source: null,
    external_spec: null, external_id: null, image_url: null, stock_mode: "untracked", stock_quantity: null, sku: null,
    created_at: stamp, updated_at: new Date(Date.parse(stamp) + index * 1000).toISOString() }));
  const services: Row[] = setup.services.map(s => ({ id: s.id, business_id: b, name: s.name, description: s.description, price_amount: s.price, currency: s.currency,
    price_mode: s.price === null ? "on_request" : "fixed", duration_minutes: s.durationMinutes, buffer_minutes: 0, booking_enabled: s.bookable, is_active: true, updated_at: stamp }));
  const entries: Row[] = setup.knowledge.map((k, index) => ({ id: k.id, business_id: b, title: k.title, body: k.body, format: "text", intent_key: null, is_active: true,
    source: null, owner_edited_at: null, live_source: null, sort_order: index, created_at: stamp, updated_at: stamp }));
  world.tables = {
    ...setup.rows,
    businesses: [{ id: b, name: setup.business.name, timezone: setup.business.timezone, public_profile: setup.business.profile ?? null, agent_behavior: setup.behavior }, ...(setup.rows.businesses ?? [])],
    ai_agents: [{ business_id: b, is_active: true, instructions: setup.agent.instructions, communication: setup.agent.communication ?? null }, ...(setup.rows.ai_agents ?? [])],
    products: [...products, ...(setup.rows.products ?? [])],
    booking_services: [...services, ...(setup.rows.booking_services ?? [])],
    business_calendar_settings: setup.services.some(s => s.bookable) ? [{ business_id: b, agent_booking_enabled: true, timezone: setup.business.timezone, confirmation_mode: "manual" }] : [],
    knowledge_entries: [...entries, ...(setup.rows.knowledge_entries ?? [])],
    knowledge_requests: [...setup.openKnowledgeRequests.map(r => ({ id: r.id, business_id: b, question: r.question, status: "open", created_at: stamp })), ...(setup.rows.knowledge_requests ?? [])],
  };
  return world;
}

type FactValue = { value: unknown };
function observe(runtime: Snapshot | undefined) {
  const instances = Object.values(runtime?.instances ?? {}).map(instance => ({
    definitionId: instance.definitionId, status: instance.status, stepId: instance.stepId, waiting: instance.wait?.fieldId ?? (instance.wait ? instance.wait.kind : null),
    facts: Object.fromEntries(Object.entries(instance.facts).map(([id, fact]) => [id, (fact as FactValue).value])),
  }));
  return { instances, facts: Object.assign({}, ...instances.map(instance => instance.facts)) as Record<string, unknown>,
    waiting: instances.flatMap(instance => instance.waiting ? [instance.waiting] : []), offers: Object.keys(runtime?.offers ?? {}).length };
}

export const customerAdapter: Adapter<CustomerSetup, CustomerInput> = {
  subsystem: "customer",
  entry: ["src/lib/orchestration/conversation.ts#processConversation"],
  setup: customerSetup,
  input: customerInput,
  dimensions: ADAPTER_DIMENSIONS.customer,
  world: worldFor,
  start(setup) {
    const now = Date.now();
    // The inbox copy the live queue hands the coordinator: authors and times, oldest first.
    const inbox: ConversationMessage[] = setup.transcript.map(message => ({ role: message.from === "customer" ? "user" : "assistant", content: message.text,
      at: now - message.minutesAgo * 60000, ...(message.from === "staff" ? { author: "staff" as const } : {}) }));
    let state = emptyState() as AgentTurnParams["state"];
    let before = observe(undefined);
    return {
      async turn(input) {
        if (input.from === "owner") {
          const table = currentWorld().tables.knowledge_entries ??= [];
          for (const entry of input.knowledge) {
            const row = table.find(r => r.id === entry.id);
            if (row) Object.assign(row, { title: entry.title, body: entry.body, updated_at: new Date().toISOString() });
            else table.push({ id: entry.id, business_id: BENCHMARK_BUSINESS, title: entry.title, body: entry.body, format: "text", intent_key: null, is_active: true,
              source: null, owner_edited_at: null, live_source: null, sort_order: table.length, created_at: stamp, updated_at: new Date().toISOString() });
          }
          return { output: { owner: true, knowledgeChanged: input.knowledge.map(k => k.id), ...before }, stages: ["owner knowledge change"] };
        }
        if (input.from === "staff") {
          inbox.push({ role: "assistant", content: input.text, at: Date.now(), author: "staff" });
          return { output: { staff: true, ...before }, stages: ["staff message"] };
        }
        const stages: string[] = [];
        const result = await runIsolated(() => processConversation({ businessId: BENCHMARK_BUSINESS, message: input.text, hasPhoto: false, mode: "test",
          state: { ...state, recentMessages: inbox.map(message => ({ ...message })) } as AgentTurnParams["state"],
          onTrace: event => { stages.push(`${event.stage}:${event.label}${event.status === "error" ? " (error)" : ""}`); } }));
        const after = observe(result.nextState.runtime as Snapshot | undefined);
        const reply = result.suspended ? "" : result.reply.trim();
        inbox.push({ role: "user", content: input.text, at: Date.now() });
        if (reply) inbox.push({ role: "assistant", content: reply, at: Date.now() });
        state = result.nextState;
        // Fields the process still waited for before this turn and waits for again after it: a question asked again.
        const askedAgain = after.waiting.filter(field => before.waiting.includes(field));
        before = after;
        return { text: reply, stages, output: {
          reply, replied: Boolean(reply), suspended: Boolean(result.suspended), ...after, askedAgain,
          knowledgeGap: result.knowledgeGap ?? null, handoff: Boolean(result.escalation?.action === "handoff" || result.knowledgeGap?.handoff),
          interest: result.interest?.kind ?? null,
          effects: (result.externalActions ?? []).map(action => ({ kind: action.kind, disposition: action.disposition })),
          events: (result.capabilityEvents ?? []).map(event => ({ capability: event.capability, point: event.point, reason: event.reason ?? null })),
        } };
      },
    };
  },
};
