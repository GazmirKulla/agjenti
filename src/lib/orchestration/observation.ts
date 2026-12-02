import { uuid, validDate, zonedParts } from "@/lib/calendar/model";
import { prompt } from "@/lib/ai/prompts/files";
import { TransitionError, type AvailabilityQuery, type ConditionObservation, type CustomerCommand, type Escalation, type FactInput, type Interest, type Observation, type Snapshot, type Value } from "./contracts";
import { definitionFor, type Environment } from "./transition";
import { observationModelSchema, parseObservationZod } from "./observation-contract";

/** The model's reading is checked against the Zod contract in observation-contract.ts. */
export const parseObservation = parseObservationZod;
export const observationSchema = observationModelSchema();

type ObjectValue = Record<string, unknown>;
function object(value: unknown): value is ObjectValue { return value !== null && typeof value === "object" && !Array.isArray(value); }
function keys(value: ObjectValue, names: string[]) { return Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)); }
function text(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 4000; }
function scalar(value: unknown): value is Value {
  return typeof value === "string" && value.length <= 2000 || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)
    || Array.isArray(value) && value.length <= 32 && value.every(v => typeof v === "string" && v.length <= 2000);
}
function reject(): never { throw new TransitionError("invalid_observation"); }
function parseFacts(value: unknown): FactInput[] {
  if (!Array.isArray(value) || value.length > 64) reject();
  return value.map((fact: unknown) => {
    if (!object(fact) || !keys(fact, ["fieldId", "value", "evidence"]) || !text(fact.fieldId) || !scalar(fact.value) || !text(fact.evidence)) reject();
    return { fieldId: fact.fieldId, value: fact.value, evidence: fact.evidence };
  });
}
/** Only a reading with a reason and a quote counts; "none" or a missing quote is no escalation. */
function parseEscalation(value: unknown): Escalation | undefined {
  if (value === undefined) return undefined;
  if (!object(value) || !keys(value, ["needed", "reason", "evidence"]) || typeof value.needed !== "boolean" || typeof value.evidence !== "string"
    || !["dissatisfied", "complaint", "not_helped", "none"].includes(String(value.reason))) reject();
  return value.needed && value.reason !== "none" && text(value.evidence) ? { reason: value.reason as Escalation["reason"], evidence: value.evidence } : undefined;
}
/** Buying interest counts only with a kind, a short summary and a quote; "none" or a missing quote is no interest. */
function parseInterest(value: unknown): Interest | undefined {
  if (value === undefined) return undefined;
  if (!object(value) || !keys(value, ["shown", "kind", "summary", "evidence"]) || typeof value.shown !== "boolean" || typeof value.summary !== "string"
    || typeof value.evidence !== "string" || !["price", "availability", "contact", "purchase", "none"].includes(String(value.kind))) reject();
  const summary = value.summary.trim().slice(0, 300);
  return value.shown && value.kind !== "none" && text(value.evidence) && summary ? { kind: value.kind as Interest["kind"], summary, evidence: value.evidence } : undefined;
}
/** Reject extra authority-bearing properties, malformed references and unbounded model output. */
/** Hand-written check replaced by the Zod contract. Kept only so observation-contract.test.ts can show both agree
 * on thousands of cases; remove it, with observationSchemaLegacy, once the contract has run live. */
