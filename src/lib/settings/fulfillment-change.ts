import { describeFulfillment, DELIVERY_FIELDS, uuidPattern, type FulfillmentConfig, type FulfillmentMethod, type FulfillmentZone, type PaymentMethod } from "@/lib/fulfillment/config";

/**
 * A change to the business's delivery and payment (fulfillment.manage), applied to the configuration as stored. Only
 * what the change names moves; everything else, nested values included, stays as it is:
 * - add: { methods, payments }: new items, each whole, with a new id (an id that exists is refused).
 * - update: { methods, payments }: existing items by id (an unknown id is refused); only the fields given change.
 *   Inside a method, lists change by their own parts, never by a new whole list:
 *   zones { add: [zone], update: [{ id, …fields }], remove: [id] }; customerFields { set: [{ key, required }], remove: [key] };
 *   paymentIds { add: [id], remove: [id] }; otherFees { CODE: { flatFee?, freeAbove? } | null } (null removes that currency).
 *   A zone's otherFees is { CODE: fee | null }.
 * - remove: [id]: methods or payments to remove; a removed payment also leaves every method that accepted it.
 * Replacing everything is removing every stored id and adding the new ones. The result is validated as a whole by the
 * caller (fulfillmentConfigError) and by save_fulfillment_config.
 */
export class FulfillmentChangeError extends Error {}
const fail = (message: string): never => { throw new FulfillmentChangeError(message); };

const METHOD_FIELDS = ["kind", "label", "isActive", "feeMode", "flatFee", "freeAbove", "feeCurrency", "eta", "notes"] as const;
const METHOD_KEYS = new Set<string>(["id", ...METHOD_FIELDS, "zones", "customerFields", "paymentIds", "otherFees"]);
const PAYMENT_KEYS = new Set(["id", "kind", "label", "isActive", "instructions"]);
const ZONE_KEYS = new Set(["id", "label", "fee", "eta", "isFallback", "area", "otherFees"]);
type Row = Record<string, unknown>;

const isObject = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value: unknown, name: string): unknown[] => value === undefined || value === null ? [] : Array.isArray(value) ? value : fail(`${name} duhet të jetë një listë.`);
const rows = (value: unknown, name: string): Row[] => list(value, name).map(item => isObject(item) && typeof item.id === "string" ? item : fail(`${name}: çdo element ka id.`));
const ids = (value: unknown, name: string): string[] => list(value, name).map(id => typeof id === "string" ? id : fail(`${name} duhet të jetë një listë me id.`));
const parts = (value: unknown, name: string, keys: string[]): Row => {
  if (value === undefined || value === null) return {};
  // A whole list here would silently replace what the change does not name: only the parts are accepted.
  if (!isObject(value)) return fail(`${name} ndryshohet me ${keys.join(", ")}, jo me një listë të re të plotë.`);
  const unknown = Object.keys(value).filter(key => !keys.includes(key));
  return unknown.length ? fail(`${name} nuk ka ${unknown.join(", ")}.`) : value;
};
const onlyKeys = (item: Row, allowed: Set<string>, name: string) => {
  const unknown = Object.keys(item).filter(key => !allowed.has(key));
  if (unknown.length) fail(`${name} ${String(item.id)}: fusha të panjohura ${unknown.join(", ")}.`);
};
const freshIds = (items: Row[], taken: Set<string>, name: string) => {
  for (const item of items) {
    const id = String(item.id);
    if (!uuidPattern.test(id)) fail(`${name}: id ${id} nuk është UUID.`);
    if (taken.has(id)) fail(`${name}: id ${id} ekziston ose përsëritet; një element i ri merr një id të re, një ekzistues ndryshohet te update.`);
    taken.add(id);
  }
};

/** Per currency: given keys change, null removes the currency, others stay. */
function mergeFees<T>(stored: Record<string, T> | undefined, patch: unknown, name: string, apply: (before: T | undefined, value: unknown) => T): Record<string, T> | undefined {
  if (patch === undefined) return stored;
  if (!isObject(patch)) return fail(`${name} ndryshohet sipas monedhës: { KOD: vlera ose null }.`);
  const next: Record<string, T> = { ...(stored ?? {}) };
  for (const [code, value] of Object.entries(patch)) {
    if (value === null) delete next[code];
    else next[code] = apply(next[code], value);
  }
  return Object.keys(next).length ? next : undefined;
}
const methodFees = (before: { flatFee?: number | null; freeAbove?: number | null } | undefined, value: unknown) =>
  isObject(value) && Object.keys(value).every(key => key === "flatFee" || key === "freeAbove") ? { ...(before ?? {}), ...value } as { flatFee?: number | null; freeAbove?: number | null }
    : fail("otherFees e një mënyre: { KOD: { flatFee, freeAbove } }.");

