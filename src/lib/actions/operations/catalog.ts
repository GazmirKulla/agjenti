import { OperationError } from "./error";
import { businessCapabilities } from "@/lib/registry/business-capabilities";

type Capabilities = typeof businessCapabilities;
type Operated = { [K in keyof Capabilities]: Capabilities[K] extends { operation: unknown } ? K : never }[keyof Capabilities];
type OperationEntry<C> = C extends { title: infer T; module: infer M; operation: { fields: infer F; description: infer D } } ? { title: T; module: M; fields: F; description: D } : never;
/** Shared operation metadata, declared in the registry. Adding a definition exposes it to the owner assistant;
 * execution remains a server handler with fresh authorization and confirmation. */
export const operationCatalog = Object.fromEntries(Object.entries(businessCapabilities).flatMap(([key, capability]) =>
  "operation" in capability ? [[key, { title: capability.title, module: capability.module, fields: capability.operation.fields, description: capability.operation.description }]] : [])) as
  { [K in Operated]: OperationEntry<Capabilities[K]> };
export type OperationKey = keyof typeof operationCatalog;
export type OperationInput = Record<string, unknown>;
export function isOperationKey(value: unknown): value is OperationKey {
  return typeof value === "string" && Object.hasOwn(operationCatalog, value);
}
export function parseOperation(key: unknown, input: unknown): { key: OperationKey; input: OperationInput } {
  if (!isOperationKey(key) || !input || typeof input !== "object" || Array.isArray(input)) throw new OperationError("Veprimi nuk është i vlefshëm.", "invalid_input");
  const fields: readonly string[] = operationCatalog[key].fields;
  if (Object.keys(input).some(field => !fields.includes(field)) || JSON.stringify(input).length > 24000)
    throw new OperationError("Veprimi përmban fusha të palejuara.", "invalid_input");
  return { key, input: input as OperationInput };
}
export function assistantOperationCatalog() {
  return Object.entries(operationCatalog).map(([key, value]) => ({ key, ...value, confirmation: "required", audience: "business_owner" }));
}
