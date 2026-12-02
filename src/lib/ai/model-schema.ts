import { z } from "zod";

type Node = Record<string, unknown>;
const KEY_ORDER = ["type", "additionalProperties", "properties", "required"];
const rank = (key: string) => { const i = KEY_ORDER.indexOf(key); return i < 0 ? KEY_ORDER.length : i; };

/** One schema node: its keys in the order the app's hand-written schemas use, every property required. */
function strictNode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strictNode);
  if (!value || typeof value !== "object") return value;
  const node = value as Node;
  const entries = Object.entries(node).map(([key, child]): [string, unknown] => {
    // A properties map is keyed by field names: its order is the contract's, only its values are schemas.
    if (key === "properties" && child && typeof child === "object") return [key, Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, strictNode(schema)]))];
    if (key === "required" || key === "enum") return [key, child];
    return [key, strictNode(child)];
  });
  // OpenAI strict mode needs every property listed as required and no other property on any object. Fields the
  // server accepts missing stay optional in the Zod contract, and a z.object may ignore extra keys; the model is
  // still asked for exactly these.
  if (node.properties && typeof node.properties === "object") {
    if (!entries.some(([key]) => key === "additionalProperties")) entries.push(["additionalProperties", false]);
    const required: [string, unknown] = ["required", Object.keys(node.properties)];
    const at = entries.findIndex(([key]) => key === "required");
    if (at < 0) entries.push(required); else entries[at] = required;
  }
  return Object.fromEntries(entries.sort(([a], [b]) => rank(a) - rank(b)));
}

/**
 * The JSON Schema a model is asked to fill, from a Zod contract. What the model sees is only the shape:
 * the server's stricter checks (`refine`: lengths, identifiers, real dates) stay out of it.
 * Zod's own additions are taken out so the result matches the hand-written schemas it replaces:
 * the safe-integer range on every integer, `$schema`, and its key order.
 */
export function modelJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: "input", override: ({ jsonSchema }) => {
    if (jsonSchema.type === "integer" && jsonSchema.minimum === Number.MIN_SAFE_INTEGER && jsonSchema.maximum === Number.MAX_SAFE_INTEGER) {
      delete jsonSchema.minimum;
      delete jsonSchema.maximum;
    }
  } }) as Node;
  delete json.$schema;
  return strictNode(json) as Record<string, unknown>;
}