function updateZones(method: FulfillmentMethod, patch: unknown): FulfillmentZone[] {
  const change = parts(patch, `Zonat e ${method.label}`, ["add", "update", "remove"]);
  const removed = new Set(ids(change.remove, "zones.remove"));
  const updates = rows(change.update, "zones.update"), added = rows(change.add, "zones.add");
  const known = new Set(method.zones.map(z => z.id));
  for (const id of [...removed, ...updates.map(z => String(z.id))]) if (!known.has(id)) fail(`${method.label} nuk ka zonë me id ${id}.`);
  for (const zone of [...updates, ...added]) onlyKeys(zone, ZONE_KEYS, "Zona");
  if (updates.some(z => removed.has(String(z.id)))) fail("E njëjta zonë nuk mund të ndryshohet dhe të hiqet njëkohësisht.");
  freshIds(added, new Set(known), "zones.add");
  const byId = new Map(updates.map(z => [String(z.id), z]));
  const kept = method.zones.filter(z => !removed.has(z.id)).map(z => {
    const given = byId.get(z.id);
    if (!given) return z;
    const { otherFees, ...fields } = given;
    return { ...z, ...fields, id: z.id, otherFees: mergeFees(z.otherFees, otherFees, "otherFees e zonës",
      (_, fee) => typeof fee === "number" ? fee : fail("otherFees e zonës: { KOD: tarifa }.")) } as FulfillmentZone;
  });
  return [...kept, ...added as unknown as FulfillmentZone[]];
}

function updateFields(method: FulfillmentMethod, patch: unknown): FulfillmentMethod["customerFields"] {
  const change = parts(patch, `Fushat e ${method.label}`, ["set", "remove"]);
  const removed = new Set(list(change.remove, "customerFields.remove").map(key => DELIVERY_FIELDS.includes(key as never) ? String(key) : fail(`Fushë e panjohur: ${String(key)}.`)));
  for (const key of removed) if (!method.customerFields.some(f => f.key === key)) fail(`${method.label} nuk e kërkon ${key}.`);
  const set = list(change.set, "customerFields.set").map(f => isObject(f) && DELIVERY_FIELDS.includes(f.key as never) && typeof f.required === "boolean"
    && Object.keys(f).length === 2 ? { key: f.key as FulfillmentMethod["customerFields"][number]["key"], required: f.required } : fail("customerFields.set: [{ key, required }]."));
  if (set.some(f => removed.has(f.key))) fail("E njëjta fushë nuk mund të ndryshohet dhe të hiqet njëkohësisht.");
  const next = method.customerFields.filter(f => !removed.has(f.key)).map(f => set.find(s => s.key === f.key) ?? f);
  return [...next, ...set.filter(s => !method.customerFields.some(f => f.key === s.key))];
}

function updatePayments(method: FulfillmentMethod, patch: unknown, payments: Set<string>): string[] {
  const change = parts(patch, `Pagesat e ${method.label}`, ["add", "remove"]);
  const added = ids(change.add, "paymentIds.add"), removed = new Set(ids(change.remove, "paymentIds.remove"));
  for (const id of added) if (!payments.has(id)) fail(`Nuk ka pagesë me id ${id}.`);
  for (const id of removed) if (!method.paymentIds.includes(id)) fail(`${method.label} nuk e pranon pagesën ${id}.`);
  return [...new Set([...method.paymentIds.filter(id => !removed.has(id)), ...added])];
}

