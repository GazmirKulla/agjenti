import { describe, expect, it } from "vitest";
import { readings, schemaText } from "@/lib/ai/model-schema.testing";
import { questions } from "./ranking";
import { catalogRequirementsSchema, readCatalogRequirements, type SupportedLabels } from "./requirements-contract";

const message = "Kerkoj katalogun Bosch 2024 per Shqiperi ne shqip, material teknik";
const supported: Record<string, string[]> = {
  brand: ["Bosch", "Makita"], year: ["2024", "2023"], category: ["vegla elektrike"], industry: [],
  market: ["Shqipëri"], language: ["shqip"], purpose: ["technical", "commercial"], capacity: [],
};
const KEYS = Object.keys(questions);
const empty = () => Object.fromEntries(KEYS.map(k => [k, { value: null, evidence: null }]));

function requirementCases(): [string, unknown][] {
  const filled = { ...empty(), brand: { value: "Bosch", evidence: "Bosch" }, year: { value: "2024", evidence: "2024" } };
  const out: [string, unknown][] = [["none asked", empty()], ["two asked", filled],
    ["label not in message", { ...empty(), purpose: { value: "technical", evidence: "material teknik" } }],
    ["word of message, not a label", { ...empty(), category: { value: "katalogun", evidence: "katalogun" } }],
    ["neither label nor message", { ...empty(), brand: { value: "Hilti", evidence: "Bosch" } }],
    ["null", null], ["array", [filled]], ["string", "Bosch"], ["number", 8], ["missing key", Object.fromEntries(Object.entries(filled).slice(1))],
    ["extra key", { ...filled, color: { value: null, evidence: null } }]];
  const values: [string, unknown][] = [["null", null], ["empty", ""], ["blank", "  "], ["in message", "Bosch"], ["label", "Makita"],
    ["299", "x".repeat(299)], ["300", "x".repeat(300)], ["not quoted", "Hilti"], ["number", 2024], ["true", true], ["object", {}], ["array", ["Bosch"]], ["undefined", undefined]];
  for (const key of ["brand", "capacity"]) {
    for (const [label, value] of values) for (const [elabel, evidence] of values) out.push([`${key} value=${label} evidence=${elabel}`, { ...empty(), [key]: { value, evidence } }]);
    for (const [label, field] of [["null", null], ["string", "ab"], ["array", ["a", "b"]], ["no evidence", { value: null }], ["extra", { value: null, evidence: null, more: 1 }], ["undefined", undefined]] as [string, unknown][])
      out.push([`${key}=${label}`, { ...empty(), [key]: field }]);
  }
  return out;
}

function routingCases(): [string, unknown][] {
  const base = { domain: "catalog", continuePending: false, evidence: "katalogun Bosch", requirements: empty() };
  const out: [string, unknown][] = [["valid", base], ["null", null], ["array", [base]], ["string", "abcd"], ["extra key", { ...base, more: 1 }],
    ["no requirements", { domain: "general", continuePending: true, evidence: "Bosch", other: 1 }]];
  for (const domain of ["catalog", "product", "general", "other", "", null, 1]) out.push([`domain=${String(domain)}`, { ...base, domain }]);
  for (const continuePending of [true, false, "true", null, 0]) out.push([`continuePending=${String(continuePending)}`, { ...base, continuePending }]);
  for (const evidence of ["", "  ", "Bosch", "not in message", null, 5]) out.push([`evidence=${String(evidence)}`, { ...base, evidence }]);
  for (const [label, requirements] of requirementCases()) out.push([`requirements: ${label}`, { ...base, requirements }]);
  return out;
}

describe("catalog requirements contract (Zod)", () => {
  it.each([false, true])("gives the model the schema it was proven with (routing: %s)", routing => {
    expect(schemaText(catalogRequirementsSchema(routing))).toMatchSnapshot();
  });
  const all = [...requirementCases(), ...routingCases()];
  it(`is checked on ${all.length} readings`, () => { expect(all.length).toBeGreaterThan(500); });
  it.each([false, true])("accepts, refuses and keeps as when it replaced the hand-written check (routing: %s)", routing => {
    const read = (value: unknown) => readCatalogRequirements(value, { message, supported: supported as SupportedLabels, routing });
    expect(readings(routing ? routingCases() : requirementCases(), read)).toMatchSnapshot();
  });
  it("names the field that failed", () => {
    const error = (() => { try { readCatalogRequirements({ ...empty(), year: { value: "1999", evidence: "2024" } }, { message, supported, routing: false }); } catch (e) { return e; } })();
    expect(error).toMatchObject({ message: "invalid_catalog_reading", path: "year.value" });
  });
});
