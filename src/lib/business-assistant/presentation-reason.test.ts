import { describe, expect, it } from "vitest";
import { composedReason } from "./service";
import { capabilityRows } from "@/lib/tracking/events";

/** P2-1 (analytical-completeness independent review): the composed reason carries lengths, numbers only, never cut. */
const stored = (reason: string | undefined) => capabilityRows([{ businessId: "22222222-2222-4222-8222-222222222222", capability: "assistant.presentation",
  point: "composed", mode: "live", ref: "x", ...(reason ? { reason } : {}) }])[0].reason;

describe("composed presentation reason", () => {
  it("keeps today's reasons when the narrative did not replace the message", () => {
    expect(composedReason(undefined, 0, null)).toBeUndefined();
    expect(composedReason("completed:2", 0, null)).toBe("completed:2");
    expect(composedReason("completed:2:fallback", 3, null)).toBe("completed:2:fallback:message_kept:3");
  });

  it("adds the message and prose lengths when the narrative replaced the message", () => {
    expect(composedReason(undefined, 0, { message: 1534, prose: 104 })).toBe("replaced:1534:104");
    expect(composedReason("completed:1", 0, { message: 0, prose: 0 })).toBe("completed:1:replaced:0:0");
  });

  it("is stored as written at its longest: within the event alphabet and 80 characters, never turned into \"other\"", () => {
    // The longest reachable: completed with the most components and a fallback, then two lengths at the 12,000 bound.
    const longest = composedReason(`completed:${48}:fallback`, 0, { message: 12000, prose: 12000 })!;
    expect(longest.length).toBeLessThanOrEqual(80);
    expect(stored(longest)).toBe(longest);
    expect(stored(composedReason(undefined, 0, { message: 3998, prose: 9950 }))).toBe("replaced:3998:9950");
    // Were it ever longer, the lengths are left out rather than the whole reason lost.
    const over = composedReason("x".repeat(70), 0, { message: 12000, prose: 12000 });
    expect(over).toBe("x".repeat(70));
    expect(stored(over)).toBe(over);
  });

  it("records message_longer when the message stayed the answer for its length, never with replaced", () => {
    expect(composedReason(undefined, 0, null, { message: 3998, narrative: 699 })).toBe("message_longer:3998:699");
    const longest = composedReason(`completed:${48}:fallback`, 0, null, { message: 12000, narrative: 99999 })!;
    expect(longest.length).toBeLessThanOrEqual(80);
    expect(stored(longest)).toBe(longest);
  });

  it("holds digits and codes only, whatever the language of the answer", () => {
    for (const reason of [composedReason(undefined, 0, { message: "ë".repeat(40).length, prose: "顧客".length }), composedReason("completed:1", 2, null)])
      expect(reason).toMatch(/^[a-z_]+(?::[a-z_0-9]+)*$/);
  });
});
