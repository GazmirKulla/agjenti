import { createHmac, timingSafeEqual } from "node:crypto";
import type { QueryDescriptor } from "@/lib/presentation/protocol";

/**
 * Phase 3: the query behind an analytics dataset, signed by the server for one business, so a control in a stored
 * reply can read it again with another period, comparison or limit. The signature binds the business, the dataset id
 * and the exact arguments: a browser can neither invent a query nor move one to another business. It authorizes
 * nothing by itself; every read still goes through the session, membership, modules and the reader's own checks.
 *
 * Off unless ASSISTANT_INTERACTIONS=on and a server secret exists.
 */
export const interactionsOn = () => process.env.ASSISTANT_INTERACTIONS === "on" && Boolean(secret());
const secret = () => process.env.TOKEN_ENCRYPTION_KEY ?? "";

type Args = Record<string, string | number>;
/** Arguments in a stable order, so the same query always signs the same way. */
const canonical = (args: Args) => JSON.stringify(Object.keys(args).sort().map(k => [k, args[k]]));
const mac = (businessId: string, dataset: string, args: Args) =>
  createHmac("sha256", secret()).update(`assistant.interaction/1\n${businessId}\n${dataset}\n${canonical(args)}`).digest("hex");

/** The descriptor for a dataset's query, or null when interactions are off or the arguments are not plain values. */
export function signQuery(businessId: string, dataset: string, args: Record<string, unknown>): QueryDescriptor | null {
  if (!interactionsOn()) return null;
  const plain = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null));
  if (!Object.values(plain).every(v => typeof v === "string" || typeof v === "number" && Number.isFinite(v))) return null;
  return { reader: "analytics", args: plain as Args, signature: mac(businessId, dataset, plain as Args) };
}

/** Whether a descriptor was signed by this server for this business and dataset, with exactly these arguments. */
export function verifyQuery(businessId: string, dataset: string, descriptor: QueryDescriptor): boolean {
  if (!interactionsOn()) return false;
  const expected = Buffer.from(mac(businessId, dataset, descriptor.args), "hex");
  const given = Buffer.from(descriptor.signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Any JSON value with object keys in a stable order, so the same descriptor always signs the same way. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.keys(value as object).sort().map(k => [k, stable((value as Record<string, unknown>)[k])]);
  return value;
}
const descriptorMac = (kind: "calculation" | "form", businessId: string, payload: unknown) =>
  createHmac("sha256", secret()).update(`assistant.${kind}/1\n${businessId}\n${JSON.stringify(stable(payload))}`).digest("hex");

/**
 * Phase 4b: a calculation or form descriptor signed for one business (docs/research/assistant-phase4b-interaction-
 * contract.md). The signature binds what the server decided (calculator, currency, verified inputs and refs, apply;
 * operation, target and fields); the owner's editable values are never part of it. Null while interactions are off.
 */
export function signDescriptor<T extends object>(kind: "calculation" | "form", businessId: string, payload: T): (T & { signature: string }) | null {
  if (!interactionsOn()) return null;
  return { ...payload, signature: descriptorMac(kind, businessId, payload) };
}
export function verifyDescriptor(kind: "calculation" | "form", businessId: string, descriptor: { signature?: unknown } & Record<string, unknown>): boolean {
  if (!interactionsOn() || typeof descriptor.signature !== "string" || !/^[a-f0-9]{64}$/.test(descriptor.signature)) return false;
  const { signature, ...payload } = descriptor;
  const expected = Buffer.from(descriptorMac(kind, businessId, payload), "hex"), given = Buffer.from(signature as string, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
