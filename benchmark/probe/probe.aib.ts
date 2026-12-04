import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { withWorld } from "../host/world";
import { withTransport } from "../host/transport";
import { customerAdapter, customerSetup } from "../adapters/customer";

/**
 * Authoring aid, not part of any tier: runs a customer setup's turns with the given replays and writes, per turn,
 * what production code sent the model and what the turn produced, so replay answers can be labelled against
 * real ids. PROBE_SETUP holds { setup, turns: [{ from, text, replay }] }; REPRO_OUT names the output file.
 */
it.skipIf(!process.env.PROBE_SETUP)("probe", async () => {
  const input = JSON.parse(process.env.PROBE_SETUP!);
  const setup = customerSetup.parse(input.setup);
  const world = customerAdapter.world(setup);
  const session = customerAdapter.start(setup);
  const turns: unknown[] = [];
  for (const [index, turn] of (input.turns as { from: "customer" | "staff"; text: string; replay?: unknown[] }[]).entries()) {
    const inspect: unknown[] = [];
    const scope = { mode: "replay" as const, models: { customer: "x", assistant: "x", utility: "x" }, recorded: [], calls: [], maxCalls: 10, inspect, replay: (turn.replay ?? []) as never[] };
    try { turns.push({ out: await withWorld(world, () => withTransport(scope, () => session.turn({ from: turn.from, text: turn.text }, index))), inspect }); }
    catch (error) { turns.push({ err: String(error), inspect }); break; }
  }
  writeFileSync(process.env.REPRO_OUT!, JSON.stringify({ turns, reads: [...new Set(world.reads.map(r => `${r.kind}:${r.name}${r.unsupported ? ` !${r.unsupported}` : ""}`))] }, null, 1));
});
