import { randomUUID } from "node:crypto";
import { staffRecordsFor, type StaffRecord } from "./staff-records";
import {
  TransitionError, type Action, type CustomerEvent, type Instance, type Observation,
  type ProcessDefinition, type RuntimeNotice, type Snapshot, type ToolPolicy, type Transition, type Wait, type FactInput, type Field, type HistoryEntry, type CustomerPhoto,
} from "./contracts";
import { digest, factValue, validFieldValue, validateDefinition } from "./definition";
import { BASKET_EVENT, FULFILLMENT_METHOD_FIELD, MAX_BASKET_LINES, basketBlocks, checkoutFulfillment, orderFields, placeServed, restrictCheckout } from "./order-definition";
import { methodsForProducts } from "@/lib/fulfillment/model";

/** These capabilities and clocks come from the server, never from a model response. */
export type Environment = {
  mode: "live" | "test";
  now: number;
  definitions: ProcessDefinition[];
  startableVersionIds: ReadonlySet<string>;
  tools: ToolPolicy[];
  promptTtlMs: number;
  id?: () => string;
  /** Verified inbound attachment presence, never a model observation. */
  photoReceived?: boolean;
  /** The customer photos of this turn (`messageId:index`), recorded on the photo answer they complete. */
  photoIds?: string[];
  /** The photos the customer sent lately in this conversation, this turn's included (offeredPhotos keeps the request's). */
  customerPhotos?: readonly CustomerPhoto[];
  onStep?: (step: { instanceId: string; definitionId: string; versionId: string; stepId: string; kind: string }) => void;
  serverFacts?: (definition: ProcessDefinition, instance: Instance) => Record<string, import("./contracts").Value>;
  bindDependencies?: (instance: Instance, eventId: string) => void;
  resolveDefinition?: (definition: ProcessDefinition, instance: Instance) => ProcessDefinition;
  /** The staff's orders and bookings in this conversation (staff-records.ts); read by the server, never by a model. */
  staffRecords?: readonly StaffRecord[];
  /** Delivery fees the business website gave in this turn, by request (contract 2.1); see FulfillmentQuoteRequired. */
  fulfillmentQuotes?: Readonly<Record<string, number>>;
  /**
   * Set when this turn's own message points at something the server did not match to a product by id (a photo, a
   * story or post read by its caption or image, an ad's title): whatever product the reading takes from it is a
   * candidate. `byId` are the products the server matched by id; `productName` names a catalogue product.
   */
  referenceTurn?: { byId: ReadonlySet<string>; productName: (id: string) => string | null };
};
const closed = new Set<Instance["status"]>(["completed", "cancelled", "handoff", "failed"]);
function fail(code: string): never { throw new TransitionError(code); }
const nextId = (env: Environment) => (env.id ?? randomUUID)();
const factDigest = (instance: Instance, fields: string[]) => digest(fields.map(id => [id, instance.facts[id] ?? null]));
function assertPolicy(instance: Instance, definition: ProcessDefinition) {
  if (instance.policyKey !== definition.policyKey) fail("process_policy_changed");
}
export function definitionFor(state: Snapshot, instance: Pick<Instance, "definitionId" | "versionId">, env: Environment) {
  const found = env.definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId && d.businessId === state.businessId);
  if (!found) fail("definition_unavailable");
  // A basket's checkout offers only the delivery methods all of its products allow.
  if ("checkout" in instance && instance.checkout && found.fulfillment?.productMethods) return restrictCheckout(found, basketProductIds(state, instance as Instance), (instance as Instance).stepId);
  return "facts" in instance && env.resolveDefinition ? env.resolveDefinition(found, instance as Instance) : found;
}
/** The products of the basket a checkout orders. */
function basketProductIds(state: Snapshot, checkout: Pick<Instance, "definitionId" | "versionId">) {
  const productId = orderFields(checkout.definitionId).key("productId");
  return basketItems(state, checkout).slice(0, MAX_BASKET_LINES).flatMap(item => typeof item.facts[productId]?.value === "string" ? [item.facts[productId]!.value as string] : []);
}
/**
 * Items whose product cannot be delivered together with the rest of the basket stay out of it: none of the
 * business's methods allows it with the items before it, or it excludes the method the customer already chose.
 * The customer is told why (blocked); the database refuses such an order anyway (fulfillment_not_allowed).
 */
function keepDeliverable(state: Snapshot, items: Instance[], checkout: Instance | undefined, env: Environment, notices: RuntimeNotice[]) {
  const config = items.length ? definitionFor(state, items[0], env).fulfillment : undefined;
  if (!config?.productMethods) return;
  const productId = orderFields(items[0].definitionId).key("productId");
  const chosen = config.methods.length > 1 ? checkout?.facts[FULFILLMENT_METHOD_FIELD]?.value : undefined;
  let allowed = config.methods;
  for (const item of items) {
    const id = item.facts[productId]?.value;
    const next = typeof id === "string" ? methodsForProducts({ ...config, methods: allowed }, [id]) : allowed;
    if (next.length && (typeof chosen !== "string" || next.some(m => m.label === chosen))) { allowed = next; continue; }
    item.status = "failed"; item.lastError = methodsForProducts(config, typeof id === "string" ? [id] : []).length ? "fulfillment_not_shared" : "fulfillment_unavailable";
    delete item.wait;
    notices.push({ kind: "blocked", instanceId: item.id, reason: item.lastError });
  }
}
function instanceFor(state: Snapshot, id: string) {
  return Object.hasOwn(state.instances, id) ? state.instances[id] : fail("unknown_instance");
}
/** Letters without their marks, in lower case, with single spaces: "të hënën" and "te henen" read alike. */
const foldQuote = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Whether the message holds this quote as one continuous piece. Customers often write Albanian without ë or ç
 * and a model quoting them may restore those letters; marks, case and spacing are the only differences allowed. */
export function quotes(message: string, text: string) {
  const folded = foldQuote(text);
  return message.includes(text) || folded.length > 0 && foldQuote(message).includes(folded);
}
/**
 * A product taken from a reference without an id match is a candidate, not the customer's choice and not a request to
 * order (instagram-coverage-plan, release readiness): an order does not start or change to it in that turn. It is
 * the customer's when the server matched it by id, when it is already the instance's product, or when the customer
 * names it in this message; otherwise the reply asks them to confirm it, and their answer is read as usual next turn.
 */
function unconfirmedProduct(definitionId: string, values: readonly FactInput[], current: Instance | undefined, event: CustomerEvent, env: Environment): string | null {
  const turn = env.referenceTurn;
  if (!turn) return null;
  const key = orderFields(definitionId).key("productId");
  const item = values.find(value => value.fieldId === key);
  if (!item || typeof item.value !== "string" || current?.facts[key]?.value === item.value || turn.byId.has(item.value)) return null;
  const name = turn.productName(item.value);
  return name && quotes(event.message, name) ? null : item.value;
}
function evidence(text: string, event: CustomerEvent) {
  // Literal provenance validation, not interpretation of the customer's language.
  if (typeof text !== "string" || !text.trim() || !quotes(event.message, text)) fail("invalid_evidence");
}
/** How far back a fact may quote the customer: earlier turns of the same request, stored by the server. */
const REQUEST_MESSAGES = 6;
const REQUEST_WINDOW_MS = 24 * 3600000;
/** The customer's own earlier messages in the request still in progress: stored turns after the last turn in
 * which a process ended, within a day, at most six. Assistant text and older requests never qualify. */
export function requestMessages(state: Snapshot, now: number): string[] {
  const history = state.history ?? [];
  const closed = history.findLastIndex(entry => entry.closed === true);
  return history.slice(closed + 1)
    .filter(entry => entry.role === "user" && typeof entry.at === "number" && entry.at <= now && now - entry.at <= REQUEST_WINDOW_MS)
    .map(entry => entry.content).slice(-REQUEST_MESSAGES);
}
/** How many photos of one request the reading may choose from (the latest). */
const REQUEST_PHOTOS = 10;
/**
 * The photos of the request in progress, oldest first, with where each is already used: those sent within a day, after
 * the last finished request, and never one a process that ended has taken. A photo often comes before anything asks
 * for it; the reading says what the customer means by it (use_photo) and only these may be named.
 */
