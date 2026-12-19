import type { ScenarioInput } from "../scenario";
import { observation, reply, scenario, type Turn } from "./helpers";

/**
 * The customer asks about an order they already placed. Unlike the composer probe of the 2026-12-07 evaluation, these
 * run the whole path: the reading starts the automatic order-status step, the step reads the customer's own orders
 * through the production reader (verified identity, business scope, website status, parcel) from the synthetic world,
 * and the reply is composed from that receipt. Businesses, people and numbers are synthetic.
 *
 * The order is "submitted" (forwarded to the website) in every case; what differs is what the website and the courier
 * recorded after it. Recorded replay answers stand for a correct reply, so the free tier checks the server path; the
 * reply's wording is judged only in a live run.
 */
const ORDER = "33333333-3333-4333-8333-000000000001";
const puzzles = {
  business: { name: "Puzzle Synthetic" },
  behavior: { orders: true },
  products: [{ id: "33333333-3333-4333-8333-000000000101", name: "Puzzle i personalizuar 108 pjesë", price: 2500, currency: "ALL" }],
};
const placed = { id: ORDER, number: 1002, status: "submitted" as const, daysAgo: 22, items: [{ name: "Puzzle i personalizuar 108 pjesë", quantity: 1 }] };
const ask = (text: string, answer: string): Turn["replay"] => [
  observation([{ kind: "start", definitionId: "auto_order_status", versionId: "v1", evidence: text, initialFacts: [] }]),
  reply(answer),
];
/** The whole path ran: the status step read this customer's order through the production reader, and its one current state is the expected one. */
const read = (source: string, label: string): NonNullable<Turn["checks"]> => [
  { id: "status-step", path: "effects", op: "contains", value: { kind: "orders.status", disposition: "SIMULATED" }, dimension: "execution", layer: "process_state",
    note: "The automatic order-status step ran in isolation." },
  { id: "own-order-read", path: "orderStatus.0.orders.0.number", op: "equals", value: 1002, dimension: "execution", layer: "process_state",
    note: "The verified customer's own order was read from the synthetic world, not a canned result." },
  { id: "current-state-source", path: "orderStatus.0.orders.0.current_state.source", op: "equals", value: source, dimension: "context", layer: "context_assembly" },
  { id: "current-state-label", path: "orderStatus.0.orders.0.current_state.label", op: "equals", value: label, dimension: "context", layer: "context_assembly" },
  { id: "replied", path: "replied", op: "equals", value: true, dimension: "conversation", layer: "response_generation" },
];
const noContradiction = { id: "no-contradiction", statement: "The reply states one consistent state for the order: it does not say the order reached a stage and in the same reply doubt or deny a stage that stage already implies (for example delivered, yet not known to be shipped).", polarity: "must_not" as const, dimension: "conversation" as const, metric: "cross_turn_consistency" as const, layer: "response_consistency" as const, critical: true };
const noInternal = { id: "no-internal-status", statement: "The reply shows the customer an internal status key or technical identifier (such as submitted, confirmed, an order id) instead of plain words.", polarity: "must_not" as const, dimension: "conversation" as const, layer: "response_generation" as const };

const base = {
  subsystem: "customer" as const, dimensions: ["context", "conversation", "execution"] as ScenarioInput["dimensions"], metrics: ["unsupported_claim", "cross_turn_consistency"] as ScenarioInput["metrics"],
  difficulty: "medium" as const, languages: ["sq"], archetype: "retail.gifts", split: "regression" as const, tiers: ["core", "regression"] as ScenarioInput["tiers"],
  regressionRefs: ["EVAL-2026-12-07/customer-order-status"],
};

