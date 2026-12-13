import { zonedParts } from "@/lib/calendar/model";
import { prompt } from "@/lib/ai/prompts/files";
import { placesForModel } from "@/lib/places";
import type { CustomerCommand, Field, Observation, Snapshot } from "./contracts";
import { definitionFor, offeredPhotos, type Environment } from "./transition";
import { openAsksForModel } from "./asks";
import { observationModelSchema, observationWithVisualModelSchema, parseObservationZod } from "./observation-contract";

/** The model's reading is checked against the Zod contract in observation-contract.ts. */
export const parseObservation = parseObservationZod;
export const observationSchema = observationModelSchema();
export const observationWithVisualSchema = observationWithVisualModelSchema();

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The business's local date, time and weekday at this moment, in its IANA time zone. */
export function businessTime(now: number, timezone: string) {
  const { date, time } = zonedParts(new Date(now), timezone);
  return { timezone, date, time, weekday: weekdays[new Date(`${date}T12:00:00Z`).getUTCDay()] };
}

type HandleKind = "version" | "instance" | "wait" | "offer" | "photo";
const handlePrefix: Record<HandleKind, string> = { version: "v", instance: "p", wait: "w", offer: "o", photo: "f" };
/**
 * Short names for this turn's process handles. The model miscopied 36-character identifiers (one changed
 * digit in an approval's wait ID, live on 28 November), so it reads and writes "p1", "w1", "o1", "v1" and the
 * server maps them back to the identifiers. A name the server did not issue stays as written and is refused
 * downstream like any unknown identifier; authority still comes only from the transition's checks.
 */
