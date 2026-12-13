import { expect, it } from "vitest";
import { buildScenarios } from "./scenarios";

const tables = (products: Record<string, unknown>[]) => ({ tables: { businesses: [{}], products, product_variants: [], booking_services: [], business_calendar_settings: [], knowledge_entries: [],
  fulfillment_methods: [], fulfillment_zones: [], payment_methods: [], ai_agents: [] } }) as never;
const explaining = (products: Record<string, unknown>[]) => buildScenarios(tables(products)).find(item => item.id === "shpjegim-produktesh");

it("asks any business with products to explain them, without an order", () => {
  const scenario = explaining([{ id: "a", name: "Dërrasa", price_amount: 5, currency: "EUR" }, { id: "b", name: "Tavolina", price_amount: 9, currency: "EUR" }])!;
  expect(scenario).toMatchObject({ group: "information", list: true, expected: { orders: 0, bookings: 0 } });
  expect(scenario.facts.topics).toContain('How "Tavolina" differs from "Dërrasa"');
});
it("compares nothing when there is one product, and leaves out what is not on sale", () => {
  expect(explaining([{ id: "a", name: "Dërrasa", price_mode: "request" }, { id: "b", name: "E vjetër", is_active: false }])!.facts.topics).not.toContain("differs");
  expect(explaining([])).toBeUndefined();
});
it("sends a customer who wants to buy what is not ordered in the conversation, once for each way it is sold", () => {
  const test = (business: Record<string, unknown>, products: Record<string, unknown>[], services: Record<string, unknown>[] = []) => {
    const all = tables(products) as { tables: Record<string, unknown[]> };
    return buildScenarios({ tables: { ...all.tables, businesses: [business], booking_services: services } } as never).filter(item => item.id.startsWith("blerje-"));
  };
  const products = [{ id: "a", name: "Dërrasa" }, { id: "b", name: "Tavolina" }, { id: "c", name: "Porta", selling: { primary: "quote" } }, { id: "d", name: "Llaku", selling: { primary: "chat" } }];
  expect(test({ selling: { primary: "shop" } }, products).map(item => [item.id, item.facts.wanted, item.expected.orders, item.expected.staff])).toEqual([["blerje-shop", "Dërrasa", 0, undefined], ["blerje-quote", "Porta", 0, true]]);
  expect(test({ selling: { primary: "quote" }, agent_behavior: { escalation: "off" } }, [], [{ id: "s", name: "Riparim", booking_enabled: false }, { id: "t", name: "Takim" }]).map(item => [item.id, item.expected.staff])).toEqual([["blerje-sherbim-quote", undefined]]);
  expect(test({ selling: { primary: "website", secondary: "chat" } }, [{ id: "a", name: "Dërrasa" }])).toEqual([]);
  expect(test({}, [{ id: "a", name: "Dërrasa" }])).toEqual([]);
});
