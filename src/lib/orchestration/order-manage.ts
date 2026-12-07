import { createServiceSupabase } from "@/lib/supabase/service";
import { requireRuntimeModules } from "@/lib/capabilities/enforcement";
import { isIsolatedExecution, recordExternalAction } from "@/lib/runtime/execution-context";
import { ownOrders, type OrderCustomerIdentity } from "@/lib/orders/own-orders";
import { proposeOrderChange, readRequestByKey } from "@/lib/orders/change-requests";
import type { OrderChangeValues } from "@/lib/orders/amend";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import type { CustomerCommand, FactInput, Instance, Observation, ProcessDefinition, Snapshot, Value } from "./contracts";
import type { EffectResult, ToolAdapter } from "./execute";
import { noOwnOrder, orderChangeDetails, orderManageFields, type OrderChangeDetail } from "./order-manage-definition";

/** An order of this customer with what a change starts from. */
export type OwnOrderDetails = { id: string; orderNumber: number; status: string; createdAt: string; items: string; changeable: boolean;
  current: Record<OrderChangeDetail, string | null> };

/** Orders that may still change: placed and not refused, failed, unsettled or removed from the business website. */
const CHANGEABLE = new Set(["confirmed", "submitted", "accepted"]);

/**
 * The customer's own orders (by the verified channel identity, never an ID from the message) with their current
 * delivery details. Null when they could not be verified, so an unknown list is never taken for an empty one.
 */
export async function readOwnOrderDetails(businessId: string, identity?: OrderCustomerIdentity): Promise<OwnOrderDetails[] | null> {
  if (!identity || isIsolatedExecution()) return null;
  try {
    const orders = await ownOrders(businessId, identity);
    if (!orders) return null;
    if (!orders.length) return [];
    const { data, error } = await createServiceSupabase().from("orders").select("id,external_removed_at,customer:payload->customer,note:payload->note")
      .eq("business_id", businessId).in("id", orders.map(o => o.id));
    if (error) return null;
    const rows = new Map((data ?? []).map(row => [row.id as string, row]));
    const str = (v: unknown) => typeof v === "string" && v.trim() ? v : null;
    return orders.map(order => {
      const row = rows.get(order.id);
      const customer = (row?.customer && typeof row.customer === "object" ? row.customer : {}) as Record<string, unknown>;
      return { id: order.id, orderNumber: order.order_number, status: order.status, createdAt: order.created_at,
        items: order.items.map(item => `${item.quantity} × ${item.name}`).join(", "),
        changeable: Boolean(row) && CHANGEABLE.has(order.status) && !row?.external_removed_at,
        current: { name: str(customer.name), phone: str(customer.phone), city: str(customer.city), address: str(customer.address), note: str(row?.note) } };
    });
  } catch { return null; }
}

/** The customer's own orders for this turn: the only IDs the model may pick and the source of the reviewed facts. */
export function orderManageContext(versions: VisualVersion[], read: OwnOrderDetails[] | null) {
  const nodeIds = versions.flatMap(v => v.graph.nodes.filter(n => n.kind === "order_manage").map(n => n.id));
  const changeable = (read ?? []).filter(o => o.changeable);
  return {
    /** Ends unfinished requests about an order that can no longer change, after a verified read only. */
    retireStale(state: Snapshot): string[] {
      if (read === null || !nodeIds.length) return [];
      const open = new Set<Instance["status"]>(["running", "waiting_input", "waiting_approval", "suspended"]);
      const keys = nodeIds.map(id => orderManageFields(id).key("orderId"));
      const ids = new Set(changeable.map(o => o.id));
      const retired: string[] = [];
      for (const instance of Object.values(state.instances)) {
        if (!open.has(instance.status) || instance.action && instance.action.status !== "succeeded") continue;
        const order = keys.map(key => instance.facts[key]?.value).find(value => typeof value === "string");
        if (typeof order !== "string" || order === noOwnOrder || ids.has(order)) continue;
        instance.status = "cancelled";
        instance.lastError = "order_no_longer_changeable";
        delete instance.wait;
        delete instance.approval;
        delete instance.suspendedStatus;
        if (state.focusId === instance.id) state.focusId = null;
        retired.push(instance.id);
      }
      return retired;
    },
    /** The definitions with the order choice limited to this customer's own orders that can still change. */
    definitions(definitions: ProcessDefinition[]): ProcessDefinition[] {
      if (!nodeIds.length) return definitions;
      const ids = new Set(nodeIds.map(id => orderManageFields(id).key("orderId")));
      const options = changeable.length ? changeable.map(o => o.id) : [noOwnOrder];
      // One changeable order: the server sets it and the customer is not asked which; the review still shows it.
      const single = changeable.length === 1;
      const collectSteps = new Set(nodeIds.map(id => orderManageFields(id).key("collect_order")));
      return definitions.map(d => d.fields.some(f => ids.has(f.id)) ? { ...d,
        fields: d.fields.map(f => ids.has(f.id) ? { ...f, options, ...(single ? { source: "server" as const } : {}) } : f),
        steps: single ? d.steps.map(step => step.kind === "collect" && collectSteps.has(step.id) ? { id: step.id, kind: "resolve" as const, fieldIds: [step.fieldId], next: step.next } : step) : d.steps,
      } : d);
    },
    serverFacts(definition: ProcessDefinition, instance: Instance): Record<string, Value> {
      const result: Record<string, Value> = {};
      for (const nodeId of nodeIds) {
        const { key } = orderManageFields(nodeId);
        if (!definition.fields.some(f => f.id === key("detail"))) continue;
        result[key("changeable")] = changeable.length > 0;
        if (changeable.length === 1) result[key("orderId")] = changeable[0].id;
        const order = changeable.find(o => o.id === (instance.facts[key("orderId")]?.value ?? result[key("orderId")]));
        if (order) {
          result[key("orderNumber")] = order.orderNumber;
          for (const name of orderChangeDetails) if (order.current[name]) result[key(`current_${name}`)] = order.current[name]!;
        }
        // Which details to ask for follows the reading's structured choice, never the message's words.
        const wanted = instance.facts[key("detail")]?.value;
        if (Array.isArray(wanted)) for (const name of orderChangeDetails) result[key(`wants_${name}`)] = wanted.includes(name);
      }
      return result;
    },
    /** With one changeable order the server sets which it is; a reading that names it too is dropped (the server's value stands). */
    withoutServerChoice(observation: Observation): Observation {
      if (changeable.length !== 1) return observation;
      const ids = new Set(nodeIds.map(id => orderManageFields(id).key("orderId")));
      const keep = (facts: FactInput[]) => facts.filter(fact => !ids.has(fact.fieldId));
      return { ...observation, commands: observation.commands.flatMap((command): CustomerCommand[] => {
        if (command.kind === "facts") { const values = keep(command.values); return values.length ? [{ ...command, values }] : []; }
        if (command.kind === "start" || command.kind === "accept_offer") return [{ ...command, initialFacts: keep(command.initialFacts) }];
        return [command];
      }) };
    },
    hasManage: nodeIds.length > 0,
    /** What the interpretation sees: the customer's own orders, never anyone else's. */
    observation: (read ?? []).map(o => ({ id: o.id, number: o.orderNumber, items: o.items, status: o.status, changeable: o.changeable, current: o.current })),
  };
}

