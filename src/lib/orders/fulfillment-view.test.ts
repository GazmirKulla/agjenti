import { describe, expect, it } from "vitest";
import { orderFulfillmentView } from "./fulfillment-view";

// How staff see an order's delivery and payment: the confirmed snapshot, the items total and the fee.
describe("an order's delivery and payment for staff", () => {
  it("reads the method, zone, payment, amounts and details in the catalog's order", () => {
    expect(orderFulfillmentView({
      fulfillment: { label: "Postë Elite", kind: "courier", zone: "Tiranë", eta: "1–2 ditë" }, payment: { label: "Transfertë", instructions: "IBAN AL47" },
      delivery: { note: "Pas orës 5", address: "Rr. 1", city: "Tiranë", vat: "x" }, items_amount: "2500", fulfillment_fee: 200,
    })).toEqual({ method: "Postë Elite", kind: "courier", zone: "Tiranë", eta: "1–2 ditë", payment: "Transfertë", paymentInstructions: "IBAN AL47", itemsTotal: 2500, fee: 200,
      details: [{ key: "city", label: "Qyteti", value: "Tiranë" }, { key: "address", label: "Adresa", value: "Rr. 1" }, { key: "note", label: "Shënim për dërgesën", value: "Pas orës 5" }] });
  });
  it("is null for an order placed before delivery was configured; a free delivery keeps fee 0", () => {
    expect(orderFulfillmentView({ fulfillment: null, payment: null, fulfillment_fee: null })).toBeNull();
    expect(orderFulfillmentView({ fulfillment: { label: "Marrje" }, fulfillment_fee: 0 })?.fee).toBe(0);
  });
});
