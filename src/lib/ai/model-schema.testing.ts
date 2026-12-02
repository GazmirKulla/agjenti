/**
 * For tests: a JSON Schema with the spellings that mean the same written one way, so a schema built from a Zod
 * contract can be compared with the hand-written one it replaces. Three spellings are folded (both are accepted by
 * OpenAI strict mode): the order of keywords inside a node, the order of the required list, and a choice of plain
 * types written as `anyOf: [{type: "null"}, {type: "string"}]` instead of `type: ["null", "string"]`.
 * Property order is kept: the model writes properties in that order, so tests compare it exactly.
 */
export function canonical(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(canonical);
  if (!node || typeof node !== "object") return node;
  const plain = (node as { anyOf?: unknown[] }).anyOf;
  if (Object.keys(node).length === 1 && Array.isArray(plain) && plain.every(o => o && typeof o === "object" && Object.keys(o).length === 1 && typeof (o as { type?: unknown }).type === "string"))
    return { type: plain.map(o => (o as { type: string }).type) };
  return Object.fromEntries(Object.entries(node).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key,
    key === "required" ? [...(value as string[])].sort()
      : key === "properties" ? Object.fromEntries(Object.entries(value as object).map(([name, schema]) => [name, canonical(schema)]))
        : canonical(value)]));
}

/** Every properties map's key order, depth first: what the model sees as the order to write fields in. */
export function propertyOrder(node: unknown, at = ""): string[] {
  if (Array.isArray(node)) return node.flatMap((child, i) => propertyOrder(child, `${at}[${i}]`));
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) => key === "properties" && value && typeof value === "object"
    ? [`${at}: ${Object.keys(value).join(",")}`, ...Object.entries(value).flatMap(([name, child]) => propertyOrder(child, `${at}.${name}`))]
    : propertyOrder(value, `${at}/${key}`));
}
