import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import { businessClock, resolvePeriod } from "./periods";

const at = (iso: string) => Temporal.Instant.from(iso);

describe("the planner's clock is the business's own", () => {
  it("reproduces production: 23:26 UTC on 16 December is 00:26 on the 17th in Tirana, the day analytics count to", () => {
    const now = at("2026-12-16T23:26:12Z");
    const clock = businessClock("Europe/Tirane", now);
    expect(clock).toEqual({ local: "2026-12-17T00:26", date: "2026-12-17", weekday: 4, timezone: "Europe/Tirane", offset: "+01:00", utc: "2026-12-16T23:26:12Z" });
    const today = resolvePeriod({ period: "today" }, "none", "Europe/Tirane", now);
    expect(today.ok && today.period.current.firstDay).toBe(clock.date);
  });

  it("follows each business's zone, not Tirana's", () => {
    const now = at("2026-12-17T03:30:00Z");
    expect(businessClock("America/New_York", now)).toMatchObject({ local: "2026-12-16T22:30", date: "2026-12-16", weekday: 3, offset: "-05:00" });
    expect(businessClock("Asia/Tokyo", now)).toMatchObject({ local: "2026-12-17T12:30", date: "2026-12-17", offset: "+09:00" });
    expect(businessClock("Asia/Kolkata", at("2026-12-16T18:29:00Z"))).toMatchObject({ date: "2026-12-16", local: "2026-12-16T23:59" });
    expect(businessClock("Asia/Kolkata", at("2026-12-16T18:30:00Z"))).toMatchObject({ date: "2026-12-17", local: "2026-12-17T00:00" });
  });

  it("is right on both sides of a daylight-saving change", () => {
    // Europe/Tirane springs forward on 29 March 2026 at 02:00 local, falls back on 25 October 2026 at 03:00 local.
    expect(businessClock("Europe/Tirane", at("2026-03-29T00:59:00Z"))).toMatchObject({ local: "2026-03-29T01:59", offset: "+01:00" });
    expect(businessClock("Europe/Tirane", at("2026-03-29T01:00:00Z"))).toMatchObject({ local: "2026-03-29T03:00", offset: "+02:00" });
    expect(businessClock("Europe/Tirane", at("2026-10-24T22:30:00Z"))).toMatchObject({ date: "2026-10-25", local: "2026-10-25T00:30", offset: "+02:00" });
    expect(businessClock("Europe/Tirane", at("2026-10-25T01:30:00Z"))).toMatchObject({ local: "2026-10-25T02:30", offset: "+01:00" });
  });

  it("throws for a zone it cannot resolve, so the caller falls back instead of guessing", () => {
    expect(() => businessClock("Not/AZone", at("2026-12-17T00:00:00Z"))).toThrow();
  });
});
