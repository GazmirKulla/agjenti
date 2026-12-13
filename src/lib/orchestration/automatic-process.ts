import { createServiceSupabase } from "@/lib/supabase/service";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { isIsolatedExecution } from "@/lib/runtime/execution-context";
import { validateVisualGraph } from "@/lib/workflows/visual/model";
import type { VisualEdge, VisualFlow, VisualGraph, VisualGraphV2, VisualNode, VisualVersion } from "@/lib/workflows/visual/types";
import { parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { readAgentBehavior } from "@/lib/agents/behavior";
import { digest } from "./definition";

/**
 * The automatic process: what the agent can do for a business that has no workflow of its own, built by
 * the server from the business's modules and settings. The owner never draws or publishes it. It is an
 * ordinary immutable graph version (visual_workflow_versions, marked automatic), compiled by the same
 * engine and checked by the same order and booking functions as a published workflow. It does not need the
 * Workflows module: that module is for the owner's own processes ("Proceset e avancuara").
 *
 * Each capability is offered only when the business can actually deliver it; what decides that is data
 * and settings, never the wording of a message.
 */
export type AutomaticCapability = "orders" | "orderStatus" | "bookings" | "bookingChanges" | "handoff";
export type AutomaticReadiness = { capability: AutomaticCapability; ready: boolean; reason: string };

type Facts = {
  /** The owner's wording for a handoff, from the active agent's published communication settings. */
  handoffMessage?: string;
  /** False when the business only collects confirmed orders for staff (business_automation_policies.local_orders). */
  localOrders?: boolean;
  /** False when the owner switched the agent's orders off (businesses.agent_behavior.orders); absent means on. */
  agentOrders?: boolean;
  modules: string[] | null;
  orderableProducts: boolean;
  bookingCalendar: boolean;
  bookableServices: boolean;
};

const allowed = (modules: string[] | null, ...ids: string[]) => !modules || ids.every(id => modules.includes(id));

/** Pure rule: which capabilities are ready, and why not when they are not. */
export function automaticReadiness(facts: Facts): AutomaticReadiness[] {
  const { modules } = facts;
  return [
    { capability: "orders",
      ...(!allowed(modules, "products", "orders") ? { ready: false, reason: "Ndiz Produktet dhe Porositë." }
        : !facts.orderableProducts ? { ready: false, reason: "Shto të paktën një produkt aktiv me çmim të caktuar, ose me variante me çmim, që shitet në bisedë (Produktet → Cilësimet → Si shitet)." }
        : facts.agentOrders === false ? { ready: false, reason: "Porositë janë të fikura: Agjenti u jep klientëve vetëm informacion për produktet. Ndizi te Kanalet → Agjenti merr porosi." }
        : facts.localOrders === false ? { ready: true, reason: "Agjenti mbledh kërkesën dhe konfirmimin e klientit; stafi e regjistron porosinë nga biseda." }
        : { ready: true, reason: "Agjenti merr porosi për produktet aktive." }) },
    { capability: "orderStatus",
      ...(!allowed(modules, "orders") ? { ready: false, reason: "Ndiz Porositë." }
        : { ready: true, reason: "Agjenti i tregon klientit statusin e porosive të tij." }) },
    { capability: "bookings",
      ...(!allowed(modules, "bookings", "services") ? { ready: false, reason: "Ndiz Shërbimet dhe Rezervimet." }
        : !facts.bookingCalendar ? { ready: false, reason: "Ndiz “Agjenti rezervon vetë” te Agjenti → Kur klienti rezervon, pasi të kesh orarin te Rezervimet → Orari." }
        : !facts.bookableServices ? { ready: false, reason: "Shto të paktën një shërbim aktiv që pranon rezervime." }
        : { ready: true, reason: "Agjenti rezervon sipas orarit të kalendarit." }) },
    { capability: "bookingChanges",
      ...(!allowed(modules, "bookings", "services") ? { ready: false, reason: "Ndiz Shërbimet dhe Rezervimet." }
        : !facts.bookingCalendar ? { ready: false, reason: "Ndiz “Agjenti rezervon vetë” te Agjenti → Kur klienti rezervon." }
        : { ready: true, reason: "Klienti pyet për rezervimin e tij, e anulon ose e zhvendos në një orë të lirë, pas konfirmimit." }) },
    { capability: "handoff",
      ...(!allowed(modules, "inbox") ? { ready: false, reason: "Ndiz Bisedat." }
        : { ready: true, reason: "Agjenti ia kalon bisedën stafit kur klienti kërkon një person." }) },
  ];
}

const node = (id: string, kind: VisualNode["kind"], label: string, x: number, y: number, config: VisualNode["config"] = {}): VisualNode =>
  ({ id, kind, label, position: { x, y }, config });
const edge = (source: string, target: string): VisualEdge => ({ id: `${source}_${target}`, source, target, port: "next" });

/**
 * The graph for the ready capabilities, or null when none is ready. Flow purposes tell the agent's
 * interpretation when each process applies; the decision stays with the model, with evidence from the message.
 */
export const defaultHandoffMessage = "Ia kalova kërkesën tënde një personi nga ekipi; do të të shkruajë së shpejti.";
export function automaticGraph(readiness: AutomaticReadiness[], { handoffMessage }: { handoffMessage?: string } = {}): VisualGraphV2 | null {
  const ready = new Set(readiness.filter(r => r.ready).map(r => r.capability));
  if (!ready.size) return null;
  const nodes: VisualNode[] = [node("start", "start", "Mesazh i ri", 20, 60), node("start_end", "end", "Përfundim", 300, 60)];
  const edges: VisualEdge[] = [edge("start", "start_end")];
  const flows: VisualFlow[] = [];
  if (ready.has("orders")) {
    nodes.push(node("auto_order_product", "product", "Produkti", 20, 220), node("auto_order_end", "end", "Porosia", 300, 220));
    edges.push(edge("auto_order_product", "auto_order_end"));
    flows.push({ id: "auto_order", label: "Porosi", kind: "order", offerPolicy: "when_relevant", entryNodeId: "auto_order_product",
      nodeIds: ["auto_order_product", "auto_order_end"],
      purpose: "The customer wants to buy or order a product from the business's catalog." });
  }
  if (ready.has("orderStatus")) {
    nodes.push(node("auto_status_check", "order_status", "Statusi i porosisë", 20, 380), node("auto_status_end", "end", "Statusi u tregua", 300, 380));
    edges.push(edge("auto_status_check", "auto_status_end"));
    flows.push({ id: "auto_order_status", label: "Statusi i porosisë", kind: "information", offerPolicy: "on_request", entryNodeId: "auto_status_check",
      nodeIds: ["auto_status_check", "auto_status_end"],
      purpose: "The customer asks about the status or delivery of an order they already placed with this business." });
  }
  if (ready.has("bookings")) {
    nodes.push(node("auto_booking", "booking", "Rezervimi", 20, 540), node("auto_booking_end", "end", "Rezervimi", 300, 540));
    edges.push(edge("auto_booking", "auto_booking_end"));
    flows.push({ id: "auto_booking", label: "Rezervim", kind: "booking", offerPolicy: "when_relevant", entryNodeId: "auto_booking",
      nodeIds: ["auto_booking", "auto_booking_end"],
      purpose: "The customer wants to book an appointment or a time for one of the business's services." });
  }
  if (ready.has("bookingChanges")) {
    nodes.push(node("auto_booking_manage", "booking_manage", "Rezervimi i klientit", 20, 620), node("auto_booking_manage_end", "end", "Rezervimi u trajtua", 300, 620));
    edges.push(edge("auto_booking_manage", "auto_booking_manage_end"));
    flows.push({ id: "auto_booking_manage", label: "Rezervimi i klientit", kind: "booking", offerPolicy: "on_request", entryNodeId: "auto_booking_manage",
      nodeIds: ["auto_booking_manage", "auto_booking_manage_end"],
      purpose: "The customer asks about a booking they already made with this business, or wants to cancel it or move it to another time." });
  }
  if (ready.has("handoff")) {
    nodes.push(node("auto_handoff", "handoff", "Stafi", 20, 700, { prompt: handoffMessage || defaultHandoffMessage }));
    flows.push({ id: "auto_handoff", label: "Kalim te stafi", kind: "support", offerPolicy: "on_request", entryNodeId: "auto_handoff",
      nodeIds: ["auto_handoff"],
      purpose: "The customer asks to talk to a person from the business, or wants something done that only the business's staff can do. A question the business's information does not answer is not this process: the server handles it as the owner chose." });
  }
  return { version: 2, name: "Agjenti automatik", nodes, edges, flows };
}

/** A stable id from the business and the graph: the same settings always give the same version. */
export function automaticVersionId(businessId: string, graph: VisualGraphV2) {
  const h = digest({ automaticProcess: 1, businessId, graph });
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The facts the readiness rule needs, read for this business only. */
export async function readAutomaticFacts(businessId: string): Promise<Facts> {
  const db = createServiceSupabase();
  const [modules, fixed, variants, calendar, services, agent, policy, business] = await Promise.all([
    runtimeModules(businessId),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true)
      .is("archived_at", null).neq("availability", "sold").eq("price_mode", "fixed").not("price_amount", "is", null).not("currency", "is", null).eq("agent_orders", true),
    db.from("product_variants").select("id,products!inner(id)", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true)
      .not("price_amount", "is", null).eq("products.is_active", true).is("products.archived_at", null).eq("products.agent_orders", true),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).eq("booking_enabled", true),
    db.from("ai_agents").select("communication").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("business_automation_policies").select("local_orders").eq("business_id", businessId).maybeSingle(),
    db.from("businesses").select("agent_behavior").eq("id", businessId).maybeSingle(),
  ]);
  if (fixed.error || variants.error || calendar.error || services.error || agent.error || business.error) throw new Error("automatic_process_unverified");
  // A stored policy that no longer parses keeps the default wording; it never blocks the process.
  let handoffMessage: string | undefined;
  try { handoffMessage = agent.data?.communication ? parseCommunicationPolicy(agent.data.communication).handoffMessage : undefined; } catch { handoffMessage = undefined; }
  // Only the wording depends on it; the server decides at submission whether an order is registered.
  return { ...(handoffMessage ? { handoffMessage } : {}), ...(policy.error ? {} : { localOrders: policy.data?.local_orders === true }),
    agentOrders: readAgentBehavior(business.data?.agent_behavior).orders, modules, orderableProducts: (fixed.count ?? 0) > 0 || (variants.count ?? 0) > 0,
    bookingCalendar: calendar.data?.agent_booking_enabled === true, bookableServices: (services.count ?? 0) > 0 };
}

