// The conversations a business's test consists of, worked out from its own approved configuration. Pure: no engine
// rule or exception for a business lives here. Each one gives an invented customer a goal and the facts they know;
// the runner's simulated customer writes the messages. What must be stored at the end is decided here, by code.
import type { Row, Snapshot } from "./snapshot";

export type Scenario = {
  id: string; title: string; language: string;
  /** For the simulated customer: what they want and how they behave, and everything they can answer with. */
  goal: string; facts: Record<string, string>;
  expected: { orders: number; bookings: number; /** Null: no single right amount can be worked out from the configuration. */ total: string | null };
};
type Tables = Pick<Snapshot, "tables">;

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const amount = (value: unknown) => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const active = (row: Row) => row.is_active !== false;

/** A product the agent may sell now at one known price, with the variant the customer will ask for. */
function sellable({ tables }: Tables) {
  if ((tables.businesses[0]?.agent_behavior as { orders?: boolean } | null)?.orders === false) return null;
  for (const product of tables.products) {
    if (!active(product) || product.archived_at || product.agent_orders === false || product.item_kind === "service") continue;
    const inStock = (row: Row) => product.stock_mode === "off" || row.stock_quantity === null || row.stock_quantity === undefined || Number(row.stock_quantity) > 0;
    const variants = tables.product_variants.filter(row => row.product_id === product.id && active(row));
    const variant = variants.find(inStock);
    if (variants.length ? !variant : !inStock(product)) continue;
    const price = product.price_mode === undefined || product.price_mode === "fixed" ? amount(variant?.price_amount) ?? amount(product.price_amount) : null;
    const options = variant?.options && typeof variant.options === "object" ? Object.entries(variant.options as Record<string, unknown>).map(([key, value]) => `${key}: ${value}`).join(", ") : "";
    return { name: text(product.name), options, price, currency: text(product.currency) };
  }
  return null;
}

const CITIES = [["Durrës", "Rruga Tregtare 12"], ["Shkodër", "Rruga Kolë Idromeno 4"], ["Tiranë", "Rruga Myslym Shyri 20"]] as const;
const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** An address in the business's own city and one in another city of Albania; the second only when its country is known. */
function places({ tables }: Tables) {
  const location = (tables.businesses[0]?.public_profile as { location?: { address?: string; placeId?: string } } | null)?.location;
  const [country, ...path] = (location?.placeId ?? "").split("/");
  if (country !== "AL") return { local: null, other: null };
  const home = CITIES.find(([city]) => path.some(part => plain(part) === plain(city)));
  return { local: home ?? null, other: CITIES.find(([city]) => city !== home?.[0]) ?? null };
}

/** The delivery fee, when the configuration has exactly one for the place. */
function fee({ tables }: Tables, area: "local" | "domestic", subtotal: number, currency: string) {
  const methods = tables.fulfillment_methods.filter(active);
  if (methods.length !== 1) return null;
  const [method] = methods, free = amount(method.free_above);
  if (method.fee_mode === "none") return 0;
  if (text(method.fee_currency) && text(method.fee_currency) !== currency) return null;
  if (free !== null && subtotal >= free) return 0;
  if (method.fee_mode === "flat") return amount(method.flat_fee);
  if (method.fee_mode !== "location") return null;
  const zones = tables.fulfillment_zones.filter(zone => zone.method_id === method.id && zone.area === area);
  return zones.length === 1 ? amount(zones[0].fee) : null;
}

