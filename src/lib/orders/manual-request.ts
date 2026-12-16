import { isTransportId } from "@/lib/conversations/transport-access";
import { MAX_ORDER_LINES, type ManualOrderLine, type OrderSelection } from "./manual";

/** The body of the staff's order from a conversation (web panel and native app): its shape only; the database checks the values. */
export const field = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
export const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Shape only; the RPC checks every key and value against the product's declaration. */
function readSelection(raw: unknown): OrderSelection | null | false {
  const body = record(raw);
  if (raw == null) return null;
  if (!body || JSON.stringify(body).length > 8000) return false;
  const options = record(body.options) ?? {}, fields = record(body.fields) ?? {}, files = record(body.files) ?? {};
  if (Object.values(options).some((v) => typeof v !== "string")) return false;
  if (Object.values(fields).some((v) => !["string", "number", "boolean"].includes(typeof v))) return false;
  if (Object.values(files).some((v) => !Array.isArray(v) || v.some((x) => typeof x !== "string"))) return false;
  if (body.addons !== undefined && (!Array.isArray(body.addons) || body.addons.some((x) => typeof x !== "string"))) return false;
  return {
    options: options as Record<string, string>,
    fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== "")) as Record<string, string | number | boolean>,
    files: files as Record<string, string[]>,
    addons: (body.addons as string[] | undefined) ?? [],
  };
}

/** One item from the body; a string is the error message. */
export function readLine(raw: unknown): ManualOrderLine | string {
  const body = record(raw) ?? {};
  const productId = field(body.productId, 36);
  const quantity = Number(body.quantity);
  const variantId = field(body.variantId, 36) || null;
  const selection = readSelection(body.selection);
  if (selection === false) return "Zgjedhjet e produktit nuk janë të vlefshme.";
  if (!isTransportId(productId) || !Number.isFinite(quantity) || quantity <= 0 || (variantId && !isTransportId(variantId)))
    return "Zgjidh produktin dhe sasinë.";
  return { productId, variantId, quantity, selection };
}

/**
 * The items of the order: `lines` (web panel, app 0.3.11+) or, as app 0.3.10 sends it,
 * one product at the top level of the body.
 */
export function readLines(body: Record<string, unknown> | null): ManualOrderLine[] | string {
  const raw = body && Array.isArray(body.lines) ? body.lines : body && "lines" in body ? null : [body];
  if (!raw || raw.length < 1 || raw.length > MAX_ORDER_LINES) return `Porosia duhet të ketë nga 1 deri në ${MAX_ORDER_LINES} artikuj.`;
  const lines: ManualOrderLine[] = [];
  for (const [index, item] of raw.entries()) {
    const line = readLine(item);
    if (typeof line === "string") return raw.length > 1 ? `Artikulli ${index + 1}: ${line}` : line;
    lines.push(line);
  }
  return lines;
}


/** The delivery the staff confirmed: the snapshot the delivery quote returned; the database checks it again (order_fulfillment). */
export function readFulfillment(raw: unknown): Record<string, unknown> | null | false {
  if (raw == null) return null;
  const body = record(raw);
  if (!body || JSON.stringify(body).length > 4000 || !isTransportId(body.methodId)) return false;
  return body;
}
