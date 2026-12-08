import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { connectionAttention, summarizeAttentionFeedback } from "./health";
import { MISSED_MARGIN_HOURS, missedScheduledJobs, pgCronJobs, scheduledJobEveryHours } from "./scheduled-jobs";

const base = { business_id: "business", updated_at: "2026-11-21T08:00:00Z" };
describe("connections that look active but do not work", () => {
  it("say that a rejected Instagram token must be reconnected", () => {
    const item = connectionAttention("Instagram", { ...base, status: "expired", last_error: "token_rejected: meta_190_460" });
    expect(item).toMatchObject({ kind: "connection", title: "Instagram: Meta e refuzoi token-in, duhet rilidhur", href: "instagram", businessId: "business" });
    expect(item?.detail).toContain("Rilidh Instagram-in");
    expect(item?.detail).toContain("meta_190_460");
  });
  it("keep a webhook subscription error as it was", () => {
    expect(connectionAttention("Instagram", { ...base, status: "connected", last_error: "subscribed_apps: Unsupported request - method type: post" }))
      .toMatchObject({ title: "Instagram: i lidhur, por me gabim", detail: "subscribed_apps: Unsupported request - method type: post" });
  });
  it("leave out a connection that works", () => {
    expect(connectionAttention("WhatsApp", { ...base, status: "connected", last_error: null })).toBeNull();
  });
});

describe("scheduled jobs that did not complete in their period", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const hoursAgo = (hours: number) => new Date(now - hours * 3600_000).toISOString();
  const punctual = Object.fromEntries(Object.entries(scheduledJobEveryHours).map(([job, every]) => [job, hoursAgo(every)]));

  it("reports nothing when every job completed within its period", () => {
    expect(missedScheduledJobs(punctual, now)).toEqual([]);
  });

  it("reports a job that never completed and one past its period and margin (4 Dec: knowledge review, live sources)", () => {
    const missed = missedScheduledJobs({ ...punctual, "live-sources": null, "knowledge-review": hoursAgo(24 * 4) }, now);
    expect(missed.map(job => job.job)).toEqual(["live-sources", "knowledge-review"]);
  });

  it("allows a late start within the margin, and holds each job to its own period", () => {
    expect(missedScheduledJobs({ ...punctual, campaigns: hoursAgo(24 + MISSED_MARGIN_HOURS - 0.5), "source-refresh": hoursAgo(100) }, now)).toEqual([]);
    expect(missedScheduledJobs({ ...punctual, "workflow-inbound": hoursAgo(5) }, now).map(job => job.job)).toEqual(["workflow-inbound"]);
  });

  it("expects each job as often as vercel.json schedules it", () => {
    const crons = (JSON.parse(readFileSync("vercel.json", "utf8")).crons as { path: string; schedule: string }[]);
    const every = (schedule: string) => {
      const [minute, hour, day, month, weekday] = schedule.split(" ");
      if (hour === "*" && (minute === "*" || /^\d+$/.test(minute))) return 1;
      if (day === "*" && month === "*" && weekday === "*") return 24;
      if (day === "*" && month === "*" && /^\d$/.test(weekday)) return 168;
      return NaN;
    };
    expect(Object.fromEntries(crons.map(cron => [cron.path.replace("/api/cron/", ""), (pgCronJobs as readonly string[]).includes(cron.path.replace("/api/cron/", "")) ? 1 : every(cron.schedule)])))
      .toEqual(scheduledJobEveryHours);
  });
});

it("counts owners' choices per kind, keeping incorrect apart from not important and opened apart from useful", () => {
  expect(summarizeAttentionFeedback([
    { kind: "handoff", state: "acknowledged", reason: null }, { kind: "handoff", state: "useful", reason: null },
    { kind: "handoff", state: "dismissed", reason: "incorrect" }, { kind: "handoff", state: "dismissed", reason: "not_important" },
    { kind: "booking_sync", state: "resolved", reason: null }, { kind: "booking_sync", state: "snoozed", reason: null },
  ])).toEqual([
    { kind: "booking_sync", acknowledged: 0, useful: 0, incorrect: 0, notImportant: 0, snoozed: 1, resolved: 1 },
    { kind: "handoff", acknowledged: 1, useful: 1, incorrect: 1, notImportant: 1, snoozed: 0, resolved: 0 },
  ]);
});