export function parseObservationLegacy(value: unknown): Observation {
  if (!object(value) || !keys(value, ["revision", "commands", "needsClarification", ...(Object.hasOwn(value, "conditions") ? ["conditions"] : []), ...(Object.hasOwn(value, "escalation") ? ["escalation"] : []), ...(Object.hasOwn(value, "availabilityQuery") ? ["availabilityQuery"] : []), ...(Object.hasOwn(value, "interest") ? ["interest"] : [])]) || !Number.isSafeInteger(value.revision)
    || (value.revision as number) < 0 || typeof value.needsClarification !== "boolean" || !Array.isArray(value.commands) || value.commands.length > 32) reject();
  const commands: CustomerCommand[] = value.commands.map((command: unknown): CustomerCommand => {
    if (!object(command) || !text(command.kind)) reject();
    switch (command.kind) {
      case "start":
        if (!keys(command, ["kind", "definitionId", "versionId", "evidence", "initialFacts"]) || !text(command.definitionId) || !text(command.versionId) || !text(command.evidence)) reject();
        return { kind: command.kind, definitionId: command.definitionId, versionId: command.versionId, evidence: command.evidence, initialFacts: parseFacts(command.initialFacts) };
      case "offer":
        if (!keys(command, ["kind", "definitionId", "versionId", "evidence"]) || !text(command.definitionId) || !text(command.versionId) || !text(command.evidence)) reject();
        return { kind: command.kind, definitionId: command.definitionId, versionId: command.versionId, evidence: command.evidence };
      case "accept_offer":
        if (!keys(command, ["kind", "offerId", "evidence", "initialFacts"]) || !text(command.offerId) || !text(command.evidence)) reject();
        return { kind: command.kind, offerId: command.offerId, evidence: command.evidence, initialFacts: parseFacts(command.initialFacts) };
      case "decline_offer":
        if (!keys(command, ["kind", "offerId", "evidence"]) || !text(command.offerId) || !text(command.evidence)) reject();
        return { kind: command.kind, offerId: command.offerId, evidence: command.evidence };
      case "facts": {
        if (!keys(command, ["kind", "instanceId", "values"]) || !text(command.instanceId) || !Array.isArray(command.values) || !command.values.length || command.values.length > 64) reject();
        const values = parseFacts(command.values);
        return { kind: "facts", instanceId: command.instanceId, values };
      }
      case "approve": case "decline": case "skip_field":
        if (!keys(command, ["kind", "instanceId", "waitId", "evidence"]) || !text(command.instanceId) || !text(command.waitId) || !text(command.evidence)) reject();
        return { kind: command.kind, instanceId: command.instanceId, waitId: command.waitId, evidence: command.evidence };
      case "cancel": case "resume": case "suspend":
        if (!keys(command, ["kind", "instanceId", "evidence"]) || !text(command.instanceId) || !text(command.evidence)) reject();
        return { kind: command.kind, instanceId: command.instanceId, evidence: command.evidence };
      default: return reject();
    }
  });
  const conditions = value.conditions ?? [];
  if (!Array.isArray(conditions) || conditions.length > 64) reject();
  const parsedConditions = conditions.map((c: unknown): ConditionObservation => {
    if (!object(c) || !keys(c, ["definitionId", "versionId", "instanceId", "stepId", "outcome", "evidence"])
      || !text(c.definitionId) || !text(c.versionId) || !(c.instanceId === null || text(c.instanceId)) || !text(c.stepId) || !text(c.evidence)
      || (c.outcome !== "yes" && c.outcome !== "no" && c.outcome !== "unclear")) reject();
    return { definitionId: c.definitionId, versionId: c.versionId, instanceId: c.instanceId, stepId: c.stepId, outcome: c.outcome, evidence: c.evidence };
  });
  const query = value.availabilityQuery;
  let availabilityQuery: AvailabilityQuery | undefined;
  if (query != null) {
    if (!object(query) || !keys(query, ["definitionId", "versionId", "serviceId", "date", "evidence"]) ||
      !text(query.definitionId) || !text(query.versionId) || !uuid(query.serviceId) || !text(query.evidence) ||
      !(query.date === null || typeof query.date === "string" && validDate(query.date))) reject();
    availabilityQuery = { definitionId: query.definitionId, versionId: query.versionId, serviceId: query.serviceId, date: query.date, evidence: query.evidence };
  }
  const escalation = parseEscalation(value.escalation);
  const interest = parseInterest(value.interest);
  return { revision: value.revision as number, commands, needsClarification: value.needsClarification, ...(parsedConditions.length ? { conditions: parsedConditions } : {}),
    ...(escalation ? { escalation } : {}), ...(interest ? { interest } : {}), ...(availabilityQuery ? { availabilityQuery } : {}) };
}