export function applyFulfillmentChange(current: FulfillmentConfig, input: Row): FulfillmentConfig {
  const add = parts(input.add, "add", ["methods", "payments"]), update = parts(input.update, "update", ["methods", "payments"]);
  const removed = new Set(ids(input.remove, "remove"));
  const addMethods = rows(add.methods, "add.methods"), addPayments = rows(add.payments, "add.payments");
  const updateMethods = rows(update.methods, "update.methods"), updatePaymentRows = rows(update.payments, "update.payments");
  const methodIds = new Set(current.methods.map(m => m.id)), paymentIds = new Set(current.payments.map(p => p.id));
  const unknown = [...removed].filter(id => !methodIds.has(id) && !paymentIds.has(id));
  if (unknown.length) fail(`Nuk ka mënyrë dorëzimi ose pagese me id ${unknown.join(", ")}: lexo konfigurimin e tanishëm.`);
  const unknownUpdates = [...updateMethods.filter(m => !methodIds.has(String(m.id))), ...updatePaymentRows.filter(p => !paymentIds.has(String(p.id)))];
  if (unknownUpdates.length) fail(`update ndryshon vetëm atë që ekziston; nuk ka id ${unknownUpdates.map(r => r.id).join(", ")}. Një mënyrë ose pagesë e re shtohet te add.`);
  const both = [...updateMethods, ...updatePaymentRows].filter(item => removed.has(String(item.id)));
  if (both.length) fail(`E njëjta id nuk mund të ndryshohet dhe të hiqet njëkohësisht: ${both.map(item => item.id).join(", ")}.`);
  for (const m of [...addMethods, ...updateMethods]) onlyKeys(m, METHOD_KEYS, "Mënyra");
  for (const p of [...addPayments, ...updatePaymentRows]) onlyKeys(p, PAYMENT_KEYS, "Pagesa");
  const taken = new Set([...methodIds, ...paymentIds]);
  freshIds(addMethods, taken, "add.methods");
  freshIds(addPayments, taken, "add.payments");

  const payments: PaymentMethod[] = [
    ...current.payments.filter(p => !removed.has(p.id)).map(p => {
      const given = updatePaymentRows.find(u => u.id === p.id);
      return given ? { ...p, ...given, id: p.id } as PaymentMethod : p;
    }),
    ...addPayments as unknown as PaymentMethod[],
  ];
  const available = new Set(payments.map(p => p.id));
  const methods: FulfillmentMethod[] = [
    ...current.methods.filter(m => !removed.has(m.id)).map(m => {
      const given = updateMethods.find(u => u.id === m.id);
      const kept = { ...m, paymentIds: m.paymentIds.filter(id => !removed.has(id)) };
      if (!given) return kept;
      const { zones, customerFields, paymentIds: paymentPatch, otherFees, ...fields } = given;
      return { ...kept, ...fields, id: m.id,
        ...(zones === undefined ? {} : { zones: updateZones(m, zones) }),
        ...(customerFields === undefined ? {} : { customerFields: updateFields(m, customerFields) }),
        ...(paymentPatch === undefined ? {} : { paymentIds: updatePayments(kept, paymentPatch, available) }),
        ...(otherFees === undefined ? {} : { otherFees: mergeFees(m.otherFees, otherFees, "otherFees", methodFees) }),
      } as FulfillmentMethod;
    }),
    ...addMethods as unknown as FulfillmentMethod[],
  ];
  return { ...(current.origin ? { origin: current.origin } : {}), methods, payments };
}

type Line = { label: string; before: string; after: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The owner's preview: each method or payment added, changed or removed, and a method left without any payment. */
export function fulfillmentChangeLines(current: FulfillmentConfig, next: FulfillmentConfig): Line[] {
  const one = (config: FulfillmentConfig, m: FulfillmentMethod) => describeFulfillment({ ...config, methods: [m] });
  const pay = (p: PaymentMethod) => `${p.label}${p.isActive ? "" : " (joaktive)"}${p.instructions ? ` — ${p.instructions}` : ""}`;
  const lines: Line[] = [];
  for (const m of current.methods) {
    const after = next.methods.find(x => x.id === m.id);
    if (!after) lines.push({ label: `Hiqet: ${m.label}`, before: one(current, m), after: "—" });
    else if (!same(after, m)) {
      const [before, now] = [one(current, m), one(next, after)];
      const changed = Object.keys({ ...m, ...after }).filter(k => !same((after as Row)[k], (m as Row)[k]));
      lines.push({ label: `Ndryshon: ${m.label}`, before, after: before === now ? `${now} (ndryshon: ${changed.join(", ")})` : now });
    }
  }
  for (const m of next.methods) if (!current.methods.some(x => x.id === m.id)) lines.push({ label: `Shtohet: ${m.label}`, before: "—", after: one(next, m) });
  for (const p of current.payments) {
    const after = next.payments.find(x => x.id === p.id);
    if (!after) lines.push({ label: `Hiqet pagesa: ${p.label}`, before: pay(p), after: "—" });
    else if (!same(after, p)) lines.push({ label: `Ndryshon pagesa: ${p.label}`, before: pay(p), after: pay(after) });
  }
  for (const p of next.payments) if (!current.payments.some(x => x.id === p.id)) lines.push({ label: `Shtohet pagesa: ${p.label}`, before: "—", after: pay(p) });
  // An active method that accepted a payment and accepts none after the change: the customer then chooses no payment
  // for it (order_fulfillment), which the settings page allows; the owner sees it before confirming.
  const paying = next.payments.some(p => p.isActive);
  for (const m of next.methods) {
    const before = current.methods.find(x => x.id === m.id);
    if (paying && m.isActive && before?.paymentIds.length && !m.paymentIds.length)
      lines.push({ label: `Pa pagesë: ${m.label}`, before: "klienti zgjedh një pagesë", after: "klienti nuk zgjedh pagesë për këtë mënyrë" });
  }
  return lines;
}