/** Whether a process of the owner's is published and switched on: then the owner's pages describe that one. */
async function ownProcessRunning(businessId: string) {
  const { data, error } = await createServiceSupabase().from("visual_workflows").select("published_version_id,enabled").eq("business_id", businessId).maybeSingle();
  if (error) return !["42P01", "PGRST205"].includes(error.code ?? "");
  return Boolean(data?.published_version_id && data.enabled);
}

/** For a gate: whether the owner has published a process of their own. Throws when it cannot be verified. */
export async function ownProcessPublished(businessId: string): Promise<boolean> {
  const { data, error } = await createServiceSupabase().from("visual_workflows").select("published_version_id").eq("business_id", businessId).maybeSingle();
  if (error) throw new Error("own_process_unverified");
  return Boolean(data?.published_version_id);
}

/** The step of an owner's process that already does what an automatic capability does; orders have none (a workflow never creates orders). */
const COVERING_NODE: Partial<Record<AutomaticCapability, VisualNode["kind"]>> = { orderStatus: "order_status", bookings: "booking", bookingChanges: "booking_manage", handoff: "handoff" };
/**
 * Next to an owner's published process, the automatic one keeps what that process does not do itself, so each
 * customer request has one path: orders always (from the products), and order status, bookings, booking changes
 * and the handoff unless the owner's process has that step.
 */