export function offeredPhotos(state: Snapshot, env: Pick<Environment, "now" | "customerPhotos">): (CustomerPhoto & { usedBy: { instanceId: string; fieldId: string }[] })[] {
  if (!env.customerPhotos?.length) return [];
  const closedAt = (state.history ?? []).findLast(entry => entry.closed === true && typeof entry.at === "number")?.at ?? -Infinity;
  const uses = Object.values(state.instances).flatMap(instance => Object.values(instance.facts).flatMap(fact => (fact.media ?? []).map(id => ({ id, instance, fieldId: fact.fieldId }))));
  return env.customerPhotos.filter(photo => photo.at > closedAt && env.now - photo.at <= REQUEST_WINDOW_MS && !uses.some(use => use.id === photo.id && closed.has(use.instance.status)))
    .toSorted((a, b) => a.at - b.at).slice(-REQUEST_PHOTOS)
    .map(photo => ({ ...photo, usedBy: uses.filter(use => use.id === photo.id).map(use => ({ instanceId: use.instance.id, fieldId: use.fieldId })) }));
}
/**
 * A live turn reads the conversation from the inbox (with each message's time), which replaces the stored history.
 * The end of the last finished request (the entry marked closed) is carried onto that copy by time, so the
 * customer's messages from before it still do not count for the current request.
 */
export function carryRequestBoundary(recent: readonly HistoryEntry[], stored: readonly HistoryEntry[] = []): HistoryEntry[] {
  const copy = recent.map(({ closed: _closed, ...entry }) => ({ ...entry }) as HistoryEntry);
  const closedAt = stored.findLast(entry => entry.closed === true && typeof entry.at === "number")?.at;
  if (closedAt === undefined) return copy;
  const last = copy.findLastIndex(entry => typeof entry.at === "number" && entry.at <= closedAt);
  if (last >= 0) copy[last] = { ...copy[last], closed: true };
  return copy;
}
/** A fact, and the request that starts a process, may quote the current message or the customer's earlier messages of
 * the same request (a service named when asking for times, then the time picked, then "yes"; an order asked for, then
 * the details given after a failed turn or a staff message: MF-62). Every other command and approvals still quote the
 * current message. */
/**
 * The customer's own details (name, phone, email, city, address) hold for the whole conversation: “I'm from Berat”
 * said before the order started still answers the order's city. Every other fact keeps to the current request.
 */
const customerDetail = (fieldId: string) => fieldId.startsWith("customer_") && orderContactKeys.has(fieldId.slice(9));
function evidenceMessages(state: Snapshot, now: number, fieldId: string) {
  const request = requestMessages(state, now);
  if (!customerDetail(fieldId)) return request;
  return [...new Set([...request, ...(state.history ?? []).filter(entry => entry.role === "user" && typeof entry.content === "string").map(entry => entry.content)])];
}
function factEvidence(text: string, event: CustomerEvent, earlier: readonly string[]) {
  if (typeof text !== "string" || !text.trim() || !(quotes(event.message, text) || earlier.some(message => quotes(message, text)))) fail("invalid_evidence");
}
/**
 * A message without words (a post or photo sent alone) has nothing to quote: a command or condition read from it is
 * left out, and the rest of the reading stands, instead of the whole turn being refused and the customer asked what
 * they meant. What quotes the customer's earlier messages of the request stays. Leaving out never permits anything.
 */
function withoutUnsaid(observation: Observation, event: CustomerEvent, snapshot: Snapshot, env: Environment): Observation {
  if (event.message.trim()) return observation;
  const said = (text: string, earlier: readonly string[]) => typeof text === "string" && !!text.trim() && earlier.some(message => quotes(message, text));
  const request = requestMessages(snapshot, env.now);
  const fact = (value: { fieldId: string; evidence: string }) => said(value.evidence, evidenceMessages(snapshot, env.now, value.fieldId));
  return { ...observation, conditions: [], commands: observation.commands.filter(command => command.kind === "facts" ? command.values.every(fact)
    : command.kind === "start" ? said(command.evidence, request) && command.initialFacts.every(fact)
      : command.kind === "use_photo" && said(command.evidence, request)) };
}
function validateEnvironment(state: Snapshot, env: Environment) {
  if (state.mode !== env.mode) fail("execution_mode_mismatch");
  if (!Number.isFinite(env.now) || !Number.isFinite(env.promptTtlMs) || env.promptTtlMs < 1 || env.promptTtlMs > 30 * 86400000) fail("invalid_environment");
  const versions = new Set<string>();
  for (const definition of env.definitions) {
    validateDefinition(definition);
    const identity = digest([definition.id, definition.versionId]);
    if (definition.businessId !== state.businessId || versions.has(identity)) fail("invalid_definition_scope");
    versions.add(identity);
  }
  const policies = new Set<string>();
  for (const tool of env.tools) {
    const key = `${tool.key}:${tool.version}`;
    if (policies.has(key)) fail("duplicate_tool_policy");
    policies.add(key);
  }
}
/** Whether a review showed every staff record it has to. */
function showsAll(wait: Wait, records: readonly StaffRecord[]) {
  return records.every(record => wait.staffRecords?.includes(record.id));
}
function createWait(instance: Instance, kind: Wait["kind"], fields: string[], env: Environment, extra: Partial<Wait> = {}): Wait {
  return { id: nextId(env), instanceId: instance.id, stepId: instance.stepId, kind,
    factDigest: factDigest(instance, fields), expiresAt: env.now + env.promptTtlMs, ...extra };
}
function start(state: Snapshot, definitionId: string, versionId: string, env: Environment) {
  const definition = definitionFor(state, { definitionId, versionId }, env);
  if (!env.startableVersionIds.has(versionId)) fail("process_not_startable");
  const started = Math.max(0, ...Object.values(state.instances).map(i => i.started ?? 0)) + 1;
  const instance: Instance = { id: nextId(env), definitionId, versionId, stepId: definition.entry, status: "running", facts: {}, started, startedAt: env.now, ...(definition.policyKey ? { policyKey: definition.policyKey } : {}) };
  if (Object.hasOwn(state.instances, instance.id)) fail("identity_collision");
  state.instances[instance.id] = instance;
  state.focusId = instance.id;
  return instance;
}
/**
 * Writes the facts of one reading. A reading that names what does not exist (a field, a server value, a photo, the same
 * field twice) or quotes what the customer did not write is refused whole: the reading itself is wrong. A value the
 * customer gave that does not pass the field's own check (a phone too short, a date that does not exist, a number out
 * of range, an option the field does not offer) is left out on its own, with a notice for the reply to ask only that
 * again; the customer's other details in the same message are kept (barriera, 2026-12-12: a short phone number lost
 * the name, city and address given with it, and the agent asked for all of them again). Returns the fields left out.
 */
