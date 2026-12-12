import { describe, expect, it } from "vitest";
import { readings, schemaText } from "@/lib/ai/model-schema.testing";
import { observationModelSchema, parseObservationZod } from "./observation-contract";

const SERVICE = "3f2a9c1e-1b2c-4d3e-8f4a-5b6c7d8e9f01";
const fact = (fieldId: string, value: unknown) => ({ fieldId, value, evidence: "Ana, 069 123 4567" });
const base = () => ({
  revision: 3, needsClarification: false,
  availabilityQuery: { definitionId: "d", versionId: "v1", serviceId: SERVICE, date: "2026-12-03", evidence: "nesër" },
  conditions: [{ definitionId: "d", versionId: "v1", instanceId: null, stepId: "s", outcome: "yes", evidence: "po" }],
  commands: [
    { kind: "offer", definitionId: "d", versionId: "v1", evidence: "a keni" },
    { kind: "start", definitionId: "d", versionId: "v1", evidence: "dua", initialFacts: [fact("name", "Ana"), fact("qty", 2), fact("gift", true), fact("sizes", ["S", "M"])] },
    { kind: "decline_offer", offerId: "o1", evidence: "jo" },
    { kind: "accept_offer", offerId: "o1", evidence: "po", initialFacts: [] },
    { kind: "facts", instanceId: "p1", values: [fact("phone", "0691234567")] },
    { kind: "approve", instanceId: "p1", waitId: "w1", evidence: "po, konfirmo" },
    { kind: "decline", instanceId: "p1", waitId: "w1", evidence: "jo" },
    { kind: "skip_field", instanceId: "p1", waitId: "w1", evidence: "s'kam" },
    { kind: "cancel", instanceId: "p1", evidence: "anulo" },
    { kind: "resume", instanceId: "p1", evidence: "vazhdo" },
    { kind: "suspend", instanceId: "p1", evidence: "prit" },
  ],
  escalation: { needed: true, reason: "complaint", severity: "serious", evidence: "jam i pakënaqur" },
  staffNeed: { kind: "staff_action", evidence: "anuloni porosinë" },
  interest: { shown: true, kind: "purchase", summary: "  do ta blejë  ", evidence: "dua ta blej" },
});

type Json = Record<string, unknown> | unknown[];
const REPLACEMENTS: [string, unknown][] = [
  ["null", null], ["undefined", undefined], ["empty", ""], ["blank", "   "], ["long", "x".repeat(4001)], ["2001", "x".repeat(2001)],
  ["neg", -1], ["float", 1.5], ["zero", 0], ["big", 2 ** 53], ["NaN", NaN], ["inf", Infinity], ["true", true], ["false", false],
  ["object", {}], ["array", []], ["strings", ["a"]], ["none", "none"], ["unknown", "maybe"], ["uuid7", "0190f3a4-7b1c-7d3e-8f4a-5b6c7d8e9f01"],
  ["badDate", "2026-02-30"], ["date", "2026-12-31"], ["uuid", SERVICE],
];
/** Every path in the observation, each replaced by every value above, plus removed keys, extra keys and over-long lists. */
function mutations(): [string, unknown][] {
  const cases: [string, unknown][] = [["valid", base()]];
  const walk = (node: Json, path: (string | number)[]) => {
    const entries: [string | number, unknown][] = Array.isArray(node) ? node.map((v, i) => [i, v]) : Object.entries(node);
    for (const [key] of entries) {
      for (const [label, value] of REPLACEMENTS) cases.push([`${[...path, key].join(".")}=${label}`, edit([...path, key], () => value)]);
      if (!Array.isArray(node)) cases.push([`${[...path, key].join(".")} removed`, edit([...path, key], () => REMOVE)]);
    }
    if (!Array.isArray(node)) cases.push([`${path.join(".")} +extra`, edit([...path, "extra"], () => "x")]);
    else {
      cases.push([`${path.join(".")} x65`, edit(path, list => Array.from({ length: 65 }, () => (list as unknown[])[0]))]);
      cases.push([`${path.join(".")} x33`, edit(path, list => Array.from({ length: 33 }, () => (list as unknown[])[0]))]);
      cases.push([`${path.join(".")} empty`, edit(path, () => [])]);
    }
    for (const [key, value] of entries) if (value && typeof value === "object") walk(value as Json, [...path, key]);
  };
  walk(base(), []);
  return cases;
}
const REMOVE = Symbol("remove");
function edit(path: (string | number)[], change: (current: unknown) => unknown) {
  const root = base() as unknown as Json;
  if (!path.length) return change(root);
  let node: Json = root;
  for (const key of path.slice(0, -1)) node = (node as Record<string, unknown>)[key as string] as Json;
  const last = path[path.length - 1];
  const next = change((node as Record<string, unknown>)[last as string]);
  if (next === REMOVE) delete (node as Record<string, unknown>)[last as string]; else (node as Record<string, unknown>)[last as string] = next;
  return root;
}
describe("observation contract (Zod)", () => {
  it("gives the model the schema it was proven with, key order included", () => {
    expect(schemaText(observationModelSchema())).toMatchSnapshot();
  });

  const cases = mutations();
  it(`is checked on ${cases.length} cases, valid and broken`, () => { expect(cases.length).toBeGreaterThan(500); });
  it("accepts and rejects as when it replaced the hand-written check", () => {
    expect(readings(cases, parseObservationZod, error => (error as { code?: string }).code ?? error.message)).toMatchSnapshot();
  });

  it("names the field that failed", () => {
    const value = edit(["commands", 5, "waitId"], () => "");
    const error = (() => { try { parseObservationZod(value); } catch (e) { return e as { code: string; path: string }; } })();
    expect(error).toMatchObject({ code: "invalid_observation", path: "commands.5.waitId" });
  });
});