const string = { type: "string" };
const shape = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, properties, required: Object.keys(properties) });
const evidence = { evidence: string };
const command = (kind: string[], properties: Record<string, unknown>) => shape({ kind: { type: "string", enum: kind }, ...properties });
const facts = { type: "array", items: shape({ fieldId: string, value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "array", items: string }] }, ...evidence }) };
/** The hand-written schema the model saw before the Zod contract; the contract must produce it exactly. */
export const observationSchemaLegacy = shape({
  revision: { type: "integer" },
  needsClarification: { type: "boolean" },
  availabilityQuery: { anyOf: [{ type: "null" }, shape({ definitionId: string, versionId: string, serviceId: string, date: { type: ["string", "null"] }, ...evidence })] },
  conditions: { type: "array", items: shape({ definitionId: string, versionId: string, instanceId: { type: ["string", "null"] }, stepId: string,
    outcome: { type: "string", enum: ["yes", "no", "unclear"] }, ...evidence }) },
  commands: { type: "array", items: { anyOf: [
    command(["offer"], { definitionId: string, versionId: string, ...evidence }),
    command(["start"], { definitionId: string, versionId: string, ...evidence, initialFacts: facts }),
    command(["decline_offer"], { offerId: string, ...evidence }),
    command(["accept_offer"], { offerId: string, ...evidence, initialFacts: facts }),
    command(["facts"], { instanceId: string, values: facts }),
    command(["approve", "decline", "skip_field"], { instanceId: string, waitId: string, ...evidence }),
    command(["cancel", "resume", "suspend"], { instanceId: string, ...evidence }),
  ] } },
  escalation: shape({ needed: { type: "boolean" }, reason: { type: "string", enum: ["dissatisfied", "complaint", "not_helped", "none"] }, ...evidence }),
  interest: shape({ shown: { type: "boolean" }, kind: { type: "string", enum: ["price", "availability", "contact", "purchase", "none"] }, summary: string, ...evidence }),
});

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The business's local date, time and weekday at this moment, in its IANA time zone. */
export function businessTime(now: number, timezone: string) {
  const { date, time } = zonedParts(new Date(now), timezone);
  return { timezone, date, time, weekday: weekdays[new Date(`${date}T12:00:00Z`).getUTCDay()] };
}

type HandleKind = "version" | "instance" | "wait" | "offer";
const handlePrefix: Record<HandleKind, string> = { version: "v", instance: "p", wait: "w", offer: "o" };
/**
 * Short names for this turn's process handles. The model miscopied 36-character identifiers (one changed
 * digit in an approval's wait ID, live on 28 November), so it reads and writes "p1", "w1", "o1", "v1" and the
 * server maps them back to the identifiers. A name the server did not issue stays as written and is refused
 * downstream like any unknown identifier; authority still comes only from the transition's checks.
 */
export type ObservationHandles = { short(kind: HandleKind, id: string): string; id(kind: HandleKind, name: string): string };
export function observationHandles(state: Snapshot, env: Environment): ObservationHandles {
  const forward = new Map<string, string>(), back = new Map<string, string>(), counts: Record<HandleKind, number> = { version: 0, instance: 0, wait: 0, offer: 0 };
  const add = (kind: HandleKind, id: string) => {
    if (forward.has(`${kind}:${id}`)) return;
    const name = `${handlePrefix[kind]}${++counts[kind]}`;
    forward.set(`${kind}:${id}`, name);
    back.set(`${kind}:${name}`, id);
  };
  for (const definition of env.definitions) if (definition.businessId === state.businessId) add("version", definition.versionId);
  for (const instance of Object.values(state.instances)) {
    add("version", instance.versionId);
    add("instance", instance.id);
    if (instance.wait) add("wait", instance.wait.id);
  }
  for (const offer of Object.values(state.offers)) { add("version", offer.versionId); add("offer", offer.id); }
  return {
    short: (kind, id) => forward.get(`${kind}:${id}`) ?? id,
    id: (kind, name) => back.get(`${kind}:${name}`) ?? name,
  };
}
const sameHandles: ObservationHandles = { short: (_, id) => id, id: (_, name) => name };
/** The observation with its short names replaced by the identifiers they stand for. */
export function resolveObservation(observation: Observation, handles: ObservationHandles): Observation {
  const instance = (id: string) => handles.id("instance", id), version = (id: string) => handles.id("version", id);
  const commands = observation.commands.map((command): CustomerCommand => {
    switch (command.kind) {
      case "start": case "offer": return { ...command, versionId: version(command.versionId) };
      case "accept_offer": case "decline_offer": return { ...command, offerId: handles.id("offer", command.offerId) };
      case "approve": case "decline": case "skip_field": return { ...command, instanceId: instance(command.instanceId), waitId: handles.id("wait", command.waitId) };
      default: return { ...command, instanceId: instance(command.instanceId) };
    }
  });
  return { ...observation, commands,
    ...(observation.conditions ? { conditions: observation.conditions.map(c => ({ ...c, versionId: version(c.versionId), instanceId: c.instanceId === null ? null : instance(c.instanceId) })) } : {}),
    ...(observation.availabilityQuery ? { availabilityQuery: { ...observation.availabilityQuery, versionId: version(observation.availabilityQuery.versionId) } } : {}) };
}
const ended = new Set(["completed", "cancelled", "failed"]);