function writeFacts(state: Snapshot, instance: Instance, values: FactInput[], event: CustomerEvent, env: Environment, notices: RuntimeNotice[]) {
  const definition = definitionFor(state, instance, env);
  assertPolicy(instance, definition);
  const keys = new Set<string>(), rejected = new Set<string>();
  if (values.length > 64) fail("fact_budget_exceeded");
  for (const item of values) {
    factEvidence(item.evidence, event, evidenceMessages(state, env.now, item.fieldId));
    const field = definition.fields.find(f => f.id === item.fieldId);
    if (!field || field.source === "server" || field.type === "photo" || keys.has(item.fieldId)) fail("invalid_fact");
    // The basket's checkout takes only the customer's details; each item is its own instance.
    if (instance.checkout && field.subject !== "customer") fail("invalid_fact");
    keys.add(item.fieldId);
    if (!validFieldValue(field, item.value)) {
      // An identifier the server issued (a booking of this customer) is never the customer's typing: one it did not
      // issue means the reading is wrong, and nothing of it counts.
      if (field.type === "reference") fail("invalid_fact");
      notices.push({ kind: "clarify", instanceId: instance.id, reason: "invalid_value", field });
      rejected.add(field.id);
      continue;
    }
    // A value the customer withdrew (deleted its message) comes back only from what they write now.
    const withdrawn = instance.withdrawnValues?.[field.id];
    if (withdrawn !== undefined && withdrawn === digest(item.value)
      && !(typeof item.value === "string" && item.value.trim() && quotes(event.message, item.value))) continue;
    if (digest(instance.facts[field.id]?.value ?? null) !== digest(item.value)) {
      if (Object.hasOwn(instance.facts, field.id)) {
        // Re-evaluate conditional paths after a correction. Never replay a past effect: only a completed read
        // (it changed nothing, e.g. the customer's own bookings) may run again from the entry.
        if (instance.action) {
          const policy = env.tools.find(t => t.key === instance.action!.tool && t.version === instance.action!.toolVersion);
          if (policy?.effect !== "read" || instance.action.status !== "succeeded") fail("correction_requires_new_instance");
          delete instance.action;
        }
        // The basket's checkout goes back to the start of its own steps (the customer's details, delivery and
        // payment), never to the flow's entry, which asks for a product the checkout does not hold.
        const block = instance.checkout ? basketBlocks(definition).find(b => b.checkoutSteps.includes(instance.stepId)) ?? basketBlocks(definition)[0] : undefined;
        instance.stepId = block?.checkout ?? definition.entry;
        instance.status = "running";
        delete instance.wait;
      }
      instance.facts[field.id] = { fieldId: field.id, subject: field.subject, value: item.value,
        revision: state.revision + 1, eventId: event.id, evidence: item.evidence };
      if (instance.skippedFields) delete instance.skippedFields[field.id];
      if (instance.withdrawnValues) { delete instance.withdrawnValues[field.id]; if (!Object.keys(instance.withdrawnValues).length) delete instance.withdrawnValues; }
      delete instance.approval;
      if (instance.wait?.kind === "approval") delete instance.wait;
    }
  }
  return rejected;
}
/**
 * A value only the server sets (a price, an item's quantity) is left out on its own, with a notice for the reply,
 * instead of refusing the customer's other details given in the same message: when an order is being started too
 * (barriera, 2026-12-11: “I'd take two” started an order with the item's quantity, the whole reading was refused on
 * every message and the agent kept asking how many). A product priced per unit then asks its own quantity, which the
 * re-reading of the same message answers.
 */
function withoutServerValues(state: Snapshot, instance: Instance, values: FactInput[], env: Environment, notices: RuntimeNotice[]) {
  const fields = definitionFor(state, instance, env).fields;
  const serverSet = (value: FactInput) => fields.some(field => field.id === value.fieldId && field.source === "server");
  for (const value of values.filter(serverSet))
    notices.push({ kind: "clarify", instanceId: instance.id, reason: "server_value", field: fields.find(field => field.id === value.fieldId) });
  return values.filter(value => !serverSet(value));
}
function applyFacts(state: Snapshot, instance: Instance, given: FactInput[], event: CustomerEvent, env: Environment, notices: RuntimeNotice[]) {
  const productFieldId = orderFields(instance.definitionId).key("productId");
  const definition = definitionFor(state, instance, env);
  // A place the business does not deliver to is left out on its own, with a notice for the reply; the customer's
  // other details in the message are kept.
  const unserved = (item: FactInput) => definition.fields.find(f => f.id === item.fieldId)?.type === "place" && typeof item.value === "string"
    && validFieldValue(definition.fields.find(f => f.id === item.fieldId)!, item.value) && !placeServed(definition, instance.facts, item.value);
  for (const item of given.filter(unserved))
    notices.push({ kind: "clarify", instanceId: instance.id, reason: "delivery_place_not_served", text: factValue(definition.fields.find(f => f.id === item.fieldId), item.value) as string });
  const values = given.filter(item => !unserved(item));
  const split = definition.fields.some(field => field.id === productFieldId);
  const productValues = split ? values.filter(item => item.fieldId === productFieldId) : [];
  const rest = split ? values.filter(item => item.fieldId !== productFieldId) : values;
  let productLeftOut = false;
  if (productValues.length) {
    productLeftOut = writeFacts(state, instance, productValues, event, env, notices).size > 0;
    env.bindDependencies?.(instance, event.id);
  }
  // Answers that belong to a product left out (its options) have no field without it: they wait for the product.
  const fields = productLeftOut ? definitionFor(state, instance, env).fields : null;
  const kept = fields ? rest.filter(item => fields.some(f => f.id === item.fieldId)) : rest;
  if (kept.length) writeFacts(state, instance, kept, event, env, notices);
  env.bindDependencies?.(instance, event.id);
}
// Which stored contact a field asks for: an order's customer fields (name, phone, email, city, address), or a
// booking's name and one way to reach them. Reused values are always shown in the review before any effect.
type ContactKey = "name" | "phone" | "email" | "city" | "address" | "contact";
const orderContactKeys = new Set<string>(["name", "phone", "email", "city", "address"]);
function contactKey(field: Field): ContactKey | undefined {
  if (field.id.startsWith("customer_")) {
    const name = field.id.slice(9);
    return orderContactKeys.has(name) ? name as ContactKey : undefined;
  }
  if (!field.subject.startsWith("booking_") || !field.id.startsWith(`${field.subject}_`)) return undefined;
  const name = field.id.slice(field.subject.length + 1);
  return name === "name" ? "name" : name === "contact" ? "contact" : undefined;
}
/** The contact details this customer already gave in this conversation, in another order or booking (latest wins). */
function conversationContact(state: Snapshot, current: Instance, env: Environment) {
  const known: Partial<Record<ContactKey, { value: string; revision: number }>> = {};
  for (const instance of Object.values(state.instances)) {
    if (instance.id === current.id) continue;
    let definition: ProcessDefinition;
    try { definition = definitionFor(state, instance, env); } catch { continue; }
    for (const field of definition.fields) {
      const fact = instance.facts[field.id], key = field.source === "server" ? undefined : contactKey(field);
      if (!key || !fact || typeof fact.value !== "string" || !fact.value.trim() || fact.evidence.startsWith("server:")) continue;
      if (!known[key] || known[key]!.revision < fact.revision) known[key] = { value: fact.value, revision: fact.revision };
    }
  }
  return known;
}
function applyProfileMemory(state: Snapshot, instance: Instance, env: Environment) {
  const memory = state.profileMemory ?? {};
  const said = conversationContact(state, instance, env);
  const definition = definitionFor(state, instance, env);
  for (const field of definition.fields) {
    const key = field.source === "server" || Object.hasOwn(instance.facts, field.id) ? undefined : contactKey(field);
    if (!key) continue;
    // What the customer said in this conversation first, then the stored profile.
    const fromConversation = key === "contact" ? said.contact ?? said.phone ?? said.email : said[key] ?? (key === "phone" || key === "email" ? said.contact : undefined);
    const fromProfile = key === "contact" ? memory.phone ?? memory.email : memory[key];
    const value = [fromConversation?.value, fromProfile?.value].find(v => v !== undefined && validFieldValue(field, v));
    if (value === undefined) continue;
    instance.facts[field.id] = { fieldId: field.id, subject: field.subject, value,
      revision: state.revision + 1, eventId: `profile:${field.id}`, evidence: fromConversation?.value === value ? "conversation_memory" : "profile_memory" };
  }
}
function refreshServerFacts(state: Snapshot, instance: Instance, definition: ProcessDefinition, env: Environment, fieldIds: string[]) {
  const fields = definition.fields.filter(f => f.source === "server" && fieldIds.includes(f.id));
  if (!fields.length) return false;
  const { key } = orderFields(definition.id), linesId = key("lines"), feeId = key("fulfillmentFee"), deliveryId = key("fulfillment");
  const own = fields.some(f => f.id !== linesId && f.id !== feeId && f.id !== deliveryId);
  if (own && !env.serverFacts) fail("server_facts_unavailable");
  const lines = fields.some(f => f.id === linesId || f.id === feeId || f.id === deliveryId) ? basketLines(state, instance, env) : undefined;
  // The delivery fee and the submitted delivery and payment follow the customer's answers and the basket's total.
  const delivery = fields.some(f => f.id === feeId || f.id === deliveryId) ? checkoutFulfillment(definition, instance.facts, lines!, env.fulfillmentQuotes) : undefined;
  const values = { ...(own ? env.serverFacts!(definition, instance) : {}), ...(fields.some(f => f.id === linesId) ? { [linesId]: lines! } : {}),
    ...(delivery ? { [feeId]: delivery.fee, [deliveryId]: delivery.snapshot } : {}) };
  let changed = false;
  for (const field of fields) {
    const value = values[field.id];
    if (value === undefined || !validFieldValue(field, value)) fail("server_facts_unavailable");
    if (digest(instance.facts[field.id]?.value ?? null) !== digest(value)) {
      instance.facts[field.id] = { value, subject: field.subject, fieldId: field.id, revision: state.revision + 1,
        eventId: `server:${definition.versionId}:${field.id}`, evidence: `server:${field.id}` };
      changed = true;
    }
  }
  return changed;
}
/** An item waiting, ready, in its conversation's basket. */
function readyItem(instance: Instance) {
  return !instance.checkout && instance.status === "waiting_event" && instance.wait?.kind === "event" && instance.wait.eventType === BASKET_EVENT;
}
/** The order the customer chose items in: by the fact that chose the product, then by when each item was started
 * (two products chosen in one message share that fact's revision), then by identity for items kept from before. */