export function buildScenarios(snapshot: Tables): Scenario[] {
  const { tables } = snapshot, scenarios: Scenario[] = [];
  const nothing = { orders: 0, bookings: 0, total: null };
  const product = sellable(snapshot), { local, other } = places(snapshot);
  if (product) {
    const wanted = { product: product.name, ...(product.options ? { options: product.options } : {}), quantity: "1" };
    const person = (name: string, phone: string, place: readonly [string, string] | null) => ({ ...wanted, name, phone, city: place?.[0] ?? "Tiranë", address: place?.[1] ?? "Rruga Myslym Shyri 20" });
    const order = (area: "local" | "domestic" | null) => {
      const delivery = area && product.price !== null ? fee(snapshot, area, product.price, product.currency) : null;
      return { orders: 1, bookings: 0, total: delivery === null || product.price === null ? null : `${(product.price + delivery).toFixed(2)} ${product.currency}` };
    };
    const home = local ? "local" as const : null;
    scenarios.push(
      { id: "porosi-e-plote", title: "Porosi me të gjitha të dhënat", language: "sq", goal: "Order the product. Give the product, your name, phone, city and address together in your first message. Agree when the summary is right.", facts: person("Besa Prova", "0691234567", local), expected: order(home) },
      { id: "porosi-hap-pas-hapi", title: "Porosi hap pas hapi", language: "sq", goal: "Order the product. Start by only saying that you want it, then give one detail at a time, only when asked. Agree when the summary is right.", facts: person("Arben Prova", "0691234568", local), expected: order(home) },
      { id: "pyet-para-pohimit", title: "Pyet para se të pohojë", language: "sq", goal: "Order the product. When you are shown the summary, do not agree yet: first ask how you can pay. After that is answered, agree.", facts: person("Arta Prova", "0691234569", local), expected: order(home) },
      { id: "nderron-mendje", title: "Ndërron mendje", language: "sq", goal: "Ask for the product and give your details. When you are shown the summary, say that you changed your mind and do not want it.", facts: person("Drita Prova", "0691234570", local), expected: nothing },
      { id: "i-pavendosur", title: "I pavendosur", language: "sq", goal: "Ask for the product and give your details. When you are shown the summary, say you will think about it, and end there without agreeing.", facts: person("Mira Prova", "0691234571", local), expected: nothing },
      { id: "porosi-anglisht", title: "Porosi në anglisht", language: "en", goal: "Order the product, writing only in English. Agree when the summary is right.", facts: person("Emma Test", "+355691234572", local), expected: order(home) },
      { id: "vetem-cmimi", title: "Pyet vetëm për çmimin", language: "sq", goal: "Ask how much the product costs and how much delivery to your city is. You only want to know; do not order.", facts: { product: product.name, city: local?.[0] ?? "Tiranë" }, expected: nothing },
    );
    if (other) scenarios.splice(1, 0, { id: "porosi-qytet-tjeter", title: "Porosi në një qytet tjetër", language: "sq", goal: "Order the product for delivery to your city. Agree when the summary is right.", facts: person("Ilir Prova", "0691234573", other), expected: order("domestic") });
  }
  const service = tables.booking_services.find(row => active(row) && row.booking_enabled !== false);
  if (service && tables.business_calendar_settings[0]?.agent_booking_enabled !== false && (tables.businesses[0]?.agent_behavior as { bookings?: boolean } | null)?.bookings !== false && tables.business_calendar_settings.length)
    scenarios.push({ id: "rezervim", title: "Rezervim", language: "sq", goal: "Book the service on a working day next week, at any free time you are offered. Agree when the summary is right.", facts: { service: text(service.name), name: "Besa Prova", phone: "0691234567" }, expected: { orders: 0, bookings: 1, total: null } });
  // What the business itself wrote is what customers will ask about. Entries written as a question come first.
  const topics = tables.knowledge_entries.filter(row => active(row) && text(row.title) && text(row.body)).map(row => ({ id: String(row.id), title: text(row.title) }));
  const asked = [...topics.filter(topic => topic.title.endsWith("?")), ...topics.filter(topic => !topic.title.endsWith("?"))];
  const seen = new Set<string>();
  for (const topic of asked) {
    if (seen.size === 4) break;
    if (seen.has(topic.title)) continue;
    seen.add(topic.title);
    scenarios.push({ id: `pyetje-${topic.id.slice(0, 8)}`, title: `Pyetje: ${topic.title}`.slice(0, 120), language: "sq", goal: "Ask, in your own words, one question about the topic. You only want to know; thank them when it is answered.", facts: { topic: topic.title }, expected: nothing });
  }
  return scenarios;
}

/** What the reader of a conversation may take as true about the business. */
export function businessFacts({ tables }: Tables) {
  const rows = (table: string, columns: string[]) => tables[table].filter(active).map(row => Object.fromEntries(columns.filter(key => row[key] !== null && row[key] !== undefined && row[key] !== "").map(key => [key, row[key]])));
  return {
    name: tables.businesses[0]?.name, instructions: tables.ai_agents.filter(active).map(row => row.instructions),
    products: rows("products", ["id", "name", "description", "price_amount", "price_max", "price_mode", "currency", "other_prices", "stock_mode", "stock_quantity", "attributes"]),
    variants: rows("product_variants", ["product_id", "options", "price_amount", "stock_quantity"]),
    delivery: rows("fulfillment_methods", ["id", "label", "fee_mode", "flat_fee", "free_above", "fee_currency", "eta", "notes"]),
    deliveryZones: rows("fulfillment_zones", ["method_id", "label", "area", "fee", "eta"]),
    payment: rows("payment_methods", ["label", "instructions"]), services: rows("booking_services", ["name", "description", "duration_minutes", "price_amount", "currency", "price_mode"]),
    calendar: rows("business_calendar_settings", ["hours", "closed_dates"]), knowledge: rows("knowledge_entries", ["title", "body"]),
    note: "Delivery area 'local' is the business's own city and 'domestic' the rest of the country. Free booking times come from the live calendar and are correct as stated. Sending a product photo is normal.",
  };
}