export type ObservationHandles = { short(kind: HandleKind, id: string): string; id(kind: HandleKind, name: string): string };
export function observationHandles(state: Snapshot, env: Environment): ObservationHandles {
  const forward = new Map<string, string>(), back = new Map<string, string>(), counts: Record<HandleKind, number> = { version: 0, instance: 0, wait: 0, offer: 0, photo: 0 };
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
  for (const photo of offeredPhotos(state, env)) add("photo", photo.id);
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
      case "use_photo": return { ...command, instanceId: instance(command.instanceId), photos: command.photos.map(photo => handles.id("photo", photo)) };
      default: return { ...command, instanceId: instance(command.instanceId) };
    }
  });
  // A reference to a wait the server did not offer is dropped, never the ask (asks.ts checks it once more).
  const waitOf = (name: string | null) => { if (name === null) return null; try { return handles.id("wait", name); } catch { return null; } };
  return { ...observation, commands, ...(observation.asks ? { asks: observation.asks.map(ask => ({ ...ask, waitId: waitOf(ask.waitId) })) } : {}),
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
  /** The server's record of how the conversation is going (handoff-policy.ts conversationProgress). */
  progress?: { refusedReadingsInARow: number; lastRefusal?: string; questionsWaitingForOwner: string[] };
}, handles: ObservationHandles = sameHandles) {
  const instanceName = (id: string) => handles.short("instance", id), versionName = (id: string) => handles.short("version", id);
  const processes = env.definitions.filter(d => d.businessId === state.businessId && (env.startableVersionIds.has(d.versionId)
    || Object.values(state.instances).some(i => i.versionId === d.versionId && i.definitionId === d.id)));
  // The places a place field takes its id from: only for a business whose order asks one (a fee by destination).
  const placed = processes.some(d => d.fields.some(f => f.type === "place"));
  const photos = offeredPhotos(state, env);
  return {
    photoReceived: env.photoReceived === true,
    // The photos of this request the customer can mean, also those sent before anything asked for one.
    ...(photos.length ? { customerPhotos: photos.map(photo => ({ id: handles.short("photo", photo.id), sentAt: new Date(photo.at).toISOString(),
      inThisMessage: env.photoIds?.includes(photo.id) === true, ...(photo.text ? { sentWith: photo.text } : {}),
      usedBy: photo.usedBy.map(use => ({ ...use, instanceId: instanceName(use.instanceId) })) })) } : {}),
    currentTime: new Date(env.now).toISOString(),
    ...(extras?.businessTime ? { businessTime: extras.businessTime } : {}),
    revision: state.revision,
    focusId: state.focusId === null ? null : instanceName(state.focusId),
    profileMemory: state.profileMemory ?? {},
    catalogPresentation: extras?.catalog ?? null,
    catalog: { products: extras?.products ?? [], services: extras?.services ?? [] },
    ...(extras?.customerBookings ? { customerBookings: extras.customerBookings } : {}),
    // Only when there is something to weigh: a conversation going normally carries no progress record.
    ...(extras?.progress && (extras.progress.refusedReadingsInARow || extras.progress.questionsWaitingForOwner.length) ? { progress: extras.progress } : {}),
    ...(placed ? { places: placesForModel() } : {}),
    // The customer's open requests (asks.ts), by the server's ids: a repeat names one in sameAs, a change in supersedes.
    ...(state.asks?.length ? { openAsks: openAsksForModel(state).map(ask => ask.waitId ? { ...ask, waitId: handles.short("wait", ask.waitId) } : ask) } : {}),
    processes: processes.map(d => ({ id: d.id, versionId: versionName(d.versionId), name: d.name, purpose: d.purpose, offerPolicy: d.offerPolicy,
        canStart: env.startableVersionIds.has(d.versionId), ...projectFields(d.fields),
        semanticConditions: d.steps.filter(s => s.kind === "semantic_condition") })),
    instances: Object.values(state.instances).map(i => {
      // A process that ended is history: its name and outcome only, not its fields and stored facts.
      if (ended.has(i.status)) return { id: instanceName(i.id), definitionId: i.definitionId, status: i.status };
      const definition = definitionFor(state, i, env);
      const step = definition?.steps.find(s => s.id === i.stepId);
      const review = step?.kind === "confirm" ? { description: step.label, fields: step.fieldIds.map(id => ({
        field: definition!.fields.find(f => f.id === id), value: i.facts[id]?.value ?? null,
      })) } : null;
      return { id: instanceName(i.id), definitionId: i.definitionId, versionId: versionName(i.versionId), status: i.status, ...(i.checkout ? { checkout: true } : {}), ...projectFields(definition.fields), facts: i.facts, skippedFields: i.skippedFields ?? {},
        pending: i.wait ? { ...i.wait, id: handles.short("wait", i.wait.id), instanceId: instanceName(i.wait.instanceId), review,
          canRespond: i.wait.presentedAt !== undefined && i.wait.presentedAt <= env.now && i.wait.expiresAt > env.now,
          expired: i.wait.expiresAt <= env.now } : null };
    }),
    offers: Object.values(state.offers).filter(o => o.expiresAt > env.now).map(o => ({ ...o, id: handles.short("offer", o.id), versionId: versionName(o.versionId),
      canRespond: o.presentedAt !== undefined && o.presentedAt <= env.now })),
  };
}

/** A process's fields as the reading sees them: the ones the customer can answer in fields, the business's own
 * (source server: price, the quantity an order line holds) apart as readOnlyFields, so the reading never takes one
 * for a field it may fill. The server still refuses a value for them (withoutServerValues). */
function projectFields(fields: Field[]) {
  const readOnly = fields.filter(field => field.source === "server");
  return { fields: fields.filter(field => field.source !== "server"),
    ...(readOnly.length ? { readOnlyFields: readOnly.map(({ id, label, type }) => ({ id, label, type })) } : {}) };
}

/** Prompt text: prompts/agjenti-i-klienteve/kuptimi-i-mesazhit.md */
export const observationInstructions = () => prompt("agjenti-i-klienteve/kuptimi-i-mesazhit", { interesi: prompt("agjenti-i-klienteve/pjeset/interesi") });