const chosenOrder = (productId: string) => (a: Instance, b: Instance) => (a.facts[productId]?.revision ?? 0) - (b.facts[productId]?.revision ?? 0)
  || (a.started ?? 0) - (b.started ?? 0) || a.id.localeCompare(b.id);
const basketKey = (instance: Pick<Instance, "definitionId" | "versionId">) => digest([instance.definitionId, instance.versionId]);
/** The basket's ready items, in the order the customer chose their products. */
function basketItems(state: Snapshot, checkout: Pick<Instance, "definitionId" | "versionId">) {
  const productId = orderFields(checkout.definitionId).key("productId");
  return Object.values(state.instances).filter(i => readyItem(i) && basketKey(i) === basketKey(checkout))
    .sort(chosenOrder(productId));
}
/** Every ready item with its current terms (refreshed from the server), as the order will submit them. */
function basketLines(state: Snapshot, checkout: Instance, env: Environment): string {
  const { key } = orderFields(checkout.definitionId);
  const terms = ["productName", "unitAmount", "currency", "quantity", "options"].map(key);
  return JSON.stringify(basketItems(state, checkout).slice(0, MAX_BASKET_LINES).map(item => {
    refreshServerFacts(state, item, definitionFor(state, item, env), env, terms);
    return { instanceId: item.id, productId: item.facts[key("productId")]?.value, productName: item.facts[key("productName")]?.value,
      unitAmount: item.facts[key("unitAmount")]?.value, currency: item.facts[key("currency")]?.value, quantity: item.facts[key("quantity")]?.value,
      options: item.facts[key("options")]?.value };
  }));
}
/** Items of this basket still being answered (their questions are not all given yet), in the order they were chosen. */
function pendingItems(state: Snapshot, basket: Pick<Instance, "definitionId" | "versionId">) {
  const productId = orderFields(basket.definitionId).key("productId");
  return Object.values(state.instances).filter(i => !i.checkout && basketKey(i) === basketKey(basket) && Object.hasOwn(i.facts, productId)
    && (i.status === "running" || i.status === "waiting_input"))
    .sort(chosenOrder(productId));
}
/** Where an item stands in its order (2 of 3), for the reply to name it; undefined while the order has one item. */
export function basketPosition(state: Snapshot, instance: Instance): { position: number; of: number } | undefined {
  if (instance.checkout) return undefined;
  const productId = orderFields(instance.definitionId).key("productId");
  if (!Object.hasOwn(instance.facts, productId)) return undefined;
  const all = Object.values(state.instances).filter(i => !i.checkout && basketKey(i) === basketKey(instance) && Object.hasOwn(i.facts, productId)
    && (readyItem(i) || i.status === "running" || i.status === "waiting_input"))
    .sort(chosenOrder(productId));
  const position = all.findIndex(i => i.id === instance.id);
  return all.length > 1 && position >= 0 ? { position: position + 1, of: all.length } : undefined;
}
/** The customer dropped the whole order (cancelled or declined its review): its ready items go with it. */
function cancelBasket(state: Snapshot, checkout: Instance) {
  for (const item of basketItems(state, checkout)) {
    item.status = "cancelled";
    delete item.wait;
    if (state.focusId === item.id) state.focusId = null;
  }
}
/**
 * The server keeps one checkout per order flow while items are ready: it starts one for the first ready item, shows
 * the review again when the items change, and ends it when none is left. A model never starts or fills a basket.
 */
function syncBaskets(state: Snapshot, env: Environment, notices: RuntimeNotice[], actions: Action[]) {
  const groups = new Map<string, { items: Instance[]; checkout?: Instance }>();
  // One item is asked at a time: the customer's answer (a photo above all) then belongs to one item only.
  // The checkout shows nothing (no details, no review) while an item of its basket is still being answered.
  const silenced = new Set<string>();
  for (const instance of Object.values(state.instances)) {
    if (instance.checkout || !(instance.status === "running" || instance.status === "waiting_input")) continue;
    const pending = pendingItems(state, instance);
    if (pending[0]?.id !== instance.id) continue;
    for (const other of pending.slice(1)) silenced.add(other.id);
    for (const checkout of Object.values(state.instances)) if (checkout.checkout && !closed.has(checkout.status) && basketKey(checkout) === basketKey(instance)) silenced.add(checkout.id);
    if (instance.status === "waiting_input" && !notices.some(n => n.instanceId === instance.id && n.kind === "question")) advance(state, instance, env, notices, actions);
    state.focusId = instance.id;
  }
  for (let i = notices.length - 1; i >= 0; i--) if (notices[i].instanceId && silenced.has(notices[i].instanceId!) && (notices[i].kind === "question" || notices[i].kind === "approval")) notices.splice(i, 1);
  for (const instance of Object.values(state.instances)) {
    const open = instance.checkout && !closed.has(instance.status);
    if (!readyItem(instance) && !open) continue;
    const group = groups.get(basketKey(instance)) ?? { items: [] };
    if (open) group.checkout = instance; else group.items.push(instance);
    groups.set(basketKey(instance), group);
  }
  for (const group of groups.values()) {
    const checkout = group.checkout;
    // Still answering an item: the checkout waits (it is started, or shown again, once every item is ready).
    if (pendingItems(state, group.checkout ?? group.items[0]).length) continue;
    if (!group.items.length) {
      if (checkout && checkout.status !== "waiting_effect") {
        checkout.status = "cancelled"; delete checkout.wait; delete checkout.approval;
        if (state.focusId === checkout.id) state.focusId = null;
      }
      continue;
    }
    keepDeliverable(state, basketItems(state, group.items[0]), checkout, env, notices);
    const items = basketItems(state, group.items[0]);
    if (!items.length) {
      if (checkout && checkout.status !== "waiting_effect") { checkout.status = "cancelled"; delete checkout.wait; delete checkout.approval; if (state.focusId === checkout.id) state.focusId = null; }
      continue;
    }
    // One order holds at most MAX_BASKET_LINES items; a later one is not added.
    for (const extra of items.slice(MAX_BASKET_LINES)) {
      extra.status = "failed"; extra.lastError = "basket_full"; delete extra.wait;
      notices.push({ kind: "blocked", instanceId: extra.id, reason: "basket_full" });
    }
    if (!checkout) {
      const first = items[0], definition = definitionFor(state, first, env);
      const block = basketBlocks(definition).find(b => b.ready === first.stepId) ?? basketBlocks(definition)[0] ?? fail("basket_unavailable");
      const instance: Instance = { id: nextId(env), definitionId: first.definitionId, versionId: first.versionId, stepId: block.checkout, status: "running", facts: {},
        checkout: true, ...(definition.policyKey ? { policyKey: definition.policyKey } : {}) };
      if (Object.hasOwn(state.instances, instance.id)) fail("identity_collision");
      state.instances[instance.id] = instance;
      applyProfileMemory(state, instance, env);
      advance(state, instance, env, notices, actions);
      if (!state.focusId || readyItem(state.instances[state.focusId])) state.focusId = instance.id;
      continue;
    }
    // The basket now allows one method only while the checkout asks for it: there is nothing to choose.
    if (checkout.status === "waiting_input" && checkout.wait?.fieldId === FULFILLMENT_METHOD_FIELD) {
      const field = definitionFor(state, checkout, env).fields.find(f => f.id === FULFILLMENT_METHOD_FIELD);
      if (field?.options?.length === 1) {
        checkout.facts[field.id] = { fieldId: field.id, subject: field.subject, value: field.options[0], revision: state.revision + 1,
          eventId: `server:${field.id}`, evidence: `server:${field.id}` };
        advance(state, checkout, env, notices, actions);
      }
    }
    if (checkout.status === "waiting_approval") {
      const linesId = orderFields(checkout.definitionId).key("lines");
      // Shown again when what it reviews changed (an item added, changed or removed, or its terms) or when it was
      // held back while an item was being answered.
      if (digest(basketLines(state, checkout, env)) !== digest(checkout.facts[linesId]?.value ?? null) || checkout.wait?.presentedAt === undefined && !notices.some(n => n.instanceId === checkout.id))
        advance(state, checkout, env, notices, actions);
    } else if (checkout.status === "waiting_input" && checkout.wait?.presentedAt === undefined && !notices.some(n => n.instanceId === checkout.id)) advance(state, checkout, env, notices, actions);
    if (!state.focusId || readyItem(state.instances[state.focusId])) state.focusId = checkout.id;
  }
}
/** An item still at its own review from before the basket joins the basket (its terms are refreshed first). */
function joinBasket(state: Snapshot, env: Environment, touched: Set<string>) {
  for (const instance of Object.values(state.instances)) {
    if (instance.checkout || !["running", "waiting_input", "waiting_approval"].includes(instance.status)) continue;
    let definition: ProcessDefinition;
    try { definition = definitionFor(state, instance, env); } catch { continue; }
    if (!Object.hasOwn(instance.facts, orderFields(definition.id).key("productId"))) continue;
    const block = basketBlocks(definition).find(b => b.checkoutSteps.includes(instance.stepId));
    if (!block) continue;
    instance.stepId = block.terms; instance.status = "running";
    delete instance.wait; delete instance.approval;
    touched.add(instance.id);
  }
}
function toolFor(instance: Instance, env: Environment) {
  const action = instance.action ?? fail("missing_action");
  const policy = env.tools.find(t => t.key === action.tool && t.version === action.toolVersion);
  if (!policy?.allowed) fail("tool_unavailable");
  return policy;
}
function validateApproval(instance: Instance, fieldIds: string[], env: Environment) {
  const approval = instance.approval;
  if (!approval || approval.expiresAt <= env.now || approval.factDigest !== factDigest(instance, approval.fieldIds)
    || fieldIds.some(id => !approval.fieldIds.includes(id))) fail("approval_required");
  return approval;
}
/**
 * The checkout asks what it still needs from the customer (name, phone, place, address, delivery, payment) in one
 * message, as a person would, instead of one question per message (2026-12-13). Only up to the next branch: what
 * comes after it depends on an answer. Details already given are never asked again.
 */