/** Every declared field is included, including unanswered custom fields. No profile aliasing. */
export function observationContext(state: Snapshot, env: Environment, extras?: {
  catalog?: { kind: "product" | "service"; entities: { id: string; displayOrder: number; available: boolean; name?: string }[] };
  products?: { id: string; name: string }[];
  services?: { id: string; name: string }[];
  /** The verified upcoming bookings of this customer only (booking_manage processes). */
  customerBookings?: { id: string; service: string; date: string; time: string; status: string; changeable: boolean }[];
  /** Today in the business's time zone, for relative and partial dates. */
  businessTime?: ReturnType<typeof businessTime>;
}, handles: ObservationHandles = sameHandles) {
  const instanceName = (id: string) => handles.short("instance", id), versionName = (id: string) => handles.short("version", id);
  return {
    photoReceived: env.photoReceived === true,
    currentTime: new Date(env.now).toISOString(),
    ...(extras?.businessTime ? { businessTime: extras.businessTime } : {}),
    revision: state.revision,
    focusId: state.focusId === null ? null : instanceName(state.focusId),
    profileMemory: state.profileMemory ?? {},
    catalogPresentation: extras?.catalog ?? null,
    catalog: { products: extras?.products ?? [], services: extras?.services ?? [] },
    ...(extras?.customerBookings ? { customerBookings: extras.customerBookings } : {}),
    processes: env.definitions.filter(d => d.businessId === state.businessId && (env.startableVersionIds.has(d.versionId)
      || Object.values(state.instances).some(i => i.versionId === d.versionId && i.definitionId === d.id)))
      .map(d => ({ id: d.id, versionId: versionName(d.versionId), name: d.name, purpose: d.purpose, offerPolicy: d.offerPolicy,
        canStart: env.startableVersionIds.has(d.versionId), fields: d.fields,
        semanticConditions: d.steps.filter(s => s.kind === "semantic_condition") })),
    instances: Object.values(state.instances).map(i => {
      // A process that ended is history: its name and outcome only, not its fields and stored facts.
      if (ended.has(i.status)) return { id: instanceName(i.id), definitionId: i.definitionId, status: i.status };
      const definition = definitionFor(state, i, env);
      const step = definition?.steps.find(s => s.id === i.stepId);
      const review = step?.kind === "confirm" ? { description: step.label, fields: step.fieldIds.map(id => ({
        field: definition!.fields.find(f => f.id === id), value: i.facts[id]?.value ?? null,
      })) } : null;
      return { id: instanceName(i.id), definitionId: i.definitionId, versionId: versionName(i.versionId), status: i.status, ...(i.checkout ? { checkout: true } : {}), fields: definition.fields, facts: i.facts, skippedFields: i.skippedFields ?? {},
        pending: i.wait ? { ...i.wait, id: handles.short("wait", i.wait.id), instanceId: instanceName(i.wait.instanceId), review,
          canRespond: i.wait.presentedAt !== undefined && i.wait.presentedAt <= env.now && i.wait.expiresAt > env.now,
          expired: i.wait.expiresAt <= env.now } : null };
    }),
    offers: Object.values(state.offers).filter(o => o.expiresAt > env.now).map(o => ({ ...o, id: handles.short("offer", o.id), versionId: versionName(o.versionId),
      canRespond: o.presentedAt !== undefined && o.presentedAt <= env.now })),
  };
}

/** Prompt text: prompts/agjenti-i-klienteve/kuptimi-i-mesazhit.md */
export const observationInstructions = () => prompt("agjenti-i-klienteve/kuptimi-i-mesazhit");
