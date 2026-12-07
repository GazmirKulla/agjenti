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