function askedTogether(instance: Instance, definition: ProcessDefinition, first: Field, next: string): Field[] {
  const together: Field[] = [];
  if (!instance.checkout || first.subject !== "customer") return together;
  for (let step = definition.steps.find(s => s.id === next); step?.kind === "collect"; ) {
    const { fieldId, next: after } = step, field = definition.fields.find(f => f.id === fieldId);
    if (!field || field.subject !== "customer" || field.type === "photo" || together.length >= definition.fields.length) break;
    if (!Object.hasOwn(instance.facts, field.id) && !Object.hasOwn(instance.skippedFields ?? {}, field.id)) together.push(field);
    step = definition.steps.find(s => s.id === after);
  }
  return together;
}
/**
 * Details asked together and answered: an optional one the customer left out is not asked again once every required
 * one of that question has its value. The customer can still give it later, as any other detail.
 */
function leaveOptionalUnanswered(instance: Instance, definition: ProcessDefinition, asked: Wait | undefined, given: FactInput[], event: CustomerEvent, env: Environment) {
  if (!asked?.alsoAsked?.length || asked.presentedAt === undefined || asked.presentedAt > env.now || asked.expiresAt <= env.now) return;
  const ids = [asked.fieldId!, ...asked.alsoAsked];
  const answer = given.find(item => ids.includes(item.fieldId) && Object.hasOwn(instance.facts, item.fieldId));
  const open = definition.fields.filter(f => ids.includes(f.id) && !Object.hasOwn(instance.facts, f.id));
  // A value given but not valid is asked again, optional or not.
  if (!answer || open.some(f => f.required || given.some(item => item.fieldId === f.id))) return;
  for (const field of open) (instance.skippedFields ??= {})[field.id] = { eventId: event.id, evidence: answer.evidence };
}
function advance(state: Snapshot, instance: Instance, env: Environment, notices: RuntimeNotice[], actions: Action[], condition?: (instance: Instance, stepId: string) => "yes" | "no") {
  if (closed.has(instance.status) || instance.status === "suspended" || instance.status === "waiting_effect") return;
  const definition = definitionFor(state, instance, env);
  assertPolicy(instance, definition);
  for (let transitions = 0; transitions < 128; transitions++) {
    const step = definition.steps.find(s => s.id === instance.stepId) ?? fail("unknown_step");
    instance.visited ??= [];
    if (!instance.visited.includes(step.id)) instance.visited.push(step.id);
    env.onStep?.({ instanceId: instance.id, definitionId: definition.id, versionId: definition.versionId, stepId: step.id, kind: step.kind });
    switch (step.kind) {
      case "collect": {
        const field = definition.fields.find(f => f.id === step.fieldId)!;
        if (Object.hasOwn(instance.facts, field.id) || !field.required && Object.hasOwn(instance.skippedFields ?? {}, field.id)) { instance.stepId = step.next; delete instance.wait; break; }
        const alsoAsk = askedTogether(instance, definition, field, step.next), alsoAsked = alsoAsk.map(f => f.id);
        if (instance.wait?.stepId !== step.id || instance.wait.expiresAt <= env.now || digest(instance.wait.alsoAsked ?? []) !== digest(alsoAsked))
          instance.wait = createWait(instance, "field", [field.id], env, { fieldId: field.id, ...(alsoAsked.length ? { alsoAsked } : {}) });
        instance.status = "waiting_input";
        notices.push({ kind: "question", instanceId: instance.id, targetId: instance.wait.id, field, text: step.prompt, ...(alsoAsk.length ? { alsoAsk } : {}) });
        return;
      }
      case "condition": {
        const value = instance.facts[step.fieldId]?.value;
        const matches = step.operator === "present" ? value !== undefined : digest(value ?? null) === digest(step.value);
        instance.stepId = matches ? step.yes : step.no;
        delete instance.wait;
        break;
      }
      case "semantic_condition": {
        if (!condition) fail("semantic_condition_unresolved");
        instance.stepId = condition(instance, step.id) === "yes" ? step.yes : step.no;
        delete instance.wait;
        break;
      }
      case "confirm": {
        refreshServerFacts(state, instance, definition, env, step.fieldIds);
        if ((step.requiredFieldIds ?? step.fieldIds).some(id => definition.fields.find(f => f.id === id)!.required && !Object.hasOwn(instance.facts, id))) fail("missing_review_fields");
        const currentDigest = factDigest(instance, step.fieldIds);
        // What the staff recorded by hand since this process started is shown with its review (never decided here).
        const staff = staffRecordsFor(env.staffRecords, definition, instance, step.id);
        if (instance.wait?.stepId !== step.id || instance.wait.factDigest !== currentDigest || instance.wait.expiresAt <= env.now
          || !showsAll(instance.wait, staff)) {
          instance.wait = createWait(instance, "approval", step.fieldIds, env, staff.length ? { staffRecords: staff.map(record => record.id) } : {});
          delete instance.approval;
        }
        instance.status = "waiting_approval";
        if (staff.length) notices.push({ kind: "clarify", instanceId: instance.id, reason: "staff_record_exists",
          text: staff.map(record => `${record.kind}: ${record.summary}`).join("; ") });
        notices.push({ kind: "approval", instanceId: instance.id, targetId: instance.wait.id, text: step.label });
        return;
      }
      case "effect": {
        const policy = env.tools.find(t => t.key === step.tool && t.version === step.toolVersion);
        if (!policy?.allowed) {
          instance.lastError = "tool_unavailable";
          instance.status = "failed";
          notices.push({ kind: "blocked", instanceId: instance.id, reason: instance.lastError });
          return;
        }
        // A place goes to the tool by its name (the order keeps "Kashar, Tiranë"); the delivery snapshot keeps its id.
        const input = Object.fromEntries(Object.entries(step.inputs).flatMap(([key, fieldId]) => {
          const fact = instance.facts[fieldId];
          return fact ? [[key, factValue(definition.fields.find(f => f.id === fieldId), fact.value)]] : [];
        }));
        if (Object.keys(input).some(key => !policy.inputs.some(p => p.key === key)) || policy.inputs.some(p => {
          const value = input[p.key];
          return value === undefined ? p.required : !validFieldValue({ ...p, id: p.key, label: p.key, subject: "input" }, value);
        })) fail("invalid_tool_input");
        const approval = policy.approval === "required" ? validateApproval(instance, Object.values(step.inputs), env) : undefined;
        const action: Action = { id: nextId(env), instanceId: instance.id, stepId: step.id, tool: step.tool, toolVersion: step.toolVersion,
          input, inputDigest: digest(input), status: "prepared", ...(approval ? { approvalWaitId: approval.waitId, approval: structuredClone(approval) } : {}) };
        instance.action = action;
        instance.status = "waiting_effect";
        delete instance.wait;
        delete instance.approval;
        actions.push(action);
        return;
      }
      case "inform":
        instance.stepId = step.next;
        delete instance.wait;
        break;
      case "resolve":
        refreshServerFacts(state, instance, definition, env, step.fieldIds);
        instance.stepId = step.next;
        delete instance.wait;
        break;
      case "message":
        notices.push({ kind: "message", instanceId: instance.id, text: step.text });
        instance.stepId = step.next;
        delete instance.wait;
        break;
      case "wait":
        if (instance.wait?.stepId !== step.id) instance.wait = createWait(instance, "event", [], env, { eventType: step.eventType, expiresAt: env.now + step.timeoutMs });
        instance.status = "waiting_event";
        return;
      case "end": case "handoff":
        instance.status = step.kind === "end" ? "completed" : "handoff";
        delete instance.wait;
        delete instance.approval;
        notices.push({ kind: step.kind === "end" ? "completed" : "handoff", instanceId: instance.id, text: step.label });
        if (state.focusId === instance.id) state.focusId = null;
        return;
    }
    instance.status = "running";
  }
  fail("transition_budget_exceeded");
}

