import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createStreamDecoder } from "./stream-protocol";
import { readStoredSurface } from "@/lib/presentation/validate";
import { readAnswer } from "@/components/business-assistant/stream-reader";

/**
 * The browser harnesses of the progressive-rendering validation (e2e/progressive-data, Part A of
 * docs/research/progressive-tool-results-stage2-spec.md) checked against the code they stand in front of: the H1 stream
 * must decode with the real decoder, every unit must pass the panel's own validation, and the real reader must deliver
 * every unit and end as an answer the panel settles (an error, so nothing is accepted into the history). If the
 * protocol changes, this fails before a manual check is run with a stale harness.
 */
const dir = path.resolve(__dirname, "../../../e2e/progressive-data");
type H1 = { units: { unit: string; surface: unknown }[]; script: () => [number, string][] };
function loadH1(location?: { hostname: string }, allow?: boolean): { window: Record<string, unknown>; warned: string[] } {
  const window: Record<string, unknown> = allow ? { __h1AllowHost: true } : {};
  const warned: string[] = [];
  const console = { info: () => {}, warn: (m: string) => warned.push(m) };
  new Function("window", "location", "console", readFileSync(path.join(dir, "h1-synthetic-stream.js"), "utf8"))(window, location, console);
  return { window, warned };
}

describe("H1 synthetic stream", () => {
  const h1 = loadH1({ hostname: "localhost" }).window.__h1 as H1;
  const text = h1.script().map(([, frame]) => frame).join("");

  it("decodes with the real decoder: statuses, four data units, one terminal error, nothing malformed", () => {
    const events = createStreamDecoder().push(new TextEncoder().encode(text));
    expect(events.map(e => e.type)).toEqual(["ready", "status", "status", "status", "data", "status", "status", "data", "status", "status", "data", "status", "data", "status", "error"]);
  });

  it("every unit passes the panel's validation, is marked synthetic, and owns one business", () => {
    const units = createStreamDecoder().push(new TextEncoder().encode(text)).filter(e => e.type === "data") as { unit: string; surface: unknown }[];
    for (const u of units) {
      const read = readStoredSurface(u.surface);
      expect(read.ok, u.unit).toBe(true);
      if (read.ok) for (const d of Object.values(read.surface.data)) expect(d.provenance.synthetic).toBe(true);
    }
  });

  it("the real reader delivers every unit, in order, and ends as an error answer (nothing is accepted)", async () => {
    const got: string[] = [];
    const answer = await readAnswer(new Response(new Blob([text]).stream(), { headers: { "Content-Type": "text/event-stream" } }), () => {}, u => got.push(u));
    expect(got).toEqual(h1.units.map(u => u.unit));
    expect(answer.kind).toBe("error");
  });

  it("installs only on a local host unless deliberately allowed", () => {
    expect(loadH1({ hostname: "agjenti.app" }).window.__h1).toBeUndefined();
    expect(loadH1({ hostname: "agjenti.app" }).warned[0]).toContain("not installed");
    expect(loadH1({ hostname: "agjenti.app" }, true).window.__h1).toBeDefined();
    expect(loadH1({ hostname: "127.0.0.1" }).window.__h1).toBeDefined();
  });

  it("M2 (arrival and render timing) is valid script", () => {
    expect(() => new Function(readFileSync(path.join(dir, "m2-arrival-render.js"), "utf8"))).not.toThrow();
  });
});
