import { describe, expect, it } from "vitest";
import { checkReply, replyModelSchema, type ReplySpec } from "./reply-contract";

/** Verbatim copy of the schema respond.ts sent before the Zod contract. Remove it, with the check below and this
 * comparison once the contract has run live. */
function legacySchema(spec: ReplySpec) {
  const targets = spec.targets, reviews = new Map(spec.reviews.map(([id, lines]) => [id, lines.map(line => ({ id: line }))]));
  const input = { missing: spec.missing, resume: spec.resume };
  return { type: "object", additionalProperties: false,
    required: ["answer", "prompts", "reviewLabels", ...(input.missing ? ["unanswered"] : []), ...(input.resume ? ["stillRelevant"] : [])], properties: {
      ...(input.resume ? { stillRelevant: { type: "boolean" } } : {}),
      ...(input.missing ? { unanswered: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["evidence", "question", "requestId", "acknowledgement"], properties: {
        evidence: { type: "string" }, question: { type: "string" }, requestId: { anyOf: [{ type: "null" }, { type: "string" }] }, acknowledgement: { type: "string" } } }] } } : {}),
      answer: { type: "string" }, prompts: { type: "object", additionalProperties: false, required: targets,
        properties: Object.fromEntries(targets.map(id => [id, { type: "string" }])) },
      reviewLabels: { type: "object", additionalProperties: false, required: [...reviews.keys()],
        properties: Object.fromEntries([...reviews].map(([id, lines]) => [id, { type: "object", additionalProperties: false,
          required: lines.map(l => l.id), properties: Object.fromEntries(lines.map(l => [l.id, { type: "string" }])) }])) },
    } };
}
/** Verbatim copy of respond.ts's check before the Zod contract. */
function legacyCheck(targets: string[], parsed: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!parsed || typeof parsed.answer !== "string" || parsed.answer.length > 10000 || !parsed.prompts || typeof parsed.prompts !== "object" || Array.isArray(parsed.prompts)
    || Object.keys(parsed.prompts).length !== targets.length
    || targets.some(id => !Object.hasOwn(parsed.prompts, id) || typeof parsed.prompts[id] !== "string" || !parsed.prompts[id].trim() || parsed.prompts[id].length > 2000)) throw new Error("invalid_reply_targets");
  return parsed;
}

/**
 * The same schema for the model: every value, list and property order compared exactly, since the model writes
 * properties in their order. Three spellings differ from the hand-written schema and mean the same in JSON Schema
 * (both are accepted by OpenAI strict mode): the order of keywords inside a node, the order of the required list,
 * and a choice of plain types written as `type: ["null", "string"]` instead of `anyOf: [{type: "null"}, {type: "string"}]`.
 */
function canonical(node: unknown): unknown {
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

const SPECS: [string, ReplySpec][] = [
  ["no targets", { targets: [], reviews: [], missing: false, resume: false }],
  ["one question", { targets: ["p1"], reviews: [], missing: false, resume: false }],
  ["approval with review", { targets: ["p1", "o1"], reviews: [["p1", ["name", "phone", "address"]]], missing: false, resume: false }],
  ["missing knowledge", { targets: ["p1"], reviews: [], missing: true, resume: false }],
  ["owner's answer", { targets: [], reviews: [], missing: false, resume: true }],
  ["everything", { targets: ["p1", "p2"], reviews: [["p1", ["qty"]], ["p2", ["size", "color"]]], missing: true, resume: true }],
  ["field names like keywords", { targets: ["type", "required"], reviews: [["type", ["properties", "type"]]], missing: false, resume: false }],
];

function cases(spec: ReplySpec): [string, unknown][] {
  const prompts = Object.fromEntries(spec.targets.map(id => [id, `Pyetja për ${id}?`]));
  const base = { answer: "Po, e kemi.", prompts, reviewLabels: Object.fromEntries(spec.reviews.map(([id, lines]) => [id, Object.fromEntries(lines.map(l => [l, l]))])) };
  const values: [string, unknown][] = [["null", null], ["empty", ""], ["blank", "   "], ["long", "x".repeat(10001)], ["2001", "x".repeat(2001)], ["number", 5],
    ["true", true], ["object", {}], ["array", []], ["undefined", undefined]];
  const out: [string, unknown][] = [["valid", base], ["null reply", null], ["array reply", [base]], ["string reply", "Po"], ["extra key", { ...base, extra: 1 }]];
  for (const [label, value] of values) {
    out.push([`answer=${label}`, { ...base, answer: value }]);
    out.push([`prompts=${label}`, { ...base, prompts: value }]);
    out.push([`reviewLabels=${label}`, { ...base, reviewLabels: value }]);
    for (const id of spec.targets) out.push([`prompts.${id}=${label}`, { ...base, prompts: { ...prompts, [id]: value } }]);
  }
  out.push(["answer 10000", { ...base, answer: "x".repeat(10000) }], ["prompt 2000", { ...base, prompts: Object.fromEntries(spec.targets.map(id => [id, "x".repeat(2000)])) }]);
  out.push(["prompts missing one", { ...base, prompts: Object.fromEntries(Object.entries(prompts).slice(1)) }], ["prompts extra", { ...base, prompts: { ...prompts, w9: "?" } }]);
  const without = (key: string) => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key));
  out.push(["no answer", without("answer")], ["no prompts", without("prompts")]);
  return out;
}
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch (error) { return { ok: false, message: (error as Error).message }; } };

describe("reply contract (Zod) against the hand-written schema and check it replaces", () => {
  it.each(SPECS)("gives the model the same schema: %s", (_label, spec) => {
    expect(canonical(replyModelSchema(spec))).toEqual(canonical(legacySchema(spec)));
    expect(JSON.stringify(Object.keys((replyModelSchema(spec) as { properties: object }).properties)))
      .toBe(JSON.stringify(Object.keys(legacySchema(spec).properties)));
  });
  const all = SPECS.flatMap(([name, spec]) => cases(spec).map(([label, value]): [string, ReplySpec, unknown] => [`${name}: ${label}`, spec, value]));
  it(`was checked against ${all.length} replies`, () => { expect(all.length).toBeGreaterThan(200); });
  it.each(all)("accepts and refuses exactly like before: %s", (_label, spec, value) => {
    expect(outcome(() => checkReply(spec, structuredClone(value)))).toEqual(outcome(() => legacyCheck(spec.targets, structuredClone(value))));
  });
  it("names the prompt that failed", () => {
    const error = (() => { try { checkReply(SPECS[2][1], { answer: "", prompts: { p1: "?", o1: " " }, reviewLabels: {} }); } catch (e) { return e; } })();
    expect(error).toMatchObject({ message: "invalid_reply_targets", path: "prompts.o1" });
  });
});