function advanceAfterReceipt(state: Snapshot, instance: Instance, env: Environment, notices: RuntimeNotice[], actions: Action[]) {
  try { advance(state, instance, env, notices, actions); }
  catch (error) {
    if (!(error instanceof TransitionError)) throw error;
    // An already-confirmed effect/event must remain durable even if its next step is invalid.
    instance.status = "failed";
    instance.lastError = error.code;
    delete instance.wait;
    delete instance.approval;
    notices.splice(0, notices.length, { kind: "blocked", instanceId: instance.id, reason: error.code });
    actions.splice(0);
  }
}

/**
 * Gives a photo field the photos the customer means, also ones sent before the question (Zana Store, 10 December: the
 * photo came first and was asked for again and again). Only photos the server offered for this request count; a name it
 * did not offer is left out, and with none left the process simply asks. The review still shows the photo before any effect.
 */
function givePhoto(state: Snapshot, instance: Instance, command: Extract<Observation["commands"][number], { kind: "use_photo" }>, event: CustomerEvent, env: Environment, offered: ReadonlySet<string>) {
  const field = definitionFor(state, instance, env).fields.find(f => f.id === command.fieldId);
  if (!field || field.type !== "photo" || field.source === "server" || instance.checkout && field.subject !== "customer") fail("invalid_fact");
  if (instance.action) fail("correction_requires_new_instance");
  if (instance.status === "waiting_event" && !readyItem(instance)) fail("facts_not_expected");
  const media = [...new Set(command.photos)].filter(id => offered.has(id));
  if (!media.length) return;
  if (instance.status === "suspended") {
    instance.status = instance.suspendedStatus ?? "running";
    delete instance.suspendedStatus;
    state.focusId = instance.id;
  }
  if (digest(instance.facts[field.id]?.media ?? null) === digest(media)) return;
  instance.facts[field.id] = { value: true, subject: field.subject, fieldId: field.id, revision: state.revision + 1, eventId: event.id, evidence: command.evidence, media };
  if (instance.skippedFields) delete instance.skippedFields[field.id];
  delete instance.approval;
  if (instance.wait?.kind === "approval") delete instance.wait;
}