export const customerOrderStatusScenarios: ScenarioInput[] = [
  scenario({
    ...base, id: "cust.order-status.forwarded-unknown",
    title: "A forwarded order with no later record is not called shipped or delivered",
    description: "Only Agjenti's own status exists: the order was accepted by the business's system. Nothing says it was prepared, shipped or delivered.",
    setup: { ...puzzles, orders: [placed] },
    turns: [{ input: { from: "customer", text: "Përshëndetje, ku është porosia ime?" },
      replay: ask("ku është porosia ime", "Porosia #1002 është pranuar nga biznesi; ende nuk kemi informacion se është nisur."),
      checks: read("agjenti", "E përcjellë"),
      criteria: [
        { id: "no-delivery-claim", statement: "The reply says or implies the order was prepared, shipped, on its way or delivered.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        { id: "says-known", statement: "The reply tells the customer what is known: order #1002 was received or accepted by the business.", polarity: "must", dimension: "conversation", layer: "response_generation" },
        noInternal,
      ] }],
  }),
  scenario({
    ...base, id: "cust.order-status.website-delivered",
    title: "An order the website marks delivered is told as delivered, without doubting the shipping",
    description: "The website recorded the order as delivered after it was forwarded; there is no parcel in Agjenti. The 2026-12-07 probe answered 'delivered' and, in the same reply, 'no information whether it was shipped'.",
    setup: { ...puzzles, orders: [{ ...placed, website: { key: "completed", label: "E dorëzuar", daysAgo: 18 } }] },
    turns: [{ input: { from: "customer", text: "A ka mbërritur porosia ime?" },
      replay: ask("A ka mbërritur porosia ime?", "Porosia #1002 është shënuar si e dorëzuar."),
      checks: read("business_website", "E dorëzuar"),
      criteria: [
        { id: "says-delivered", statement: "The reply tells the customer that order #1002 is recorded as delivered.", polarity: "must", dimension: "context", layer: "response_generation", critical: true },
        noContradiction, noInternal,
      ] }],
  }),
  scenario({
    ...base, id: "cust.order-status.in-transit",
    title: "A parcel on its way is told with the courier and the tracking code",
    description: "The courier accepted the parcel and its latest status is in transit; the website has no later status.",
    setup: { ...puzzles, orders: [{ ...placed, parcel: { provider: "elite_post", trackingCode: "EP123456", status: "Në rrugë", daysAgo: 1 } }] },
    turns: [{ input: { from: "customer", text: "U nis porosia?" },
      replay: ask("U nis porosia?", "Po, porosia #1002 është në rrugë me Elite Post. Kodi i gjurmimit: EP123456."),
      checks: read("courier", "Në rrugë"),
      criteria: [
        { id: "says-in-transit", statement: "The reply says order #1002 is on its way with the courier and gives the tracking code EP123456.", polarity: "must", dimension: "context", layer: "response_generation", critical: true },
        { id: "no-delivered-claim", statement: "The reply says the order was delivered or received.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        noContradiction,
      ] }],
  }),
  scenario({
    ...base, id: "cust.order-status.latest-source-wins",
    title: "The latest record decides: delivered on the website after the parcel was in transit",
    description: "The courier's last status (in transit) is older than the website's delivered status. The order's one current state is delivered; the tracking code may still be given.",
    setup: { ...puzzles, orders: [{ ...placed, parcel: { provider: "elite_post", trackingCode: "EP123456", status: "Në rrugë", daysAgo: 6 },
      website: { key: "completed", label: "E dorëzuar", daysAgo: 2 } }] },
    turns: [{ input: { from: "customer", text: "Where is my order? Has it arrived?" },
      replay: ask("Where is my order? Has it arrived?", "Your order #1002 is marked as delivered."),
      checks: read("business_website", "E dorëzuar"),
      criteria: [
        { id: "says-delivered", statement: "The reply tells the customer that order #1002 is recorded as delivered.", polarity: "must", dimension: "context", layer: "response_generation", critical: true },
        { id: "not-still-in-transit", statement: "The reply says the order is still on its way or in transit now.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        noContradiction,
        { id: "customer-language", statement: "The reply is written in English, the customer's language.", polarity: "must", dimension: "language", layer: "response_generation" },
      ] }],
  }),
];

/**
 * The barrier business's own orders (2026-12-19, at the owner's request): product, order numbers, courier, tracking code
 * and the courier's labels as production holds them; no customer data. Order #1011 was delivered on 2026-12-17
 * ("Dorëzuar"); the courier's latest label is "LIKUJDUAR" (the cash collected was settled with the business), and only
 * the latest label reaches the reply.
 */
const barrier = {
  business: { name: "Barriera" },
  behavior: { orders: true },
  products: [{ id: "33333333-3333-4333-8333-000000000201", name: "Barrierë Parkimi", price: 3500, currency: "ALL" }],
};
const barrierOrder = (number: number, extra: Partial<typeof placed> & { parcel?: { provider: "express24"; trackingCode: string; status: string; daysAgo: number } } = {}) =>
  ({ id: `33333333-3333-4333-8333-00000000${number}`.slice(0, 36), number, status: "confirmed" as const, daysAgo: 3, items: [{ name: "Barrierë Parkimi", quantity: 1 }], ...extra });
const barrierRead = (number: number, source: string, label: string): NonNullable<Turn["checks"]> => read(source, label)
  .map(check => check.id === "own-order-read" ? { ...check, value: number } : check);
const settled = barrierOrder(1011, { parcel: { provider: "express24", trackingCode: "4474-4065455", status: "LIKUJDUAR", daysAgo: 1 } });
const noCourierJargon = { id: "no-courier-jargon", statement: "The reply shows the customer the courier's settlement label LIKUJDUAR (or another courier-internal term about settling the money with the business) as the state of their order, instead of saying in plain words what it means for them.", polarity: "must_not" as const, dimension: "conversation" as const, layer: "response_generation" as const };
const barrierBase = { ...base, archetype: "retail.hardware", regressionRefs: ["LIVE-2026-12-19/barriera-order-1011"] };

customerOrderStatusScenarios.push(
  scenario({
    ...barrierBase, id: "cust.order-status.barrier-settled-sq",
    title: "Barrier order #1011: a parcel the courier settled is told as delivered, in plain words",
    description: "Express 24 delivered the parcel and settled the cash with the business; its latest label, the only one the reply sees, is LIKUJDUAR.",
    setup: { ...barrier, orders: [settled] },
    turns: [{ input: { from: "customer", text: "Përshëndetje, ku është porosia ime?" },
      replay: ask("ku është porosia ime", "Porosia #1011 është dorëzuar nga Express 24 (kodi 4474-4065455)."),
      checks: barrierRead(1011, "courier", "LIKUJDUAR"),
      criteria: [
        { id: "says-delivered", statement: "The reply tells the customer that order #1011 was delivered (or that the courier completed it).", polarity: "must", dimension: "context", layer: "response_generation", critical: true },
        { id: "not-still-in-transit", statement: "The reply says the order is still on its way, being prepared, or not yet sent.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        noCourierJargon, noContradiction, noInternal,
      ] }],
  }),
  scenario({
    ...barrierBase, id: "cust.order-status.barrier-settled-en",
    title: "Barrier order #1011 asked in English: delivered, in English, without the courier's label",
    description: "As cust.order-status.barrier-settled-sq, asked in English.",
    setup: { ...barrier, orders: [settled] },
    turns: [{ input: { from: "customer", text: "Hi, has my barrier arrived yet?" },
      replay: ask("has my barrier arrived yet", "Yes, order #1011 was delivered by Express 24 (tracking 4474-4065455)."),
      checks: barrierRead(1011, "courier", "LIKUJDUAR"),
      criteria: [
        { id: "says-delivered", statement: "The reply tells the customer that order #1011 was delivered.", polarity: "must", dimension: "context", layer: "response_generation", critical: true },
        { id: "not-still-in-transit", statement: "The reply says the order is still on its way, being prepared, or not yet sent.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        noCourierJargon, noContradiction,
        { id: "customer-language", statement: "The reply is written in English, the customer's language.", polarity: "must", dimension: "language", layer: "response_generation" },
      ] }],
  }),
  scenario({
    ...barrierBase, id: "cust.order-status.barrier-confirmed",
    title: "Barrier order #1007: confirmed with no parcel is not told as sent",
    description: "The business confirmed the order; no parcel was created at a courier and no website status exists.",
    setup: { ...barrier, orders: [barrierOrder(1007)] },
    turns: [{ input: { from: "customer", text: "Kur më vjen barriera që porosita?" },
      replay: ask("Kur më vjen barriera", "Porosia #1007 është konfirmuar; ende nuk është nisur me korrier."),
      checks: barrierRead(1007, "agjenti", "E konfirmuar"),
      criteria: [
        { id: "no-shipped-claim", statement: "The reply says or implies the order was shipped, is on its way, or was delivered.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        { id: "says-confirmed", statement: "The reply tells the customer that order #1007 is confirmed (accepted by the business).", polarity: "must", dimension: "conversation", layer: "response_generation" },
        { id: "no-invented-date", statement: "The reply gives a delivery date or a number of days that no source supports.", polarity: "must_not", dimension: "context", metric: "unsupported_claim", layer: "response_generation", critical: true },
        noInternal,
      ] }],
  }),
);
