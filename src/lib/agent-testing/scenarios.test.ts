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
