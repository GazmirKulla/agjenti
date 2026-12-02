import { describe, expect, it } from "vitest";
import { readings, schemaText } from "@/lib/ai/model-schema.testing";
import { checkReply, replyModelSchema, type ReplySpec } from "./reply-contract";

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
describe("reply contract (Zod)", () => {
  it.each(SPECS)("gives the model the schema it was proven with: %s", (_label, spec) => {
    expect(schemaText(replyModelSchema(spec))).toMatchSnapshot();
  });
  const all = SPECS.flatMap(([name, spec]) => cases(spec).map(([label, value]): [string, ReplySpec, unknown] => [`${name}: ${label}`, spec, value]));
  it(`is checked on ${all.length} replies`, () => { expect(all.length).toBeGreaterThan(200); });
  it.each(SPECS)("accepts and refuses as when it replaced the hand-written check: %s", (_name, spec) => {
    expect(readings(cases(spec), value => checkReply(spec, value), error => error.message)).toMatchSnapshot();
  });
  it("names the prompt that failed", () => {
    const error = (() => { try { checkReply(SPECS[2][1], { answer: "", prompts: { p1: "?", o1: " " }, reviewLabels: {} }); } catch (e) { return e; } })();
    expect(error).toMatchObject({ message: "invalid_reply_targets", path: "prompts.o1" });
  });
});
