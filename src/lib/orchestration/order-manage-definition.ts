import type { Field, Step, ToolPolicy } from "./contracts";
import { digest } from "./definition";

/** The details of a placed order the customer may ask to change; read from the model's structured output, never from wording. */
export const orderChangeDetails = ["name", "phone", "city", "address", "note"] as const;
export type OrderChangeDetail = (typeof orderChangeDetails)[number];
/** Placeholder option until the server puts in the customer's own order IDs for the turn. */
export const noOwnOrder = "none";

const labels: Record<OrderChangeDetail, string> = {
  name: "New name of the person receiving the order", phone: "New contact phone for the delivery", city: "New delivery city",
  address: "New delivery address (street, number, place)", note: "New note for the order (what the customer wants noted)",
};

/** Stable, scoped IDs derived from the editor node, like a booking change. */
export function orderManageFields(nodeId: string) {
  const prefix = `orderm_${digest(nodeId).slice(0, 16)}`;
  const key = (name: string) => `${prefix}_${name}`;
  const customer: Field[] = [
    { id: key("orderId"), label: "Which of the customer's own orders (an ID from customerOrders)", type: "reference", options: [noOwnOrder], required: true },
    { id: key("detail"), label: "Which details of that order the customer wants changed: name, phone, city, address, note", type: "choices", options: [...orderChangeDetails], required: true },
    ...orderChangeDetails.map((name): Field => ({ id: key(name), label: labels[name], type: name === "phone" ? "phone" : "text", required: false, max: name === "note" ? 1000 : name === "address" ? 300 : 120 })),
  ].map(f => ({ ...f, subject: prefix }) as Field);
  const server: Field[] = [
    { id: key("changeable"), label: "The customer has an order that can still be changed", type: "boolean", required: true },
    { id: key("orderNumber"), label: "Order number", type: "number", min: 1, required: true },
    ...orderChangeDetails.map((name): Field => ({ id: key(`current_${name}`), label: `Current ${name}`, type: "text", required: false })),
    ...orderChangeDetails.map((name): Field => ({ id: key(`wants_${name}`), label: `The customer wants the ${name} changed`, type: "boolean", required: false })),
  ].map(f => ({ ...f, subject: prefix, source: "server" }) as Field);
  return { key, customer, server, fields: [...customer, ...server] };
}

/**
 * A change to an order the customer already placed: which order, which details and their new values, reviewed by
 * the customer. The effect only records a request; staff accept it before the order (and the website's) changes.
 */
export function expandOrderManage(nodeId: string, next: string): { fields: Field[]; steps: Step[] } {
  const { key, fields } = orderManageFields(nodeId);
  const asks: Step[] = orderChangeDetails.flatMap((name, i): Step[] => {
    const after = i + 1 < orderChangeDetails.length ? key(`wants_${orderChangeDetails[i + 1]}_check`) : key("review");
    return [
      { id: key(`wants_${name}_check`), kind: "condition", fieldId: key(`wants_${name}`), operator: "equals", value: true, yes: key(`collect_${name}`), no: after },
      { id: key(`collect_${name}`), kind: "collect", fieldId: key(name), prompt: `What should the ${name} of this order be? Use what the customer wrote.`, next: after },
    ];
  });
  const reviewed = [key("orderId"), key("orderNumber"), ...orderChangeDetails.flatMap(name => [key(`current_${name}`), key(name)])];
  return { fields, steps: [
    { id: nodeId, kind: "resolve", fieldIds: [key("changeable")], next: key("has") },
    { id: key("has"), kind: "condition", fieldId: key("changeable"), operator: "equals", value: true, yes: key("collect_order"), no: key("none") },
    { id: key("none"), kind: "end", label: "The customer has no order in this conversation that can still be changed. Nothing was changed. Say so; the staff can help." },
    { id: key("collect_order"), kind: "collect", fieldId: key("orderId"), prompt: "Which of their orders? Use an ID from customerOrders; ask only when there is more than one.", next: key("resolve_order") },
    { id: key("resolve_order"), kind: "resolve", fieldIds: [key("orderNumber"), ...orderChangeDetails.map(name => key(`current_${name}`))], next: key("collect_detail") },
    { id: key("collect_detail"), kind: "collect", fieldId: key("detail"), prompt: "Which details of the order should change (name, phone, city, address or note)?", next: key("resolve_wants") },
    { id: key("resolve_wants"), kind: "resolve", fieldIds: orderChangeDetails.map(name => key(`wants_${name}`)), next: key(`wants_${orderChangeDetails[0]}_check`) },
    ...asks,
    { id: key("review"), kind: "confirm", fieldIds: reviewed, requiredFieldIds: [key("orderId"), key("orderNumber")],
      label: "Review the change of this order: its number, each detail as it is now and as the customer wants it. After the customer confirms, the request goes to the business's staff; the order changes only when they accept it.",
      yes: key("request"), no: key("declined") },
    { id: key("request"), kind: "effect", tool: "order.change_request", toolVersion: 1,
      inputs: Object.fromEntries([["orderId", key("orderId")], ...orderChangeDetails.map(name => [name, key(name)])]), next, failed: key("failed") },
    { id: key("failed"), kind: "end", label: "The request was not recorded. Explain the verified failure; the order stays as it was and the staff can help." },
    { id: key("declined"), kind: "end", label: "The customer did not confirm. The order stays as it was." },
  ] };
}

export const orderChangeToolPolicy = (allowed: boolean): ToolPolicy => ({ key: "order.change_request", version: 1, effect: "write", approval: "required", allowed, inputs: [
  { key: "orderId", type: "text", required: true, min: 36, max: 36 },
  { key: "name", type: "text", required: false, max: 120 },
  { key: "phone", type: "phone", required: false, max: 40 },
  { key: "city", type: "text", required: false, max: 120 },
  { key: "address", type: "text", required: false, max: 300 },
  { key: "note", type: "text", required: false, max: 1000 },
] });
