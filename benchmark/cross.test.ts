import { describe, expect, it } from "vitest";
import { customerAdapter } from "./adapters/customer";
import { withTransport, type TransportScope } from "./host/transport";
import { withWorld } from "./host/world";
import { observation, reply } from "@/lib/benchmark/datasets/helpers";

const scope = (replay: TransportScope["replay"]): TransportScope => ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay, recorded: [], calls: [], maxCalls: 10, inspect: [] });

describe("cross-subsystem owner turn", () => {
  it("puts the owner's confirmed knowledge change in front of the agent's next reading", async () => {
    const setup = customerAdapter.setup.parse({ business: { name: "X" }, knowledge: [{ id: "55555555-5555-4555-8555-000000000001", title: "Dërgesa", body: "Dërgesa kushton 300 lekë." }] });
    const world = customerAdapter.world(setup);
    const session = customerAdapter.start(setup);
    await withWorld(world, async () => {
      const owner = await session.turn(customerAdapter.input.parse({ from: "owner", knowledge: [{ id: "55555555-5555-4555-8555-000000000001", title: "Dërgesa", body: "Dërgesa kushton 400 lekë." }] }), 0);
      expect(owner.output.knowledgeChanged).toEqual(["55555555-5555-4555-8555-000000000001"]);
      const s = scope([observation(), reply("Dërgesa kushton 400 lekë.")]);
      await withTransport(s, () => session.turn(customerAdapter.input.parse({ from: "customer", text: "Sa kushton dërgesa?" }), 1));
      const sent = JSON.stringify(s.inspect);
      expect(sent).toContain("400 lekë");
      expect(sent).not.toContain("300 lekë");
    });
  });
});
