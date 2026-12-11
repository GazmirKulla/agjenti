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
