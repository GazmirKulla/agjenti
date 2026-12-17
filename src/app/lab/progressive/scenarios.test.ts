import { describe, expect, it } from "vitest";
import { labScenarios, LAB_BUSINESS } from "./scenarios";
import { createStreamDecoder } from "@/lib/business-assistant/stream-protocol";
import { readStoredSurface } from "@/lib/presentation/validate";
import { readAnswer } from "@/components/business-assistant/stream-reader";

/** The lab's Stage 2a scenarios are made by the server's own code; this checks what the browser will be given. */
const all = labScenarios();
const events = (frames: string) => createStreamDecoder().push(new TextEncoder().encode(frames));

describe("lab scenarios (synthetic, Stage 2a)", () => {
  it("stage2: items, value and timeline of a complete order; a partial order; the pending order refused; follow-ups", () => {
    const s = all.stage2;
    expect(s.units).toEqual(["order123_items", "order123_total", "order123_timeline", "order124_items", "order124_total", "follow_ups"]);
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
    expect(s.final!.dispositions).toEqual({ order123_items: "bound", order123_total: "sectioned", order123_timeline: "sectioned",
      order124_items: "sectioned", order124_total: "sectioned", follow_ups: "sectioned" });
    expect(JSON.stringify(s.final)).not.toContain("order125");
  });
  it("the real reader ends each scenario as the panel expects: done, error, interrupted", async () => {
    const end = async (frames: string) => (await readAnswer(new Response(new Blob([frames]).stream(), { headers: { "Content-Type": "text/event-stream" } }), () => {}, () => {})).kind;
    expect(await end(all.stage2.frames)).toBe("done");
    expect(await end(all.error.frames)).toBe("error");
    expect(await end(all.interrupted.frames)).toBe("interrupted");
  });
});