export function alongsideReadiness(readiness: AutomaticReadiness[], own: VisualGraph): AutomaticReadiness[] {
  return readiness.filter(r => { const kind = COVERING_NODE[r.capability]; return !kind || !own.nodes.some(n => n.kind === kind); });
}
/**
 * The automatic version, stored once so conversations can be pinned to it and the database can verify it.
 * Without a running process of the owner's (none, switched off, or the Workflows module not allowed), everything
 * that is ready: orders and bookings follow the products, services and calendar, never the owner's switch.
 * Next to a running one (`alongside`), what that process does not do itself (alongsideReadiness).
 * Null when nothing is ready or it cannot be verified: the agent then only informs.
 */
export async function loadAutomaticVersion(businessId: string, { alongside }: { alongside?: VisualGraph } = {}): Promise<VisualVersion | null> {
  try {
    const facts = await readAutomaticFacts(businessId);
    const readiness = alongside ? alongsideReadiness(automaticReadiness(facts), alongside) : automaticReadiness(facts);
    const graph = automaticGraph(readiness, facts);
    if (!graph || !validateVisualGraph(graph).graph) return null;
    const id = automaticVersionId(businessId, graph);
    // A test conversation never writes; it uses the same id the live version would have.
    if (!isIsolatedExecution()) {
      const { data, error } = await createServiceSupabase().rpc("ensure_automatic_process_version", { p_business: businessId, p_id: id, p_graph: graph });
      if (error || data !== id) return null;
    }
    return { id, businessId, graph, createdAt: "", collectionPolicy: null, automatic: true };
  } catch {
    return null;
  }
}

