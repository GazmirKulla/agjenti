import { describe, expect, it } from "vitest";
import { withTransport, type TransportScope } from "../host/transport";
import { bareCustomerAdapter, BARE_PROMPT } from "./bare-customer";

describe("bare customer arm (research arm A)", () => {
  it("makes exactly one customer-role call per customer turn, with the business information and the conversation", async () => {
    const setup = bareCustomerAdapter.setup.parse({ business: { name: "Dyqani" }, knowledge: [{ id: "00000000-0000-4000-8000-00000000e001", title: "Dërgesa", body: "200 lekë në Tiranë." }] });
    const scope: TransportScope = { mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: [{ format: "text", output: "Dërgesa kushton 200 lekë." }], recorded: [], calls: [], maxCalls: 1, inspect: [] };
    const turn = await withTransport(scope, () => bareCustomerAdapter.start(setup).turn({ from: "customer", text: "Sa kushton dërgesa?" }, 0));
    expect(turn.text).toBe("Dërgesa kushton 200 lekë.");
    expect(scope.calls.map(c => [c.role, c.format])).toEqual([["customer", "text"]]);
    const body = (scope.inspect![0] as { body: { instructions: string; input: string } }).body;
    expect(body.instructions).toBe(BARE_PROMPT);
    expect(body.input).toContain("200 lekë në Tiranë.");
    expect(body.input).toContain("customer: Sa kushton dërgesa?");
  });
  it("an owner change updates what the next turn is given, without a model call", async () => {
    const session = bareCustomerAdapter.start(bareCustomerAdapter.setup.parse({ business: { name: "D" } }));
    const scope: TransportScope = { mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: [], recorded: [], calls: [], maxCalls: 0 };
    await withTransport(scope, () => session.turn({ from: "owner", knowledge: [{ id: "00000000-0000-4000-8000-00000000e002", title: "T", body: "B" }] }, 0));
    expect(scope.calls).toHaveLength(0);
  });
});
