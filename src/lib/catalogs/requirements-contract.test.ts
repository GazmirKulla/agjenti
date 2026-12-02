import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { questions } from "./ranking";
import { catalogRequirementsSchema, readCatalogRequirements, type SupportedLabels } from "./requirements-contract";

/** Verbatim copy of the schema retrieval.ts sent before the Zod contract. Remove it, with the check below and
 * this comparison, once the contract has run live. */
function legacySchema(routing: boolean) {
  const schema = {
    type: "object", additionalProperties: false, required: Object.keys(questions),
    properties: Object.fromEntries(Object.keys(questions).map((k) => [k, {
      type: "object", additionalProperties: false, required: ["value", "evidence"],
      properties: { value: { type: ["string", "null"] }, evidence: { type: ["string", "null"] } },
    }])),
  };
  return routing ? { type: "object", additionalProperties: false,
    required: ["domain", "continuePending", "evidence", "requirements"], properties: {
      domain: { type: "string", enum: ["catalog", "product", "general"] }, continuePending: { type: "boolean" }, evidence: { type: "string" },
      requirements: schema,
    } } : schema;
}
/** Verbatim copy of retrieval.ts's check before the Zod contract, returning what it kept. */
function legacyCheck(raw: any, message: string, supported: Record<string, string[]>, execution: boolean) { // eslint-disable-line @typescript-eslint/no-explicit-any
  let routing: { domain: string; continuePending: boolean } | undefined;
  if (execution) {
    if (!raw || Object.keys(raw).length !== 4 || !["catalog", "product", "general"].includes(raw.domain) || typeof raw.continuePending !== "boolean"
      || typeof raw.evidence !== "string" || !raw.evidence.trim() || !message.includes(raw.evidence)) throw new Error("invalid_catalog_routing");
    routing = { domain: raw.domain, continuePending: raw.continuePending };
  }
  const r = execution ? raw.requirements : raw;
  const keys = Object.keys(questions);
  if (!r || Object.keys(r).length !== keys.length || Object.keys(r).some(key => !keys.includes(key))) throw new Error("invalid_requirements");
  const extracted: Record<string, string> = {};
  for (const k of keys) {
    const field = r[k];
    if (!field || Object.keys(field).length !== 2 || !Object.hasOwn(field, "value") || !Object.hasOwn(field, "evidence")) throw new Error("invalid_requirements");
    if (field.value === null && field.evidence === null) continue;
    if (typeof field.value !== "string" || !field.value.trim() || field.value.length >= 300
      || typeof field.evidence !== "string" || !field.evidence.trim() || !message.includes(field.evidence)
      || !(supported[k].includes(field.value) || message.includes(field.value))) throw new Error("invalid_requirements");
    extracted[k] = field.value;
  }
  return { ...(routing ? { routing } : {}), requirements: extracted };
}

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

const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch { return { ok: false } }; };

describe("catalog requirements contract (Zod) against the hand-written schema and check it replaces", () => {
  it.each([false, true])("gives the model the same schema (routing: %s)", routing => {
    expect(canonical(catalogRequirementsSchema(routing))).toEqual(canonical(legacySchema(routing)));
    expect(propertyOrder(catalogRequirementsSchema(routing))).toEqual(propertyOrder(legacySchema(routing)));
  });
  const all: [string, boolean, unknown][] = [
    ...requirementCases().map(([label, value]): [string, boolean, unknown] => [`requirements: ${label}`, false, value]),
    ...routingCases().map(([label, value]): [string, boolean, unknown] => [`routing: ${label}`, true, value]),
  ];
  it(`was checked against ${all.length} readings`, () => { expect(all.length).toBeGreaterThan(500); });
  it.each(all)("accepts, refuses and keeps exactly like before: %s", (_label, routing, value) => {
    expect(outcome(() => readCatalogRequirements(structuredClone(value), { message, supported: supported as SupportedLabels, routing })))
      .toEqual(outcome(() => legacyCheck(structuredClone(value), message, supported, routing)));
  });
  it("names the field that failed", () => {
    const error = (() => { try { readCatalogRequirements({ ...empty(), year: { value: "1999", evidence: "2024" } }, { message, supported, routing: false }); } catch (e) { return e; } })();
    expect(error).toMatchObject({ message: "invalid_catalog_reading", path: "year.value" });
  });
});