/** Pure, atomic transition: callers persist the entire result with revision CAS and event deduplication. */
export function transitionCustomer(snapshot: Snapshot, event: CustomerEvent, read: Observation, env: Environment): Transition {
  const observation = withoutUnsaid(read, event, snapshot, env);
  if (event.actor !== "customer" || event.businessId !== snapshot.businessId || event.conversationId !== snapshot.conversationId) fail("event_scope_mismatch");
  if (observation.revision !== snapshot.revision) fail("stale_observation");
  validateEnvironment(snapshot, env);
  if (observation.commands.length > 32) fail("command_budget_exceeded");
  const state = structuredClone(snapshot);
  const notices: RuntimeNotice[] = [];
  const actions: Action[] = [];
  const touched = new Set<string>();
  joinBasket(state, env, touched);
  const conditionKeys = new Set<string>();
  for (const decision of observation.conditions ?? []) {
    evidence(decision.evidence, event);
    const definition = definitionFor(snapshot, decision, env);
    if (!definition.steps.some(s => s.id === decision.stepId && s.kind === "semantic_condition")) fail("invalid_condition_target");
    if (decision.instanceId !== null) {
      const instance = instanceFor(snapshot, decision.instanceId);
      if (instance.definitionId !== decision.definitionId || instance.versionId !== decision.versionId) fail("invalid_condition_target");
    }
    const key = digest([decision.definitionId, decision.versionId, decision.instanceId, decision.stepId]);
    if (conditionKeys.has(key)) fail("conflicting_condition_decisions");
    conditionKeys.add(key);
  }
  // Ambiguity never grants permission, even if a model also supplies an action command.
  if (observation.needsClarification) {
    if (observation.commands.length) fail("ambiguous_commands");
    notices.push({ kind: "clarify" });
  }
  const controls = new Set<string>();
  const photos = new Set(offeredPhotos(snapshot, env).map(photo => photo.id));
  // A correction and an agreement to the same review in one message: the correction is kept and the agreement is not
  // counted, since it agreed to data that no longer stands; the updated review is shown and only an answer to it can
  // approve. The digest and the presented-wait checks below stay the only way to approval.
  const corrected = new Set(observation.commands.flatMap(c => c.kind === "facts" || c.kind === "use_photo" ? [c.instanceId] : []));
  const commands = observation.commands.filter(c => {
    if (c.kind !== "approve" || !corrected.has(c.instanceId)) return true;
    notices.push({ kind: "clarify", instanceId: c.instanceId, reason: "approval_after_correction" });
    return false;
  });
  const updatedFields = new Set<string>();
  for (const command of commands) if (command.kind === "facts" || command.kind === "use_photo") {
    for (const item of command.kind === "facts" ? command.values : [command]) {
      const key = digest([command.instanceId, item.fieldId]);
      if (updatedFields.has(key)) fail("conflicting_field_updates");
      updatedFields.add(key);
    }
  }
  for (const command of commands) {
    if (command.kind === "facts") command.values.forEach(v => factEvidence(v.evidence, event, evidenceMessages(snapshot, env.now, v.fieldId)));
    else if (command.kind === "start" || command.kind === "use_photo") factEvidence(command.evidence, event, requestMessages(snapshot, env.now));
    else evidence(command.evidence, event);
    if (command.kind === "start") {
      const candidate = unconfirmedProduct(command.definitionId, command.initialFacts, undefined, event, env);
      if (candidate) { notices.push({ kind: "clarify", reason: "candidate_product", productId: candidate }); continue; }
      const instance = start(state, command.definitionId, command.versionId, env);
      applyFacts(state, instance, withoutServerValues(state, instance, command.initialFacts, env, notices), event, env, notices);
      applyProfileMemory(state, instance, env);
      touched.add(instance.id);
      continue;
    }
    if (command.kind === "offer") {
      definitionFor(state, command, env);
      if (!env.startableVersionIds.has(command.versionId)) fail("process_not_startable");
      const offer = Object.values(state.offers).find(o => o.definitionId === command.definitionId && o.versionId === command.versionId && o.expiresAt > env.now)
        ?? { id: nextId(env), definitionId: command.definitionId, versionId: command.versionId, expiresAt: env.now + env.promptTtlMs };
      state.offers[offer.id] = offer;
      notices.push({ kind: "offer", targetId: offer.id });
      continue;
    }
    if (command.kind === "accept_offer" || command.kind === "decline_offer") {
      const offer = Object.hasOwn(state.offers, command.offerId) ? state.offers[command.offerId] : undefined;
      if (!offer || offer.presentedAt === undefined || offer.presentedAt > env.now || offer.expiresAt <= env.now) fail("offer_not_presented_or_expired");
      const candidate = command.kind === "accept_offer" ? unconfirmedProduct(offer.definitionId, command.initialFacts, undefined, event, env) : null;
      if (candidate) {
        // The offer stays open: the customer's confirmation can accept it next turn.
        notices.push({ kind: "clarify", reason: "candidate_product", productId: candidate });
        continue;
      }
      if (command.kind === "accept_offer") {
        const instance = start(state, offer.definitionId, offer.versionId, env);
        applyFacts(state, instance, withoutServerValues(state, instance, command.initialFacts, env, notices), event, env, notices);
        applyProfileMemory(state, instance, env);
        touched.add(instance.id);
      }
      delete state.offers[command.offerId];
      continue;
    }
    const instance = instanceFor(state, command.instanceId);
    const definition = definitionFor(state, instance, env);
    if (command.kind !== "cancel") assertPolicy(instance, definition);
    if (closed.has(instance.status) || instance.status === "waiting_effect") fail("instance_not_editable");
    touched.add(instance.id);
    if (command.kind === "use_photo") {
      givePhoto(state, instance, command, event, env, photos);
      continue;
    }
    if (command.kind === "facts") {
      if (!command.values.length || command.values.length > 64) fail("facts_not_expected");
      // The customer giving the details of a paused process is continuing it: it resumes where it was.
      if (instance.status === "suspended") {
        instance.status = instance.suspendedStatus ?? "running";
        delete instance.suspendedStatus;
        state.focusId = instance.id;
      }
      // A ready item can still be corrected; it goes through its questions again and back into the basket.
      if (instance.status === "waiting_event" && !readyItem(instance)) fail("facts_not_expected");
      const accepted = withoutServerValues(state, instance, command.values, env, notices);
      // A candidate product does not replace the instance's product; its other facts are kept.
      const candidate = unconfirmedProduct(instance.definitionId, accepted, instance, event, env);
      const values = candidate ? accepted.filter(value => value.fieldId !== orderFields(instance.definitionId).key("productId")) : accepted;
      if (candidate) notices.push({ kind: "clarify", instanceId: instance.id, reason: "candidate_product", productId: candidate });
      const asked = instance.wait;
      if (values.length) applyFacts(state, instance, values, event, env, notices);
      leaveOptionalUnanswered(instance, definitionFor(state, instance, env), asked, values, event, env);
      continue;
    }
    if (controls.has(instance.id)) fail("conflicting_instance_commands");
    controls.add(instance.id);
    if (command.kind === "approve" || command.kind === "decline") {
      const wait = instance.wait;
      const step = definition.steps.find(s => s.id === instance.stepId);
      // Agreeing to a review that expired is not approval: the confirm step shows the current review again
      // (a new wait), and only an answer to that one can approve.
      if (command.kind === "approve" && instance.status === "waiting_approval" && wait?.kind === "approval" && wait.id === command.waitId
        && wait.presentedAt !== undefined && wait.presentedAt <= env.now && wait.expiresAt <= env.now && step?.kind === "confirm") {
        touched.add(instance.id);
        continue;
      }
      // An item of this basket is still being answered: the review is shown again once it is ready, not approved now.
      if (command.kind === "approve" && instance.checkout && pendingItems(state, instance).length) continue;
      if (instance.status !== "waiting_approval" || !wait || wait.id !== command.waitId || wait.kind !== "approval"
        || wait.presentedAt === undefined || wait.presentedAt > env.now || wait.expiresAt <= env.now
        || step?.kind !== "confirm" || wait.factDigest !== factDigest(instance, step.fieldIds)) fail("invalid_approval_target");
      // A staff record made after this review was shown: the agreement did not see it; the review is shown again with it.
      if (command.kind === "approve" && !showsAll(wait, staffRecordsFor(env.staffRecords, definition, instance, step.id))) {
        delete instance.wait; delete instance.approval;
        continue;
      }
      if (command.kind === "approve" && refreshServerFacts(state, instance, definition, env, step.fieldIds)) {
        delete instance.wait; delete instance.approval;
        notices.push({ kind: "message", instanceId: instance.id, reason: "review_terms_changed", text: "The business terms changed. Review the current details before proceeding." });
        continue;
      }
      if (command.kind === "approve") {
        instance.approval = { waitId: wait.id, stepId: step.id, fieldIds: [...step.fieldIds], factDigest: wait.factDigest, eventId: event.id, expiresAt: wait.expiresAt,
          ...(instance.startedAt !== undefined ? { staffSince: instance.startedAt, staffRecords: [...wait.staffRecords ?? []] } : {}) };
        instance.confirmedReviews = [...(instance.confirmedReviews ?? []), structuredClone(instance.approval)];
      }
      else { delete instance.approval; if (instance.checkout) cancelBasket(state, instance); }
      instance.stepId = command.kind === "approve" ? step.yes : step.no;
      instance.status = "running";
      delete instance.wait;
    } else if (command.kind === "skip_field") {
      const wait = instance.wait;
      const step = definition.steps.find(s => s.id === instance.stepId);
      if (instance.status !== "waiting_input" || step?.kind !== "collect" || !wait || wait.id !== command.waitId || wait.kind !== "field"
        || wait.presentedAt === undefined || wait.presentedAt > env.now || wait.expiresAt <= env.now
        || definition.fields.find(f => f.id === step.fieldId)!.required || Object.hasOwn(instance.facts, step.fieldId)) fail("field_not_skippable");
      instance.skippedFields ??= {};
      instance.skippedFields[step.fieldId] = { eventId: event.id, evidence: command.evidence };
      instance.stepId = step.next;
      instance.status = "running";
      delete instance.wait;
    } else if (command.kind === "cancel") {
      if (instance.checkout) cancelBasket(state, instance);
      instance.status = "cancelled";
      delete instance.wait;
      delete instance.approval;
      if (state.focusId === instance.id) state.focusId = null;
    } else if (command.kind === "suspend") {
      if (instance.status === "suspended") fail("already_suspended");
      instance.suspendedStatus = instance.status;
      instance.status = "suspended";
      delete instance.approval;
      if (state.focusId === instance.id) state.focusId = null;
    } else if (command.kind === "resume") {
      if (instance.status !== "suspended") fail("not_suspended");
      instance.status = instance.suspendedStatus ?? "running";
      delete instance.suspendedStatus;
      state.focusId = instance.id;
    }
  }
  // Only an already-presented, unambiguous photo prompt can consume an attachment.
  const photoTargets = Object.values(snapshot.instances).filter(i => i.status === "waiting_input" && i.wait?.kind === "field"
    && i.wait.presentedAt !== undefined && i.wait.presentedAt <= env.now && i.wait.expiresAt > env.now
    && definitionFor(snapshot, i, env).fields.find(f => f.id === i.wait?.fieldId)?.type === "photo");
  if (env.photoReceived && photoTargets.length === 1) {
    const original = photoTargets[0], instance = state.instances[original.id];
    if (instance.status === "waiting_input" && instance.wait?.id === original.wait!.id && instance.facts[instance.wait.fieldId!]?.eventId !== event.id) {
      const definition = definitionFor(state, instance, env); assertPolicy(instance, definition);
      const field = definition.fields.find(f => f.id === instance.wait!.fieldId)!;
      instance.facts[field.id] = { value: true, subject: field.subject, fieldId: field.id, revision: state.revision + 1, eventId: event.id, evidence: `attachment:${event.id}`,
        ...(env.photoIds?.length ? { media: env.photoIds.slice(0, 10) } : {}) };
      touched.add(instance.id);
    }
  }
  for (const id of touched) advance(state, instanceFor(state, id), env, notices, actions, (instance, stepId) => {
    const decision = observation.conditions?.find(c => c.definitionId === instance.definitionId && c.versionId === instance.versionId
      && c.stepId === stepId && c.instanceId === (Object.hasOwn(snapshot.instances, instance.id) ? instance.id : null));
    if (!decision || decision.outcome === "unclear") fail("semantic_condition_unresolved");
    return decision.outcome;
  });
  syncBaskets(state, env, notices, actions);
  state.revision++;
  return { state, notices, actions };
}

