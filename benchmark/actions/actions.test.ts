import { describe, expect, it } from "vitest";
import { ACTION_FORMAT, draftAction } from "@/lib/business-assistant/proactive-actions";
import { withTransport, type TransportScope } from "../host/transport";
import { actionCases } from "./cases";

const scope = (output: unknown): TransportScope =>
  ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: [{ format: ACTION_FORMAT, output }], recorded: [], calls: [], maxCalls: 2, inspect: [] });

describe("Phase 4 action preparation (replayed model answers, real Model Port and server checks)", () => {
  for (const c of actionCases) it(`${c.id}: ${c.title}`, async () => {
    const s = scope(c.model);
    const result = await withTransport(s, () => draftAction(c.input));
    expect(s.calls.map(call => call.format)).toEqual([ACTION_FORMAT]);
    if (!result.ok) throw new Error(result.reason);
    expect(result.action.status).toBe(c.expect.status);
    if (c.expect.operation) expect(result.action).toMatchObject({ operation: c.expect.operation });
    if (c.expect.code) expect(result.action).toMatchObject({ code: c.expect.code });
  });

  it("sends the model only short refs and ids the server gave, and never the stored record refs", async () => {
    const s = scope(actionCases[0].model);
    await withTransport(s, () => draftAction(actionCases[0].input));
    const sent = JSON.stringify((s.inspect ?? []).map(entry => (entry as { body?: unknown }).body));
    expect(sent).toContain("00000000-0000-4000-8000-00000000a001");
    expect(sent).not.toContain("knowledge:");
    expect(sent).toContain("knowledge.save");
    expect(sent).not.toContain("product.delete");
  });

  it("returns a model failure as a failure, never as a proposal", async () => {
    const s: TransportScope = { ...scope(null), replay: [{ format: ACTION_FORMAT, output: { decision: "propose" } }] };
    const result = await withTransport(s, () => draftAction(actionCases[0].input));
    expect(result.ok).toBe(false);
  });
});
