import { describe, expect, it } from "vitest";
import { labScenarios, LAB_BUSINESS } from "./scenarios";
import { createStreamDecoder } from "@/lib/business-assistant/stream-protocol";
import { readStoredSurface } from "@/lib/presentation/validate";
import { readAnswer } from "@/components/business-assistant/stream-reader";

/** The lab's Stage 2a scenarios are made by the server's own code; this checks what the browser will be given. */
const all = labScenarios();
const events = (frames: string) => createStreamDecoder().push(new TextEncoder().encode(frames));

describe("lab scenarios (synthetic, Stage 2a)", () => {
  it("stage2: order totals (complete and partial), the pending order refused, follow-ups; items only in the answer", () => {
    const s = all.stage2;
    // §15.8: of an order only its total is sent before the answer.
    expect(s.units).toEqual(["order123_total", "order124_total", "follow_ups"]);
    expect(s.skipped).toEqual(["order_detail#3:standing"]);
    const data = events(s.frames).filter(e => e.type === "data") as { unit: string; surface: unknown }[];
    for (const d of data) {
      const read = readStoredSurface(d.surface);
      expect(read.ok, d.unit).toBe(true);
      if (read.ok) for (const set of Object.values(read.surface.data)) {
        expect(set.provenance.synthetic).toBe(true);
        expect(set.provenance.businessId).toBe(LAB_BUSINESS);
        expect(set.provenance.partial).toBe(d.unit.startsWith("order124") || d.unit === "follow_ups");
      }
    }
    expect(s.final!.dispositions).toEqual({ order123_total: "bound", order124_total: "sectioned", follow_ups: "sectioned" });
    // The answer itself still shows the items, as it would with Stage 2a off.
    expect(JSON.stringify(s.final!.blocks)).toContain("SINTETIKE · Fustan liri");
    expect(JSON.stringify(s.final)).not.toContain("order125");
  });
  it("the real reader ends each scenario as the panel expects: done, error, interrupted", async () => {
    const end = async (frames: string) => (await readAnswer(new Response(new Blob([frames]).stream(), { headers: { "Content-Type": "text/event-stream" } }), () => {}, () => {})).kind;
    expect(await end(all.stage2.frames)).toBe("done");
    expect(await end(all.error.frames)).toBe("error");
    expect(await end(all.interrupted.frames)).toBe("interrupted");
  });
});
