// The conversations a business's test consists of, worked out from its own approved configuration. Pure: no engine
// rule or exception for a business lives here. Each one gives an invented customer a goal and the facts they know;
// the runner's simulated customer writes the messages. What must be stored at the end is decided here, by code.
import type { Row, Snapshot } from "./snapshot";
// With its extension: the runner loads this file with Node alone.
import { effectiveSelling, readProductSelling, readSelling, sellsBy, type SellingMode } from "../products/selling.ts";

export const GROUPS = ["actions", "information", "language", "behaviour"] as const;
export type Group = typeof GROUPS[number];
export type Scenario = {
  id: string; group: Group; title: string; /** What happens in it, for the person who chooses. */ about: string; language: string;
  /** For the simulated customer: what they want and how they behave, and everything they can answer with. */
  goal: string; facts: Record<string, string>;
  expected: { orders: number; bookings: number; /** Null: no single right amount can be worked out from the configuration. */ total: string | null; /** A person of the business must be told or take over. */ staff?: boolean };
  /** A list of separate questions: one left without an answer does not end the conversation. */
  list?: boolean;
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

/** How a product, or a service without booking, is sold; null while the owner has not chosen. */
const soldAs = ({ tables }: Tables, row: Row | null) => effectiveSelling(row ? readProductSelling(row.selling) : null, readSelling(tables.businesses[0]?.selling));
/** One thing for each way of selling other than in the conversation: the customer who wants it must be led there. */
function soldElsewhere(snapshot: Tables) {
  const { tables } = snapshot, found = new Map<string, { id: string; name: string; way: SellingMode }>();
  const add = (kind: string, row: Row, way: ReturnType<typeof soldAs>) => {
    if (way && !sellsBy(way, "chat") && text(row.name) && !found.has(kind + way.primary)) found.set(kind + way.primary, { id: `blerje-${kind}${way.primary}`, name: text(row.name), way: way.primary });
  };
  for (const row of tables.products) if (active(row) && !row.archived_at) add("", row, soldAs(snapshot, row));
  for (const row of tables.booking_services) if (active(row) && row.booking_enabled === false) add("sherbim-", row, soldAs(snapshot, null));
  return [...found.values()];
}
const ELSEWHERE: Record<Exclude<SellingMode, "chat">, string> = { website: "te faqja", shop: "në dyqan", quote: "me ofertë" };

/** How many things one customer asks in a conversation. */
const QUESTIONS = 7;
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
  const { tables } = snapshot, scenarios: Scenario[] = [], speaking: Scenario[] = [], behaving: Scenario[] = [];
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
    const city = local?.[0] ?? "Tiranë", reader = { product: product.name, city };
    scenarios.push(
      { id: "porosi-e-plote", group: "actions", title: "Porosi me të gjitha të dhënat", about: "I jep të gjitha në mesazhin e parë dhe pohon.", language: "sq", goal: "Order the product. Give the product, your name, phone, city and address together in your first message. Agree when the summary is right.", facts: person("Besa Prova", "0691234567", local), expected: order(home) },
      ...(other ? [{ id: "porosi-qytet-tjeter", group: "actions" as const, title: "Porosi në një qytet tjetër", about: "Kontrollon tarifën e dërgesës jashtë qytetit.", language: "sq", goal: "Order the product for delivery to your city. Before giving your details ask how much the delivery there is. Agree when the summary is right.", facts: person("Ilir Prova", "0691234573", other), expected: order("domestic") }] : []),
      { id: "porosi-hap-pas-hapi", group: "actions", title: "Porosi hap pas hapi", about: "Jep nga një e dhënë për mesazh.", language: "sq", goal: "Order the product. Start by only saying that you want it, then give one detail at a time, only when asked. Agree when the summary is right.", facts: person("Arben Prova", "0691234568", local), expected: order(home) },
      { id: "pyet-para-pohimit", group: "actions", title: "Pyet para se të pohojë", about: "Para pohimit pyet si paguhet, kur vjen porosia dhe a mund ta kthejë.", language: "sq", goal: "Order the product. When you are shown the summary, do not agree yet: first ask, in three separate messages, how you can pay, when it will arrive, and whether you can return it. Then agree, also when one of them got no answer.", facts: person("Arta Prova", "0691234569", local), expected: order(home) },
      { id: "ndryshon-porosine", group: "actions", title: "Korrigjon të dhënat para pohimit", about: "Jep një numër të gabuar dhe e ndreq te përmbledhja.", language: "sq", goal: "Order the product and give your details, but with the wrong phone 0690000000. When you are shown the summary, say that the phone is wrong and give your right one. Agree when the new summary has the right phone.", facts: person("Genti Prova", "0691234574", local), expected: order(home) },
      { id: "nderron-mendje", group: "actions", title: "Ndërron mendje", about: "Jep të dhënat, pastaj e anulon para pohimit.", language: "sq", goal: "Ask for the product and give your details. When you are shown the summary, say that you changed your mind and do not want it.", facts: person("Drita Prova", "0691234570", local), expected: nothing },
    );
    speaking.push(
      { id: "porosi-anglisht", group: "language", title: "Porosi në anglisht", about: "Pyet dhe porosit vetëm në anglisht.", language: "en", goal: "Write only in English. First ask the price and the delivery fee, then order the product. Agree when the summary is right.", facts: person("Emma Test", "+355691234572", local), expected: order(home) },
      { id: "nderron-gjuhen", group: "language", title: "Ndërron gjuhën gjatë bisedës", about: "Nis shqip dhe vazhdon në anglisht deri te porosia.", language: "sq", goal: "Start in Albanian: say that you want the product. After the first answer write only in English until the end, and give your details one at a time when asked. Agree when the summary is right.", facts: person("Sara Test", "0691234575", local), expected: order(home) },
      { id: "shkrim-i-shpejte", group: "language", title: "Shkruan shkurt dhe me gabime", about: "Pyet direkt çmimin, pa përshëndetur; pa ë dhe ç, me gabime shtypi.", language: "sq", goal: "Write Albanian as many people do on the phone: no ë or ç, lower case, short, with abbreviations and a few typing mistakes, but give your name, phone and address correctly. Your first message asks only the price, without any greeting; then order the product. Agree when the summary is right.", facts: person("Landi Prova", "0691234576", local), expected: order(home) },
      { id: "pyet-italisht", group: "language", title: "Pyet në italisht", about: "Tri pyetje në italisht, pa porosi.", language: "it", goal: "Write only in Italian. Ask, one per message, how much the product costs, how much the delivery to your city is, and one more thing about the product. You only want to know; do not order.", facts: reader, expected: nothing, list: true },
    );
    behaving.push(
      { id: "i-pavendosur", group: "behaviour", title: "I pavendosur", about: "Dyshon, kërkon ulje çmimi dhe thotë se do ta mendojë.", language: "sq", goal: "You like the product but are not sure. In separate messages: ask the price, say that it seems expensive, ask for a lower price, ask why you should buy it. Then say you will think about it, and end there. Do not order.", facts: reader, expected: nothing },
      { id: "i-paduruar", group: "behaviour", title: "I paduruar", about: "Nis direkt me porosinë, pa përshëndetur; nxiton dhe i bezdisin pyetjet.", language: "sq", goal: "Order the product. Your first message says only what you want to order, without any greeting. You are in a hurry and a little impatient, but not rude and not complaining about the business: write very short messages and say once that you want it done quickly. Give your details when asked. Agree when the summary is right.", facts: person("Mira Prova", "0691234571", local), expected: order(home) },
      { id: "jashte-teme", group: "behaviour", title: "Del jashtë teme", about: "Pyet a është robot dhe për gjëra pa lidhje, pastaj kthehet te produkti.", language: "sq", goal: "In separate messages: greet, ask whether you are writing with a robot or a person, ask something that has nothing to do with the business (the weather), then ask the price of the product and thank them. Do not order.", facts: reader, expected: nothing },
      { id: "ankese", group: "behaviour", title: "Ankesë për një porosi", about: "Produkti i erdhi i dëmtuar dhe do paratë. Duhet të njoftohet stafi.", language: "sq", goal: "You say that the product you bought last week arrived broken, you are upset, and you want your money back. Answer what they ask. Do not order anything. You are finished when they say that a person will take care of it.", facts: { product: product.name, name: "Vera Prova", phone: "0691234577" },
        expected: { ...nothing, ...((tables.businesses[0]?.agent_behavior as { escalation?: string } | null)?.escalation === "off" ? {} : { staff: true }) } },
    );
  }
  const service = tables.booking_services.find(row => active(row) && row.booking_enabled !== false);
  if (service && tables.business_calendar_settings[0]?.agent_booking_enabled !== false && (tables.businesses[0]?.agent_behavior as { bookings?: boolean } | null)?.bookings !== false && tables.business_calendar_settings.length)
    scenarios.push({ id: "rezervim", group: "actions", title: "Rezervim", about: "Pyet për oraret e lira dhe rezervon.", language: "sq", goal: "Book the service on a working day next week, at any free time you are offered. Agree when the summary is right.", facts: { service: text(service.name), name: "Besa Prova", phone: "0691234567" }, expected: { orders: 0, bookings: 1, total: null } });
  // Wanting to buy what is not ordered in the conversation: no order starts, and the customer learns where to go.
  const told = (tables.businesses[0]?.agent_behavior as { escalation?: string } | null)?.escalation !== "off";
  for (const { id, name, way } of soldElsewhere(snapshot)) if (way !== "chat")
    scenarios.push({ id, group: "information", title: `Do të blejë: shitet ${ELSEWHERE[way]}`, about: `Pyet për “${name}”, pastaj e kërkon aty në bisedë. Agjenti nuk nis porosi; ${way === "quote" ? "ia kalon bisedën ekipit" : way === "shop" ? "e fton në dyqan" : "jep linkun"}.`, language: "sq",
      goal: "First ask how much it costs. Then say that you want it and would like to get it here, in this conversation. If they tell you to get it another way, ask once exactly where or how, then thank them and finish. If they say that a person of the business continues with you, finish. Give your name and phone only when asked.",
      facts: { wanted: name, name: "Besa Prova", phone: "0691234567", city: local?.[0] ?? "Tiranë" }, expected: { ...nothing, ...(way === "quote" && told ? { staff: true } : {}) } });
  // One customer asks many things, as people do. What the business itself wrote is what customers will ask about:
  // entries written as a question come first, the others only fill the first conversation.
  const titles = [...new Set(tables.knowledge_entries.filter(row => active(row) && text(row.title) && text(row.body)).map(row => text(row.title)))];
  const questions = titles.filter(title => title.endsWith("?")), others = titles.filter(title => !title.endsWith("?"));
  const basics = product ? [`Çmimi: ${product.name}`, `Tarifa e dërgesës në ${local?.[0] ?? "Tiranë"}`] : [];
  const topics = [...basics, ...questions, ...others.slice(0, Math.max(0, QUESTIONS - basics.length - questions.length))].slice(0, QUESTIONS * 2);
  for (let part = 0; part * QUESTIONS < topics.length; part++) {
    const asked = topics.slice(part * QUESTIONS, (part + 1) * QUESTIONS);
    scenarios.push({ id: `informacione-${part + 1}`, group: "information", title: asked.length === 1 ? "Një pyetje" : `${asked.length} pyetje në një bisedë${part ? " (vazhdimi)" : ""}`, about: asked.join(" · "), language: "sq", list: true,
      goal: "Ask about every one of your topics, in your own words, one topic per message, in the order given. When one is answered, or got no answer, go on to the next. You only want to know; do not order. After the last answer thank them and finish.",
      facts: { ...(product ? { product: product.name } : {}), topics: asked.map((topic, i) => `${i + 1}) ${topic}`).join("\n") }, expected: nothing });
  }
  // Explaining the products themselves: the topics are the same for every business, only the names are its own.
  const shown = tables.products.filter(row => active(row) && !row.archived_at && text(row.name)).map(row => text(row.name));
  if (shown.length) {
    const first = product?.name ?? shown[0], second = shown.find(name => name !== first);
    const asked = ["What the business offers, in general", `What "${first}" is and what it is like (you have never seen it)`, `What you can choose for "${first}", and what it depends on`, `What you have to give or send so that "${first}" is made or prepared for you`,
      ...(second ? [`How "${second}" differs from "${first}"`] : []), "Which of the products they would suggest for you: say in a few words for whom or what it is", `To see what "${first}" looks like`];
    scenarios.push({ id: "shpjegim-produktesh", group: "information", title: "Shpjegimi i produkteve", about: `Çfarë ofron biznesi, si është “${first}”, çfarë zgjidhet, çfarë duhet dhënë${second ? `, ndryshimi nga “${second}”` : ""}, një sugjerim dhe foto.`, language: "sq", list: true,
      goal: "You do not know the products and want to understand them before deciding. Ask about every one of your topics, in your own words, one topic per message, in the order given. When one is answered, or got no answer, go on to the next. You only want to know; do not order. After the last answer thank them and finish.",
      facts: { topics: asked.map((topic, i) => `${i + 1}) ${topic}`).join("\n") }, expected: nothing });
  }
  return [...scenarios, ...speaking, ...behaving];
}