/**
 * The automatic process as a graph and what is ready, for reading only (the Assistant's workflow and readiness readers):
 * the same rule as loadAutomaticVersion, without storing a version. Null when it cannot be read.
 */
export async function automaticProcessPreview(businessId: string): Promise<{ readiness: AutomaticReadiness[]; graph: VisualGraphV2 | null } | null> {
  try {
    const facts = await readAutomaticFacts(businessId);
    const readiness = automaticReadiness(facts);
    return { readiness, graph: automaticGraph(readiness, facts) };
  } catch {
    return null;
  }
}

/** What each automatic capability does, as the owner reads it (the agent and workflow pages show the same). */
export const AUTOMATIC_CAPABILITY_LABELS: Record<AutomaticCapability, string> = {
  orders: "Merr porosi", orderStatus: "Tregon statusin e porosisë", bookings: "Rezervon", bookingChanges: "Tregon, anulon ose zhvendos rezervimin e klientit",
  handoff: "Ia kalon bisedën stafit",
};

/**
 * Whether the agent can carry out at least one process for this business: its own published workflow, or
 * an automatic capability that is ready. Null when it cannot be verified.
 */
export async function agentProcessReady(businessId: string): Promise<boolean | null> {
  try {
    const facts = await readAutomaticFacts(businessId);
    if (allowed(facts.modules, "workflows") && await ownProcessRunning(businessId)) return true;
    return automaticReadiness(facts).some(r => r.ready);
  } catch {
    return null;
  }
}

/** What the owner and the product pages are told: the automatic process and what it can do now. */
export async function automaticStatus(businessId: string): Promise<{ readiness: AutomaticReadiness[]; active: boolean } | null> {
  try {
    const facts = await readAutomaticFacts(businessId);
    if (allowed(facts.modules, "workflows") && await ownProcessRunning(businessId)) return null;
    const readiness = automaticReadiness(facts);
    return { readiness, active: readiness.some(r => r.ready) };
  } catch {
    return null;
  }
}

/** The activation switches next to the automatic replies: each shown only when the business has something for it. */
export type ActivationSwitches = { orders: { on: boolean } | null; bookings: { on: boolean } | null };
export function activationSwitchesFrom(facts: Facts): ActivationSwitches {
  return {
    orders: allowed(facts.modules, "products", "orders") && facts.orderableProducts ? { on: facts.agentOrders !== false } : null,
    bookings: allowed(facts.modules, "bookings", "services") && facts.bookableServices ? { on: facts.bookingCalendar } : null,
  };
}
export async function activationSwitches(businessId: string): Promise<ActivationSwitches | null> {
  try { return activationSwitchesFrom(await readAutomaticFacts(businessId)); } catch { return null; }
}
