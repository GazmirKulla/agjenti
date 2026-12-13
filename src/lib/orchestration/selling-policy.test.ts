import { describe, expect, it } from "vitest";
import type { Observation } from "./contracts";
import { orderFields } from "./order-definition";
import { screenSellingStarts, sellingNotices } from "./selling-policy";

const field = orderFields("auto_order").key("productId");
const products = [{ id: "shop", selling: { primary: "shop" as const } }, { id: "quote", selling: { primary: "quote" as const } }, { id: "both", selling: { primary: "website" as const, secondary: "chat" as const } }, { id: "unset" }];
const start = (value: string): Observation["commands"][number] => ({ kind: "start", definitionId: "auto_order", versionId: "v", evidence: "e", initialFacts: [{ fieldId: field, value, evidence: "e" }] });
const reading = (...commands: Observation["commands"]): Observation => ({ revision: 0, needsClarification: false, commands });
const state = { offers: { o1: { id: "o1", definitionId: "auto_order", versionId: "v", expiresAt: 10 } }, instances: { i1: { definitionId: "auto_order" } } } as never;
const screen = (observation: Observation) => screenSellingStarts(observation, state, [{ id: "auto_order" }, { id: "auto_booking" }], products);

describe("orders of products sold another way", () => {
  it("leaves them out and keeps every other order", () => {
    const { observation, left } = screen(reading(start("shop"), start("both"), start("unset")));
    expect(left).toEqual(["shop"]);
    expect(observation.commands).toEqual([start("both"), start("unset")]);
  });
  it("also from an accepted offer and as the product of a started order, keeping the customer's other answers", () => {
    const accepted = reading({ kind: "accept_offer", offerId: "o1", evidence: "e", initialFacts: [{ fieldId: field, value: "shop", evidence: "e" }] });
    expect(screen(accepted).observation.commands).toEqual([]);
    const name = { fieldId: "customer_name", value: "Ana", evidence: "Ana" };
    expect(screen(reading({ kind: "facts", instanceId: "i1", values: [{ fieldId: field, value: "quote", evidence: "e" }, name] })).observation.commands).toEqual([{ kind: "facts", instanceId: "i1", values: [name] }]);
  });
  it("hands a product sold with an offer to the staff, once and only with an inbox", () => {
    const kinds = (left: string[], inbox = true, already = false) => sellingNotices(left, products, { wording: "Ekipi", inbox, already }).map(n => n.kind);
    expect(kinds(["quote"])).toEqual(["blocked", "handoff"]);
    expect(kinds(["shop"])).toEqual(["blocked"]);
    expect(kinds(["quote"], false)).toEqual(["blocked"]);
    expect(kinds(["quote"], true, true)).toEqual(["blocked"]);
  });
});