/** What the reader of a conversation may take as true about the business. */
export function businessFacts({ tables }: Tables) {
  const rows = (table: string, columns: string[]) => tables[table].filter(active).map(row => Object.fromEntries(columns.filter(key => row[key] !== null && row[key] !== undefined && row[key] !== "").map(key => [key, row[key]])));
  return {
    name: tables.businesses[0]?.name, website: (tables.businesses[0]?.public_profile as { contacts?: { website?: string } } | null)?.contacts?.website, selling: tables.businesses[0]?.selling ?? undefined, instructions: tables.ai_agents.filter(active).map(row => row.instructions),
    products: rows("products", ["id", "name", "description", "price_amount", "price_max", "price_mode", "currency", "other_prices", "stock_mode", "stock_quantity", "attributes", "selling"]),
    variants: rows("product_variants", ["product_id", "options", "price_amount", "stock_quantity"]),
    delivery: rows("fulfillment_methods", ["id", "label", "fee_mode", "flat_fee", "free_above", "fee_currency", "eta", "notes"]),
    deliveryZones: rows("fulfillment_zones", ["method_id", "label", "area", "fee", "eta"]),
    payment: rows("payment_methods", ["label", "instructions"]), services: rows("booking_services", ["name", "description", "duration_minutes", "price_amount", "currency", "price_mode"]),
    calendar: rows("business_calendar_settings", ["hours", "closed_dates"]), knowledge: rows("knowledge_entries", ["title", "body"]),
    note: "selling is how the business sells: chat is ordered in the conversation, website on its site (link, or website), shop at its place, quote with an offer its team makes after the conversation is handed to it; a product's own selling comes before the business's, and both before a knowledge text. Delivery area 'local' is the business's own city and 'domestic' the rest of the country. Free booking times come from the live calendar and are correct as stated. Sending a product photo is normal.",
  };
}