type Scope = { businessId: string; conversationId: string; identity?: OrderCustomerIdentity };
const inScope = (scope: Scope | undefined, context: { businessId: string; conversationId: string }) =>
  !isIsolatedExecution() && scope && scope.businessId === context.businessId && scope.conversationId === context.conversationId;

/**
 * order.change_request: after the customer's confirmation, records their requested change of their own order for
 * staff. It changes nothing on the order or the website: staff accept it from the conversation.
 */
export function orderChangeAdapter(scope?: Scope): ToolAdapter {
  const requestKey = (actionId: string) => `ig:${scope!.conversationId}:${actionId}`;
  return { key: "order.change_request", version: 1,
    async execute(action, context): Promise<EffectResult> {
      if (!inScope(scope, context)) return { status: "failed", output: { code: "effect_scope_mismatch" } };
      await requireRuntimeModules(scope!.businessId, ["orders"]);
      const { orderId } = action.input;
      if (typeof orderId !== "string") return { status: "failed", output: { code: "invalid_order_change" } };
      const customer: NonNullable<OrderChangeValues["customer"]> = {};
      for (const name of ["name", "phone", "city", "address"] as const) {
        const value = action.input[name];
        if (typeof value === "string" && value.trim()) customer[name] = value.trim();
      }
      const note = typeof action.input.note === "string" && action.input.note.trim() ? action.input.note.trim() : undefined;
      const changes: OrderChangeValues = { ...(Object.keys(customer).length ? { customer } : {}), ...(note !== undefined ? { note } : {}) };
      if (!Object.keys(changes).length) return { status: "failed", output: { code: "no_change" } };
      // Ownership is checked again here, by the verified identity: never the ID alone.
      const own = await readOwnOrderDetails(scope!.businessId, scope!.identity);
      if (!own) return { status: "failed", output: { code: "customer_identity_unverified" } };
      const order = own.find(o => o.id === orderId);
      if (!order?.changeable) return { status: "failed", output: { code: "order_not_changeable" } };
      if (context.signal.aborted) return { status: "failed", output: { code: "dispatch_cancelled" } };
      const request = await proposeOrderChange({ businessId: scope!.businessId, orderId, conversationId: scope!.conversationId, requestKey: requestKey(action.id), changes });
      if (!request) return { status: "failed", output: { code: "order_change_unavailable" } };
      return { status: "succeeded", output: { requestId: request.id, orderNumber: order.orderNumber, status: "awaiting_staff" } };
    },
    async reconcile(action, context): Promise<EffectResult | null> {
      if (!inScope(scope, context)) return null;
      const request = await readRequestByKey(scope!.businessId, requestKey(action.id)).catch(() => null);
      if (!request || request.orderId !== action.input.orderId) return null;
      return { status: "succeeded", output: { requestId: request.id, orderNumber: request.orderNumber ?? 0, status: "awaiting_staff" } };
    },
    async simulate() {
      recordExternalAction({ kind: "order.change", disposition: "SIMULATED", detail: "no_order_change_requested" });
      return { status: "simulated" };
    },
  };
}