/**
 * The customer deleted a message that facts of an open process came from: those facts have no evidence left. The server
 * (the message-change job, never a model) names the turns they came from; each open instance that took a fact from them
 * and has not started an action loses those facts and goes back to its entry, as a correction does, so it asks again
 * and any review the customer confirmed no longer matches. An instance with an action is never changed here (after an
 * effect started, a change goes to staff and the existing amendment paths).
 */
export function transitionFactWithdrawal(snapshot: Snapshot, withdrawnEventIds: readonly string[], env: Environment): Transition & { withdrawn: string[] } {
  validateEnvironment(snapshot, env);
  const state = structuredClone(snapshot);
  const notices: RuntimeNotice[] = [];
  const actions: Action[] = [];
  const ids = new Set(withdrawnEventIds);
  const withdrawn: string[] = [];
  for (const instance of Object.values(state.instances)) {
    if (closed.has(instance.status) || instance.status === "suspended" || instance.status === "waiting_effect" || instance.action) continue;
    const fields = Object.values(instance.facts).filter(fact => ids.has(fact.eventId)).map(fact => fact.fieldId);
    const skipped = Object.values(instance.skippedFields ?? {}).some(skip => ids.has(skip.eventId));
    if (!fields.length && !skipped) continue;
    const definition = definitionFor(state, instance, env);
    assertPolicy(instance, definition);
    for (const field of fields) {
      instance.withdrawnValues = { ...instance.withdrawnValues, [field]: digest(instance.facts[field].value ?? null) };
      delete instance.facts[field];
    }
    // A field skipped in the deleted message is asked again too; its evidence was that message.
    for (const [field, skip] of Object.entries(instance.skippedFields ?? {})) if (ids.has(skip.eventId)) delete instance.skippedFields![field];
    const block = instance.checkout ? basketBlocks(definition).find(b => b.checkoutSteps.includes(instance.stepId)) ?? basketBlocks(definition)[0] : undefined;
    instance.stepId = block?.checkout ?? definition.entry;
    instance.status = "running";
    delete instance.wait;
    delete instance.approval;
    withdrawn.push(instance.id);
    // A semantic branch needs a reading: the instance then waits at its entry for the customer's next message.
    try { advance(state, instance, env, notices, actions); }
    catch (error) { if (!(error instanceof TransitionError)) throw error; }
  }
  // Nothing may run from a withdrawal: an action here means the process would act on what it no longer knows.
  if (!withdrawn.length || actions.length) return { state: snapshot, notices: [], actions: [], withdrawn: [] };
  state.revision++;
  return { state, notices, actions, withdrawn };
}

/** Called only with targets from a persisted reply whose transport receipt was verified. */
export function recordPresentation(snapshot: Snapshot, targetIds: string[], now: number): Snapshot {
  const state = structuredClone(snapshot);
  let changed = false;
  if (!Number.isFinite(now)) fail("invalid_clock");
  for (const id of targetIds) {
    const offer = Object.hasOwn(state.offers, id) ? state.offers[id] : undefined;
    const target = offer ?? Object.values(state.instances).map(i => i.wait).find(w => w?.id === id && w.kind !== "event");
    if (!target || target.expiresAt <= now) continue; // Late receipt for a replaced/expired target.
    if (target.presentedAt === undefined) { target.presentedAt = now; changed = true; }
  }
  if (changed) state.revision++;
  return state;
}

/** Revalidate immediately before a durable executor claims the prepared action. */
export function authorizeDispatch(snapshot: Snapshot, instanceId: string, actionId: string, env: Environment): Action {
  validateEnvironment(snapshot, env);
  const instance = instanceFor(snapshot, instanceId);
  assertPolicy(instance, definitionFor(snapshot, instance, env));
  const action = instance.action;
  if (instance.status !== "waiting_effect" || !action || action.id !== actionId || action.status !== "prepared") fail("action_not_dispatchable");
  const policy = toolFor(instance, env);
  const step = definitionFor(snapshot, instance, env).steps.find(s => s.id === instance.stepId);
  if (step?.kind !== "effect" || step.id !== action.stepId || step.tool !== action.tool || step.toolVersion !== action.toolVersion) fail("action_step_mismatch");
  if (action.inputDigest !== digest(action.input)) fail("action_input_changed");
  if (policy.approval === "required") {
    if (!action.approval || action.approval.expiresAt <= env.now || action.approval.factDigest !== factDigest(instance, action.approval.fieldIds)) fail("approval_required");
  }
  return structuredClone(action);
}

/** Persist this claim before invoking an adapter. A repeated claim cannot dispatch twice. */
export function transitionActionDispatch(snapshot: Snapshot, instanceId: string, actionId: string, env: Environment): Snapshot {
  authorizeDispatch(snapshot, instanceId, actionId, env);
  const state = structuredClone(snapshot);
  state.instances[instanceId].action!.status = "running";
  state.revision++;
  return state;
}

/** Receipt identity/status must be verified by the server executor before entering this function. */
export function transitionActionResult(snapshot: Snapshot, receipt: {
  instanceId: string; actionId: string; status: "succeeded" | "simulated" | "failed" | "unknown";
  output: NonNullable<Action["output"]>;
}, env: Environment): Transition {
  validateEnvironment(snapshot, env);
  const state = structuredClone(snapshot);
  const instance = instanceFor(state, receipt.instanceId);
  const action = instance.action;
  if (instance.status !== "waiting_effect" || !action || action.id !== receipt.actionId || !new Set(["prepared", "running", "unknown"]).has(action.status)) fail("unexpected_action_receipt");
  const step = definitionFor(state, instance, env).steps.find(s => s.id === instance.stepId);
  if (step?.kind !== "effect" || action.stepId !== step.id) fail("action_step_mismatch");
  if (receipt.status === "simulated" && env.mode !== "test") fail("simulation_in_live_mode");
  action.status = receipt.status;
  action.output = structuredClone(receipt.output);
  instance.results ??= {};
  instance.results[action.stepId] = { actionId: action.id, tool: action.tool, status: receipt.status, output: structuredClone(receipt.output) };
  const notices: RuntimeNotice[] = [];
  const actions: Action[] = [];
  if (receipt.status === "unknown") notices.push({ kind: "blocked", instanceId: instance.id, reason: "action_result_unknown" });
  else {
    instance.stepId = receipt.status === "failed" ? step.failed : step.next;
    instance.status = "running";
    advanceAfterReceipt(state, instance, env, notices, actions);
    // The basket's order was created (or simulated in a test): its items are done. After a failure they stay ready.
    if (instance.checkout && receipt.status !== "failed") completeBasket(state, action, env);
  }
  state.revision++;
  return { state, notices, actions };
}
function completeBasket(state: Snapshot, action: Action, env: Environment) {
  let lines: unknown;
  try { lines = JSON.parse(String(action.input.lines ?? "[]")); } catch { return; }
  for (const line of Array.isArray(lines) ? lines : []) {
    const item = typeof line?.instanceId === "string" && Object.hasOwn(state.instances, line.instanceId) ? state.instances[line.instanceId] : undefined;
    if (!item || !readyItem(item)) continue;
    const ready = definitionFor(state, item, env).steps.find(s => s.id === item.stepId);
    if (ready?.kind !== "wait") continue;
    item.stepId = ready.next; item.status = "running"; delete item.wait;
    advanceAfterReceipt(state, item, env, [], []);
  }
}

/** Correlation comes from a server-owned subscription or timer, never from customer prose. */
export function transitionWaitEvent(snapshot: Snapshot, target: { instanceId: string; waitId: string; eventType: string }, env: Environment): Transition {
  validateEnvironment(snapshot, env);
  const state = structuredClone(snapshot);
  const instance = instanceFor(state, target.instanceId);
  const wait = instance.wait;
  const step = definitionFor(state, instance, env).steps.find(s => s.id === instance.stepId);
  if (instance.status !== "waiting_event" || !wait || wait.id !== target.waitId || wait.eventType !== target.eventType || step?.kind !== "wait") fail("unexpected_wait_event");
  instance.stepId = wait.expiresAt <= env.now ? step.expired : step.next;
  instance.status = "running";
  delete instance.wait;
  const notices: RuntimeNotice[] = [];
  const actions: Action[] = [];
  advanceAfterReceipt(state, instance, env, notices, actions);
  state.revision++;
  return { state, notices, actions };
}
